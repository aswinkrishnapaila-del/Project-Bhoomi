"""API v1 endpoints for metrics, GeoJSON alerts, region telemetry, and Sentinel-2 imagery."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse

from app.schemas import (
    AlertGeoJSONCollection,
    AnalyzeCoordinatesRequest,
    GeocodeResponse,
    OverviewMetrics,
    RegionDetail,
)
from app.services.cache import (
    DEFAULT_REGION_CACHE_TTL_SECONDS,
    ImageryKind,
    NoCloudFreeSceneError,
    RegionCacheService,
    get_region_cache_service,
)
from app.services.geocode import GeocodeService, get_geocode_service

router = APIRouter(tags=["telemetry"])


def _get_cache_service() -> RegionCacheService:
    return get_region_cache_service()


def _get_geocode_service() -> GeocodeService:
    return get_geocode_service()


def _resolve_base_url(request: Request) -> str:
    forwarded_proto = request.headers.get("x-forwarded-proto")
    forwarded_host = request.headers.get("x-forwarded-host") or request.headers.get(
        "host"
    )
    if forwarded_proto and forwarded_host:
        proto = forwarded_proto.split(",")[0].strip()
        host = forwarded_host.split(",")[0].strip()
        return f"{proto}://{host}"
    return str(request.base_url).rstrip("/")


@router.get(
    "/metrics",
    response_model=OverviewMetrics,
    summary="Aggregated forest canopy & deforestation metrics",
)
async def get_metrics(
    cache: RegionCacheService = Depends(_get_cache_service),
) -> OverviewMetrics:
    """Aggregate seeded and cached region telemetry into global overview KPIs."""
    return cache.get_overview_metrics()


@router.get(
    "/alerts/geojson",
    response_model=AlertGeoJSONCollection,
    summary="Monitored forest polygons GeoJSON collection",
)
async def get_alerts_geojson(
    cache: RegionCacheService = Depends(_get_cache_service),
) -> AlertGeoJSONCollection:
    """Return monitored forest polygons formatted for Leaflet's `<GeoJSON>` layer."""
    return cache.get_alerts_geojson()


@router.get(
    "/regions/{region_id}",
    response_model=RegionDetail,
    summary="Detailed telemetry & Sentinel-2/U-Net URLs for a forest sector",
)
async def get_region_detail(
    region_id: str,
    request: Request,
    cache: RegionCacheService = Depends(_get_cache_service),
) -> RegionDetail:
    """Return cached telemetry (or run STAC + U-Net on miss) plus imagery chip URLs."""
    telemetry = await cache.aget_region_telemetry(region_id)
    if telemetry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Monitored forest region {region_id!r} was not found.",
        )
    return cache.build_region_detail(telemetry, base_url=_resolve_base_url(request))


@router.post(
    "/analyze",
    response_model=RegionDetail,
    summary="Run on-demand Sentinel-2 + U-Net analysis for any coordinates on Earth",
)
async def analyze_coordinates(
    payload: AnalyzeCoordinatesRequest,
    request: Request,
    cache: RegionCacheService = Depends(_get_cache_service),
) -> RegionDetail:
    """Compute 768x480 Sentinel-2 chips, NDVI delta, and U-Net mask for `(lat, lon)`."""
    try:
        telemetry = await cache.aanalyze_coordinates(
            payload.lat,
            payload.lon,
            radius_km=payload.radius_km,
            label=payload.label,
        )
    except NoCloudFreeSceneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return cache.build_region_detail(telemetry, base_url=_resolve_base_url(request))


@router.get(
    "/geocode",
    response_model=GeocodeResponse,
    summary="Search places via cached OpenStreetMap Nominatim proxy",
)
async def geocode_place(
    request: Request,
    q: str = Query(..., min_length=2, max_length=120, description="Place search query"),
    geocoder: GeocodeService = Depends(_get_geocode_service),
) -> GeocodeResponse:
    """Proxy place search queries to Nominatim with User-Agent and 1-hour TTL cache."""
    http_client = getattr(request.app.state, "http_client", None)
    try:
        return await geocoder.search(q, http_client=http_client)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Upstream Nominatim geocoding request failed: {exc}",
        ) from exc


@router.get(
    "/regions/{region_id}/imagery/{kind}",
    summary="Stream Sentinel-2 WebP imagery chip or U-Net RGBA mask",
    responses={
        200: {
            "description": "WebP imagery (`before`/`after`) or RGBA PNG (`mask`).",
            "content": {
                "image/webp": {},
                "image/png": {},
            },
        }
    },
)
async def get_region_imagery(
    region_id: str,
    kind: ImageryKind,
    cache: RegionCacheService = Depends(_get_cache_service),
) -> FileResponse:
    """Stream cached `before.webp`, `after.webp`, or `mask.png` chips."""
    resolved = await cache.aget_imagery_file(region_id, kind)
    if resolved is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Monitored forest region {region_id!r} was not found.",
        )

    chip_path, media_type = resolved
    return FileResponse(
        path=chip_path,
        media_type=media_type,
        headers={
            "Cache-Control": f"public, max-age={DEFAULT_REGION_CACHE_TTL_SECONDS}",
        },
    )


@router.post(
    "/regions/{region_id}/refresh",
    response_model=RegionDetail,
    summary="Bust region cache and trigger a fresh Sentinel-2 STAC & U-Net run",
)
async def refresh_region_detail(
    region_id: str,
    request: Request,
    cache: RegionCacheService = Depends(_get_cache_service),
) -> RegionDetail:
    """Invalidate cached telemetry and imagery chips for `region_id` and recompute."""
    telemetry = await cache.arefresh_region(region_id)
    if telemetry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Monitored forest region {region_id!r} was not found.",
        )
    return cache.build_region_detail(telemetry, base_url=_resolve_base_url(request))


@router.post(
    "/analyze",
    response_model=RegionDetail,
    summary="Run on-demand Sentinel-2 + U-Net analysis for any coordinates on Earth",
)
async def analyze_coordinates(
    payload: AnalyzeCoordinatesRequest,
    request: Request,
    cache: RegionCacheService = Depends(_get_cache_service),
) -> RegionDetail:
    """Compute 768x480 Sentinel-2 chips, NDVI delta, and U-Net mask for `(lat, lon)`."""
    try:
        telemetry = await cache.aanalyze_coordinates(
            payload.lat,
            payload.lon,
            radius_km=payload.radius_km,
            label=payload.label,
        )
    except NoCloudFreeSceneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return cache.build_region_detail(telemetry, base_url=_resolve_base_url(request))


@router.get(
    "/geocode",
    response_model=GeocodeResponse,
    summary="Search places via cached OpenStreetMap Nominatim proxy",
)
async def geocode_place(
    request: Request,
    q: str = Query(..., min_length=2, max_length=120, description="Place search query"),
    geocoder: GeocodeService = Depends(_get_geocode_service),
) -> GeocodeResponse:
    """Proxy place search queries to Nominatim with User-Agent and 1-hour TTL cache."""
    http_client = getattr(request.app.state, "http_client", None)
    try:
        return await geocoder.search(q, http_client=http_client)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Upstream Nominatim geocoding request failed: {exc}",
        ) from exc
