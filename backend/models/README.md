# U-Net ONNX Model Weights (`bhoomi_unet.onnx`)

Project Bhoomi runs out of the box in **zero-config spectral mode** when no weights file is present. To enable learned U-Net deforestation inference, export your trained PyTorch segmentation model to ONNX and save it as:

```text
backend/models/bhoomi_unet.onnx
```

(or set `UNET_MODEL_PATH` in `backend/.env`), and ensure `onnxruntime` is installed in the backend Python environment.

## Expected Input Tensor

- **Shape:** `[1, C, 256, 256]` (`dtype: float32`, NCHW layout)
  - **`C = 9` (recommended bi-temporal change detection stack):**
    1. Channel `0`: Baseline `red` (`B04`), reflectance normalized to `[0.0, 1.0]`
    2. Channel `1`: Baseline `green` (`B03`), reflectance normalized to `[0.0, 1.0]`
    3. Channel `2`: Baseline `blue` (`B02`), reflectance normalized to `[0.0, 1.0]`
    4. Channel `3`: Baseline `nir` (`B08`), reflectance normalized to `[0.0, 1.0]`
    5. Channel `4`: Current `red` (`B04`), reflectance normalized to `[0.0, 1.0]`
    6. Channel `5`: Current `green` (`B03`), reflectance normalized to `[0.0, 1.0]`
    7. Channel `6`: Current `blue` (`B02`), reflectance normalized to `[0.0, 1.0]`
    8. Channel `7`: Current `nir` (`B08`), reflectance normalized to `[0.0, 1.0]`
    9. Channel `8`: `ndvi_delta` (`ndvi_current - ndvi_baseline`), clipped to `[-1.0, 1.0]`
  - **`C = 5` (single-pass + delta stack):**
    `[current_red, current_green, current_blue, current_nir, ndvi_delta]`

Raw uint16 Sentinel-2 L2A bands (`> 1.5`) are automatically divided by `10000.0` and clipped to `[0.0, 1.0]` before resizing bilinearly to `256 x 256`.

## Expected Output Tensor

- **Shape:** `[1, 1, 256, 256]` (deforestation probabilities in `[0.0, 1.0]` or raw logits — logits outside `[0, 1]` automatically pass through sigmoid).
- The engine upsamples the probability grid back to the `512 x 320` chip grid and renders transparent coral/amber overlays into `mask.png`.
