import type { ComponentType } from "react";
import {
  RiAlertLine,
  RiEarthLine,
  RiRadarLine,
  RiSeedlingLine,
  RiTreeLine,
} from "@remixicon/react";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { BhoomiGlassCard, SkeletonReveal } from "@/components/ui";
import {
  useOverviewMetrics,
  type OverviewKpiId,
  type OverviewKpiMetric,
  type OverviewTone,
  type UseOverviewMetricsResult,
} from "@/hooks/useOverviewMetrics";
import { cx } from "@/utils/cx";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

const KPI_ICONS: Record<OverviewKpiId, IconComponent> = {
  "monitored-canopy-area": RiTreeLine,
  "recent-tree-cover-loss": RiAlertLine,
  "active-alert-zones": RiRadarLine,
  "afforestation-recovery-index": RiSeedlingLine,
};

const TONE_TO_CHIP_COLOR: Record<OverviewTone, ChipColor> = {
  canopy: "lime",
  warning: "yellow",
  critical: "rose",
};

const TONE_ICON_STYLE: Record<OverviewTone, string> = {
  canopy: "bg-canopy-subtle text-canopy",
  warning: "bg-alert-warning-subtle text-alert-warning",
  critical: "bg-alert-critical-subtle text-alert-critical",
};

const KPI_PLACEHOLDER_IDS: readonly OverviewKpiId[] = [
  "monitored-canopy-area",
  "recent-tree-cover-loss",
  "active-alert-zones",
  "afforestation-recovery-index",
];

function HeroSkeleton({ isWaking = false }: { isWaking?: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Skeleton shape="text" className="h-5 w-44" />
        {isWaking ? (
          <Chip variant="caption" color="yellow">
            Waking satellite engine...
          </Chip>
        ) : (
          <Skeleton shape="text" className="h-4 w-52" />
        )}
      </div>
      <div className="flex flex-col gap-1.5" aria-hidden="true">
        <Skeleton shape="text" className="h-[34px] w-80 max-w-full" />
        <Skeleton shape="text" className="h-5 w-full max-w-2xl" />
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" aria-hidden="true">
        {[0, 1, 2].map((slot) => (
          <Skeleton key={slot} shape="rect" className="h-[58px] w-full" />
        ))}
      </div>
    </div>
  );
}

function KpiCardSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      <div className="flex h-8 items-center justify-between gap-2">
        <Skeleton shape="rect" className="size-8 rounded-lg" />
        <Skeleton shape="rect" className="h-6 w-24 rounded-md" />
      </div>
      <div className="flex flex-col gap-1">
        <Skeleton shape="text" className="h-5 w-3/4" />
        <Skeleton shape="text" className="h-11 w-2/3" />
      </div>
      <Skeleton shape="text" className="h-4 w-4/5" />
    </div>
  );
}

function KpiCardContent({ metric }: { metric: OverviewKpiMetric }) {
  const Icon = KPI_ICONS[metric.id];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-8 items-center justify-between gap-2">
        <span
          className={cx(
            "flex size-8 shrink-0 items-center justify-center rounded-lg border border-separator-border",
            TONE_ICON_STYLE[metric.tone],
          )}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
        </span>
        <Chip variant="caption" color={TONE_TO_CHIP_COLOR[metric.tone]}>
          {metric.delta}
        </Chip>
      </div>

      <div className="flex flex-col gap-1">
        <p className="truncate text-body-medium text-text-secondary">
          {metric.label}
        </p>
        <div className="flex items-baseline gap-1.5">
          <span className="text-display-4-medium text-text-primary tabular-nums">
            {metric.value}
          </span>
          <span className="text-body-2-medium text-text-tertiary">
            {metric.unit}
          </span>
        </div>
      </div>

      <p className="truncate text-caption-1-regular text-text-tertiary">
        {metric.context}
      </p>
    </div>
  );
}

export interface OverviewHeaderProps {
  /** Optional shared metrics state; defaults to a local `useOverviewMetrics` call. */
  metrics?: UseOverviewMetricsResult;
  className?: string;
}

export function OverviewHeader({ metrics, className }: OverviewHeaderProps) {
  const localMetrics = useOverviewMetrics(900, !metrics);
  const { data, isLoading, backendStatus } = metrics ?? localMetrics;
  const hero = data?.hero;
  const isWaking = backendStatus === "waking";

  return (
    <section
      id="live-monitor"
      aria-label="Global and regional forest cover summary"
      className={cx("flex scroll-mt-24 flex-col gap-5", className)}
    >
      <BhoomiGlassCard
        isLoading={isLoading || !hero}
        skeleton={<HeroSkeleton isWaking={isWaking} />}
        surfaceClassName="p-5"
      >
        {hero ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-canopy">
                <RiEarthLine className="size-4 shrink-0" aria-hidden />
                <span>{hero.eyebrow}</span>
              </span>
              <span className="text-caption-1-regular text-text-tertiary">
                {hero.syncedLabel}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <h1 className="text-title-1-medium text-text-primary">
                {hero.headline}
              </h1>
              <p className="max-w-3xl text-body-regular text-text-secondary">
                {hero.description}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {hero.biomes.map((biome) => (
                <div
                  key={biome.region}
                  className="flex h-[58px] items-center justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-body-2-medium text-text-primary">
                      {biome.region}
                    </span>
                    <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                      {biome.coverage}
                    </span>
                  </div>
                  <Chip
                    variant="caption"
                    color={TONE_TO_CHIP_COLOR[biome.tone]}
                  >
                    {biome.status}
                  </Chip>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </BhoomiGlassCard>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {(data?.kpis ?? KPI_PLACEHOLDER_IDS).map((entry) => {
          const id = typeof entry === "string" ? entry : entry.id;
          const metric = typeof entry === "string" ? null : entry;

          return (
            <article
              key={id}
              className="rounded-3xl border border-border-button-default bg-background-primary-default p-4 shadow-card"
            >
              <SkeletonReveal
                isLoading={isLoading || metric === null}
                skeleton={<KpiCardSkeleton />}
              >
                {metric ? <KpiCardContent metric={metric} /> : null}
              </SkeletonReveal>
            </article>
          );
        })}
      </div>
    </section>
  );
}
