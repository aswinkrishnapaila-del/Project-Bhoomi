"""Hybrid U-Net deforestation segmentation and transparent RGBA mask engine."""

from __future__ import annotations

import asyncio
import io
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Literal

import numpy as np
from PIL import Image, ImageFilter

from app.core.config import settings

logger = logging.getLogger(__name__)

DEFAULT_MASK_WIDTH = 512
DEFAULT_MASK_HEIGHT = 320
ONNX_INPUT_SIZE = 256

SEVERE_CORAL_RGBA: tuple[int, int, int, int] = (239, 68, 68, 200)
SEVERE_PERIMETER_RGBA: tuple[int, int, int, int] = (252, 165, 165, 245)  # #fca5a5
MODERATE_AMBER_RGBA: tuple[int, int, int, int] = (245, 158, 11, 165)

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
_ONNX_SESSION_LOCK = Lock()
_ONNX_SESSIONS: dict[Path, object] = {}


@dataclass(slots=True)
class UnetSegmentationResult:
    """Segmentation probability map, binary loss masks, confidence, and RGBA PNG."""

    mode: Literal["onnx", "spectral"]
    engine: Literal["unet-onnx", "spectral-fallback"]
    probability_map: np.ndarray
    severe_mask: np.ndarray
    moderate_mask: np.ndarray
    unet_confidence: float
    loss_fraction: float
    mask_png: bytes


def _resolve_model_path(raw_path: str | Path) -> Path:
    candidate = Path(raw_path)
    if candidate.is_absolute() or candidate.exists():
        return candidate
    backend_relative = _BACKEND_ROOT / candidate
    return backend_relative


def _resize_float_grid(
    grid: np.ndarray,
    target_height: int,
    target_width: int,
) -> np.ndarray:
    if grid.shape == (target_height, target_width):
        return grid.astype(np.float32, copy=False)
    img = Image.fromarray(grid.astype(np.float32, copy=False), mode="F")
    resized = img.resize((target_width, target_height), resample=Image.Resampling.BILINEAR)
    return np.asarray(resized, dtype=np.float32)


def _resize_bool_mask(
    mask: np.ndarray,
    target_height: int,
    target_width: int,
) -> np.ndarray:
    if mask.shape == (target_height, target_width):
        return mask.astype(bool, copy=False)
    img = Image.fromarray((mask.astype(np.uint8) * 255), mode="L")
    resized = img.resize((target_width, target_height), resample=Image.Resampling.NEAREST)
    return np.asarray(resized, dtype=np.uint8) > 127


def smooth_binary_mask(mask: np.ndarray, kernel_size: int = 3) -> np.ndarray:
    """Apply morphological closing + median despeckle to a boolean mask via Pillow."""
    if not np.any(mask):
        return np.zeros(mask.shape, dtype=bool)
    img = Image.fromarray((mask.astype(np.uint8) * 255), mode="L")
    closed = img.filter(ImageFilter.MaxFilter(size=kernel_size)).filter(
        ImageFilter.MinFilter(size=kernel_size)
    )
    despeckled = closed.filter(ImageFilter.MedianFilter(size=kernel_size))
    return np.asarray(despeckled, dtype=np.uint8) > 127


def _extract_inner_perimeter(mask: np.ndarray) -> np.ndarray:
    """Extract a crisp 1px interior contour around `True` regions of `mask`."""
    if not np.any(mask):
        return np.zeros(mask.shape, dtype=bool)
    img = Image.fromarray((mask.astype(np.uint8) * 255), mode="L")
    eroded = np.asarray(img.filter(ImageFilter.MinFilter(size=3)), dtype=np.uint8) > 127
    # Mark edges touching array boundaries as perimeter when the polygon hits the chip edge.
    h, w = mask.shape
    if h >= 1 and w >= 1:
        eroded[0, :] = False
        eroded[-1, :] = False
        eroded[:, 0] = False
        eroded[:, -1] = False
    return mask & (~eroded)


def render_rgba_mask(
    severe_mask: np.ndarray,
    moderate_mask: np.ndarray | None = None,
    *,
    output_size: tuple[int, int] = (DEFAULT_MASK_WIDTH, DEFAULT_MASK_HEIGHT),
) -> bytes:
    """
    Render severe and moderate loss masks into a transparent `512x320` RGBA PNG.

    - Severe loss: translucent coral `rgba(239, 68, 68, 200)` + `#fca5a5` perimeter.
    - Moderate stress: translucent amber `rgba(245, 158, 11, 165)`.
    - Unchanged/healthy: fully transparent `rgba(0, 0, 0, 0)`.
    """
    target_width, target_height = output_size
    severe = _resize_bool_mask(severe_mask, target_height, target_width)
    if moderate_mask is not None:
        moderate = _resize_bool_mask(moderate_mask, target_height, target_width) & (~severe)
    else:
        moderate = np.zeros((target_height, target_width), dtype=bool)

    rgba = np.zeros((target_height, target_width, 4), dtype=np.uint8)
    rgba[moderate] = MODERATE_AMBER_RGBA
    rgba[severe] = SEVERE_CORAL_RGBA

    perimeter = _extract_inner_perimeter(severe)
    rgba[perimeter] = SEVERE_PERIMETER_RGBA

    buffer = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def run_spectral_detector(
    ndvi_baseline: np.ndarray,
    ndvi_current: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """
    Physically grounded zero-config spectral deforestation detector.

    Identifies severe canopy clearing where `ndvi_baseline >= 0.45` and
    `ndvi_delta <= -0.15`, smooths masks morphologically via Pillow/numpy, and
    returns `(probability_map, severe_mask, moderate_mask, unet_confidence)` with
    confidence calibrated cleanly in `[0.72, 0.96]`.
    """
    base = np.nan_to_num(ndvi_baseline.astype(np.float32, copy=False), nan=0.0)
    curr = np.nan_to_num(ndvi_current.astype(np.float32, copy=False), nan=0.0)
    delta = curr - base

    forested_baseline = base >= 0.45
    severe_raw = forested_baseline & (delta <= -0.15)
    moderate_raw = forested_baseline & (delta <= -0.05) & (~severe_raw)

    severe_mask = smooth_binary_mask(severe_raw)
    moderate_mask = smooth_binary_mask(moderate_raw) & (~severe_mask)

    # Map NDVI change cleanly into [0, 1] deforestation probability.
    raw_prob = np.zeros(base.shape, dtype=np.float32)
    raw_prob = np.where(
        forested_baseline,
        np.clip((-delta - 0.02) / 0.30, 0.0, 1.0),
        np.float32(0.02),
    ).astype(np.float32)
    raw_prob[severe_mask] = np.clip(
        0.70 + ((-delta[severe_mask] - 0.15) / 0.35) * 0.28,
        0.70,
        0.98,
    )
    raw_prob[moderate_mask] = np.clip(
        0.38 + ((-delta[moderate_mask] - 0.05) / 0.10) * 0.26,
        0.38,
        0.64,
    )
    probability_map = np.clip(raw_prob, 0.0, 1.0).astype(np.float32)

    if np.any(severe_mask):
        severity_strength = float(np.mean(np.clip(-delta[severe_mask] - 0.15, 0.0, 0.40)))
        area_support = min(float(np.mean(severe_mask)) * 0.35, 0.06)
        confidence = 0.80 + severity_strength * 0.32 + area_support
    elif np.any(moderate_mask):
        stress_strength = float(np.mean(np.clip(-delta[moderate_mask] - 0.05, 0.0, 0.10)))
        confidence = 0.74 + stress_strength * 0.85
    else:
        forest_fraction = float(np.mean(forested_baseline))
        stability = float(
            np.mean(np.clip(1.0 - np.abs(delta[forested_baseline]), 0.0, 1.0))
            if np.any(forested_baseline)
            else 0.65
        )
        confidence = 0.76 + 0.10 * forest_fraction + 0.08 * stability

    calibrated_confidence = round(float(np.clip(confidence, 0.72, 0.96)), 4)
    return probability_map, severe_mask, moderate_mask, calibrated_confidence


def _normalize_reflectance(band: np.ndarray) -> np.ndarray:
    arr = np.nan_to_num(band.astype(np.float32, copy=False), nan=0.0)
    if arr.size > 0 and float(np.max(arr)) > 1.5:
        arr = arr / 10000.0
    return np.clip(arr, 0.0, 1.0).astype(np.float32)


def _prepare_onnx_tensor(
    ndvi_baseline: np.ndarray,
    ndvi_current: np.ndarray,
    *,
    baseline_bands: Mapping[str, np.ndarray] | None,
    current_bands: Mapping[str, np.ndarray] | None,
    expected_channels: int,
    input_size: int = ONNX_INPUT_SIZE,
) -> np.ndarray:
    """Build `[1, C, 256, 256]` float32 tensor from Sentinel-2 bands and NDVI delta."""
    ndvi_delta = np.clip(
        ndvi_current.astype(np.float32, copy=False)
        - ndvi_baseline.astype(np.float32, copy=False),
        -1.0,
        1.0,
    )

    def _band_or_proxy(
        band_map: Mapping[str, np.ndarray] | None,
        key: str,
        ndvi_ref: np.ndarray,
    ) -> np.ndarray:
        if band_map is not None and key in band_map:
            return _normalize_reflectance(band_map[key])
        # Safe normalized proxy when only NDVI arrays are supplied.
        if key == "nir":
            return np.clip((ndvi_ref + 1.0) * 0.45, 0.0, 1.0).astype(np.float32)
        if key == "red":
            return np.clip((1.0 - ndvi_ref) * 0.25, 0.0, 1.0).astype(np.float32)
        return np.clip(0.08 + np.maximum(ndvi_ref, 0.0) * 0.08, 0.0, 1.0).astype(np.float32)

    curr_stack = [
        _band_or_proxy(current_bands, "red", ndvi_current),
        _band_or_proxy(current_bands, "green", ndvi_current),
        _band_or_proxy(current_bands, "blue", ndvi_current),
        _band_or_proxy(current_bands, "nir", ndvi_current),
    ]
    base_stack = [
        _band_or_proxy(baseline_bands, "red", ndvi_baseline),
        _band_or_proxy(baseline_bands, "green", ndvi_baseline),
        _band_or_proxy(baseline_bands, "blue", ndvi_baseline),
        _band_or_proxy(baseline_bands, "nir", ndvi_baseline),
    ]

    if expected_channels == 5:
        raw_channels = [*curr_stack, ndvi_delta]
    else:
        raw_channels = [*base_stack, *curr_stack, ndvi_delta]
        while len(raw_channels) < expected_channels:
            raw_channels.append(ndvi_current.astype(np.float32, copy=False))
        raw_channels = raw_channels[:expected_channels]

    resized_channels = [
        _resize_float_grid(ch, input_size, input_size) for ch in raw_channels
    ]
    tensor = np.stack(resized_channels, axis=0)[None, ...].astype(np.float32, copy=False)
    return tensor


class UnetEngine:
    """Runs ONNX U-Net inference when weights exist, else physical spectral detection."""

    def __init__(self, model_path: str | Path | None = None) -> None:
        raw_path = model_path if model_path is not None else settings.UNET_MODEL_PATH
        self.model_path = _resolve_model_path(raw_path)
        self._session: object | None = None
        self._session_loaded = False

    def has_onnx_weights(self) -> bool:
        return self.model_path.is_file()

    def _get_onnx_session(self) -> object | None:
        if self._session_loaded:
            return self._session
        self._session_loaded = True

        if not self.has_onnx_weights():
            return None

        resolved_path = self.model_path.resolve()
        with _ONNX_SESSION_LOCK:
            cached = _ONNX_SESSIONS.get(resolved_path)
            if cached is not None:
                self._session = cached
                return cached

            try:
                import onnxruntime as ort

                sess_options = ort.SessionOptions()
                sess_options.intra_op_num_threads = 1
                sess_options.inter_op_num_threads = 1
                session = ort.InferenceSession(
                    str(resolved_path),
                    sess_options=sess_options,
                    providers=["CPUExecutionProvider"],
                )
                _ONNX_SESSIONS[resolved_path] = session
                self._session = session
                logger.info("Loaded U-Net ONNX model from %s", resolved_path)
            except Exception as exc:
                logger.warning(
                    "Could not initialize ONNX Runtime for %s (%s); falling back to spectral detector.",
                    resolved_path,
                    exc,
                )
                self._session = None

        return self._session

    def _run_onnx_inference(
        self,
        ndvi_baseline: np.ndarray,
        ndvi_current: np.ndarray,
        *,
        baseline_bands: Mapping[str, np.ndarray] | None,
        current_bands: Mapping[str, np.ndarray] | None,
        output_shape: tuple[int, int] | None = None,
    ) -> tuple[np.ndarray, float]:
        session = self._get_onnx_session()
        if session is None:
            raise RuntimeError("ONNX Runtime session is unavailable.")

        input_meta = session.get_inputs()[0]
        raw_c = input_meta.shape[1] if len(input_meta.shape) >= 2 else 5
        expected_channels = int(raw_c) if isinstance(raw_c, int) and raw_c > 0 else 5
        raw_h = input_meta.shape[2] if len(input_meta.shape) >= 4 else ONNX_INPUT_SIZE
        input_size = int(raw_h) if isinstance(raw_h, int) and raw_h > 0 else ONNX_INPUT_SIZE

        input_tensor = _prepare_onnx_tensor(
            ndvi_baseline,
            ndvi_current,
            baseline_bands=baseline_bands,
            current_bands=current_bands,
            expected_channels=expected_channels,
            input_size=input_size,
        )

        outputs = session.run(None, {input_meta.name: input_tensor})
        raw_output = np.asarray(outputs[0], dtype=np.float32)
        prob_2d = np.squeeze(raw_output)
        if prob_2d.ndim == 3:
            # Handle multi-class logits/probabilities ([2, H, W]) -> class 1 change channel
            prob_2d = prob_2d[-1]
        if prob_2d.ndim != 2:
            raise ValueError(f"Unexpected ONNX output shape: {raw_output.shape}")

        # Convert logits to [0, 1] probabilities if values fall outside [0, 1].
        if float(np.min(prob_2d)) < 0.0 or float(np.max(prob_2d)) > 1.0:
            prob_2d = 1.0 / (1.0 + np.exp(-np.clip(prob_2d, -30.0, 30.0)))
        prob_2d = np.clip(prob_2d, 0.0, 1.0).astype(np.float32)

        target_h, target_w = output_shape if output_shape is not None else ndvi_current.shape
        prob_map = _resize_float_grid(prob_2d, target_h, target_w)
        prob_map = np.clip(prob_map, 0.0, 1.0).astype(np.float32)

        positive = prob_map >= 0.5
        if np.any(positive):
            mean_conf = float(np.mean(prob_map[positive]))
        else:
            mean_conf = float(np.mean(1.0 - prob_map))
        return prob_map, round(float(np.clip(mean_conf, 0.0, 1.0)), 4)

    def predict(
        self,
        ndvi_baseline: np.ndarray,
        ndvi_current: np.ndarray,
        *,
        baseline_bands: Mapping[str, np.ndarray] | None = None,
        current_bands: Mapping[str, np.ndarray] | None = None,
        mask_size: tuple[int, int] = (DEFAULT_MASK_WIDTH, DEFAULT_MASK_HEIGHT),
        output_path: Path | None = None,
    ) -> UnetSegmentationResult:
        """Run deforestation segmentation and render a pixel-aligned transparent RGBA PNG."""
        if ndvi_baseline.shape != ndvi_current.shape:
            raise ValueError(
                f"ndvi_baseline {ndvi_baseline.shape} and ndvi_current {ndvi_current.shape} shapes must match."
            )

        mode: Literal["onnx", "spectral"] = "spectral"
        engine: Literal["unet-onnx", "spectral-fallback"] = "spectral-fallback"
        if self.has_onnx_weights():
            try:
                probability_map, confidence = self._run_onnx_inference(
                    ndvi_baseline,
                    ndvi_current,
                    baseline_bands=baseline_bands,
                    current_bands=current_bands,
                    output_shape=(mask_size[1], mask_size[0]),
                )
                severe_mask = smooth_binary_mask(probability_map >= 0.65)
                moderate_mask = smooth_binary_mask(
                    (probability_map >= 0.35) & (~severe_mask)
                ) & (~severe_mask)
                mode = "onnx"
                engine = "unet-onnx"
            except Exception as exc:
                logger.warning(
                    "ONNX inference failed (%s); using zero-config spectral detector.",
                    exc,
                )
                probability_map, severe_mask, moderate_mask, confidence = (
                    run_spectral_detector(ndvi_baseline, ndvi_current)
                )
        else:
            probability_map, severe_mask, moderate_mask, confidence = (
                run_spectral_detector(ndvi_baseline, ndvi_current)
            )

        mask_png = render_rgba_mask(
            severe_mask,
            moderate_mask,
            output_size=mask_size,
        )

        if output_path is not None:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_bytes(mask_png)

        loss_fraction = round(float(np.mean(severe_mask)) if severe_mask.size else 0.0, 4)

        return UnetSegmentationResult(
            mode=mode,
            engine=engine,
            probability_map=probability_map,
            severe_mask=severe_mask,
            moderate_mask=moderate_mask,
            unet_confidence=confidence,
            loss_fraction=loss_fraction,
            mask_png=mask_png,
        )

    async def apredict(
        self,
        ndvi_baseline: np.ndarray,
        ndvi_current: np.ndarray,
        *,
        baseline_bands: Mapping[str, np.ndarray] | None = None,
        current_bands: Mapping[str, np.ndarray] | None = None,
        mask_size: tuple[int, int] = (DEFAULT_MASK_WIDTH, DEFAULT_MASK_HEIGHT),
        output_path: Path | None = None,
    ) -> UnetSegmentationResult:
        """Async wrapper executing mask inference and PNG encoding off the event loop."""
        return await asyncio.to_thread(
            self.predict,
            ndvi_baseline,
            ndvi_current,
            baseline_bands=baseline_bands,
            current_bands=current_bands,
            mask_size=mask_size,
            output_path=output_path,
        )


@lru_cache
def get_unet_engine() -> UnetEngine:
    """Return the cached singleton U-Net segmentation engine."""
    return UnetEngine()
