import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Glass, type GlassOptics } from "@samasante/liquid-glass";
import {
  RiBarChartBoxLine,
  RiCommunityLine,
  RiCompass3Line,
  RiGovernmentLine,
  RiLeafLine,
  RiPlantLine,
  RiRadarLine,
  RiSeedlingLine,
  RiShieldLine,
  RiTreeLine,
  RiWaterPercentLine,
} from "@remixicon/react";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Divider } from "@/components/base/divider/divider";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { Slider } from "@/components/base/slider/slider";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { SkeletonReveal } from "@/components/ui";
import { cx } from "@/utils/cx";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export type HubPillarId = "prevention" | "reforestation" | "community";

interface PillarCardItem {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly tag: string;
  readonly tagColor: ChipColor;
  readonly metricLabel: string;
  readonly icon: IconComponent;
}

interface HubPillar {
  readonly id: HubPillarId;
  readonly label: string;
  readonly subtitle: string;
  readonly icon: IconComponent;
  readonly cards: readonly [PillarCardItem, PillarCardItem, PillarCardItem];
}

const HUB_PILLARS: readonly HubPillar[] = [
  {
    id: "prevention",
    label: "Prevention Strategies",
    subtitle:
      "Proactive detection, ecological perimeter buffers, and forest-friendly livelihoods that halt clearing before canopy loss spreads.",
    icon: RiShieldLine,
    cards: [
      {
        id: "early-warning-monitoring",
        title: "Early-Warning Satellite Monitoring",
        summary:
          "Automated Sentinel-1 radar and Sentinel-2 optical sweeps detect canopy thinning and new feeder tracks within 48 hours, even under persistent cloud cover.",
        tag: "48h Alert Cadence",
        tagColor: "lime",
        metricLabel: "SAR + multispectral fusion",
        icon: RiRadarLine,
      },
      {
        id: "buffer-zone-protection",
        title: "Buffer-Zone Protection",
        summary:
          "Maintaining 300–500 m multi-use transition corridors around old-growth reserves absorbs edge drying, limits wildfire penetration, and deters encroachment.",
        tag: "Core Perimeter",
        tagColor: "yellow",
        metricLabel: "300–500 m protective belt",
        icon: RiShieldLine,
      },
      {
        id: "sustainable-agroforestry",
        title: "Sustainable Agroforestry Practices",
        summary:
          "Pairing shade-grown cacao, coffee, and nitrogen-fixing nurse trees gives frontier smallholders resilient income without clearing intact primary forest.",
        tag: "Livelihood Parity",
        tagColor: "lime",
        metricLabel: "Multi-strata crop canopy",
        icon: RiPlantLine,
      },
    ],
  },
  {
    id: "reforestation",
    label: "Reforestation Blueprints",
    subtitle:
      "Science-backed restoration protocols engineered for native biodiversity, watershed retention, and long-term seedling survival.",
    icon: RiSeedlingLine,
    cards: [
      {
        id: "native-species-selection",
        title: "Native Species Selection",
        summary:
          "Blending fast-growing pioneer cover with slow-growing climax hardwoods and fruiting understory trees restores natural succession rather than monoculture stands.",
        tag: "Mixed Guilds",
        tagColor: "lime",
        metricLabel: "18+ endemic species / plot",
        icon: RiTreeLine,
      },
      {
        id: "soil-preparation",
        title: "Soil Preparation & Moisture Retention",
        summary:
          "De-compacting legacy pasture soils with contour swales, organic mulch, and native mycorrhizal inoculation rebuilds root oxygenation prior to wet-season planting.",
        tag: "Hydrology First",
        tagColor: "cyan",
        metricLabel: "Contour infiltration prep",
        icon: RiWaterPercentLine,
      },
      {
        id: "survival-tracking",
        title: "Post-Planting Survival Tracking",
        summary:
          "Auditing tagged restoration plots at 6, 12, and 36 months pairs field stem counts with seasonal NDVI vigor curves to verify real canopy establishment.",
        tag: ">= 82% Target",
        tagColor: "lime",
        metricLabel: "36-month verification loop",
        icon: RiBarChartBoxLine,
      },
    ],
  },
  {
    id: "community",
    label: "Community & Policy Action",
    subtitle:
      "Open verification workflows connecting local forest stewards, open-source contributors, and public accountability channels.",
    icon: RiCommunityLine,
    cards: [
      {
        id: "community-verification",
        title: "Local Ground-Truth Verification",
        summary:
          "Community stewards and ranger teams use offline coordinate kits to safely validate flagged polygons and document restoration milestones in the field.",
        tag: "Steward Led",
        tagColor: "lime",
        metricLabel: "Offline GPS field sync",
        icon: RiCommunityLine,
      },
      {
        id: "open-source-triage",
        title: "Open-Source Contributor Triage",
        summary:
          "Contributors cross-check seasonal phenology against real clearing events, refine open training labels, and keep public alert feeds transparent.",
        tag: "Open GeoJSON",
        tagColor: "blue",
        metricLabel: "Peer-reviewed labels",
        icon: RiCompass3Line,
      },
      {
        id: "policy-reporting",
        title: "Actionable Clearing Advisories",
        summary:
          "Timestamped before-and-after satellite packets and parcel boundaries support municipal enforcement, watershed boards, and deforestation-free supply audits.",
        tag: "Verified Dossiers",
        tagColor: "orange",
        metricLabel: "Audit-ready evidence",
        icon: RiGovernmentLine,
      },
    ],
  },
];

const ESTIMATOR_GLASS_OPTICS: Partial<GlassOptics> = {
  strength: 0.04,
  depth: 0.45,
  curvature: 0.3,
  dispersion: 0.25,
  frost: 2.5,
  brightness: -0.06,
  sheen: 0.24,
  glow: 0.08,
  specular: 0.75,
};

interface ImpactProjection {
  readonly totalTrees: number;
  readonly annualCo2Tonnes: number;
  readonly tenYearCo2Tonnes: number;
  readonly canopyClosureYears: number;
  readonly biodiversityRecoveryYears: number;
  readonly resilienceTier: string;
}

function estimateReforestationImpact(
  targetHectares: number,
  treeDensityPerHa: number,
): ImpactProjection {
  const densityRatio = (treeDensityPerHa - 400) / 1600;
  const annualRatePerHa = 6.4 + densityRatio * 5.2;
  const totalTrees = targetHectares * treeDensityPerHa;
  const annualCo2Tonnes = Math.round(targetHectares * annualRatePerHa);
  const tenYearCo2Tonnes = Math.round(annualCo2Tonnes * 8.4);
  const canopyClosureYears =
    Math.round((7.8 - densityRatio * 2.4) * 10) / 10;
  const biodiversityRecoveryYears = Math.round(canopyClosureYears * 2.1);
  const resilienceTier =
    treeDensityPerHa >= 1400
      ? "High-Density Multi-Strata"
      : treeDensityPerHa >= 900
        ? "Balanced Native Mosaic"
        : "Open Enrichment Corridor";

  return {
    totalTrees,
    annualCo2Tonnes,
    tenYearCo2Tonnes,
    canopyClosureYears,
    biodiversityRecoveryYears,
    resilienceTier,
  };
}

function PillarCardSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      <div className="flex h-8 items-center justify-between gap-2">
        <Skeleton shape="rect" className="size-8 rounded-lg" />
        <Skeleton shape="rect" className="h-6 w-24 rounded-md" />
      </div>
      <Skeleton shape="text" className="h-6 w-4/5" />
      <div className="flex flex-col gap-1.5">
        <Skeleton shape="text" className="h-4 w-full" />
        <Skeleton shape="text" className="h-4 w-full" />
        <Skeleton shape="text" className="h-4 w-3/4" />
      </div>
      <Skeleton shape="text" className="mt-1 h-4 w-1/2" />
    </div>
  );
}

function EstimatorReadoutSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      <div className="flex h-6 items-center justify-between gap-2">
        <Skeleton shape="text" className="h-4 w-36" />
        <Skeleton shape="rect" className="h-6 w-28 rounded-md" />
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Skeleton shape="rect" className="h-[82px] w-full" />
        <Skeleton shape="rect" className="h-[82px] w-full" />
        <Skeleton shape="rect" className="h-[82px] w-full" />
        <Skeleton shape="rect" className="h-[82px] w-full" />
      </div>
    </div>
  );
}

export interface AfforestationHubProps {
  /** Syncs card reveals with the global dashboard loading/replay cycle. */
  isLoading?: boolean;
  className?: string;
}

export function AfforestationHub({
  isLoading = false,
  className,
}: AfforestationHubProps) {
  const [selectedPillar, setSelectedPillar] =
    useState<HubPillarId>("prevention");
  const [isTabTransitioning, setIsTabTransitioning] = useState<boolean>(false);
  const tabTimerRef = useRef<number | null>(null);

  const [targetHectares, setTargetHectares] = useState<number>(450);
  const [treeDensity, setTreeDensity] = useState<number>(1150);

  useEffect(() => {
    return () => {
      if (tabTimerRef.current !== null) {
        window.clearTimeout(tabTimerRef.current);
      }
    };
  }, []);

  const handleTabChange = useCallback((key: string | number) => {
    if (
      key !== "prevention" &&
      key !== "reforestation" &&
      key !== "community"
    ) {
      return;
    }

    setSelectedPillar(key);

    if (tabTimerRef.current !== null) {
      window.clearTimeout(tabTimerRef.current);
    }

    setIsTabTransitioning(true);
    tabTimerRef.current = window.setTimeout(() => {
      setIsTabTransitioning(false);
      tabTimerRef.current = null;
    }, 220);
  }, []);

  const projection = useMemo(
    () => estimateReforestationImpact(targetHectares, treeDensity),
    [targetHectares, treeDensity],
  );

  const activePillar =
    HUB_PILLARS.find((pillar) => pillar.id === selectedPillar) ??
    HUB_PILLARS[0];
  const cardsLoading = isLoading || isTabTransitioning;

  return (
    <section
      id="prevention-afforestation"
      aria-label="Prevention and afforestation education hub"
      className={cx("flex scroll-mt-24 flex-col gap-6", className)}
    >
      <div className="flex flex-col gap-1.5">
        <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-canopy">
          <RiLeafLine className="size-4 shrink-0" aria-hidden />
          <span>Prevention &amp; Positive Afforestation</span>
        </span>
        <div className="flex flex-col justify-between gap-2 md:flex-row md:items-end">
          <h2 className="text-title-1-medium text-text-primary">
            Field Blueprints &amp; Community Action
          </h2>
          <p className="max-w-xl text-body-2-regular text-text-secondary">
            {activePillar.subtitle}
          </p>
        </div>
      </div>

      <Tabs
        selectedKey={selectedPillar}
        onSelectionChange={handleTabChange}
        className="gap-5"
      >
        <div className="w-full overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="min-w-max">
            <TabList aria-label="Afforestation and prevention pillars">
              {HUB_PILLARS.map((pillar) => (
                <Tab
                  key={pillar.id}
                  id={pillar.id}
                  icon={pillar.icon}
                  count={pillar.cards.length}
                  className="data-[selected]:[&>span:first-child]:text-canopy"
                >
                  {pillar.label}
                </Tab>
              ))}
            </TabList>
          </div>
        </div>

        {HUB_PILLARS.map((pillar) => (
          <TabPanel key={pillar.id} id={pillar.id}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {pillar.cards.map((card) => {
                const Icon = card.icon;
                return (
                  <article
                    key={card.id}
                    className="rounded-3xl border border-border-button-default bg-background-primary-default p-5 shadow-card"
                  >
                    <SkeletonReveal
                      isLoading={cardsLoading}
                      skeleton={<PillarCardSkeleton />}
                    >
                      <div className="flex h-full flex-col gap-3">
                        <div className="flex h-8 items-center justify-between gap-2">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-separator-border bg-canopy-subtle text-canopy">
                            <Icon className="size-4 shrink-0" aria-hidden />
                          </span>
                          <Chip variant="caption" color={card.tagColor}>
                            {card.tag}
                          </Chip>
                        </div>

                        <h3 className="text-title-3-semibold text-text-primary">
                          {card.title}
                        </h3>

                        <p className="text-body-2-regular text-text-secondary">
                          {card.summary}
                        </p>

                        <p className="mt-auto pt-1 text-caption-1-medium text-text-tertiary">
                          {card.metricLabel}
                        </p>
                      </div>
                    </SkeletonReveal>
                  </article>
                );
              })}
            </div>
          </TabPanel>
        ))}
      </Tabs>

      {/* Interactive Reforestation Impact Estimator */}
      <article
        id="open-data"
        className="scroll-mt-24 rounded-3xl border border-border-button-default bg-background-primary-default p-5 shadow-card sm:p-6"
      >
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-5 lg:col-span-6">
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-canopy">
                  <RiSeedlingLine className="size-4 shrink-0" aria-hidden />
                  <span>Interactive Planner</span>
                </span>
                <Chip variant="caption" color="soft">
                  Open Restoration Model
                </Chip>
              </div>
              <h3 className="text-title-2-medium text-text-primary">
                Reforestation Impact Estimator
              </h3>
              <p className="text-body-2-regular text-text-secondary">
                Adjust target restoration area and native planting density to
                model multi-year carbon capture and habitat recovery timelines.
              </p>
            </div>

            <Divider />

            <div className="flex flex-col gap-6 pt-2">
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body-2-medium text-text-secondary">
                    Target Restoration Area
                  </span>
                  <span className="text-body-2-medium text-text-primary tabular-nums">
                    {targetHectares.toLocaleString("en-US")} ha
                  </span>
                </div>
                <Slider
                  thumbLabel="Target restoration hectares"
                  minValue={10}
                  maxValue={2500}
                  step={10}
                  value={targetHectares}
                  onChange={setTargetHectares}
                  formatValue={(value) => `${value.toLocaleString("en-US")} ha`}
                  className="pt-10"
                />
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body-2-medium text-text-secondary">
                    Native Tree Density
                  </span>
                  <span className="text-body-2-medium text-text-primary tabular-nums">
                    {treeDensity.toLocaleString("en-US")} trees / ha
                  </span>
                </div>
                <Slider
                  thumbLabel="Native tree planting density per hectare"
                  minValue={400}
                  maxValue={2000}
                  step={50}
                  value={treeDensity}
                  onChange={setTreeDensity}
                  formatValue={(value) =>
                    `${value.toLocaleString("en-US")} / ha`
                  }
                  className="pt-10"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <Glass
              optics={ESTIMATOR_GLASS_OPTICS}
              style={{ display: "block" }}
              className="w-full rounded-3xl border border-mineral-border bg-glass-surface p-2 text-start shadow-card"
            >
              <div className="relative rounded-2xl border border-separator-border bg-background-primary-default p-4 text-text-primary sm:p-5">
                <SkeletonReveal
                  isLoading={isLoading}
                  skeleton={<EstimatorReadoutSkeleton />}
                >
                  <div className="flex flex-col gap-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-body-2-medium text-text-secondary">
                        Projected Ecological Yield
                      </span>
                      <Chip variant="caption" color="lime">
                        {projection.resilienceTier}
                      </Chip>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3.5">
                        <span className="text-caption-1-medium text-text-tertiary">
                          10-Year Carbon Sequestration
                        </span>
                        <span className="text-title-2-medium text-canopy tabular-nums">
                          {projection.tenYearCo2Tonnes.toLocaleString("en-US")}{" "}
                          tCO2e
                        </span>
                        <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                          ~{projection.annualCo2Tonnes.toLocaleString("en-US")}{" "}
                          t / yr at canopy closure
                        </span>
                      </div>

                      <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3.5">
                        <span className="text-caption-1-medium text-text-tertiary">
                          Native Seedlings Planted
                        </span>
                        <span className="text-title-2-medium text-text-primary tabular-nums">
                          {projection.totalTrees.toLocaleString("en-US")}
                        </span>
                        <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                          {targetHectares.toLocaleString("en-US")} ha ×{" "}
                          {treeDensity.toLocaleString("en-US")} / ha
                        </span>
                      </div>

                      <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3.5">
                        <span className="text-caption-1-medium text-text-tertiary">
                          Canopy Closure Timeline
                        </span>
                        <span className="text-title-2-medium text-text-primary tabular-nums">
                          {projection.canopyClosureYears.toFixed(1)} yrs
                        </span>
                        <span className="text-caption-1-regular text-text-tertiary">
                          Understory microclimate stabilization
                        </span>
                      </div>

                      <div className="flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3.5">
                        <span className="text-caption-1-medium text-text-tertiary">
                          Biodiversity Recovery Horizon
                        </span>
                        <span className="text-title-2-medium text-text-primary tabular-nums">
                          {projection.biodiversityRecoveryYears} yrs
                        </span>
                        <span className="text-caption-1-regular text-text-tertiary">
                          Multi-strata guild &amp; pollinator return
                        </span>
                      </div>
                    </div>
                  </div>
                </SkeletonReveal>
              </div>
            </Glass>
          </div>
        </div>
      </article>
    </section>
  );
}
