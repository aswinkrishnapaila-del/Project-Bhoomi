import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { OverviewHeader } from "@/components/dashboard/OverviewHeader";
import { AfforestationHub } from "@/components/education/AfforestationHub";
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
  buildFallbackRegionDetail,
  fetchAlertsGeoJson,
  fetchRegionById,
  type SentinelImageryMetadata,
} from "@/services/bhoomiApi";

const LazyDeforestationMap = lazy(() =>
  import("@/components/map/DeforestationMap").then((module) => ({
    default: module.DeforestationMap,
  })),
);

const INSPECTOR_REVEAL_DELAY_MS = 420;
const INITIAL_SECTOR_ID = FOREST_SECTORS[1].properties.id;
const INITIAL_DETAIL = buildFallbackRegionDetail(INITIAL_SECTOR_ID, "2026");

function MapFallbackSkeleton() {
  return (
    <div className="h-[440px] w-full rounded-3xl border border-border-button-default bg-background-primary-default p-4 shadow-card lg:h-full lg:min-h-[720px]">
      <Skeleton shape="rect" className="size-full rounded-2xl" />
    </div>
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

  const [timeframe, setTimeframe] = useState<MapTimeframe>("2026");
  const [baseLayer, setBaseLayer] = useState<MapBaseLayer>("true-color");
  const [showAlertPolygons, setShowAlertPolygons] = useState<boolean>(true);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);

  const inspectorAbortRef = useRef<AbortController | null>(null);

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
  }, [timeframe]);

  const loadRegionDetails = useCallback(
    (
      sectorId: string,
      minDelayMs: number,
      targetTimeframe: MapTimeframe,
    ) => {
      inspectorAbortRef.current?.abort();
      const controller = new AbortController();
      inspectorAbortRef.current = controller;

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
      setSelectedSectorId(sectorId);
      loadRegionDetails(sectorId, INSPECTOR_REVEAL_DELAY_MS, timeframe);
    },
    [loadRegionDetails, timeframe],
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
      />

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 pt-8 pb-16 sm:px-6">
        <ErrorBoundary
          title="Overview Telemetry Unavailable"
          description="Could not render global and regional forest cover KPIs. Retry to reload overview metrics."
          onReset={metrics.replay}
        >
          <OverviewHeader metrics={metrics} />
        </ErrorBoundary>

        <section
          aria-label="Interactive spatial monitoring workspace"
          className="grid grid-cols-1 gap-5 lg:grid-cols-12"
        >
          <div className="lg:col-span-8">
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
                  timeframe={timeframe}
                  onTimeframeChange={handleTimeframeChange}
                  baseLayer={baseLayer}
                  onBaseLayerChange={setBaseLayer}
                  showAlertPolygons={showAlertPolygons}
                  onToggleAlertPolygons={() =>
                    setShowAlertPolygons((prev) => !prev)
                  }
                />
              </Suspense>
            </ErrorBoundary>
          </div>

          <div className="lg:col-span-4">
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
                timeframe={timeframe}
                isLoading={isInspecting}
              />
            </ErrorBoundary>
          </div>
        </section>

        <ErrorBoundary
          title="Afforestation Hub Unavailable"
          description="Could not render prevention blueprints and the reforestation impact estimator."
        >
          <AfforestationHub isLoading={metrics.isLoading} />
        </ErrorBoundary>
      </main>
    </div>
  );
}

export default Dashboard;
