import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { Feature, FeatureCollection, Geometry, Polygon } from "geojson";
import L, {
  type LatLngBoundsExpression,
  type Layer,
  type Map as LeafletMap,
  type PolylineOptions,
} from "leaflet";
import {
  GeoJSON,
  MapContainer,
  Marker,
  Rectangle,
  TileLayer,
  Tooltip as LeafletTooltip,
  ZoomControl,
  useMap,
  useMapEvents,
} from "react-leaflet";
import {
  RiCalendarLine,
  RiCloseLine,
  RiCompass3Line,
  RiFocus3Line,
  RiMapPinLine,
  RiSearchLine,
  RiStackLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { geocodePlace, type GeocodeCandidate } from "@/services/bhoomiApi";
import { cx } from "@/utils/cx";
import { ensureLeafletIcons } from "./leafletSetup";
import {
  MAP_INITIAL_CENTER,
  MAP_INITIAL_ZOOM,
  type ForestSectorFeature,
  type ForestSectorProperties,
  type MapBaseLayer,
  type MapTimeframe,
  type SectorStatus,
} from "./sectors";

ensureLeafletIcons();

const STATUS_HEX: Record<SectorStatus, string> = {
  healthy: "#10b981",
  warning: "#f59e0b",
  critical: "#ef4444",
};

const ESRI_SATELLITE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_SATELLITE_LABELS_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
const ESRI_SATELLITE_ATTRIBUTION =
  "Imagery &copy; Esri, Maxar, Earthstar Geographics";

const ESRI_DARK_BASE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const ESRI_DARK_LABELS_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";
const ESRI_DARK_ATTRIBUTION =
  "Tiles &copy; Esri, HERE, Garmin, OpenStreetMap contributors";

const CUSTOM_BOX_STYLE: PolylineOptions = {
  color: "#10b981",
  weight: 2,
  opacity: 0.95,
  fillColor: "#f59e0b",
  fillOpacity: 0.14,
  dashArray: "6 5",
};

const sectorDatasetIds = new WeakMap<readonly ForestSectorFeature[], number>();
let nextDatasetId = 1;

function getDatasetId(sectors: readonly ForestSectorFeature[]): number {
  let id = sectorDatasetIds.get(sectors);
  if (id === undefined) {
    id = nextDatasetId++;
    sectorDatasetIds.set(sectors, id);
  }
  return id;
}

function buildCustomSquareBounds(
  lat: number,
  lon: number,
  radiusKm = 4.0,
): LatLngBoundsExpression {
  const deltaLat = radiusKm / 111.32;
  const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.05);
  const deltaLon = radiusKm / (111.32 * cosLat);
  return [
    [Math.max(-85, lat - deltaLat), Math.max(-180, lon - deltaLon)],
    [Math.min(85, lat + deltaLat), Math.min(180, lon + deltaLon)],
  ];
}

function MapEventsController({
  mapRef,
  clickToInspect,
  onInspectCoordinates,
}: {
  mapRef: MutableRefObject<LeafletMap | null>;
  clickToInspect: boolean;
  onInspectCoordinates?: (lat: number, lon: number, label?: string) => void;
}) {
  const map = useMap();

  useEffect(() => {
    mapRef.current = map;
    return () => {
      if (mapRef.current === map) {
        mapRef.current = null;
      }
    };
  }, [map, mapRef]);

  useMapEvents({
    click: (event) => {
      if (!clickToInspect || !onInspectCoordinates) return;
      onInspectCoordinates(event.latlng.lat, event.latlng.lng);
    },
  });

  return null;
}

export interface DeforestationMapProps {
  sectors: readonly ForestSectorFeature[];
  selectedSectorId: string | null;
  onSelectSector: (sectorId: string) => void;
  onInspectCoordinates?: (lat: number, lon: number, label?: string) => void;
  customTarget?: readonly [number, number] | null;
  timeframe: MapTimeframe;
  onTimeframeChange: (timeframe: MapTimeframe) => void;
  baseLayer: MapBaseLayer;
  onBaseLayerChange: (layer: MapBaseLayer) => void;
  showAlertPolygons: boolean;
  onToggleAlertPolygons: () => void;
  className?: string;
}

export const DeforestationMap = memo(function DeforestationMap({
  sectors,
  selectedSectorId,
  onSelectSector,
  onInspectCoordinates,
  customTarget = null,
  timeframe,
  onTimeframeChange,
  baseLayer,
  onBaseLayerChange,
  showAlertPolygons,
  onToggleAlertPolygons,
  className,
}: DeforestationMapProps) {
  const mapRef = useRef<LeafletMap | null>(null);
  const skipNextSearchRef = useRef<boolean>(false);
  const [clickToInspect, setClickToInspect] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchResults, setSearchResults] = useState<GeocodeCandidate[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);

  const canvasRenderer = useMemo(() => L.canvas({ padding: 0.5 }), []);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }

    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      setIsDropdownOpen(false);
      return;
    }

    const controller = new AbortController();
    setIsSearching(true);

    const timerId = window.setTimeout(() => {
      void (async () => {
        try {
          const candidates = await geocodePlace(trimmed, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          setSearchResults(candidates);
          setIsDropdownOpen(candidates.length > 0);
          setIsSearching(false);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          if (!controller.signal.aborted) {
            setIsSearching(false);
          }
        }
      })();
    }, 400);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [searchQuery]);

  const visibleCollection: FeatureCollection<Polygon, ForestSectorProperties> =
    useMemo(() => {
      const features = showAlertPolygons
        ? sectors
        : sectors.filter(
            (feature) =>
              feature.properties.byTimeframe[timeframe].status === "healthy",
          );
      return {
        type: "FeatureCollection",
        features: [...features],
      };
    }, [sectors, showAlertPolygons, timeframe]);

  const geoJsonKey = `${getDatasetId(sectors)}-${timeframe}-${String(showAlertPolygons)}`;

  const selectedSector = useMemo(
    () =>
      sectors.find((feature) => feature.properties.id === selectedSectorId) ??
      null,
    [sectors, selectedSectorId],
  );

  const customBounds = useMemo(
    () =>
      customTarget
        ? buildCustomSquareBounds(customTarget[0], customTarget[1], 4.0)
        : null,
    [customTarget],
  );

  const styleFeature = useCallback(
    (feature?: Feature<Geometry, ForestSectorProperties>): PolylineOptions => {
      if (!feature?.properties) return {};
      const snapshot = feature.properties.byTimeframe[timeframe];
      const strokeHex = STATUS_HEX[snapshot.status];
      const isSelected = feature.properties.id === selectedSectorId;
      const baseOpacity = baseLayer === "ndvi" ? 0.4 : 0.24;

      return {
        renderer: canvasRenderer,
        smoothFactor: 1.5,
        color: isSelected ? "#f2f6f4" : strokeHex,
        weight: isSelected ? 2.5 : 1.75,
        opacity: isSelected ? 0.95 : 0.85,
        fillColor: strokeHex,
        fillOpacity: isSelected ? baseOpacity + 0.16 : baseOpacity,
        dashArray:
          snapshot.status === "critical" && !isSelected ? "6 4" : undefined,
      };
    },
    [baseLayer, canvasRenderer, selectedSectorId, timeframe],
  );

  const handleEachFeature = useCallback(
    (feature: Feature<Geometry, ForestSectorProperties>, layer: Layer) => {
      if (!feature.properties) return;
      const { id, name, byTimeframe } = feature.properties;
      const snapshot = byTimeframe[timeframe];

      layer.bindTooltip(
        `${name} (${snapshot.canopyCoverPct.toFixed(1)}% canopy)`,
        {
          direction: "top",
          sticky: true,
        },
      );

      layer.on({
        click: (event) => {
          L.DomEvent.stopPropagation(event);
          onSelectSector(id);
        },
      });
    },
    [onSelectSector, timeframe],
  );

  const handleSelectCandidate = useCallback(
    (candidate: GeocodeCandidate) => {
      skipNextSearchRef.current = true;
      setIsDropdownOpen(false);
      setSearchQuery(candidate.displayName.split(",")[0] ?? candidate.displayName);
      mapRef.current?.flyTo([candidate.lat, candidate.lon], 12, {
        duration: 1.1,
      });
      onInspectCoordinates?.(candidate.lat, candidate.lon, candidate.displayName);
    },
    [onInspectCoordinates],
  );

  const handleJumpToHotspot = useCallback(
    (sectorId: string) => {
      const match = sectors.find((feature) => feature.properties.id === sectorId);
      if (!match) return;
      const [lat, lon] = match.properties.center;
      mapRef.current?.flyTo([lat, lon], 10, { duration: 1.0 });
      onSelectSector(sectorId);
    },
    [onSelectSector, sectors],
  );

  const isSatellite = baseLayer === "true-color";

  return (
    <div
      style={{ contain: "layout paint" }}
      className={cx(
        "relative -mx-4 h-[60vh] min-h-[380px] w-[calc(100%+2rem)] overflow-hidden border-y border-border-button-default bg-background-primary-default shadow-card sm:mx-0 sm:w-full sm:rounded-3xl sm:border lg:h-full lg:min-h-[760px]",
        className,
      )}
    >
      {/* Floating top-left solid/high-opacity mineral control bar (no backdrop-filter) */}
      <div
        className="pointer-events-none absolute top-2.5 start-2.5 end-2.5 z-[1000] sm:end-auto sm:max-w-[calc(100%-1.5rem)]"
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div className="bhoomi-map-overlay pointer-events-auto flex flex-col gap-1.5 rounded-2xl p-1.5 shadow-sidebar sm:gap-2 sm:p-2">
          <div className="relative flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Place search / coordinates input */}
            <div className="relative min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-[200px] sm:max-w-[260px]">
              <div className="flex items-center gap-1.5 rounded-xl border border-border-button-default bg-background-secondary-default px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-border-focus-ring">
                <RiSearchLine
                  className="size-3.5 shrink-0 text-foreground-icon-tertiary"
                  aria-hidden
                />
                <input
                  type="text"
                  value={searchQuery}
                  onFocus={() => {
                    if (searchResults.length > 0) setIsDropdownOpen(true);
                  }}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setIsDropdownOpen(false);
                    } else if (event.key === "Enter" && searchResults[0]) {
                      event.preventDefault();
                      handleSelectCandidate(searchResults[0]);
                    }
                  }}
                  placeholder="Search place or lat, lon..."
                  aria-label="Search any place or coordinates"
                  className="w-full min-w-0 bg-transparent text-caption-1-regular text-text-primary outline-none placeholder:text-text-placeholder"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchResults([]);
                      setIsDropdownOpen(false);
                    }}
                    aria-label="Clear search"
                    className="rounded p-0.5 text-foreground-icon-tertiary hover:text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                  >
                    <RiCloseLine className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>

              {isDropdownOpen && (searchResults.length > 0 || isSearching) ? (
                <div
                  role="listbox"
                  aria-label="Geocoded place results"
                  className="bhoomi-map-overlay absolute top-full start-0 z-[1100] mt-1.5 max-h-56 w-full min-w-[260px] overflow-y-auto rounded-xl p-1 shadow-dropdown"
                >
                  {isSearching ? (
                    <div className="px-2.5 py-2 text-caption-1-regular text-text-tertiary">
                      Searching global places...
                    </div>
                  ) : (
                    searchResults.map((item) => (
                      <button
                        key={`${item.lat}-${item.lon}-${item.displayName}`}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => handleSelectCandidate(item)}
                        className="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-start text-caption-1-regular text-text-primary transition-colors hover:bg-background-primary-hover outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                      >
                        <RiMapPinLine
                          className="mt-0.5 size-3.5 shrink-0 text-canopy"
                          aria-hidden
                        />
                        <span className="line-clamp-2 min-w-0">
                          {item.displayName}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </div>

            {/* Quick-jump hotspots selector */}
            <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-border-button-default bg-background-secondary-default px-2 py-1.5 sm:flex-initial">
              <RiCompass3Line
                className="size-3.5 shrink-0 text-canopy"
                aria-hidden
              />
              <select
                aria-label="Jump to seeded deforestation hotspot"
                value={
                  sectors.some((s) => s.properties.id === selectedSectorId)
                    ? (selectedSectorId ?? "")
                    : ""
                }
                onChange={(event) => {
                  if (event.target.value) {
                    handleJumpToHotspot(event.target.value);
                  }
                }}
                className="w-full min-w-0 cursor-pointer bg-transparent text-caption-1-medium text-text-primary outline-none sm:max-w-[165px]"
              >
                <option value="" className="bg-background-primary-default">
                  Jump to hotspot...
                </option>
                {sectors.map((sector) => (
                  <option
                    key={sector.properties.id}
                    value={sector.properties.id}
                    className="bg-background-primary-default text-text-primary"
                  >
                    {sector.properties.name}
                  </option>
                ))}
              </select>
            </div>

            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiFocus3Line}
              aria-pressed={clickToInspect}
              onClick={() => setClickToInspect((prev) => !prev)}
              className={cx(
                "gap-1.5",
                clickToInspect && "border-canopy/60 text-canopy",
              )}
            >
              <span>Click to Inspect</span>
            </Button>
          </div>

          <div className="relative flex flex-wrap items-center gap-2">
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <RiStackLine
                className="ms-1 size-4 shrink-0 text-foreground-icon-secondary"
                aria-hidden
              />
              <SegmentedControl
                aria-label="Map layer mode"
                selectedKeys={[baseLayer]}
                onSelectionChange={(keys) => {
                  const next = keys.values().next().value;
                  if (next === "true-color" || next === "ndvi") {
                    onBaseLayerChange(next);
                  }
                }}
              >
                <SegmentedControlItem id="true-color">
                  Satellite
                </SegmentedControlItem>
                <SegmentedControlItem id="ndvi">
                  Dark Map
                </SegmentedControlItem>
              </SegmentedControl>
            </div>

            <Button
              variant="secondary"
              size="small"
              aria-pressed={showAlertPolygons}
              onClick={onToggleAlertPolygons}
              className={cx(
                "gap-1.5",
                showAlertPolygons && "border-mineral-border-strong",
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "inline-block size-2 rounded-full",
                  showAlertPolygons ? "bg-alert-warning" : "bg-text-tertiary",
                )}
              />
              <span>Alert Polygons</span>
            </Button>

            <div className="flex items-center gap-1.5">
              <RiCalendarLine
                className="ms-1 size-4 shrink-0 text-foreground-icon-secondary"
                aria-hidden
              />
              <SegmentedControl
                aria-label="Comparison timeframe"
                selectedKeys={[timeframe]}
                onSelectionChange={(keys) => {
                  const next = keys.values().next().value;
                  if (next === "2024" || next === "2026") {
                    onTimeframeChange(next);
                  }
                }}
              >
                <SegmentedControlItem id="2024">2024</SegmentedControlItem>
                <SegmentedControlItem id="2026">2026</SegmentedControlItem>
              </SegmentedControl>
            </div>
          </div>
        </div>
      </div>

      {/* Compact legend at bottom-left (leaves room for bottom-right zoom controls) */}
      <div
        className="pointer-events-none absolute bottom-3 start-3 z-[1000] max-w-[calc(100%-4.5rem)]"
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="bhoomi-map-overlay pointer-events-auto rounded-xl px-3 py-1.5 shadow-dropdown">
          <div className="relative flex flex-wrap items-center gap-3 text-caption-1-medium text-text-secondary">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-canopy" aria-hidden />
              Healthy Canopy
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2 rounded-full bg-alert-warning"
                aria-hidden
              />
              Elevated Alert
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2 rounded-full bg-alert-critical"
                aria-hidden
              />
              Deforestation Alert
            </span>
            <span className="text-text-tertiary">
              · {clickToInspect ? "Click anywhere (~8×8 km AOI)" : "2024 vs. 2026"}
            </span>
          </div>
        </div>
      </div>

      <div dir="ltr" className="size-full">
        <MapContainer
          center={[MAP_INITIAL_CENTER[0], MAP_INITIAL_CENTER[1]]}
          zoom={MAP_INITIAL_ZOOM}
          zoomControl={false}
          preferCanvas={true}
          scrollWheelZoom
          className={cx(
            "size-full",
            clickToInspect && "[&_.leaflet-grab]:cursor-crosshair",
          )}
        >
          <MapEventsController
            mapRef={mapRef}
            clickToInspect={clickToInspect}
            onInspectCoordinates={onInspectCoordinates}
          />
          <TileLayer
            key={`base-${baseLayer}`}
            url={isSatellite ? ESRI_SATELLITE_URL : ESRI_DARK_BASE_URL}
            attribution={
              isSatellite ? ESRI_SATELLITE_ATTRIBUTION : ESRI_DARK_ATTRIBUTION
            }
            updateWhenIdle={true}
            updateWhenZooming={false}
            keepBuffer={4}
            detectRetina={false}
          />
          <TileLayer
            key={`labels-${baseLayer}`}
            url={
              isSatellite ? ESRI_SATELLITE_LABELS_URL : ESRI_DARK_LABELS_URL
            }
            opacity={isSatellite ? 0.78 : 0.85}
            updateWhenIdle={true}
            updateWhenZooming={false}
            keepBuffer={4}
            detectRetina={false}
          />
          <ZoomControl position="bottomright" />
          <GeoJSON
            key={geoJsonKey}
            data={visibleCollection}
            style={styleFeature}
            onEachFeature={handleEachFeature}
          />
          {customBounds ? (
            <Rectangle bounds={customBounds} pathOptions={CUSTOM_BOX_STYLE}>
              <LeafletTooltip direction="top">
                On-demand AOI (~8 km × 8 km)
              </LeafletTooltip>
            </Rectangle>
          ) : null}
          {selectedSector && !customTarget ? (
            <Marker
              position={[
                selectedSector.properties.center[0],
                selectedSector.properties.center[1],
              ]}
            >
              <LeafletTooltip direction="top" offset={[0, -28]}>
                {selectedSector.properties.name}
              </LeafletTooltip>
            </Marker>
          ) : null}
        </MapContainer>
      </div>
    </div>
  );
});
