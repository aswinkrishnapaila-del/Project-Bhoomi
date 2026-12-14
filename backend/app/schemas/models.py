"""Strict Pydantic v2 models aligned with the Project Bhoomi frontend API."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SeverityLevel = Literal["healthy", "warning", "critical"]


class HealthResponse(BaseModel):
    """Service liveness response returned by `GET /health`."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"] = "ok"
    service: Literal["project-bhoomi-api"] = "project-bhoomi-api"


class OverviewMetrics(BaseModel):
    """Global and watershed canopy KPI summary metrics."""

    model_config = ConfigDict(extra="forbid")

    monitored_canopy_ha: float = Field(..., ge=0.0)
    recent_loss_ha: float = Field(..., ge=0.0)
    loss_delta_pct: float
    active_alert_zones: int = Field(..., ge=0)
    afforestation_recovery_index: float = Field(..., ge=0.0, le=100.0)
    last_updated: datetime


class RegionDetail(BaseModel):
    """Detailed sector telemetry, NDVI shift metrics, and Sentinel-2 imagery links."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    coordinates: tuple[float, float]
    bbox: tuple[float, float, float, float]
    area_loss_ha: float = Field(..., ge=0.0)
    primary_driver: str = Field(..., min_length=1)
    recommended_intervention: str = Field(..., min_length=1)
    before_label: str = Field(default="2024 Baseline", min_length=1)
    after_label: str = Field(default="2026 Current", min_length=1)
    before_image_url: str | None = None
    after_image_url: str | None = None
    unet_mask_url: str | None = None
    unet_confidence: float = Field(..., ge=0.0, le=1.0)
    unet_engine: Literal["unet-onnx", "spectral-fallback"] | None = None
    ndvi_baseline: float = Field(..., ge=-1.0, le=1.0)
    ndvi_current: float = Field(..., ge=-1.0, le=1.0)
    ndvi_delta: float = Field(..., ge=-2.0, le=2.0)
    severity: SeverityLevel
    status_note: str | None = None

    @model_validator(mode="after")
    def _validate_bbox(self) -> RegionDetail:
        min_lon, min_lat, max_lon, max_lat = self.bbox
        if min_lon > max_lon or min_lat > max_lat:
            raise ValueError(
                "bbox must satisfy (min_lon <= max_lon, min_lat <= max_lat)."
            )
        return self


class GeoJSONPolygonGeometry(BaseModel):
    """RFC 7946 Polygon geometry."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["Polygon"] = "Polygon"
    coordinates: list[list[tuple[float, float]]] = Field(..., min_length=1)


class AlertFeatureProperties(BaseModel):
    """Summary properties attached to each monitored forest polygon feature."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    watershed: str = Field(..., min_length=1)
    severity: SeverityLevel
    area_ha: float = Field(..., ge=0.0)
    area_loss_ha: float = Field(..., ge=0.0)
    canopy_cover_pct: float = Field(..., ge=0.0, le=100.0)
    ndvi_baseline: float = Field(..., ge=-1.0, le=1.0)
    ndvi_current: float = Field(..., ge=-1.0, le=1.0)
    ndvi_delta: float = Field(..., ge=-2.0, le=2.0)
    unet_confidence: float = Field(..., ge=0.0, le=1.0)
    primary_driver: str = Field(..., min_length=1)
    detected_date: str = Field(..., min_length=1)


class AlertGeoJSONFeature(BaseModel):
    """GeoJSON Feature representing a monitored forest polygon."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["Feature"] = "Feature"
    id: str | None = None
    geometry: GeoJSONPolygonGeometry
    properties: AlertFeatureProperties


class AlertGeoJSONCollection(BaseModel):
    """GeoJSON FeatureCollection of monitored polygons with summary properties."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[AlertGeoJSONFeature]


class AnalyzeCoordinatesRequest(BaseModel):
    """Request payload for on-demand Sentinel-2 + U-Net coordinate analysis."""

    model_config = ConfigDict(extra="forbid")

    lat: float = Field(..., ge=-85.0, le=85.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    radius_km: float = Field(default=4.0)
    label: str | None = Field(default=None, max_length=160)

    @field_validator("radius_km", mode="before")
    @classmethod
    def _clamp_radius_km(cls, value: object) -> float:
        radius = float(value) if value is not None else 4.0
        return max(1.0, min(12.0, radius))


class GeocodeResult(BaseModel):
    """Single place candidate returned from OpenStreetMap Nominatim proxy."""

    model_config = ConfigDict(extra="forbid")

    display_name: str
    lat: float
    lon: float
    type: str = "place"
    boundingbox: tuple[float, float, float, float] | None = None


class GeocodeResponse(BaseModel):
    """Response wrapper for `GET /api/v1/geocode`."""

    model_config = ConfigDict(extra="forbid")

    query: str
    results: list[GeocodeResult]
    cached: bool = False
