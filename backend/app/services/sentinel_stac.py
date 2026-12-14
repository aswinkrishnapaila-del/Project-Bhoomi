"""Zero-cost Sentinel-2 STAC query, windowed COG reader, NDVI, and WebP chip service."""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Literal

import numpy as np
import pystac
import rasterio
from cachetools import TTLCache
from PIL import Image, ImageDraw
from pystac_client import Client
from pystac_client.stac_api_io import StacApiIO
from rasterio.enums import Resampling
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds

from app.core.config import settings

logger = logging.getLogger(__name__)

DEFAULT_COLLECTION = "sentinel-2-l2a"
DEFAULT_MAX_CLOUD_COVER = 20.0
DEFAULT_BASELINE_DATETIME = "2024-06-01T00:00:00Z/2024-10-31T23:59:59Z"
DEFAULT_BASELINE_WIDENED_DATETIME = "2024-01-01T00:00:00Z/2024-12-31T23:59:59Z"
DEFAULT_CURRENT_DATETIME = "2026-01-01T00:00:00Z/2026-12-31T23:59:59Z"
DEFAULT_CURRENT_FALLBACK_DATETIME = "2025-01-01T00:00:00Z/2026-12-31T23:59:59Z"

DEFAULT_CHIP_WIDTH = 512
DEFAULT_CHIP_HEIGHT = 320
DEFAULT_STAC_TIMEOUT_SECONDS = 12.0
DEFAULT_COG_TIMEOUT_SECONDS = 30.0

BBox = tuple[float, float, float, float]


@dataclass(frozen=True, slots=True)
class SceneAssets:
    """Extracted Sentinel-2 L2A STAC item metadata and COG asset URLs."""

    item_id: str
    acquired_at: str
    cloud_cover: float
    red_href: str
    green_href: str | None
    blue_href: str | None
    nir_href: str
    visual_href: str | None


@dataclass(slots=True)
class SentinelComparisonResult:
    """Baseline vs. current Sentinel-2 NDVI metrics and WebP true-color chips."""

    source: Literal["stac", "fallback"]
    bbox: BBox
    baseline_scene: SceneAssets | None
    current_scene: SceneAssets | None
    before_label: str
    after_label: str
    ndvi_baseline: float
    ndvi_current: float
    ndvi_delta: float
    ndvi_baseline_array: np.ndarray
    ndvi_current_array: np.ndarray
    before_webp: bytes
    after_webp: bytes
    warning: str | None = None
    current_bands: dict[str, np.ndarray] | None = None


def _resolve_asset_href(item: pystac.Item, *keys: str) -> str | None:
    for key in keys:
        asset = item.assets.get(key)
        if asset is not None and asset.href:
            return asset.href
    return None


def extract_scene_assets(item: pystac.Item) -> SceneAssets:
    """Extract B04/B03/B02/B08 and visual COG asset hrefs from a Sentinel-2 item."""
    red_href = _resolve_asset_href(item, "red", "B04")
    nir_href = _resolve_asset_href(item, "nir", "B08")
    if not red_href or not nir_href:
        raise ValueError(
            f"STAC item {item.id!r} is missing required red (B04) or nir (B08) assets."
        )

    green_href = _resolve_asset_href(item, "green", "B03")
    blue_href = _resolve_asset_href(item, "blue", "B02")
    visual_href = _resolve_asset_href(item, "visual", "TCI")

    raw_dt = item.datetime.isoformat() if item.datetime else str(
        item.properties.get("datetime", "")
    )
    cloud_cover = float(item.properties.get("eo:cloud_cover", 0.0))

    return SceneAssets(
        item_id=item.id,
        acquired_at=raw_dt[:10] if raw_dt else "unknown",
        cloud_cover=cloud_cover,
        red_href=red_href,
        green_href=green_href,
        blue_href=blue_href,
        nir_href=nir_href,
        visual_href=visual_href,
    )


def _rasterio_env(timeout_seconds: float) -> rasterio.Env:
    connect_timeout = min(max(timeout_seconds, 1.0), 10.0)
    return rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        AWS_NO_SIGN_REQUEST="YES",
        GDAL_HTTP_TIMEOUT=str(int(math.ceil(timeout_seconds))),
        GDAL_HTTP_CONNECTTIMEOUT=str(int(math.ceil(connect_timeout))),
        GDAL_HTTP_MAX_RETRY="2",
        GDAL_HTTP_MULTIPLEX="YES",
        VSI_CACHE="TRUE",
        VSI_CACHE_SIZE="26214400",
    )


def _compute_bounded_shape(
    window_width: float,
    window_height: float,
    max_width: int = DEFAULT_CHIP_WIDTH,
    max_height: int = DEFAULT_CHIP_HEIGHT,
) -> tuple[int, int]:
    """Compute `(out_height, out_width)` bounded within `(max_height, max_width)`."""
    safe_w = max(float(window_width), 1.0)
    safe_h = max(float(window_height), 1.0)
    scale = min(max_width / safe_w, max_height / safe_h, 1.0)
    out_w = max(1, min(max_width, int(round(safe_w * scale))))
    out_h = max(1, min(max_height, int(round(safe_h * scale))))
    return out_h, out_w


def read_cog_window(
    href: str,
    bbox: BBox,
    *,
    indexes: int | list[int] = 1,
    target_shape: tuple[int, int] | None = None,
    max_width: int = DEFAULT_CHIP_WIDTH,
    max_height: int = DEFAULT_CHIP_HEIGHT,
    timeout_seconds: float = DEFAULT_COG_TIMEOUT_SECONDS,
) -> tuple[np.ndarray, float | int | None]:
    """
    Perform a windowed, downsampled read from a Cloud-Optimized GeoTIFF.

    Reprojects WGS84 `bbox` into the raster's native CRS, computes the pixel
    window with `from_bounds`, and constrains memory with `out_shape`.
    """
    with _rasterio_env(timeout_seconds):
        with rasterio.open(href) as src:
            if src.crs is None:
                raise ValueError(f"COG asset {href!r} has no CRS metadata.")

            left, bottom, right, top = transform_bounds("EPSG:4326", src.crs, *bbox)
            clamped_left = max(left, float(src.bounds.left))
            clamped_bottom = max(bottom, float(src.bounds.bottom))
            clamped_right = min(right, float(src.bounds.right))
            clamped_top = min(top, float(src.bounds.top))

            if clamped_left >= clamped_right or clamped_bottom >= clamped_top:
                raise ValueError(
                    f"WGS84 bbox {bbox} does not intersect raster bounds {src.bounds}."
                )

            window = from_bounds(
                clamped_left,
                clamped_bottom,
                clamped_right,
                clamped_top,
                transform=src.transform,
            )

            if target_shape is not None:
                out_h = max(1, min(max_height, int(target_shape[0])))
                out_w = max(1, min(max_width, int(target_shape[1])))
            else:
                out_h, out_w = _compute_bounded_shape(
                    window.width,
                    window.height,
                    max_width=max_width,
                    max_height=max_height,
                )

            out_shape: tuple[int, ...]
            if isinstance(indexes, int):
                out_shape = (out_h, out_w)
            else:
                out_shape = (len(indexes), out_h, out_w)

            data = src.read(
                indexes=indexes,
                window=window,
                out_shape=out_shape,
                resampling=Resampling.bilinear,
                boundless=True,
                fill_value=0,
            )
            return data, src.nodata


def compute_ndvi(nir: np.ndarray, red: np.ndarray) -> np.ndarray:
    """Compute `(nir - red) / (nir + red + 1e-6)` clipped strictly to `[-1.0, 1.0]`."""
    nir_f = nir.astype(np.float32, copy=False)
    red_f = red.astype(np.float32, copy=False)
    ndvi = (nir_f - red_f) / (nir_f + red_f + np.float32(1e-6))
    return np.clip(ndvi, -1.0, 1.0).astype(np.float32, copy=False)


def summarize_ndvi(
    ndvi: np.ndarray,
    valid_mask: np.ndarray | None = None,
) -> float:
    """Compute mean NDVI over valid pixels (falling back to finite mean)."""
    if valid_mask is not None and np.any(valid_mask):
        values = ndvi[valid_mask]
    else:
        values = ndvi[np.isfinite(ndvi)]

    if values.size == 0:
        return 0.0
    return round(float(np.clip(np.nanmean(values), -1.0, 1.0)), 4)


def stretch_rgb_to_uint8(
    red: np.ndarray,
    green: np.ndarray,
    blue: np.ndarray,
) -> np.ndarray:
    """Convert raw spectral bands into an `(H, W, 3)` uint8 RGB image via 2-98% stretch."""
    channels: list[np.ndarray] = []
    for band in (red, green, blue):
        arr = band.astype(np.float32, copy=False)
        nonzero = arr[(arr > 0) & np.isfinite(arr)]
        if nonzero.size > 0:
            low, high = np.percentile(nonzero, (2.0, 98.0))
        else:
            low, high = 0.0, 1.0
        if high <= low:
            high = low + max(float(np.max(arr)), 1.0)
        scaled = np.clip((arr - low) / (high - low), 0.0, 1.0)
        channels.append((scaled * 255.0).astype(np.uint8))
    return np.stack(channels, axis=-1)


def encode_rgb_webp(rgb: np.ndarray, quality: int = 85) -> bytes:
    """Encode a `(H, W, 3)` uint8 RGB array as lossless/high-quality WebP bytes."""
    image = Image.fromarray(rgb, mode="RGB")
    buffer = io.BytesIO()
    image.save(buffer, format="WEBP", quality=quality, method=4)
    return buffer.getvalue()


def _normalize_bbox(bbox: BBox) -> BBox:
    min_lon, min_lat, max_lon, max_lat = bbox
    if min_lon > max_lon or min_lat > max_lat:
        raise ValueError(
            f"Invalid bbox {bbox}: expected (min_lon <= max_lon, min_lat <= max_lat)."
        )
    return (float(min_lon), float(min_lat), float(max_lon), float(max_lat))


def _query_scene_for_window(
    client: Client,
    bbox: BBox,
    datetime_range: str,
    *,
    collection: str = DEFAULT_COLLECTION,
    max_cloud_cover: float = DEFAULT_MAX_CLOUD_COVER,
    prefer_lowest_cloud: bool = False,
) -> SceneAssets | None:
    sortby = (
        [{"field": "properties.eo:cloud_cover", "direction": "asc"}]
        if prefer_lowest_cloud
        else [{"field": "properties.datetime", "direction": "desc"}]
    )
    search = client.search(
        collections=[collection],
        bbox=list(bbox),
        datetime=datetime_range,
        query={"eo:cloud_cover": {"lt": max_cloud_cover}},
        sortby=sortby,
        max_items=8,
    )
    items = list(search.items())
    for item in items:
        try:
            return extract_scene_assets(item)
        except ValueError as exc:
            logger.debug("Skipping incomplete STAC item %s: %s", item.id, exc)
    return None


def _read_scene_bands_and_chip(
    scene: SceneAssets,
    bbox: BBox,
    *,
    target_shape: tuple[int, int] | None = None,
    max_width: int = DEFAULT_CHIP_WIDTH,
    max_height: int = DEFAULT_CHIP_HEIGHT,
    timeout_seconds: float = DEFAULT_COG_TIMEOUT_SECONDS,
) -> tuple[np.ndarray, float, bytes, tuple[int, int], dict[str, np.ndarray]]:
    """Read NIR/Red for NDVI plus a true-color WebP chip from a single Sentinel-2 scene."""
    if target_shape is not None:
        resolved_shape = (
            max(1, min(max_height, int(target_shape[0]))),
            max(1, min(max_width, int(target_shape[1]))),
        )
        with ThreadPoolExecutor(max_workers=3) as pool:
            nir_fut = pool.submit(
                read_cog_window,
                scene.nir_href,
                bbox,
                indexes=1,
                target_shape=resolved_shape,
                max_width=max_width,
                max_height=max_height,
                timeout_seconds=timeout_seconds,
            )
            red_fut = pool.submit(
                read_cog_window,
                scene.red_href,
                bbox,
                indexes=1,
                target_shape=resolved_shape,
                max_width=max_width,
                max_height=max_height,
                timeout_seconds=timeout_seconds,
            )
            vis_fut = (
                pool.submit(
                    read_cog_window,
                    scene.visual_href,
                    bbox,
                    indexes=[1, 2, 3],
                    target_shape=resolved_shape,
                    max_width=max_width,
                    max_height=max_height,
                    timeout_seconds=timeout_seconds,
                )
                if scene.visual_href
                else None
            )
            nir_data, nir_nodata = nir_fut.result()
            red_data, red_nodata = red_fut.result()
    else:
        nir_data, nir_nodata = read_cog_window(
            scene.nir_href,
            bbox,
            indexes=1,
            target_shape=None,
            max_width=max_width,
            max_height=max_height,
            timeout_seconds=timeout_seconds,
        )
        resolved_shape = (int(nir_data.shape[0]), int(nir_data.shape[1]))
        with ThreadPoolExecutor(max_workers=2) as pool:
            red_fut = pool.submit(
                read_cog_window,
                scene.red_href,
                bbox,
                indexes=1,
                target_shape=resolved_shape,
                max_width=max_width,
                max_height=max_height,
                timeout_seconds=timeout_seconds,
            )
            vis_fut = (
                pool.submit(
                    read_cog_window,
                    scene.visual_href,
                    bbox,
                    indexes=[1, 2, 3],
                    target_shape=resolved_shape,
                    max_width=max_width,
                    max_height=max_height,
                    timeout_seconds=timeout_seconds,
                )
                if scene.visual_href
                else None
            )
            red_data, red_nodata = red_fut.result()

    valid_mask = (nir_data > 0) | (red_data > 0)
    if nir_nodata is not None:
        valid_mask &= nir_data != nir_nodata
    if red_nodata is not None:
        valid_mask &= red_data != red_nodata

    ndvi_arr = compute_ndvi(nir_data, red_data)
    ndvi_mean = summarize_ndvi(ndvi_arr, valid_mask=valid_mask)

    rgb_uint8: np.ndarray | None = None
    if vis_fut is not None:
        try:
            visual_data, _ = vis_fut.result()
            rgb_uint8 = np.transpose(visual_data, (1, 2, 0)).astype(
                np.uint8, copy=False
            )
        except Exception as exc:
            logger.warning(
                "Visual COG read failed for %s (%s); synthesizing from B04/B03/B02.",
                scene.item_id,
                exc,
            )

    green_data: np.ndarray | None = None
    blue_data: np.ndarray | None = None
    if rgb_uint8 is None:
        if scene.green_href and scene.blue_href:
            green_data, _ = read_cog_window(
                scene.green_href,
                bbox,
                indexes=1,
                target_shape=resolved_shape,
                max_width=max_width,
                max_height=max_height,
                timeout_seconds=timeout_seconds,
            )
            blue_data, _ = read_cog_window(
                scene.blue_href,
                bbox,
                indexes=1,
                target_shape=resolved_shape,
                max_width=max_width,
                max_height=max_height,
                timeout_seconds=timeout_seconds,
            )
            rgb_uint8 = stretch_rgb_to_uint8(red_data, green_data, blue_data)
        else:
            rgb_uint8 = stretch_rgb_to_uint8(red_data, nir_data, red_data)

    if green_data is None:
        green_data = (rgb_uint8[:, :, 1].astype(np.float32) / 255.0) * 0.25
    if blue_data is None:
        blue_data = (rgb_uint8[:, :, 2].astype(np.float32) / 255.0) * 0.25

    bands = {
        "red": red_data,
        "green": green_data,
        "blue": blue_data,
        "nir": nir_data,
    }
    chip_webp = encode_rgb_webp(rgb_uint8)
    return ndvi_arr, ndvi_mean, chip_webp, resolved_shape, bands


def _render_fallback_chip(
    bbox: BBox,
    *,
    variant: Literal["before", "after"],
    width: int = DEFAULT_CHIP_WIDTH,
    height: int = DEFAULT_CHIP_HEIGHT,
) -> bytes:
    """Render deterministic dark-slate/canopy synthetic Sentinel-2 WebP imagery."""
    digest = hashlib.sha256(
        f"{bbox[0]:.4f}:{bbox[1]:.4f}:{bbox[2]:.4f}:{bbox[3]:.4f}:{variant}".encode(
            "ascii"
        )
    ).digest()

    y_idx = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None]
    x_idx = np.linspace(0.0, 1.0, width, dtype=np.float32)[None, :]
    phase = (digest[0] / 255.0) * math.pi * 2.0

    canopy_wave = (
        0.5
        + 0.25 * np.sin(x_idx * 9.0 + phase) * np.cos(y_idx * 7.0 - phase)
        + 0.15 * np.sin((x_idx + y_idx) * 18.0 + phase * 0.5)
    )

    if variant == "before":
        r = np.clip(14.0 + canopy_wave * 24.0, 0, 255)
        g = np.clip(46.0 + canopy_wave * 78.0, 0, 255)
        b = np.clip(32.0 + canopy_wave * 34.0, 0, 255)
    else:
        clearing_mask = (
            ((x_idx - 0.54) ** 2 / 0.085 + (y_idx - 0.52) ** 2 / 0.11) < 1.0
        ).astype(np.float32)
        r = np.clip(16.0 + canopy_wave * 22.0 + clearing_mask * 92.0, 0, 255)
        g = np.clip(44.0 + canopy_wave * 66.0 - clearing_mask * 26.0, 0, 255)
        b = np.clip(30.0 + canopy_wave * 28.0 - clearing_mask * 12.0, 0, 255)

    rgb = np.stack([r, g, b], axis=-1).astype(np.uint8)
    img = Image.fromarray(rgb, mode="RGB")
    draw = ImageDraw.Draw(img)

    grid_color = (28, 52, 43)
    for gx in range(64, width, 64):
        draw.line([(gx, 0), (gx, height)], fill=grid_color, width=1)
    for gy in range(64, height, 64):
        draw.line([(0, gy), (width, gy)], fill=grid_color, width=1)

    buffer = io.BytesIO()
    img.save(buffer, format="WEBP", quality=85, method=4)
    return buffer.getvalue()


def _build_fallback_result(
    bbox: BBox,
    reason: str,
    *,
    width: int = DEFAULT_CHIP_WIDTH,
    height: int = DEFAULT_CHIP_HEIGHT,
) -> SentinelComparisonResult:
    """Return deterministic NDVI arrays, metrics, and WebP chips when STAC/COG fails."""
    logger.warning("Using deterministic Sentinel-2 fallback for %s: %s", bbox, reason)

    digest = hashlib.sha256(
        f"{bbox[0]:.4f},{bbox[1]:.4f},{bbox[2]:.4f},{bbox[3]:.4f}".encode("ascii")
    ).digest()

    y_idx = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None]
    x_idx = np.linspace(0.0, 1.0, width, dtype=np.float32)[None, :]
    noise = 0.04 * np.sin(x_idx * 10.0 + digest[1] * 0.1) * np.cos(y_idx * 8.0)

    baseline_base = 0.72 + (digest[2] % 14) * 0.01
    ndvi_baseline_arr = np.clip(baseline_base + noise, -1.0, 1.0).astype(np.float32)

    severity_roll = digest[3] % 3
    if severity_roll == 0:
        drop_center = 0.02
    elif severity_roll == 1:
        drop_center = 0.12
    else:
        drop_center = 0.29

    disturbance = (
        ((x_idx - 0.54) ** 2 / 0.085 + (y_idx - 0.52) ** 2 / 0.11) < 1.0
    ).astype(np.float32)
    ndvi_current_arr = np.clip(
        ndvi_baseline_arr - disturbance * drop_center - drop_center * 0.18,
        -1.0,
        1.0,
    ).astype(np.float32)

    ndvi_baseline = round(float(np.mean(ndvi_baseline_arr)), 4)
    ndvi_current = round(float(np.mean(ndvi_current_arr)), 4)
    ndvi_delta = round(ndvi_current - ndvi_baseline, 4)

    return SentinelComparisonResult(
        source="fallback",
        bbox=bbox,
        baseline_scene=None,
        current_scene=None,
        before_label="2024 Baseline (Fallback)",
        after_label="2026 Current (Fallback)",
        ndvi_baseline=ndvi_baseline,
        ndvi_current=ndvi_current,
        ndvi_delta=ndvi_delta,
        ndvi_baseline_array=ndvi_baseline_arr,
        ndvi_current_array=ndvi_current_arr,
        before_webp=_render_fallback_chip(bbox, variant="before", width=width, height=height),
        after_webp=_render_fallback_chip(bbox, variant="after", width=width, height=height),
        warning=reason,
    )


def _write_chips_if_requested(
    result: SentinelComparisonResult,
    output_dir: Path | None,
) -> None:
    if output_dir is None:
        return
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "before.webp").write_bytes(result.before_webp)
    (output_dir / "after.webp").write_bytes(result.after_webp)


class SentinelStacService:
    """Queries Element 84 Earth Search and runs bounded windowed Sentinel-2 COG reads."""

    def __init__(
        self,
        *,
        stac_api_url: str | None = None,
        collection: str = DEFAULT_COLLECTION,
        cache_ttl_seconds: int | None = None,
        stac_timeout_seconds: float = DEFAULT_STAC_TIMEOUT_SECONDS,
        cog_timeout_seconds: float = DEFAULT_COG_TIMEOUT_SECONDS,
    ) -> None:
        self.stac_api_url = stac_api_url or settings.STAC_API_URL
        self.collection = collection
        self.stac_timeout_seconds = stac_timeout_seconds
        self.cog_timeout_seconds = cog_timeout_seconds
        ttl = (
            settings.CACHE_TTL_SECONDS
            if cache_ttl_seconds is None
            else cache_ttl_seconds
        )
        self._cache: TTLCache[tuple[object, ...], SentinelComparisonResult] = TTLCache(
            maxsize=64,
            ttl=max(1, ttl),
        )
        self._cache_lock = Lock()

    def _open_client(self) -> Client:
        stac_io = StacApiIO(
            timeout=self.stac_timeout_seconds,
            max_retries=2,
        )
        return Client.open(self.stac_api_url, stac_io=stac_io)

    def _fetch_baseline(
        self,
        bbox: BBox,
        baseline_datetime: str,
        max_cloud_cover: float,
    ) -> SceneAssets | None:
        client = self._open_client()
        baseline = _query_scene_for_window(
            client,
            bbox,
            baseline_datetime,
            collection=self.collection,
            max_cloud_cover=max_cloud_cover,
            prefer_lowest_cloud=True,
        )
        if baseline is None and baseline_datetime == DEFAULT_BASELINE_DATETIME:
            baseline = _query_scene_for_window(
                client,
                bbox,
                DEFAULT_BASELINE_WIDENED_DATETIME,
                collection=self.collection,
                max_cloud_cover=max_cloud_cover,
                prefer_lowest_cloud=True,
            )
        return baseline

    def _fetch_current(
        self,
        bbox: BBox,
        current_datetime: str,
        max_cloud_cover: float,
    ) -> SceneAssets | None:
        client = self._open_client()
        current = _query_scene_for_window(
            client,
            bbox,
            current_datetime,
            collection=self.collection,
            max_cloud_cover=max_cloud_cover,
            prefer_lowest_cloud=False,
        )
        if current is None and current_datetime == DEFAULT_CURRENT_DATETIME:
            current = _query_scene_for_window(
                client,
                bbox,
                DEFAULT_CURRENT_FALLBACK_DATETIME,
                collection=self.collection,
                max_cloud_cover=max_cloud_cover,
                prefer_lowest_cloud=False,
            )
        return current

    def fetch_scene_pair(
        self,
        bbox: BBox,
        *,
        baseline_datetime: str = DEFAULT_BASELINE_DATETIME,
        current_datetime: str = DEFAULT_CURRENT_DATETIME,
        max_cloud_cover: float = DEFAULT_MAX_CLOUD_COVER,
    ) -> tuple[SceneAssets, SceneAssets]:
        """Query Element 84 Earth Search for 2024 baseline and 2026 current low-cloud passes."""
        with ThreadPoolExecutor(max_workers=2) as pool:
            base_fut = pool.submit(
                self._fetch_baseline,
                bbox,
                baseline_datetime,
                max_cloud_cover,
            )
            curr_fut = pool.submit(
                self._fetch_current,
                bbox,
                current_datetime,
                max_cloud_cover,
            )
            baseline = base_fut.result()
            current = curr_fut.result()

        if baseline is None or current is None:
            missing = "baseline" if baseline is None else "current"
            raise LookupError(
                f"No low-cloud (<{max_cloud_cover:.0f}%) Sentinel-2 {missing} scene found for bbox {bbox}."
            )

        return baseline, current

    def get_comparison_for_bbox(
        self,
        bbox: BBox,
        *,
        baseline_datetime: str = DEFAULT_BASELINE_DATETIME,
        current_datetime: str = DEFAULT_CURRENT_DATETIME,
        max_cloud_cover: float = DEFAULT_MAX_CLOUD_COVER,
        target_shape: tuple[int, int] | None = None,
        max_width: int = DEFAULT_CHIP_WIDTH,
        max_height: int = DEFAULT_CHIP_HEIGHT,
        output_dir: Path | None = None,
        bypass_cache: bool = False,
    ) -> SentinelComparisonResult:
        """
        Compute before/after NDVI metrics and WebP imagery chips for `bbox`.

        Returns cached or live STAC/COG output, falling back gracefully on timeout
        or missing scenes without raising 500 errors.
        """
        normalized_bbox = _normalize_bbox(bbox)
        cache_key = (
            tuple(round(coord, 5) for coord in normalized_bbox),
            baseline_datetime,
            current_datetime,
            round(max_cloud_cover, 2),
            target_shape,
            max_width,
            max_height,
        )

        if not bypass_cache:
            with self._cache_lock:
                cached = self._cache.get(cache_key)
            if cached is not None:
                _write_chips_if_requested(cached, output_dir)
                return cached

        try:
            baseline_scene, current_scene = self.fetch_scene_pair(
                normalized_bbox,
                baseline_datetime=baseline_datetime,
                current_datetime=current_datetime,
                max_cloud_cover=max_cloud_cover,
            )

            if target_shape is not None:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    base_fut = pool.submit(
                        _read_scene_bands_and_chip,
                        baseline_scene,
                        normalized_bbox,
                        target_shape=target_shape,
                        max_width=max_width,
                        max_height=max_height,
                        timeout_seconds=self.cog_timeout_seconds,
                    )
                    curr_fut = pool.submit(
                        _read_scene_bands_and_chip,
                        current_scene,
                        normalized_bbox,
                        target_shape=target_shape,
                        max_width=max_width,
                        max_height=max_height,
                        timeout_seconds=self.cog_timeout_seconds,
                    )
                    baseline_arr, ndvi_baseline, before_webp, _, _ = base_fut.result()
                    current_arr, ndvi_current, after_webp, _, current_bands = curr_fut.result()
            else:
                baseline_arr, ndvi_baseline, before_webp, chip_shape, _ = (
                    _read_scene_bands_and_chip(
                        baseline_scene,
                        normalized_bbox,
                        target_shape=None,
                        max_width=max_width,
                        max_height=max_height,
                        timeout_seconds=self.cog_timeout_seconds,
                    )
                )

                current_arr, ndvi_current, after_webp, _, current_bands = (
                    _read_scene_bands_and_chip(
                        current_scene,
                        normalized_bbox,
                        target_shape=chip_shape,
                        max_width=max_width,
                        max_height=max_height,
                        timeout_seconds=self.cog_timeout_seconds,
                    )
                )

            ndvi_delta = round(ndvi_current - ndvi_baseline, 4)

            result = SentinelComparisonResult(
                source="stac",
                bbox=normalized_bbox,
                baseline_scene=baseline_scene,
                current_scene=current_scene,
                before_label=f"{baseline_scene.acquired_at[:4]} Baseline",
                after_label=f"{current_scene.acquired_at[:4]} Current",
                ndvi_baseline=ndvi_baseline,
                ndvi_current=ndvi_current,
                ndvi_delta=ndvi_delta,
                ndvi_baseline_array=baseline_arr,
                ndvi_current_array=current_arr,
                before_webp=before_webp,
                after_webp=after_webp,
                current_bands=current_bands,
            )
        except Exception as exc:
            result = _build_fallback_result(
                normalized_bbox,
                str(exc),
                width=max_width,
                height=max_height,
            )

        with self._cache_lock:
            self._cache[cache_key] = result

        _write_chips_if_requested(result, output_dir)
        return result

    async def aget_comparison_for_bbox(
        self,
        bbox: BBox,
        *,
        baseline_datetime: str = DEFAULT_BASELINE_DATETIME,
        current_datetime: str = DEFAULT_CURRENT_DATETIME,
        max_cloud_cover: float = DEFAULT_MAX_CLOUD_COVER,
        target_shape: tuple[int, int] | None = None,
        max_width: int = DEFAULT_CHIP_WIDTH,
        max_height: int = DEFAULT_CHIP_HEIGHT,
        output_dir: Path | None = None,
        bypass_cache: bool = False,
    ) -> SentinelComparisonResult:
        """Async wrapper executing STAC/COG I/O off the FastAPI event loop."""
        return await asyncio.to_thread(
            self.get_comparison_for_bbox,
            bbox,
            baseline_datetime=baseline_datetime,
            current_datetime=current_datetime,
            max_cloud_cover=max_cloud_cover,
            target_shape=target_shape,
            max_width=max_width,
            max_height=max_height,
            output_dir=output_dir,
            bypass_cache=bypass_cache,
        )


@lru_cache
def get_sentinel_stac_service() -> SentinelStacService:
    """Return the cached singleton Sentinel-2 STAC service instance."""
    return SentinelStacService()
