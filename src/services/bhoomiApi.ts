import type { FeatureCollection, Polygon } from "geojson";
import {
  FOREST_SECTORS,
  FOREST_SECTORS_COLLECTION,
  type ForestSectorFeature,
  type ForestSectorProperties,
  type MapTimeframe,
} from "@/components/map/sectors";
import {
  OVERVIEW_METRICS_FIXTURE,
  type OverviewMetricsPayload,
} from "@/data/overviewMetrics";

const DEFAULT_API_BASE_URL = "http://localhost:8000";
const DEFAULT_REQUEST_TIMEOUT_MS = 6_000;
const DEFAULT_REGION_TIMEOUT_MS = 60_000;
const DEFAULT_WAKE_RETRY_INTERVAL_MS = 4_000;
const DEFAULT_WAKE_MAX_DURATION_MS = 75_000;
const DEFAULT_WAKE_ATTEMPT_TIMEOUT_MS = 8_000;

export type ApiDataSource = "api" | "fallback";
export type BackendWakeStatus = "idle" | "waking" | "online" | "offline";

const liveFeatureById = new Map<string, ForestSectorFeature>();
let currentWakeStatus: BackendWakeStatus = "idle";
let inFlightWakePromise: Promise<BackendWakeStatus> | null = null;
const wakeListeners = new Set<(status: BackendWakeStatus) => void>();

function setWakeStatus(next: BackendWakeStatus): void {
  if (currentWakeStatus === next) return;
  currentWakeStatus = next;
  for (const listener of wakeListeners) {
    listener(next);
  }
}

export function getBackendWakeStatus(): BackendWakeStatus {
  return currentWakeStatus;
}

export function subscribeBackendWakeStatus(
  listener: (status: BackendWakeStatus) => void,
): () => void {
  wakeListeners.add(listener);
  return () => {
    wakeListeners.delete(listener);
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timerId);
      resolve();
    };
    const timerId = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Non-blocking background `/health` ping retrying every 4s up to 75s so
 * Render Free cold starts wake cleanly without blocking initial UI render.
 */
export function wakeBackend(): Promise<BackendWakeStatus> {
  if (currentWakeStatus === "online") {
    return Promise.resolve("online");
  }
  if (inFlightWakePromise !== null) {
    return inFlightWakePromise;
  }

  setWakeStatus("waking");
  const deadline = Date.now() + DEFAULT_WAKE_MAX_DURATION_MS;

  inFlightWakePromise = (async (): Promise<BackendWakeStatus> => {
    try {
      while (Date.now() < deadline) {
        const attemptController = new AbortController();
        const attemptTimeout = window.setTimeout(
          () => attemptController.abort(),
          DEFAULT_WAKE_ATTEMPT_TIMEOUT_MS,
        );

        try {
          const response = await fetch(`${getApiBaseUrl()}/health`, {
            method: "GET",
            headers: { Accept: "application/json" },
            signal: attemptController.signal,
          });
          if (response.ok) {
            setWakeStatus("online");
            return "online";
          }
        } catch {
          // Retry until 75s deadline expires
        } finally {
          window.clearTimeout(attemptTimeout);
        }

        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await sleepWithAbort(
          Math.min(DEFAULT_WAKE_RETRY_INTERVAL_MS, remaining),
        );
      }

      setWakeStatus("offline");
      return "offline";
    } finally {
      inFlightWakePromise = null;
    }
  })();

  return inFlightWakePromise;
}

export interface ApiResult<T> {
  readonly data: T;
  readonly source: ApiDataSource;
}

export interface ApiRequestOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface RegionDetail {
  readonly unetMaskUrl?: string;
  readonly unetConfidence: number;
  readonly ndviBaseline: number;
  readonly ndviCurrent: number;
  readonly ndviDelta: number;
}

export interface SentinelImageryMetadata extends RegionDetail {
  readonly sceneId: string;
  readonly acquiredAt: string;
  readonly cloudCoverPct: number;
  readonly unetModelVersion: string;
  readonly maskConfidencePct: number;
  readonly beforeLabel?: string;
  readonly afterLabel?: string;
  readonly beforeImageUrl?: string;
  readonly afterImageUrl?: string;
}

export interface RegionDetailPayload {
  readonly sector: ForestSectorFeature;
  readonly imagery?: SentinelImageryMetadata;
  readonly statusNote?: string;
}

export interface GeocodeCandidate {
  readonly displayName: string;
  readonly lat: number;
  readonly lon: number;
  readonly type: string;
  readonly boundingbox?: readonly [number, number, number, number];
}

export interface AnalyzeCoordinatesParams {
  readonly lat: number;
  readonly lon: number;
  readonly radiusKm?: number;
  readonly label?: string;
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  return DEFAULT_API_BASE_URL;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isOverviewMetricsPayload(
  value: unknown,
): value is OverviewMetricsPayload {
  if (!isObjectRecord(value)) return false;
  return (
    isObjectRecord(value.hero) &&
    Array.isArray(value.kpis) &&
    value.kpis.length === 4
  );
}

function formatHectareValue(ha: number): string {
  if (ha >= 1_000_000) {
    return `${(ha / 1_000_000).toFixed(1)}M`;
  }
  return Math.round(ha).toLocaleString("en-US");
}

function normalizeOverviewMetricsPayload(
  value: unknown,
): OverviewMetricsPayload | null {
  if (isOverviewMetricsPayload(value)) {
    return value;
  }
  if (!isObjectRecord(value)) return null;

  const monitoredHa = value.monitored_canopy_ha;
  const recentLossHa = value.recent_loss_ha;
  const lossDeltaPct = value.loss_delta_pct;
  const activeAlerts = value.active_alert_zones;
  const recoveryIndex = value.afforestation_recovery_index;

  if (
    typeof monitoredHa !== "number" ||
    typeof recentLossHa !== "number" ||
    typeof lossDeltaPct !== "number" ||
    typeof activeAlerts !== "number" ||
    typeof recoveryIndex !== "number"
  ) {
    return null;
  }

  const formattedDelta = `${lossDeltaPct >= 0 ? "+" : ""}${lossDeltaPct.toFixed(1)}% vs baseline`;

  return {
    hero: {
      eyebrow: "Live Sentinel-2 & U-Net Telemetry",
      headline: OVERVIEW_METRICS_FIXTURE.hero.headline,
      description: OVERVIEW_METRICS_FIXTURE.hero.description,
      syncedLabel: "Synced live · FastAPI & Element 84 STAC",
      biomes: OVERVIEW_METRICS_FIXTURE.hero.biomes,
    },
    kpis: [
      {
        id: "monitored-canopy-area",
        label: "Monitored Canopy Area",
        value: formatHectareValue(monitoredHa),
        unit: "ha",
        delta: `${liveFeatureById.size || 6} watersheds`,
        context: "Live intact & secondary canopy extent",
        tone: "canopy",
      },
      {
        id: "recent-tree-cover-loss",
        label: "Recent Tree Cover Loss",
        value: formatHectareValue(recentLossHa),
        unit: "ha",
        delta: formattedDelta,
        context: "Aggregated Sentinel-2 & U-Net loss mask",
        tone: lossDeltaPct > 0 ? "critical" : "canopy",
      },
      {
        id: "active-alert-zones",
        label: "Active Alert Zones",
        value: Math.round(activeAlerts).toLocaleString("en-US"),
        unit: "polygons",
        delta: activeAlerts > 0 ? "Warning & critical" : "All clear",
        context: "Active rapid-response sector advisories",
        tone: activeAlerts > 0 ? "warning" : "canopy",
      },
      {
        id: "afforestation-recovery-index",
        label: "Afforestation Recovery Index",
        value: recoveryIndex.toFixed(1),
        unit: "/ 100",
        delta: recoveryIndex >= 70 ? "Steady gain" : "Monitoring",
        context: "Canopy retention & NDVI recovery score",
        tone: recoveryIndex >= 70 ? "canopy" : "warning",
      },
    ],
  };
}

function formatCoordinatesLabel(lat: number, lon: number): string {
  const latDir = lat >= 0 ? "N" : "S";
  const lonDir = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}° ${latDir}, ${Math.abs(lon).toFixed(2)}° ${lonDir}`;
}

function computePolygonCenter(geometry: Polygon): readonly [number, number] {
  const ring = geometry.coordinates[0] ?? [];
  if (ring.length === 0) return [0, 0];
  const unique =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;
  const count = Math.max(unique.length, 1);
  const sumLon = unique.reduce((acc, pt) => acc + pt[0], 0);
  const sumLat = unique.reduce((acc, pt) => acc + pt[1], 0);
  return [Number((sumLat / count).toFixed(4)), Number((sumLon / count).toFixed(4))];
}

function isSeverity(value: unknown): value is "healthy" | "warning" | "critical" {
  return value === "healthy" || value === "warning" || value === "critical";
}

function resolveApiUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return undefined;
  }
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `${getApiBaseUrl()}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
}

function normalizeAlertsGeoJson(
  value: unknown,
): FeatureCollection<Polygon, ForestSectorProperties> | null {
  if (!isObjectRecord(value)) return null;
  if (value.type !== "FeatureCollection" || !Array.isArray(value.features)) {
    return null;
  }
  if (value.features.length === 0) return null;

  const features: ForestSectorFeature[] = [];
  for (const rawFeature of value.features) {
    if (!isObjectRecord(rawFeature) || rawFeature.type !== "Feature") continue;
    if (!isObjectRecord(rawFeature.geometry) || rawFeature.geometry.type !== "Polygon") {
      continue;
    }
    if (!isObjectRecord(rawFeature.properties)) continue;

    const props = rawFeature.properties;
    const geometry = rawFeature.geometry as unknown as Polygon;

    if (isObjectRecord(props.byTimeframe)) {
      const legacy = rawFeature as unknown as ForestSectorFeature;
      liveFeatureById.set(legacy.properties.id, legacy);
      features.push(legacy);
      continue;
    }

    const id = typeof props.id === "string" ? props.id : null;
    const name = typeof props.name === "string" ? props.name : null;
    const watershed =
      typeof props.watershed === "string" ? props.watershed : "Monitored Basin";
    const severity = isSeverity(props.severity) ? props.severity : "warning";
    const areaHa = typeof props.area_ha === "number" ? props.area_ha : 40000;
    const areaLossHa =
      typeof props.area_loss_ha === "number" ? props.area_loss_ha : 0;
    const canopyPct =
      typeof props.canopy_cover_pct === "number" ? props.canopy_cover_pct : 82;
    const ndviBaseline =
      typeof props.ndvi_baseline === "number" ? props.ndvi_baseline : 0.72;
    const ndviCurrent =
      typeof props.ndvi_current === "number" ? props.ndvi_current : 0.65;
    const ndviDelta =
      typeof props.ndvi_delta === "number"
        ? props.ndvi_delta
        : Number((ndviCurrent - ndviBaseline).toFixed(2));
    const unetConfidence =
      typeof props.unet_confidence === "number" ? props.unet_confidence : 0.88;
    const primaryDriver =
      typeof props.primary_driver === "string"
        ? props.primary_driver
        : "Sentinel-2 canopy disturbance sweep";
    const detectedDate =
      typeof props.detected_date === "string" ? props.detected_date : "2026-11-20";

    if (!id || !name) continue;

    const center = computePolygonCenter(geometry);
    const baselineCoverPct = Math.min(
      99.5,
      Math.max(canopyPct, canopyPct + Math.max(0, -ndviDelta * 45)),
    );

    const normalized: ForestSectorFeature = {
      type: "Feature",
      geometry,
      properties: {
        id,
        name,
        watershed,
        coordinatesLabel: formatCoordinatesLabel(center[0], center[1]),
        center,
        areaHa,
        byTimeframe: {
          "2024": {
            status: ndviBaseline >= 0.7 ? "healthy" : "warning",
            estimatedLossHa: Math.round(areaLossHa * 0.45),
            canopyCoverPct: Number(baselineCoverPct.toFixed(1)),
            ndviMean: ndviBaseline,
            ndviBaseline,
            ndviCurrent: ndviBaseline,
            ndviDelta: 0,
            unetConfidence,
            primaryDriver: "2024 dry-season baseline pass",
            recommendedIntervention:
              "Maintain Sentinel-2 baseline perimeter tracking.",
            detectedDate: "2024-08-15",
          },
          "2026": {
            status: severity,
            estimatedLossHa: areaLossHa,
            canopyCoverPct: Number(canopyPct.toFixed(1)),
            ndviMean: ndviCurrent,
            ndviBaseline,
            ndviCurrent,
            ndviDelta,
            unetConfidence,
            primaryDriver,
            recommendedIntervention:
              "Inspect Sentinel-2 before/after slider and deploy field verification.",
            detectedDate,
          },
        },
      },
    };
    liveFeatureById.set(id, normalized);
    features.push(normalized);
  }

  return features.length > 0 ? { type: "FeatureCollection", features } : null;
}

function isForestSectorFeature(value: unknown): value is ForestSectorFeature {
  if (!isObjectRecord(value)) return false;
  return (
    value.type === "Feature" &&
    isObjectRecord(value.properties) &&
    typeof value.properties.id === "string" &&
    isObjectRecord(value.geometry)
  );
}

function normalizeImageryMetadata(
  raw: Record<string, unknown>,
  sector: ForestSectorFeature,
): SentinelImageryMetadata {
  const fallbackMetrics = sector.properties.byTimeframe["2026"];
  const unetConfidence =
    typeof raw.unetConfidence === "number"
      ? raw.unetConfidence
      : typeof raw.maskConfidencePct === "number"
        ? raw.maskConfidencePct / 100
        : fallbackMetrics.unetConfidence;
  const ndviBaseline =
    typeof raw.ndviBaseline === "number"
      ? raw.ndviBaseline
      : fallbackMetrics.ndviBaseline;
  const ndviCurrent =
    typeof raw.ndviCurrent === "number"
      ? raw.ndviCurrent
      : fallbackMetrics.ndviCurrent;
  const ndviDelta =
    typeof raw.ndviDelta === "number"
      ? raw.ndviDelta
      : Number((ndviCurrent - ndviBaseline).toFixed(2));

  return {
    sceneId:
      typeof raw.sceneId === "string"
        ? raw.sceneId
        : `S2B_MSIL2A_${sector.properties.id.replace(/-/g, "")}`,
    acquiredAt:
      typeof raw.acquiredAt === "string"
        ? raw.acquiredAt
        : fallbackMetrics.detectedDate,
    cloudCoverPct:
      typeof raw.cloudCoverPct === "number" ? raw.cloudCoverPct : 4.2,
    unetModelVersion:
      typeof raw.unetModelVersion === "string"
        ? raw.unetModelVersion
        : "bhoomi-unet-v2.4",
    maskConfidencePct:
      typeof raw.maskConfidencePct === "number"
        ? raw.maskConfidencePct
        : Math.round(unetConfidence * 1000) / 10,
    unetMaskUrl:
      typeof raw.unetMaskUrl === "string"
        ? raw.unetMaskUrl
        : fallbackMetrics.unetMaskUrl,
    unetConfidence,
    ndviBaseline,
    ndviCurrent,
    ndviDelta,
    beforeLabel:
      typeof raw.beforeLabel === "string" ? raw.beforeLabel : undefined,
    afterLabel:
      typeof raw.afterLabel === "string" ? raw.afterLabel : undefined,
    beforeImageUrl:
      typeof raw.beforeImageUrl === "string" ? raw.beforeImageUrl : undefined,
    afterImageUrl:
      typeof raw.afterImageUrl === "string" ? raw.afterImageUrl : undefined,
  };
}

function normalizeRegionDetail(value: unknown): RegionDetailPayload | null {
  if (isForestSectorFeature(value)) {
    return { sector: value };
  }
  if (isObjectRecord(value) && isForestSectorFeature(value.sector)) {
    const imagery = isObjectRecord(value.imagery)
      ? normalizeImageryMetadata(value.imagery, value.sector)
      : undefined;
    return { sector: value.sector, imagery };
  }

  // Normalize FastAPI `RegionDetail` schema payload from `/api/v1/regions/{id}`
  if (!isObjectRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.ndvi_baseline !== "number" ||
    typeof value.ndvi_current !== "number" ||
    typeof value.ndvi_delta !== "number"
  ) {
    return null;
  }

  const cachedSector = liveFeatureById.get(value.id);
  const coordsArray = Array.isArray(value.coordinates) ? value.coordinates : null;
  const lat =
    coordsArray && typeof coordsArray[0] === "number"
      ? coordsArray[0]
      : cachedSector?.properties.center[0] ?? 0;
  const lon =
    coordsArray && typeof coordsArray[1] === "number"
      ? coordsArray[1]
      : cachedSector?.properties.center[1] ?? 0;

  const bboxArr =
    Array.isArray(value.bbox) && value.bbox.length === 4
      ? (value.bbox as [number, number, number, number])
      : ([lon - 0.12, lat - 0.09, lon + 0.12, lat + 0.09] as [
          number,
          number,
          number,
          number,
        ]);

  const geometry: Polygon = cachedSector?.geometry ?? {
    type: "Polygon",
    coordinates: [
      [
        [bboxArr[0], bboxArr[1]],
        [bboxArr[2], bboxArr[1]],
        [bboxArr[2], bboxArr[3]],
        [bboxArr[0], bboxArr[3]],
        [bboxArr[0], bboxArr[1]],
      ],
    ],
  };

  const severity = isSeverity(value.severity)
    ? value.severity
    : value.ndvi_delta <= -0.15
      ? "critical"
      : value.ndvi_delta <= -0.05
        ? "warning"
        : "healthy";
  const areaLossHa =
    typeof value.area_loss_ha === "number" ? value.area_loss_ha : 0;
  const unetConfidence =
    typeof value.unet_confidence === "number" ? value.unet_confidence : 0.88;
  const primaryDriver =
    typeof value.primary_driver === "string"
      ? value.primary_driver
      : cachedSector?.properties.byTimeframe["2026"].primaryDriver ??
        "Multispectral disturbance tracking";
  const recommendedIntervention =
    typeof value.recommended_intervention === "string"
      ? value.recommended_intervention
      : "Continue Sentinel-2 monitoring and local verification.";
  const beforeLabel =
    typeof value.before_label === "string" ? value.before_label : "2024 Baseline";
  const afterLabel =
    typeof value.after_label === "string" ? value.after_label : "2026 Current";
  const beforeImageUrl = resolveApiUrl(value.before_image_url);
  const afterImageUrl = resolveApiUrl(value.after_image_url);
  const unetMaskUrl = resolveApiUrl(value.unet_mask_url);
  const areaHa = cachedSector?.properties.areaHa ?? 45000;
  const canopyCoverPct =
    cachedSector?.properties.byTimeframe["2026"].canopyCoverPct ??
    Number(Math.max(0, Math.min(100, 100 - (areaLossHa / areaHa) * 100)).toFixed(1));
  const detectedDate =
    cachedSector?.properties.byTimeframe["2026"].detectedDate ?? "2026-11-24";

  const sector: ForestSectorFeature = {
    type: "Feature",
    geometry,
    properties: {
      id: value.id,
      name: value.name,
      watershed: cachedSector?.properties.watershed ?? "Monitored Basin",
      coordinatesLabel: formatCoordinatesLabel(lat, lon),
      center: [lat, lon],
      areaHa,
      beforeLabel,
      afterLabel,
      beforeImageUrl,
      afterImageUrl,
      byTimeframe: {
        "2024": cachedSector?.properties.byTimeframe["2024"] ?? {
          status: value.ndvi_baseline >= 0.7 ? "healthy" : "warning",
          estimatedLossHa: Math.round(areaLossHa * 0.45),
          canopyCoverPct: Math.min(99.5, canopyCoverPct + 6),
          ndviMean: value.ndvi_baseline,
          ndviBaseline: value.ndvi_baseline,
          ndviCurrent: value.ndvi_baseline,
          ndviDelta: 0,
          unetConfidence,
          primaryDriver: "2024 dry-season baseline pass",
          recommendedIntervention,
          detectedDate: "2024-08-15",
        },
        "2026": {
          status: severity,
          estimatedLossHa: areaLossHa,
          canopyCoverPct,
          ndviMean: value.ndvi_current,
          ndviBaseline: value.ndvi_baseline,
          ndviCurrent: value.ndvi_current,
          ndviDelta: value.ndvi_delta,
          unetConfidence,
          unetMaskUrl,
          primaryDriver,
          recommendedIntervention,
          detectedDate,
        },
      },
    },
  };

  const statusNote =
    typeof value.status_note === "string" ? value.status_note : undefined;

  return {
    sector,
    statusNote,
    imagery: {
      sceneId: `S2L2A_${value.id.replace(/-/g, "")}`,
      acquiredAt: detectedDate,
      cloudCoverPct: 4.2,
      unetModelVersion: "bhoomi-unet-v2.4",
      maskConfidencePct: Math.round(unetConfidence * 1000) / 10,
      unetMaskUrl,
      unetConfidence,
      ndviBaseline: value.ndvi_baseline,
      ndviCurrent: value.ndvi_current,
      ndviDelta: value.ndvi_delta,
      beforeLabel,
      afterLabel,
      beforeImageUrl,
      afterImageUrl,
    },
  };
}

async function fetchJsonWithFallback<T>(
  path: string,
  parse: (payload: unknown) => T | null,
  fallback: () => T,
  options?: ApiRequestOptions,
): Promise<ApiResult<T>> {
  if (options?.signal?.aborted) {
    throw new DOMException("The request was aborted.", "AbortError");
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${getApiBaseUrl()}${path}`;
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (!response.ok) {
      return { data: fallback(), source: "fallback" };
    }

    const json: unknown = await response.json();
    const parsed = parse(json);
    if (parsed === null) {
      return { data: fallback(), source: "fallback" };
    }

    setWakeStatus("online");
    return { data: parsed, source: "api" };
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }
    return { data: fallback(), source: "fallback" };
  } finally {
    window.clearTimeout(timeoutId);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function fetchMetrics(
  options?: ApiRequestOptions,
): Promise<ApiResult<OverviewMetricsPayload>> {
  return fetchJsonWithFallback(
    "/api/v1/metrics",
    normalizeOverviewMetricsPayload,
    () => OVERVIEW_METRICS_FIXTURE,
    options,
  );
}

export async function fetchAlertsGeoJson(
  options?: ApiRequestOptions & { readonly timeframe?: MapTimeframe },
): Promise<ApiResult<FeatureCollection<Polygon, ForestSectorProperties>>> {
  const query = options?.timeframe
    ? `?timeframe=${encodeURIComponent(options.timeframe)}`
    : "";

  return fetchJsonWithFallback(
    `/api/v1/alerts/geojson${query}`,
    normalizeAlertsGeoJson,
    () => FOREST_SECTORS_COLLECTION,
    options,
  );
}

export function buildFallbackRegionDetail(
  id: string,
  timeframe: MapTimeframe = "2026",
): RegionDetailPayload {
  const sector =
    FOREST_SECTORS.find((feature) => feature.properties.id === id) ??
    FOREST_SECTORS[0];
  const snapshot = sector.properties.byTimeframe[timeframe];

  return {
    sector,
    imagery: {
      sceneId: `S2B_MSIL2A_${sector.properties.id.replace(/-/g, "")}`,
      acquiredAt: snapshot.detectedDate,
      cloudCoverPct: 4.2,
      unetModelVersion: "bhoomi-unet-v2.4",
      maskConfidencePct: Math.round(snapshot.unetConfidence * 1000) / 10,
      unetMaskUrl: snapshot.unetMaskUrl,
      unetConfidence: snapshot.unetConfidence,
      ndviBaseline: snapshot.ndviBaseline,
      ndviCurrent: snapshot.ndviCurrent,
      ndviDelta: snapshot.ndviDelta,
    },
  };
}

export async function fetchRegionById(
  id: string,
  options?: ApiRequestOptions & { readonly timeframe?: MapTimeframe },
): Promise<ApiResult<RegionDetailPayload>> {
  const encodedId = encodeURIComponent(id);

  return fetchJsonWithFallback(
    `/api/v1/regions/${encodedId}`,
    normalizeRegionDetail,
    () => buildFallbackRegionDetail(id, options?.timeframe ?? "2026"),
    {
      ...options,
      timeoutMs: options?.timeoutMs ?? DEFAULT_REGION_TIMEOUT_MS,
    },
  );
}

function buildFallbackCustomRegion(
  params: AnalyzeCoordinatesParams,
  statusNote?: string,
): RegionDetailPayload {
  const radiusKm = Math.max(1, Math.min(12, params.radiusKm ?? 4));
  const deltaLat = radiusKm / 111.32;
  const cosLat = Math.max(Math.cos((params.lat * Math.PI) / 180), 0.05);
  const deltaLon = radiusKm / (111.32 * cosLat);
  const bbox: [number, number, number, number] = [
    Math.max(-180, params.lon - deltaLon),
    Math.max(-85, params.lat - deltaLat),
    Math.min(180, params.lon + deltaLon),
    Math.min(85, params.lat + deltaLat),
  ];

  const customId = `custom_${params.lat.toFixed(3)}_${params.lon.toFixed(3)}_${radiusKm.toFixed(1)}`;
  const label =
    params.label?.trim() ||
    `Custom AOI (${formatCoordinatesLabel(params.lat, params.lon)})`;
  const areaHa = Math.round((2 * radiusKm) ** 2 * 100);

  const sector: ForestSectorFeature = {
    type: "Feature",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[1]],
          [bbox[2], bbox[3]],
          [bbox[0], bbox[3]],
          [bbox[0], bbox[1]],
        ],
      ],
    },
    properties: {
      id: customId,
      name: label,
      watershed: "On-Demand AOI",
      coordinatesLabel: formatCoordinatesLabel(params.lat, params.lon),
      center: [params.lat, params.lon],
      areaHa,
      beforeLabel: "2024 Baseline",
      afterLabel: "2026 Current",
      byTimeframe: {
        "2024": {
          status: "healthy",
          estimatedLossHa: 12,
          canopyCoverPct: 86.0,
          ndviMean: 0.74,
          ndviBaseline: 0.74,
          ndviCurrent: 0.74,
          ndviDelta: 0,
          unetConfidence: 0.86,
          primaryDriver: "2024 dry-season baseline pass",
          recommendedIntervention:
            "Connect FastAPI backend to load live Sentinel-2 imagery for this coordinate.",
          detectedDate: "2024-08-15",
        },
        "2026": {
          status: "warning",
          estimatedLossHa: 84,
          canopyCoverPct: 82.4,
          ndviMean: 0.65,
          ndviBaseline: 0.74,
          ndviCurrent: 0.65,
          ndviDelta: -0.09,
          unetConfidence: 0.86,
          primaryDriver:
            statusNote ?? "Offline synthetic preview (connect FastAPI for live STAC)",
          recommendedIntervention:
            "Inspect Sentinel-2 imagery once backend connection is active.",
          detectedDate: "2026-11-24",
        },
      },
    },
  };

  return {
    sector,
    statusNote,
    imagery: {
      sceneId: `S2L2A_${customId}`,
      acquiredAt: "2026-11-24",
      cloudCoverPct: 4.2,
      unetModelVersion: "bhoomi-unet-v2.4",
      maskConfidencePct: 86.0,
      unetConfidence: 0.86,
      ndviBaseline: 0.74,
      ndviCurrent: 0.65,
      ndviDelta: -0.09,
      beforeLabel: "2024 Baseline",
      afterLabel: "2026 Current",
    },
  };
}

export async function analyzeRegion(
  params: AnalyzeCoordinatesParams,
  options?: ApiRequestOptions,
): Promise<ApiResult<RegionDetailPayload>> {
  if (options?.signal?.aborted) {
    throw new DOMException("The request was aborted.", "AbortError");
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REGION_TIMEOUT_MS;
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${getApiBaseUrl()}/api/v1/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        lat: params.lat,
        lon: params.lon,
        radius_km: params.radiusKm ?? 4.0,
        label: params.label ?? null,
      }),
      signal: controller.signal,
    });

    if (response.status === 422) {
      let detail = "No cloud-free Sentinel-2 scenes found for this location";
      try {
        const errJson: unknown = await response.json();
        if (isObjectRecord(errJson) && typeof errJson.detail === "string") {
          detail = errJson.detail;
        }
      } catch {
        // Use default message
      }
      return {
        data: buildFallbackCustomRegion(params, detail),
        source: "fallback",
      };
    }

    if (!response.ok) {
      return {
        data: buildFallbackCustomRegion(params),
        source: "fallback",
      };
    }

    const json: unknown = await response.json();
    const parsed = normalizeRegionDetail(json);
    if (!parsed) {
      return {
        data: buildFallbackCustomRegion(params),
        source: "fallback",
      };
    }

    setWakeStatus("online");
    return { data: parsed, source: "api" };
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }
    return {
      data: buildFallbackCustomRegion(params),
      source: "fallback",
    };
  } finally {
    window.clearTimeout(timeoutId);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}

const COORDINATE_PAIR_RE =
  /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

export async function geocodePlace(
  query: string,
  options?: ApiRequestOptions,
): Promise<GeocodeCandidate[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const coordMatch = COORDINATE_PAIR_RE.exec(trimmed);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lon = Number(coordMatch[2]);
    if (lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180) {
      return [
        {
          displayName: `Coordinates (${formatCoordinatesLabel(lat, lon)})`,
          lat,
          lon,
          type: "coordinates",
        },
      ];
    }
  }

  if (options?.signal?.aborted) {
    throw new DOMException("The request was aborted.", "AbortError");
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener("abort", onExternalAbort, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(
      `${getApiBaseUrl()}/api/v1/geocode?q=${encodeURIComponent(trimmed)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (!response.ok) return [];

    const json: unknown = await response.json();
    if (!isObjectRecord(json) || !Array.isArray(json.results)) {
      return [];
    }

    const candidates: GeocodeCandidate[] = [];
    for (const item of json.results) {
      if (!isObjectRecord(item)) continue;
      if (
        typeof item.display_name !== "string" ||
        typeof item.lat !== "number" ||
        typeof item.lon !== "number"
      ) {
        continue;
      }
      const bb =
        Array.isArray(item.boundingbox) && item.boundingbox.length === 4
          ? (item.boundingbox as [number, number, number, number])
          : undefined;
      candidates.push({
        displayName: item.display_name,
        lat: item.lat,
        lon: item.lon,
        type: typeof item.type === "string" ? item.type : "place",
        boundingbox: bb,
      });
    }
    return candidates;
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }
    return [];
  } finally {
    window.clearTimeout(timeoutId);
    options?.signal?.removeEventListener("abort", onExternalAbort);
  }
}
