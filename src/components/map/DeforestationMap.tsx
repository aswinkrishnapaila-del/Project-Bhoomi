import { useMemo } from "react";
import type { Feature, FeatureCollection, Geometry, Polygon } from "geojson";
import type { Layer, PathOptions } from "leaflet";
import {
  GeoJSON,
  MapContainer,
  Marker,
  TileLayer,
  Tooltip as LeafletTooltip,
  ZoomControl,
} from "react-leaflet";
import { Glass, type GlassOptics } from "@samasante/liquid-glass";
import { RiCalendarLine, RiStackLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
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

const MAP_CONTROLS_OPTICS: Partial<GlassOptics> = {
  strength: 0.04,
  depth: 0.4,
  curvature: 0.25,
  dispersion: 0.2,
  frost: 3,
  brightness: -0.08,
  sheen: 0.24,
  glow: 0.08,
  specular: 0.75,
};

const SATELLITE_TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SATELLITE_ATTRIBUTION =
  "Imagery &copy; Esri, Maxar, Earthstar Geographics";

export interface DeforestationMapProps {
  sectors: readonly ForestSectorFeature[];
  selectedSectorId: string | null;
  onSelectSector: (sectorId: string) => void;
  timeframe: MapTimeframe;
  onTimeframeChange: (timeframe: MapTimeframe) => void;
  baseLayer: MapBaseLayer;
  onBaseLayerChange: (layer: MapBaseLayer) => void;
  showAlertPolygons: boolean;
  onToggleAlertPolygons: () => void;
  className?: string;
}

export function DeforestationMap({
  sectors,
  selectedSectorId,
  onSelectSector,
  timeframe,
  onTimeframeChange,
  baseLayer,
  onBaseLayerChange,
  showAlertPolygons,
  onToggleAlertPolygons,
  className,
}: DeforestationMapProps) {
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

  const selectedSector = useMemo(
    () =>
      sectors.find((feature) => feature.properties.id === selectedSectorId) ??
      null,
    [sectors, selectedSectorId],
  );

  const styleFeature = (
    feature?: Feature<Geometry, ForestSectorProperties>,
  ): PathOptions => {
    if (!feature?.properties) return {};
    const snapshot = feature.properties.byTimeframe[timeframe];
    const strokeHex = STATUS_HEX[snapshot.status];
    const isSelected = feature.properties.id === selectedSectorId;
    const baseOpacity = baseLayer === "ndvi" ? 0.42 : 0.24;

    return {
      color: isSelected ? "#f2f6f4" : strokeHex,
      weight: isSelected ? 2.5 : 1.75,
      opacity: isSelected ? 0.95 : 0.85,
      fillColor: strokeHex,
      fillOpacity: isSelected ? baseOpacity + 0.16 : baseOpacity,
      dashArray: snapshot.status === "critical" && !isSelected ? "6 4" : undefined,
    };
  };

  const handleEachFeature = (
    feature: Feature<Geometry, ForestSectorProperties>,
    layer: Layer,
  ) => {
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
      click: () => onSelectSector(id),
    });
  };

  return (
    <div
      className={cx(
        "relative h-[440px] w-full overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default shadow-card lg:h-full lg:min-h-[720px]",
        className,
      )}
    >
      {/* Floating top-left @samasante/liquid-glass control bar */}
      <div
        className="pointer-events-none absolute top-3 start-3 z-[1000] max-w-[calc(100%-1.5rem)]"
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <Glass
          optics={MAP_CONTROLS_OPTICS}
          style={{ display: "block" }}
          className="pointer-events-auto rounded-2xl border border-mineral-border bg-glass-surface p-2 shadow-sidebar"
        >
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
                  True Color
                </SegmentedControlItem>
                <SegmentedControlItem id="ndvi">
                  NDVI Vegetation Health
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
        </Glass>
      </div>

      {/* Compact legend at bottom-left (leaves room for bottom-right zoom controls) */}
      <div
        className="pointer-events-none absolute bottom-3 start-3 z-[1000] max-w-[calc(100%-4.5rem)]"
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <Glass
          optics={MAP_CONTROLS_OPTICS}
          style={{ display: "block" }}
          className="pointer-events-auto rounded-xl border border-mineral-border bg-glass-surface px-3 py-1.5 shadow-dropdown"
        >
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
            <span className="text-text-tertiary">· 2024 vs. 2026</span>
          </div>
        </Glass>
      </div>

      <div dir="ltr" className="size-full">
        <MapContainer
          center={[MAP_INITIAL_CENTER[0], MAP_INITIAL_CENTER[1]]}
          zoom={MAP_INITIAL_ZOOM}
          zoomControl={false}
          scrollWheelZoom
          className="size-full"
        >
          <TileLayer
            key={baseLayer}
            url={SATELLITE_TILE_URL}
            attribution={SATELLITE_ATTRIBUTION}
            className={
              baseLayer === "ndvi"
                ? "bhoomi-tiles-ndvi"
                : "bhoomi-tiles-true-color"
            }
          />
          <ZoomControl position="bottomright" />
          <GeoJSON
            key={`${timeframe}-${baseLayer}-${String(showAlertPolygons)}-${selectedSectorId ?? "none"}`}
            data={visibleCollection}
            style={styleFeature}
            onEachFeature={handleEachFeature}
          />
          {selectedSector ? (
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
}
