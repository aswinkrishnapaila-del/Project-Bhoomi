import type { Feature, FeatureCollection, Polygon } from "geojson";

export type MapBaseLayer = "true-color" | "ndvi";
export type MapTimeframe = "2024" | "2026";
export type SectorStatus = "healthy" | "warning" | "critical";

export interface SectorTimeframeMetrics {
  readonly status: SectorStatus;
  readonly estimatedLossHa: number;
  readonly canopyCoverPct: number;
  readonly ndviMean: number;
  readonly ndviBaseline: number;
  readonly ndviCurrent: number;
  readonly ndviDelta: number;
  readonly unetConfidence: number;
  readonly unetMaskUrl?: string;
  readonly primaryDriver: string;
  readonly recommendedIntervention: string;
  readonly detectedDate: string;
}

export interface ForestSectorProperties {
  readonly id: string;
  readonly name: string;
  readonly watershed: string;
  readonly coordinatesLabel: string;
  readonly center: readonly [number, number];
  readonly areaHa: number;
  readonly beforeLabel?: string;
  readonly afterLabel?: string;
  readonly beforeImageUrl?: string;
  readonly afterImageUrl?: string;
  readonly byTimeframe: Record<MapTimeframe, SectorTimeframeMetrics>;
}

export type ForestSectorFeature = Feature<Polygon, ForestSectorProperties>;

export const MAP_INITIAL_CENTER: readonly [number, number] = [-9.66, -63.16];
export const MAP_INITIAL_ZOOM = 9;

export const FOREST_SECTORS: readonly ForestSectorFeature[] = [
  {
    type: "Feature",
    properties: {
      id: "SEC-AMZ-01",
      name: "Jaci-Paraná Reserve Core",
      watershed: "Upper Madeira Basin",
      coordinatesLabel: "9.46° S, 63.48° W",
      center: [-9.46, -63.48],
      areaHa: 48_600,
      byTimeframe: {
        "2024": {
          status: "healthy",
          estimatedLossHa: 42,
          canopyCoverPct: 96.4,
          ndviMean: 0.84,
          ndviBaseline: 0.83,
          ndviCurrent: 0.84,
          ndviDelta: 0.01,
          unetConfidence: 0.95,
          primaryDriver: "Natural windthrow & riverine edge dynamics",
          recommendedIntervention:
            "Maintain community acoustic monitoring and quarterly Sentinel-2 baseline sweeps.",
          detectedDate: "2024-09-18",
        },
        "2026": {
          status: "healthy",
          estimatedLossHa: 38,
          canopyCoverPct: 96.8,
          ndviMean: 0.85,
          ndviBaseline: 0.84,
          ndviCurrent: 0.85,
          ndviDelta: 0.01,
          unetConfidence: 0.96,
          primaryDriver: "Intact primary rainforest under indigenous patrol",
          recommendedIntervention:
            "Sustain territorial boundary buffers and allocate carbon-stewardship microgrants.",
          detectedDate: "2026-11-28",
        },
      },
    },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-63.62, -9.36],
          [-63.36, -9.34],
          [-63.34, -9.56],
          [-63.58, -9.58],
          [-63.62, -9.36],
        ],
      ],
    },
  },
  {
    type: "Feature",
    properties: {
      id: "SEC-AMZ-02",
      name: "Ariquemes Frontier Corridor",
      watershed: "Jamari Sub-Basin",
      coordinatesLabel: "9.72° S, 63.04° W",
      center: [-9.72, -63.04],
      areaHa: 31_200,
      byTimeframe: {
        "2024": {
          status: "warning",
          estimatedLossHa: 640,
          canopyCoverPct: 79.2,
          ndviMean: 0.65,
          ndviBaseline: 0.77,
          ndviCurrent: 0.65,
          ndviDelta: -0.12,
          unetConfidence: 0.91,
          primaryDriver: "Selective logging & feeder road expansion",
          recommendedIntervention:
            "Deploy rapid-verification ranger patrol and halt unpermitted timber transport routes.",
          detectedDate: "2024-08-12",
        },
        "2026": {
          status: "critical",
          estimatedLossHa: 1_890,
          canopyCoverPct: 68.5,
          ndviMean: 0.41,
          ndviBaseline: 0.78,
          ndviCurrent: 0.41,
          ndviDelta: -0.37,
          unetConfidence: 0.94,
          primaryDriver: "Agricultural clearing & pasture conversion",
          recommendedIntervention:
            "Issue immediate deforestation alert, enforce supply-chain embargo, and initiate native agroforestry buffer.",
          detectedDate: "2026-12-03",
        },
      },
    },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-63.18, -9.61],
          [-62.9, -9.6],
          [-62.88, -9.82],
          [-63.16, -9.84],
          [-63.18, -9.61],
        ],
      ],
    },
  },
  {
    type: "Feature",
    properties: {
      id: "SEC-AMZ-03",
      name: "Machadinho Timber Belt",
      watershed: "Machado Tributary",
      coordinatesLabel: "9.42° S, 62.78° W",
      center: [-9.42, -62.78],
      areaHa: 27_450,
      byTimeframe: {
        "2024": {
          status: "critical",
          estimatedLossHa: 1_410,
          canopyCoverPct: 71.0,
          ndviMean: 0.47,
          ndviBaseline: 0.75,
          ndviCurrent: 0.47,
          ndviDelta: -0.28,
          unetConfidence: 0.92,
          primaryDriver: "Illegal logging & dry-season wildfire",
          recommendedIntervention:
            "Coordinate aerial firebreaks and verify concession compliance against SAR disturbance tracks.",
          detectedDate: "2024-09-02",
        },
        "2026": {
          status: "warning",
          estimatedLossHa: 515,
          canopyCoverPct: 75.8,
          ndviMean: 0.63,
          ndviBaseline: 0.73,
          ndviCurrent: 0.63,
          ndviDelta: -0.10,
          unetConfidence: 0.89,
          primaryDriver: "Edge-effect wildfire scarring along cleared roads",
          recommendedIntervention:
            "Establish fire-resistant riparian strips and support assisted natural regeneration.",
          detectedDate: "2026-11-19",
        },
      },
    },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-62.92, -9.31],
          [-62.66, -9.32],
          [-62.64, -9.53],
          [-62.9, -9.52],
          [-62.92, -9.31],
        ],
      ],
    },
  },
  {
    type: "Feature",
    properties: {
      id: "SEC-AMZ-04",
      name: "Candeias Riparian Buffer",
      watershed: "Candeias River",
      coordinatesLabel: "9.89° S, 63.44° W",
      center: [-9.89, -63.44],
      areaHa: 22_800,
      byTimeframe: {
        "2024": {
          status: "healthy",
          estimatedLossHa: 95,
          canopyCoverPct: 91.2,
          ndviMean: 0.79,
          ndviBaseline: 0.81,
          ndviCurrent: 0.79,
          ndviDelta: -0.02,
          unetConfidence: 0.91,
          primaryDriver: "Minor smallholder edge clearing",
          recommendedIntervention:
            "Expand shade-grown cacao technical assistance to stabilize riverbank parcels.",
          detectedDate: "2024-07-24",
        },
        "2026": {
          status: "warning",
          estimatedLossHa: 480,
          canopyCoverPct: 86.1,
          ndviMean: 0.67,
          ndviBaseline: 0.79,
          ndviCurrent: 0.67,
          ndviDelta: -0.12,
          unetConfidence: 0.90,
          primaryDriver: "Wildfire intrusion during late dry season",
          recommendedIntervention:
            "Activate local volunteer fire brigades and restore burned understory with pioneer species.",
          detectedDate: "2026-12-01",
        },
      },
    },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-63.59, -9.78],
          [-63.31, -9.77],
          [-63.29, -9.98],
          [-63.57, -10.0],
          [-63.59, -9.78],
        ],
      ],
    },
  },
  {
    type: "Feature",
    properties: {
      id: "SEC-AMZ-05",
      name: "Guaporé Reforestation Plot",
      watershed: "Upper Guaporé Corridor",
      coordinatesLabel: "9.94° S, 62.74° W",
      center: [-9.94, -62.74],
      areaHa: 19_500,
      byTimeframe: {
        "2024": {
          status: "warning",
          estimatedLossHa: 310,
          canopyCoverPct: 64.5,
          ndviMean: 0.56,
          ndviBaseline: 0.64,
          ndviCurrent: 0.56,
          ndviDelta: -0.08,
          unetConfidence: 0.88,
          primaryDriver: "Legacy pasture degradation",
          recommendedIntervention:
            "Begin mixed native seedling enrichment planting across 4,200 priority hectares.",
          detectedDate: "2024-06-15",
        },
        "2026": {
          status: "healthy",
          estimatedLossHa: 24,
          canopyCoverPct: 78.9,
          ndviMean: 0.77,
          ndviBaseline: 0.56,
          ndviCurrent: 0.77,
          ndviDelta: 0.21,
          unetConfidence: 0.93,
          primaryDriver: "Active afforestation & multi-strata canopy recovery",
          recommendedIntervention:
            "Continue survival-rate drone surveys and connect corridor to neighboring reserves.",
          detectedDate: "2026-12-06",
        },
      },
    },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-62.88, -9.84],
          [-62.61, -9.85],
          [-62.6, -10.04],
          [-62.87, -10.03],
          [-62.88, -9.84],
        ],
      ],
    },
  },
];

export const FOREST_SECTORS_COLLECTION: FeatureCollection<
  Polygon,
  ForestSectorProperties
> = {
  type: "FeatureCollection",
  features: [...FOREST_SECTORS],
};
