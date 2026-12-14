"""Prepare 256x256 Sentinel-2 L2A 5-channel change patches for U-Net training."""

from __future__ import annotations

import argparse
import logging
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
from pystac_client import Client
from rasterio.enums import Resampling
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import from_bounds

logger = logging.getLogger(__name__)

STAC_API_URL = "https://earth-search.aws.element84.com/v1"
PATCH_SIZE = 256


@dataclass(frozen=True, slots=True)
class BiomePatchSpec:
    name: str
    bbox: tuple[float, float, float, float]  # (min_lon, min_lat, max_lon, max_lat)
    baseline_window: str = "2024-06-01T00:00:00Z/2024-10-31T23:59:59Z"
    current_window: str = "2026-01-01T00:00:00Z/2026-12-31T23:59:59Z"


DEFAULT_BIOME_PATCHES: tuple[BiomePatchSpec, ...] = (
    BiomePatchSpec("amazon_rondonia", (-63.16, -9.85, -62.92, -9.60)),
    BiomePatchSpec("amazon_para", (-55.20, -6.95, -54.96, -6.71)),
    BiomePatchSpec("western_ghats_wayanad", (76.04, 11.59, 76.28, 11.77)),
    BiomePatchSpec("eastern_ghats_vizag", (82.76, 17.83, 83.00, 18.01)),
    BiomePatchSpec("borneo_kalimantan", (113.76, -2.51, 114.00, -2.33)),
    BiomePatchSpec("congo_ituri", (28.44, 1.35, 28.68, 1.53)),
    BiomePatchSpec("sundarbans_edge", (88.82, 21.75, 89.06, 21.93)),
)


def _asset_href(item, *keys: str) -> str:
    for key in keys:
        asset = item.assets.get(key)
        if asset is not None and asset.href:
            return asset.href
    raise KeyError(f"STAC item {item.id!r} missing any asset of {keys}")


def _query_best_item(
    client: Client,
    bbox: tuple[float, float, float, float],
    datetime_range: str,
    max_cloud: float = 15.0,
):
    search = client.search(
        collections=["sentinel-2-l2a"],
        bbox=list(bbox),
        datetime=datetime_range,
        query={"eo:cloud_cover": {"lt": max_cloud}},
        sortby=[{"field": "properties.eo:cloud_cover", "direction": "asc"}],
        max_items=5,
    )
    items = list(search.items())
    return items[0] if items else None


def _read_patch_band(
    href: str,
    bbox: tuple[float, float, float, float],
    patch_size: int = PATCH_SIZE,
) -> tuple[np.ndarray, rasterio.CRS, rasterio.Affine]:
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        AWS_NO_SIGN_REQUEST="YES",
    ):
        with rasterio.open(href) as src:
            left, bottom, right, top = transform_bounds("EPSG:4326", src.crs, *bbox)
            window = from_bounds(left, bottom, right, top, transform=src.transform)
            data = src.read(
                1,
                window=window,
                out_shape=(patch_size, patch_size),
                resampling=Resampling.bilinear,
                boundless=True,
                fill_value=0,
            ).astype(np.float32)
            out_transform = rasterio.transform.from_bounds(
                left, bottom, right, top, patch_size, patch_size
            )
            return data, src.crs, out_transform


def _compute_ndvi(nir: np.ndarray, red: np.ndarray) -> np.ndarray:
    ndvi = (nir - red) / (nir + red + 1e-6)
    return np.clip(ndvi, -1.0, 1.0).astype(np.float32)


def _align_ground_truth_mask(
    label_geotiff: Path,
    dst_crs: rasterio.CRS,
    dst_transform: rasterio.Affine,
    patch_size: int = PATCH_SIZE,
) -> np.ndarray:
    """Reproject a Hansen GFC or Dynamic World GeoTIFF mask onto the 256x256 tile."""
    dst = np.zeros((patch_size, patch_size), dtype=np.uint8)
    with rasterio.open(label_geotiff) as src:
        reproject(
            source=rasterio.band(src, 1),
            destination=dst,
            src_transform=src.transform,
            src_crs=src.crs,
            dst_transform=dst_transform,
            dst_crs=dst_crs,
            resampling=Resampling.nearest,
        )
    return (dst > 0).astype(np.float32)


def build_training_sample(
    spec: BiomePatchSpec,
    *,
    label_geotiff: Path | None = None,
    patch_size: int = PATCH_SIZE,
) -> tuple[np.ndarray, np.ndarray] | None:
    """
    Download Sentinel-2 baseline/current patches and construct `(X, Y)` tensors:
    - `X`: `(5, 256, 256)` float32 `[B04_curr, B03_curr, B02_curr, B08_curr, ndvi_delta]`
    - `Y`: `(1, 256, 256)` float32 binary forest-loss label
    """
    client = Client.open(STAC_API_URL)
    base_item = _query_best_item(client, spec.bbox, spec.baseline_window)
    curr_item = _query_best_item(client, spec.bbox, spec.current_window)
    if curr_item is None:
        curr_item = _query_best_item(
            client, spec.bbox, "2025-01-01T00:00:00Z/2026-12-31T23:59:59Z"
        )
    if base_item is None or curr_item is None:
        logger.warning("Skipping %s: missing low-cloud baseline/current item.", spec.name)
        return None

    b04_curr, dst_crs, dst_transform = _read_patch_band(
        _asset_href(curr_item, "red", "B04"), spec.bbox, patch_size
    )
    b03_curr, _, _ = _read_patch_band(_asset_href(curr_item, "green", "B03"), spec.bbox, patch_size)
    b02_curr, _, _ = _read_patch_band(_asset_href(curr_item, "blue", "B02"), spec.bbox, patch_size)
    b08_curr, _, _ = _read_patch_band(_asset_href(curr_item, "nir", "B08"), spec.bbox, patch_size)

    b04_base, _, _ = _read_patch_band(_asset_href(base_item, "red", "B04"), spec.bbox, patch_size)
    b08_base, _, _ = _read_patch_band(_asset_href(base_item, "nir", "B08"), spec.bbox, patch_size)

    ndvi_base = _compute_ndvi(b08_base, b04_base)
    ndvi_curr = _compute_ndvi(b08_curr, b04_curr)
    ndvi_delta = np.clip(ndvi_curr - ndvi_base, -1.0, 1.0).astype(np.float32)

    x = np.stack(
        [
            np.clip(b04_curr / 10000.0, 0.0, 1.0),
            np.clip(b03_curr / 10000.0, 0.0, 1.0),
            np.clip(b02_curr / 10000.0, 0.0, 1.0),
            np.clip(b08_curr / 10000.0, 0.0, 1.0),
            ndvi_delta,
        ],
        axis=0,
    ).astype(np.float32)

    if label_geotiff is not None and label_geotiff.is_file():
        y_2d = _align_ground_truth_mask(label_geotiff, dst_crs, dst_transform, patch_size)
    else:
        # Weak-supervision NDVI-drop bootstrap for quick starter runs
        y_2d = ((ndvi_base >= 0.45) & (ndvi_delta <= -0.15)).astype(np.float32)

    return x, y_2d[None, ...]


def build_tiled_training_samples(
    spec: BiomePatchSpec,
    *,
    label_geotiff: Path | None = None,
    patch_size: int = PATCH_SIZE,
    tiles_per_side: int = 3,
) -> list[tuple[str, np.ndarray, np.ndarray]]:
    """
    Download a `(tiles_per_side * patch_size)` window per biome once and slice it
    into `tiles_per_side^2` non-overlapping `256x256` chips cleanly.
    """
    full_size = patch_size * max(1, tiles_per_side)
    full = build_training_sample(
        spec,
        label_geotiff=label_geotiff,
        patch_size=full_size,
    )
    if full is None:
        return []

    x_full, y_full = full
    chips: list[tuple[str, np.ndarray, np.ndarray]] = []
    for row in range(max(1, tiles_per_side)):
        for col in range(max(1, tiles_per_side)):
            r0, r1 = row * patch_size, (row + 1) * patch_size
            c0, c1 = col * patch_size, (col + 1) * patch_size
            x_tile = x_full[:, r0:r1, c0:c1]
            y_tile = y_full[:, r0:r1, c0:c1]
            chips.append((f"{spec.name}_r{row}_c{col}", x_tile, y_tile))
    return chips
def create_pytorch_dataset(data_dir: Path, augment: bool = True):
    """Instantiate a PyTorch Dataset reading `.npz` patches from `data_dir`."""
    import torch
    from torch.utils.data import Dataset

    try:
        import albumentations as A
    except ImportError:
        A = None

    class BhoomiChangeDataset(Dataset):
        def __init__(self, files: list[Path], use_aug: bool) -> None:
            self.files = files
            self.transform = (
                A.Compose(
                    [
                        A.HorizontalFlip(p=0.5),
                        A.VerticalFlip(p=0.5),
                        A.RandomRotate90(p=0.5),
                    ]
                )
                if (use_aug and A is not None)
                else None
            )

        def __len__(self) -> int:
            return len(self.files)

        def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor]:
            sample = np.load(self.files[idx])
            x = sample["x"].astype(np.float32)  # (5, H, W)
            y = sample["y"].astype(np.float32)  # (1, H, W)

            if self.transform is not None:
                hwc = np.transpose(x, (1, 2, 0))
                mask = y[0]
                aug = self.transform(image=hwc, mask=mask)
                x = np.transpose(aug["image"], (2, 0, 1)).astype(np.float32)
                y = aug["mask"][None, ...].astype(np.float32)

            return torch.from_numpy(x), torch.from_numpy(y)

    npz_files = sorted(data_dir.glob("*.npz"))
    return BhoomiChangeDataset(npz_files, augment)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build 256x256 Sentinel-2 training chips.")
    parser.add_argument("--out-dir", type=Path, default=Path("training/data"))
    parser.add_argument("--label-geotiff", type=Path, default=None)
    parser.add_argument("--tiles-per-side", type=int, default=3)
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    total_chips = 0
    for spec in DEFAULT_BIOME_PATCHES:
        tiles = build_tiled_training_samples(
            spec,
            label_geotiff=args.label_geotiff,
            tiles_per_side=args.tiles_per_side,
        )
        for chip_name, x, y in tiles:
            out_path = args.out_dir / f"{chip_name}.npz"
            np.savez_compressed(out_path, x=x, y=y)
            total_chips += 1
        print(f"Prepared {len(tiles)} chips for {spec.name} (total={total_chips})")


if __name__ == "__main__":
    main()
