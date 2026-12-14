# Project Bhoomi U-Net Training & ONNX Export

Train the lightweight **MobileNetV2 U-Net** deforestation model on a free **Google Colab T4 GPU** (or locally) and export a quantized `<15 MB` ONNX model for production CPU inference.

## 1. Install Training Dependencies (Colab / Local)

```bash
cd backend
pip install -r training/requirements-train.txt
```

*(Note: `torch` is intentionally excluded from `backend/requirements.txt` so production Render/Cloud Run Docker images stay lightweight and run strictly on `onnxruntime`.)*

## 2. Prepare 256×256 Sentinel-2 Change Patches

Quick starter run using automated NDVI-drop weak supervision across Amazon, Western/Eastern Ghats, Borneo, and Congo biomes:

```bash
python -m training.dataset --out-dir training/data
```

Or supply a ground-truth forest-loss GeoTIFF (e.g., Hansen Global Forest Change or Dynamic World):

```bash
python -m training.dataset --out-dir training/data --label-geotiff /path/to/hansen_loss.tif
```

## 3. Train & Save Checkpoint

```bash
python -m training.train_unet --data-dir training/data --checkpoint training/checkpoints/best_unet.pt --epochs 25
```

## 4. Export Quantized Production ONNX Model

```bash
python -m training.export_onnx --checkpoint training/checkpoints/best_unet.pt --output models/bhoomi_unet.onnx
```

Copy `bhoomi_unet.onnx` into `backend/models/bhoomi_unet.onnx` (or configure `UNET_MODEL_PATH`). On startup, `unet_engine.py` automatically detects the weights and switches from `"spectral-fallback"` to `"unet-onnx"`.
