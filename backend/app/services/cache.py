"""Region telemetry TTLCache and WebP/PNG imagery disk cache for Project Bhoomi."""

from __future__ import annotations

import asyncio
import hashlib
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Literal

import numpy as np
from cachetools import TTLCache

from app.data.regions import MONITORED_REGIONS, MonitoredRegionSeed, get_region_seed
from app.schemas.bhoomi import (
    AlertFeatureProperties,
    AlertGeoJSONCollection,
    AlertGeoJSONFeature,
    GeoJSONPolygonGeometry,
    OverviewMetrics,
    RegionDetail,
    SeverityLevel,
)
from app.services.sentinel_stac import (
    DEFAULT_CHIP_HEIGHT,
    DEFAULT_CHIP_WIDTH,
    SentinelStacService,
    get_sentinel_stac_service,
)
from app.services.unet_engine import (
    DEFAULT_MASK_HEIGHT,
    DEFAULT_MASK_WIDTH,
    UnetEngine,
    get_unet_engine,
)

logger = logging.getLogger(__name__)

DEFAULT_REGION_CACHE_TTL_SECONDS = 6 * 3600  # 6 hours
DEFAULT_CHIP_CACHE_DIR = Path("/tmp/bhoomi_cache")

ImageryKind = Literal["before", "after", "mask"]

_IMAGERY_FILE_META: dict[ImageryKind, tuple[str, str]] = {
    "before": ("before.webp", "image/webp"),
    "after": ("after.webp", "image/webp"),
    "mask": ("mask.png", "image/png"),
}


@dataclass(frozen=True, slots=True)
class CachedRegionTelemetry:
    """In-memory cached snapshot of computed or seeded sector telemetry."""

    id: str
    name: str
    watershed: str
    coordinates: tuple[float, float]
    bbox: tuple[float, float, float, float]
    polygon: list[list[tuple[float, float]]]
    area_ha: float
    canopy_cover_pct: float
    area_loss_ha: float
    primary_driver: str
    recommended_intervention: str
    before_label: str
    after_label: str
    unet_confidence: float
    ndvi_baseline: float
    ndvi_current: float
    ndvi_delta: float
    severity: SeverityLevel
    detected_date: str
    source: Literal["seed", "stac", "fallback"]
    updated_at: datetime


def _derive_severity(ndvi_delta: float) -> SeverityLevel:
    if ndvi_delta <= -0.15:
        return "critical"
    if ndvi_delta <= -0.05:
        return "warning"
    return "healthy"


def _seed_to_telemetry(seed: MonitoredRegionSeed) -> CachedRegionTelemetry:
    return CachedRegionTelemetry(
        id=seed.id,
        name=seed.name,
        watershed=seed.watershed,
        coordinates=seed.coordinates,
        bbox=seed.bbox,
        polygon=seed.polygon,
        area_ha=seed.area_ha,
        canopy_cover_pct=seed.canopy_cover_pct,
        area_loss_ha=seed.area_loss_ha,
        primary_driver=seed.primary_driver,
        recommended_intervention=seed.recommended_intervention,
        before_label=seed.before_label,
        after_label=seed.after_label,
        unet_confidence=seed.unet_confidence,
        ndvi_baseline=seed.ndvi_baseline,
        ndvi_current=seed.ndvi_current,
        ndvi_delta=seed.ndvi_delta,
        severity=seed.severity,
        detected_date=seed.detected_date,
        source="seed",
        updated_at=datetime.now(timezone.utc),
    )


def _synthesize_seeded_ndvi_pair(
    seed: MonitoredRegionSeed,
    height: int = DEFAULT_CHIP_HEIGHT,
    width: int = DEFAULT_CHIP_WIDTH,
) -> tuple[np.ndarray, np.ndarray]:
    """Generate deterministic baseline/current NDVI grids calibrated to `seed` severity."""
    digest = hashlib.sha256(seed.id.encode("ascii")).digest()
    y = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None]
    x = np.linspace(0.0, 1.0, width, dtype=np.float32)[None, :]

    baseline = np.clip(
        seed.ndvi_baseline
        + 0.04 * np.sin(x * 8.0 + digest[0] * 0.1) * np.cos(y * 6.0),
        -1.0,
        1.0,
    ).astype(np.float32)

    cx = 0.42 + (digest[1] / 255.0) * 0.22
    cy = 0.40 + (digest[2] / 255.0) * 0.24
    lobe = ((x - cx) ** 2 / 0.075 + (y - cy) ** 2 / 0.095) < 1.0
    secondary = (((x - 0.68) ** 2 / 0.03 + (y - 0.66) ** 2 / 0.04) < 1.0)

    if seed.severity == "critical":
        drop = np.where(lobe | secondary, abs(seed.ndvi_delta) * 0.85 + 0.06, 0.04)
        current = baseline - drop
    elif seed.severity == "warning":
        drop = np.where(lobe, abs(seed.ndvi_delta) * 0.95 + 0.02, 0.015)
        current = baseline - drop
    else:
        gain = max(seed.ndvi_delta, 0.02)
        current = baseline + gain

    return baseline, np.clip(current, -1.0, 1.0).astype(np.float32)


def _atomic_write_bytes(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(f"{path.suffix}.tmp")
    tmp_path.write_bytes(payload)
    tmp_path.replace(path)


class RegionCacheService:
    """Caches region telemetry in `TTLCache` and imagery chips in `/tmp/bhoomi_cache/{id}/`."""

    def __init__(
        self,
        *,
        ttl_seconds: int = DEFAULT_REGION_CACHE_TTL_SECONDS,
        cache_dir: Path | str = DEFAULT_CHIP_CACHE_DIR,
        stac_service: SentinelStacService | None = None,
        unet_engine: UnetEngine | None = None,
    ) -> None:
        self.ttl_seconds = max(1, int(ttl_seconds))
        self.cache_dir = Path(cache_dir)
        self._stac_service = stac_service or get_sentinel_stac_service()
        self._unet_engine = unet_engine or get_unet_engine()
        self._telemetry_cache: TTLCache[str, CachedRegionTelemetry] = TTLCache(
            maxsize=max(64, len(MONITORED_REGIONS) * 4),
            ttl=self.ttl_seconds,
        )
        self._cache_lock = Lock()
        self._region_locks: dict[str, Lock] = {}

    def _get_region_lock(self, region_id: str) -> Lock:
        with self._cache_lock:
            lock = self._region_locks.get(region_id)
            if lock is None:
                lock = Lock()
                self._region_locks[region_id] = lock
            return lock

    def region_dir(self, region_id: str) -> Path:
        return self.cache_dir / region_id

    def imagery_path(self, region_id: str, kind: ImageryKind) -> Path:
        filename, _ = _IMAGERY_FILE_META[kind]
        return self.region_dir(region_id) / filename

    def _all_chips_exist(self, region_id: str) -> bool:
        return all(
            self.imagery_path(region_id, kind).is_file()
            for kind in ("before", "after", "mask")
        )

    def _compute_and_store_sync(
        self,
        seed: MonitoredRegionSeed,
        *,
        force_refresh: bool = False,
    ) -> CachedRegionTelemetry:
        region_lock = self._get_region_lock(seed.id)
        with region_lock:
            if not force_refresh:
                with self._cache_lock:
                    cached = self._telemetry_cache.get(seed.id)
                if cached is not None and self._all_chips_exist(seed.id):
                    return cached

            stac_result = self._stac_service.get_comparison_for_bbox(
                seed.bbox,
                target_shape=(DEFAULT_CHIP_HEIGHT, DEFAULT_CHIP_WIDTH),
                max_width=DEFAULT_CHIP_WIDTH,
                max_height=DEFAULT_CHIP_HEIGHT,
                bypass_cache=force_refresh,
            )

            if stac_result.source == "stac":
                ndvi_base_arr = stac_result.ndvi_baseline_array
                ndvi_curr_arr = stac_result.ndvi_current_array
                ndvi_baseline = stac_result.ndvi_baseline
                ndvi_current = stac_result.ndvi_current
                ndvi_delta = stac_result.ndvi_delta
                before_label = stac_result.before_label
                after_label = stac_result.after_label
                detected_date = (
                    stac_result.current_scene.acquired_at
                    if stac_result.current_scene
                    else seed.detected_date
                )
            else:
                # Calibrate fallback NDVI & mask geometry to the sector's seeded state.
                ndvi_base_arr, ndvi_curr_arr = _synthesize_seeded_ndvi_pair(seed)
                ndvi_baseline = seed.ndvi_baseline
                ndvi_current = seed.ndvi_current
                ndvi_delta = seed.ndvi_delta
                before_label = seed.before_label
                after_label = seed.after_label
                detected_date = seed.detected_date

            unet_result = self._unet_engine.predict(
                ndvi_base_arr,
                ndvi_curr_arr,
                mask_size=(DEFAULT_MASK_WIDTH, DEFAULT_MASK_HEIGHT),
            )

            _atomic_write_bytes(self.imagery_path(seed.id, "before"), stac_result.before_webp)
            _atomic_write_bytes(self.imagery_path(seed.id, "after"), stac_result.after_webp)
            _atomic_write_bytes(self.imagery_path(seed.id, "mask"), unet_result.mask_png)

            if stac_result.source == "stac":
                severity = _derive_severity(ndvi_delta)
                estimated_loss = round(max(unet_result.loss_fraction * seed.area_ha, 0.0), 1)
                if severity == "healthy" and estimated_loss > seed.area_loss_ha:
                    # Net NDVI gain indicates seasonal/shadow variance rather than canopy clearing.
                    area_loss_ha = seed.area_loss_ha
                else:
                    area_loss_ha = estimated_loss if estimated_loss > 0 else seed.area_loss_ha
                unet_confidence = unet_result.unet_confidence
                canopy_cover_pct = round(
                    max(0.0, min(100.0, 100.0 * (1.0 - area_loss_ha / max(seed.area_ha, 1.0)))),
                    1,
                )
            else:
                severity = seed.severity
                area_loss_ha = seed.area_loss_ha
                unet_confidence = unet_result.unet_confidence
                canopy_cover_pct = seed.canopy_cover_pct

            telemetry = CachedRegionTelemetry(
                id=seed.id,
                name=seed.name,
                watershed=seed.watershed,
                coordinates=seed.coordinates,
                bbox=seed.bbox,
                polygon=seed.polygon,
                area_ha=seed.area_ha,
                canopy_cover_pct=canopy_cover_pct,
                area_loss_ha=area_loss_ha,
                primary_driver=seed.primary_driver,
                recommended_intervention=seed.recommended_intervention,
                before_label=before_label,
                after_label=after_label,
                unet_confidence=unet_confidence,
                ndvi_baseline=ndvi_baseline,
                ndvi_current=ndvi_current,
                ndvi_delta=ndvi_delta,
                severity=severity,
                detected_date=detected_date,
                source="stac" if stac_result.source == "stac" else "fallback",
                updated_at=datetime.now(timezone.utc),
            )

            with self._cache_lock:
                self._telemetry_cache[seed.id] = telemetry

            return telemetry

    async def aget_region_telemetry(
        self,
        region_id: str,
    ) -> CachedRegionTelemetry | None:
        """Return cached telemetry in <30ms on hit, or compute/store on miss."""
        seed = get_region_seed(region_id)
        if seed is None:
            return None

        with self._cache_lock:
            cached = self._telemetry_cache.get(region_id)
        if cached is not None and self._all_chips_exist(region_id):
            return cached

        return await asyncio.to_thread(
            self._compute_and_store_sync,
            seed,
            force_refresh=False,
        )

    async def arefresh_region(self, region_id: str) -> CachedRegionTelemetry | None:
        """Bust telemetry + chip cache for `region_id` and force fresh STAC/U-Net run."""
        seed = get_region_seed(region_id)
        if seed is None:
            return None

        with self._cache_lock:
            self._telemetry_cache.pop(region_id, None)

        for kind in ("before", "after", "mask"):
            path = self.imagery_path(region_id, kind)
            if path.is_file():
                path.unlink(missing_ok=True)

        return await asyncio.to_thread(
            self._compute_and_store_sync,
            seed,
            force_refresh=True,
        )

    async def aget_imagery_file(
        self,
        region_id: str,
        kind: ImageryKind,
    ) -> tuple[Path, str] | None:
        """Return `(chip_path, media_type)` for `kind`, computing chips if absent."""
        seed = get_region_seed(region_id)
        if seed is None:
            return None

        path = self.imagery_path(region_id, kind)
        _, media_type = _IMAGERY_FILE_META[kind]

        if not path.is_file():
            await self.aget_region_telemetry(region_id)

        return path, media_type

    def _get_snapshot_regions(self) -> list[CachedRegionTelemetry]:
        with self._cache_lock:
            snapshots = [
                self._telemetry_cache.get(seed.id) or _seed_to_telemetry(seed)
                for seed in MONITORED_REGIONS
            ]
        return snapshots

    def build_region_detail(
        self,
        telemetry: CachedRegionTelemetry,
        *,
        base_url: str = "",
    ) -> RegionDetail:
        prefix = f"{base_url.rstrip('/')}/api/v1/regions/{telemetry.id}/imagery"
        return RegionDetail(
            id=telemetry.id,
            name=telemetry.name,
            coordinates=telemetry.coordinates,
            bbox=telemetry.bbox,
            area_loss_ha=telemetry.area_loss_ha,
            primary_driver=telemetry.primary_driver,
            recommended_intervention=telemetry.recommended_intervention,
            before_label=telemetry.before_label,
            after_label=telemetry.after_label,
            before_image_url=f"{prefix}/before",
            after_image_url=f"{prefix}/after",
            unet_mask_url=f"{prefix}/mask",
            unet_confidence=telemetry.unet_confidence,
            ndvi_baseline=telemetry.ndvi_baseline,
            ndvi_current=telemetry.ndvi_current,
            ndvi_delta=telemetry.ndvi_delta,
            severity=telemetry.severity,
        )

    def get_overview_metrics(self) -> OverviewMetrics:
        regions = self._get_snapshot_regions()
        monitored_canopy_ha = round(
            sum(r.area_ha * (r.canopy_cover_pct / 100.0) for r in regions),
            1,
        )
        recent_loss_ha = round(sum(r.area_loss_ha for r in regions), 1)
        baseline_loss_ha = sum(seed.area_loss_ha for seed in MONITORED_REGIONS)
        if baseline_loss_ha > 0:
            # Show seeded delta signal when unmodified, or shift relative to live loss.
            delta_vs_baseline = ((recent_loss_ha - baseline_loss_ha) / baseline_loss_ha) * 100.0
            loss_delta_pct = round(4.2 + delta_vs_baseline, 2)
        else:
            loss_delta_pct = 0.0

        active_alert_zones = sum(
            1 for r in regions if r.severity in ("warning", "critical")
        )
        healthy_fraction = sum(1 for r in regions if r.severity == "healthy") / max(
            len(regions), 1
        )
        mean_canopy = sum(r.canopy_cover_pct for r in regions) / max(len(regions), 1)
        mean_ndvi_shift = sum(r.ndvi_delta for r in regions) / max(len(regions), 1)
        recovery_index = round(
            max(
                0.0,
                min(100.0, mean_canopy * 0.72 + healthy_fraction * 25.0 + mean_ndvi_shift * 30.0),
            ),
            1,
        )

        last_updated = max(
            (r.updated_at for r in regions),
            default=datetime.now(timezone.utc),
        )

        return OverviewMetrics(
            monitored_canopy_ha=monitored_canopy_ha,
            recent_loss_ha=recent_loss_ha,
            loss_delta_pct=loss_delta_pct,
            active_alert_zones=active_alert_zones,
            afforestation_recovery_index=recovery_index,
            last_updated=last_updated,
        )

    def get_alerts_geojson(self) -> AlertGeoJSONCollection:
        regions = self._get_snapshot_regions()
        features = [
            AlertGeoJSONFeature(
                type="Feature",
                id=r.id,
                geometry=GeoJSONPolygonGeometry(
                    type="Polygon",
                    coordinates=r.polygon,
                ),
                properties=AlertFeatureProperties(
                    id=r.id,
                    name=r.name,
                    watershed=r.watershed,
                    severity=r.severity,
                    area_ha=r.area_ha,
                    area_loss_ha=r.area_loss_ha,
                    canopy_cover_pct=r.canopy_cover_pct,
                    ndvi_baseline=r.ndvi_baseline,
                    ndvi_current=r.ndvi_current,
                    ndvi_delta=r.ndvi_delta,
                    unet_confidence=r.unet_confidence,
                    primary_driver=r.primary_driver,
                    detected_date=r.detected_date,
                ),
            )
            for r in regions
        ]
        return AlertGeoJSONCollection(type="FeatureCollection", features=features)


@lru_cache
def get_region_cache_service() -> RegionCacheService:
    """Return the cached singleton region cache service."""
    return RegionCacheService()
