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
const DEFAULT_REQUEST_TIMEOUT_MS = 2500;

export type ApiDataSource = "api" | "fallback";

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

function isAlertsGeoJsonCollection(
  value: unknown,
): value is FeatureCollection<Polygon, ForestSectorProperties> {
  if (!isObjectRecord(value)) return false;
  return (
    value.type === "FeatureCollection" &&
    Array.isArray(value.features) &&
    value.features.length > 0
  );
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
  return null;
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
    (payload) => (isOverviewMetricsPayload(payload) ? payload : null),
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
    (payload) => (isAlertsGeoJsonCollection(payload) ? payload : null),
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
    options,
  );
}
