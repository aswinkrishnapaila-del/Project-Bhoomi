export type OverviewTone = "canopy" | "warning" | "critical";

export type OverviewKpiId =
  | "monitored-canopy-area"
  | "recent-tree-cover-loss"
  | "active-alert-zones"
  | "afforestation-recovery-index";

export interface OverviewKpiMetric {
  readonly id: OverviewKpiId;
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly delta: string;
  readonly context: string;
  readonly tone: OverviewTone;
}

export interface BiomeStatusSummary {
  readonly region: string;
  readonly coverage: string;
  readonly status: string;
  readonly tone: OverviewTone;
}

export interface OverviewHeroSummary {
  readonly eyebrow: string;
  readonly headline: string;
  readonly description: string;
  readonly syncedLabel: string;
  readonly biomes: readonly BiomeStatusSummary[];
}

export interface OverviewMetricsPayload {
  readonly hero: OverviewHeroSummary;
  readonly kpis: readonly [
    OverviewKpiMetric,
    OverviewKpiMetric,
    OverviewKpiMetric,
    OverviewKpiMetric,
  ];
}

export const OVERVIEW_METRICS_FIXTURE: OverviewMetricsPayload = {
  hero: {
    eyebrow: "Global Canopy Telemetry",
    headline: "Tropical & Temperate Forest Basin Status",
    description:
      "Near-real-time satellite radar and multispectral canopy tracking across 18 priority watersheds and active community restoration corridors.",
    syncedLabel: "Updated 12m ago · Sentinel-2 & GLAD-S2",
    biomes: [
      {
        region: "Amazon Basin",
        coverage: "524M ha",
        status: "Elevated Risk",
        tone: "warning",
      },
      {
        region: "Congo Basin",
        coverage: "178M ha",
        status: "Stable Canopy",
        tone: "canopy",
      },
      {
        region: "Sundaland",
        coverage: "92M ha",
        status: "Alert Spike",
        tone: "critical",
      },
    ],
  },
  kpis: [
    {
      id: "monitored-canopy-area",
      label: "Monitored Canopy Area",
      value: "794.2M",
      unit: "ha",
      delta: "+1.4% YoY",
      context: "Verified intact & secondary cover",
      tone: "canopy",
    },
    {
      id: "recent-tree-cover-loss",
      label: "Recent Tree Cover Loss",
      value: "1.84M",
      unit: "ha",
      delta: "+4.2% vs 30d",
      context: "Trailing 90-day canopy disturbance",
      tone: "critical",
    },
    {
      id: "active-alert-zones",
      label: "Active Alert Zones",
      value: "1,284",
      unit: "polygons",
      delta: "142 high-priority",
      context: "Rapid-response perimeter advisories",
      tone: "warning",
    },
    {
      id: "afforestation-recovery-index",
      label: "Afforestation Recovery Index",
      value: "78.4",
      unit: "/ 100",
      delta: "+6.2 pts",
      context: "Native-species survival & canopy gain",
      tone: "canopy",
    },
  ],
};
