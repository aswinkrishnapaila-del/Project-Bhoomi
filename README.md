# Project Bhoomi

[![Live Observatory](https://img.shields.io/badge/Live%20Demo-Cloudflare%20Workers-10b981?style=flat-square)](https://project-bhoomi.aswinkrishna-paila.workers.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square)](./LICENSE)

**Live Demo:** [https://project-bhoomi.aswinkrishna-paila.workers.dev](https://project-bhoomi.aswinkrishna-paila.workers.dev)

Project Bhoomi is an open-source Earth observation and environmental education platform for monitoring global deforestation with live Sentinel-2 L2A satellite imagery, quantized ONNX U-Net change segmentation, and interactive reforestation planning.

---

## Features

- **Global Sentinel-2 L2A Inspection:** Monitor seeded high-priority forest corridors or click/search any location worldwide (`GET /api/v1/geocode` + `POST /api/v1/analyze`) to fetch historical baseline vs. current passes.
- **Before / After Jelly Comparison Slider:** Drag or flick the physics-damped `ImageCompare` divider across baseline and current satellite imagery, or open the full-screen Theater Comparison Modal.
- **ONNX U-Net Deforestation Mask:** Toggleable pixel-aligned RGBA deforestation masks (`backend/models/bhoomi_unet.onnx`, dynamic QUInt8 MobileNetV2 U-Net) with adjustable opacity and automatic spectral NDVI fallback when offline.
- **NDVI Delta Readout:** Structured `Baseline`, `Current`, and signed `ΔNDVI` canopy vegetation shift panel alongside sector driver analysis and conservation recommendations.
- **Afforestation & Prevention Hub:** Field blueprints across *Prevention Strategies*, *Reforestation Blueprints*, and *Community & Policy Action*, plus an interactive *Reforestation Impact Estimator* modeling carbon sequestration and recovery timelines.

---

## Architecture

```mermaid
flowchart LR
  FE["Vite + React + Leaflet<br/>(Cloudflare Workers)"]
  API["FastAPI + Rasterio + ONNX U-Net<br/>(Render Docker Service)"]
  STAC["Element 84 Earth Search STAC<br/>(Sentinel-2 L2A COGs)"]
  OSM["OpenStreetMap Nominatim<br/>(Place Search Proxy)"]

  FE -->|"REST / GeoJSON / WebP & PNG Chips"| API
  API -->|"Windowed COG Reads (B02/B03/B04/B08/TCI)"| STAC
  API -->|"Cached Place Geocoding"| OSM
```

---

## Quick Local Setup

### 1. Frontend (`pnpm`)

```bash
pnpm install
cp .env.example .env.local
# Set VITE_API_BASE_URL=http://localhost:8000 in .env.local
pnpm dev
```

Production build check:

```bash
pnpm tsc --noEmit && pnpm build
```

### 2. Backend (`uvicorn`)

Requires Python 3.11+:

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

Once running, interactive API docs are available at `http://localhost:8000/docs` and the health endpoint at `http://localhost:8000/health`.

### 3. Training & Exporting Custom U-Net Weights

To retrain the 5-channel Sentinel-2 U-Net on a free GPU runtime (Google Colab T4, 25 epochs) and export a quantized `<25 MB` `bhoomi_unet.onnx` into `backend/models/`, open and run:

- [`backend/training/train_bhoomi_colab.ipynb`](backend/training/train_bhoomi_colab.ipynb)

Local CLI scripts are also documented in [`backend/training/README.md`](backend/training/README.md).

---

## License & Attributions

- **Project Bhoomi** is released under the [MIT License](./LICENSE).
- The spring-physics Before/After [`ImageCompare`](src/components/ui/ImageCompare.tsx) component is adapted from **Bencho** ([bencho.dev/licence](https://bencho.dev/licence)), used under the MIT License.
- Motion choreography uses [`transitions.dev`](https://transitions.dev) CSS tokens paired with BoardUI components and [`@samasante/liquid-glass`](https://www.npmjs.com/package/@samasante/liquid-glass).
