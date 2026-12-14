import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type TouchEvent,
} from "react";
import { RiArrowUpSLine } from "@remixicon/react";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { OverviewHeader } from "@/components/dashboard/OverviewHeader";
import { Navbar, type BhoomiNavSection } from "@/components/layout/Navbar";
import { RegionInspector } from "@/components/map/RegionInspector";
import {
  FOREST_SECTORS,
  type ForestSectorFeature,
  type MapBaseLayer,
  type MapTimeframe,
} from "@/components/map/sectors";
import { ErrorBoundary } from "@/components/ui";
import { useOverviewMetrics } from "@/hooks/useOverviewMetrics";
import {
  analyzeRegion,
  buildFallbackRegionDetail,
  fetchAlertsGeoJson,
  fetchRegionById,
  type SentinelImageryMetadata,
} from "@/services/bhoomiApi";
import { cx } from "@/utils/cx";

const LazyDeforestationMap = lazy(() =>
  import("@/components/map/DeforestationMap").then((module) => ({
    default: module.DeforestationMap,
  })),
);

const LazyAfforestationHub = lazy(() =>
  import("@/components/education/AfforestationHub").then((module) => ({
    default: module.AfforestationHub,
  })),
);

const INSPECTOR_REVEAL_DELAY_MS = 420;
const INITIAL_SECTOR_ID = FOREST_SECTORS[1].properties.id;
const INITIAL_DETAIL = buildFallbackRegionDetail(INITIAL_SECTOR_ID, "2026");

function MapFallbackSkeleton() {
  return (
    <div className="-mx-4 h-[60vh] min-h-[380px] w-[calc(100%+2rem)] border-y border-border-button-default bg-background-primary-default p-4 shadow-card sm:mx-0 sm:w-full sm:rounded-3xl sm:border lg:h-full lg:min-h-[760px]">
      <Skeleton shape="rect" className="size-full rounded-2xl" />
    </div>
  );
}

function AfforestationHubFallbackSkeleton() {
  return (
    <section
      aria-label="Loading prevention and afforestation hub"
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2">
        <Skeleton shape="text" className="h-4 w-52" />
        <Skeleton shape="text" className="h-8 w-80" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton shape="rect" className="h-[220px] w-full rounded-3xl" />
        <Skeleton shape="rect" className="h-[220px] w-full rounded-3xl" />
        <Skeleton shape="rect" className="h-[220px] w-full rounded-3xl" />
      </div>
      <Skeleton shape="rect" className="h-[280px] w-full rounded-3xl" />
    </section>
  );
}

export function Dashboard() {
  const [activeSection, setActiveSection] =
    useState<BhoomiNavSection>("live-monitor");
  const metrics = useOverviewMetrics(900);

  const [sectors, setSectors] =
    useState<readonly ForestSectorFeature[]>(FOREST_SECTORS);
  const [selectedSectorId, setSelectedSectorId] =
    useState<string>(INITIAL_SECTOR_ID);
  const [inspectedSector, setInspectedSector] =
    useState<ForestSectorFeature | null>(INITIAL_DETAIL.sector);
  const [inspectedImagery, setInspectedImagery] = useState<
    SentinelImageryMetadata | undefined
  >(INITIAL_DETAIL.imagery);
  const [customTarget, setCustomTarget] = useState<
    readonly [number, number] | null
  >(null);
  const [statusNote, setStatusNote] = useState<string | undefined>(undefined);

  const [timeframe, setTimeframe] = useState<MapTimeframe>("2026");
  const [baseLayer, setBaseLayer] = useState<MapBaseLayer>("true-color");
  const [showAlertPolygons, setShowAlertPolygons] = useState<boolean>(true);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [loadingLabel, setLoadingLabel] = useState<string | undefined>(
    undefined,
  );
  const [alertsSource, setAlertsSource] = useState<"api" | "fallback">(
    "fallback",
  );
  const [isMobileInspectorOpen, setIsMobileInspectorOpen] =
    useState<boolean>(false);

  const dragStartYRef = useRef<number | null>(null);
  const inspectorAbortRef = useRef<AbortController | null>(null);
  const selectedSectorIdRef = useRef<string>(selectedSectorId);
  selectedSectorIdRef.current = selectedSectorId;

  const loadRegionDetails = useCallback(
    (
      sectorId: string,
      minDelayMs: number,
      targetTimeframe: MapTimeframe,
    ) => {
      inspectorAbortRef.current?.abort();
      const controller = new AbortController();
      inspectorAbortRef.current = controller;

      setLoadingLabel(undefined);
      setIsInspecting(true);

      const delayPromise = new Promise<void>((resolve) => {
        const timerId = window.setTimeout(resolve, minDelayMs);
        controller.signal.addEventListener(
          "abort",
          () => {
            window.clearTimeout(timerId);
            resolve();
          },
          { once: true },
        );
      });

      void (async () => {
        try {
          const [result] = await Promise.all([
            fetchRegionById(sectorId, {
              timeframe: targetTimeframe,
              signal: controller.signal,
            }),
            delayPromise,
          ]);
          if (controller.signal.aborted) return;

          setInspectedSector(result.data.sector);
          setInspectedImagery(result.data.imagery);
          setStatusNote(result.data.statusNote);
          setIsInspecting(false);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          if (!controller.signal.aborted) {
            setIsInspecting(false);
          }
        }
      })();
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      try {
        const result = await fetchAlertsGeoJson({
          timeframe,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setSectors(result.data.features);
          setAlertsSource(result.source);
          if (result.source === "api" && result.data.features.length > 0) {
            const exists = result.data.features.some(
              (feature) =>
                feature.properties.id === selectedSectorIdRef.current,
            );
            const targetId = exists
              ? selectedSectorIdRef.current
              : (
                  result.data.features.find(
                    (feature) => feature.properties.id === "SEC-AMZ-RON",
                  ) ?? result.data.features[0]
                ).properties.id;
            if (!exists) {
              setSelectedSectorId(targetId);
            }
            loadRegionDetails(targetId, 0, timeframe);
          }
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [loadRegionDetails, timeframe]);

  useEffect(() => {
    if (metrics.backendStatus !== "online" || alertsSource !== "fallback") {
      return;
    }

    const controller = new AbortController();
    void (async () => {
      try {
        const result = await fetchAlertsGeoJson({
          timeframe,
          signal: controller.signal,
        });
        if (controller.signal.aborted || result.source !== "api") return;

        setSectors(result.data.features);
        setAlertsSource("api");
        if (result.data.features.length > 0) {
          const exists = result.data.features.some(
            (feature) => feature.properties.id === selectedSectorIdRef.current,
          );
          const targetId = exists
            ? selectedSectorIdRef.current
            : (
                result.data.features.find(
                  (feature) => feature.properties.id === "SEC-AMZ-RON",
                ) ?? result.data.features[0]
              ).properties.id;
          if (!exists) {
            setSelectedSectorId(targetId);
          }
          loadRegionDetails(targetId, 0, timeframe);
        }
      } catch {
        // Ignore transient errors on background revalidation
      }
    })();

    return () => {
      controller.abort();
    };
  }, [alertsSource, loadRegionDetails, metrics.backendStatus, timeframe]);

  useEffect(() => {
    let rafId: number | null = null;

    const syncActiveSection = () => {
      rafId = null;
      const doc = document.documentElement;
      const atBottom =
        window.scrollY > 40 &&
        window.scrollY + window.innerHeight >= doc.scrollHeight - 24;
      const anchorY = 180;

      const prevEl = document.getElementById("prevention-afforestation");
      const openEl = document.getElementById("open-data");

      let nextSection: BhoomiNavSection = "live-monitor";
      if (atBottom && openEl) {
        nextSection = "open-data";
      } else {
        if (prevEl && prevEl.getBoundingClientRect().top <= anchorY) {
          nextSection = "prevention-afforestation";
        }
        if (openEl && openEl.getBoundingClientRect().top <= anchorY) {
          nextSection = "open-data";
        }
      }

      setActiveSection((prev) => (prev === nextSection ? prev : nextSection));
    };

    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncActiveSection);
    };

    syncActiveSection();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      inspectorAbortRef.current?.abort();
    };
  }, []);

  const handleSelectSection = useCallback((section: BhoomiNavSection) => {
    setActiveSection(section);
    document
      .getElementById(section)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const handleSelectSector = useCallback(
    (sectorId: string) => {
      setCustomTarget(null);
      setSelectedSectorId(sectorId);
      setIsMobileInspectorOpen(true);
      loadRegionDetails(sectorId, INSPECTOR_REVEAL_DELAY_MS, timeframe);
    },
    [loadRegionDetails, timeframe],
  );

  const handleInspectCoordinates = useCallback(
    (lat: number, lon: number, label?: string) => {
      inspectorAbortRef.current?.abort();
      const controller = new AbortController();
      inspectorAbortRef.current = controller;

      setCustomTarget([lat, lon]);
      setLoadingLabel("Querying Sentinel-2 scenes & running U-Net…");
      setIsInspecting(true);
      setIsMobileInspectorOpen(true);
      setStatusNote(undefined);

      void (async () => {
        try {
          const result = await analyzeRegion(
            { lat, lon, radiusKm: 4.0, label },
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;

          setSelectedSectorId(result.data.sector.properties.id);
          setInspectedSector(result.data.sector);
          setInspectedImagery(result.data.imagery);
          setStatusNote(result.data.statusNote);
          setLoadingLabel(undefined);
          setIsInspecting(false);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          if (!controller.signal.aborted) {
            setLoadingLabel(undefined);
            setIsInspecting(false);
          }
        }
      })();
    },
    [],
  );

  const handleDrawerTouchStart = useCallback(
    (event: TouchEvent<HTMLButtonElement>) => {
      dragStartYRef.current = event.touches[0]?.clientY ?? null;
    },
    [],
  );

  const handleDrawerTouchEnd = useCallback(
    (event: TouchEvent<HTMLButtonElement>) => {
      const startY = dragStartYRef.current;
      dragStartYRef.current = null;
      if (startY === null) return;
      const endY = event.changedTouches[0]?.clientY ?? startY;
      if (endY - startY > 40) {
        setIsMobileInspectorOpen(false);
      }
    },
    [],
  );

  const handleTimeframeChange = useCallback(
    (nextTimeframe: MapTimeframe) => {
      setTimeframe(nextTimeframe);
      loadRegionDetails(
        selectedSectorId,
        INSPECTOR_REVEAL_DELAY_MS,
        nextTimeframe,
      );
    },
    [loadRegionDetails, selectedSectorId],
  );

  const handleReplayReveal = useCallback(() => {
    metrics.replay();
    loadRegionDetails(selectedSectorId, 900, timeframe);
  }, [loadRegionDetails, metrics, selectedSectorId, timeframe]);

  const handleToggleAlertPolygons = useCallback(() => {
    setShowAlertPolygons((prev) => !prev);
  }, []);

  const activeSector = useMemo(
    () =>
      inspectedSector?.properties.id === selectedSectorId
        ? inspectedSector
        : (sectors.find(
            (feature) => feature.properties.id === selectedSectorId,
          ) ?? null),
    [inspectedSector, sectors, selectedSectorId],
  );

  return (
    <div className="min-h-screen bg-background-full text-text-primary">
      <Navbar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        onReplayReveal={handleReplayReveal}
        isReplaying={metrics.isLoading}
        backendStatus={metrics.backendStatus}
      />

      <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 pt-8 pb-16 sm:px-6">
        <ErrorBoundary
          title="Overview Telemetry Unavailable"
          description="Could not render global and regional forest cover KPIs. Retry to reload overview metrics."
          onReset={metrics.replay}
        >
          <OverviewHeader metrics={metrics} />
        </ErrorBoundary>

        <section
          aria-label="Interactive spatial monitoring workspace"
          className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.22fr)_minmax(460px,1fr)]"
        >
          <div className="min-w-0">
            <ErrorBoundary
              title="Spatial Map Unavailable"
              description="The Leaflet satellite workspace failed to initialize. Retry to remount the map layer."
              resetKeys={[timeframe, baseLayer, showAlertPolygons]}
            >
              <Suspense fallback={<MapFallbackSkeleton />}>
                <LazyDeforestationMap
                  sectors={sectors}
                  selectedSectorId={selectedSectorId}
                  onSelectSector={handleSelectSector}
                  onInspectCoordinates={handleInspectCoordinates}
                  customTarget={customTarget}
                  timeframe={timeframe}
                  onTimeframeChange={handleTimeframeChange}
                  baseLayer={baseLayer}
                  onBaseLayerChange={setBaseLayer}
                  showAlertPolygons={showAlertPolygons}
                  onToggleAlertPolygons={handleToggleAlertPolygons}
                />
              </Suspense>
            </ErrorBoundary>
          </div>

          {isMobileInspectorOpen ? (
            <div
              aria-hidden="true"
              onClick={() => setIsMobileInspectorOpen(false)}
              className="fixed inset-0 z-30 bg-black/55 lg:hidden"
            />
          ) : null}

          <div
            className={cx(
              "min-w-0",
              isMobileInspectorOpen
                ? "fixed inset-x-0 bottom-0 z-40 flex max-h-[82vh] flex-col rounded-t-3xl border-t border-mineral-border bg-background-primary-default shadow-card transition-transform duration-300 ease-out lg:static lg:z-auto lg:block lg:max-h-none lg:rounded-none lg:border-0 lg:bg-transparent lg:shadow-none"
                : "hidden lg:block",
            )}
          >
            <button
              type="button"
              onClick={() => setIsMobileInspectorOpen(false)}
              onTouchStart={handleDrawerTouchStart}
              onTouchEnd={handleDrawerTouchEnd}
              aria-label="Collapse inspector drawer"
              className="flex w-full shrink-0 items-center justify-center py-2.5 lg:hidden"
            >
              <span className="h-1.5 w-12 rounded-full bg-border-button-hover" />
            </button>

            <div className="overflow-y-auto overscroll-contain px-2 pb-4 lg:overflow-visible lg:p-0">
              <ErrorBoundary
                title="Region Inspector Unavailable"
                description="Unable to render sector details. Retry or select another polygon on the map."
                resetKeys={[selectedSectorId, timeframe]}
                onReset={() =>
                  loadRegionDetails(
                    selectedSectorId,
                    INSPECTOR_REVEAL_DELAY_MS,
                    timeframe,
                  )
                }
              >
                <RegionInspector
                  sector={activeSector}
                  imagery={inspectedImagery}
                  statusNote={statusNote}
                  loadingLabel={loadingLabel}
                  onCloseMobile={() => setIsMobileInspectorOpen(false)}
                  timeframe={timeframe}
                  isLoading={isInspecting}
                />
              </ErrorBoundary>
            </div>
          </div>

          {!isMobileInspectorOpen ? (
            <button
              type="button"
              onClick={() => setIsMobileInspectorOpen(true)}
              className="bhoomi-glass-lite fixed inset-x-3 bottom-3 z-30 flex items-center justify-between gap-3 rounded-2xl border border-mineral-border px-4 py-2.5 text-start shadow-card lg:hidden"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-body-2-medium text-text-primary">
                  {activeSector?.properties.name ?? "Region Inspector"}
                </span>
                <span className="text-caption-1-regular text-text-tertiary">
                  Tap to inspect Sentinel-2 comparison &amp; U-Net mask
                </span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-canopy/35 bg-canopy-subtle px-2.5 py-1 text-caption-1-semibold text-canopy">
                <span>Inspect</span>
                <RiArrowUpSLine className="size-4" aria-hidden />
              </span>
            </button>
          ) : null}
        </section>

        <ErrorBoundary
          title="Afforestation Hub Unavailable"
          description="Could not render prevention blueprints and the reforestation impact estimator."
        >
          <Suspense fallback={<AfforestationHubFallbackSkeleton />}>
            <LazyAfforestationHub isLoading={metrics.isLoading} />
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}

export default Dashboard;
