"""Seeded real-world GeoJSON forest sectors for Project Bhoomi."""

from __future__ import annotations

from dataclasses import dataclass

from app.schemas.bhoomi import SeverityLevel


@dataclass(frozen=True, slots=True)
class MonitoredRegionSeed:
    """Static geography and baseline telemetry for a monitored forest sector."""

    id: str
    name: str
    watershed: str
    coordinates: tuple[float, float]  # (lat, lon) centroid
    bbox: tuple[float, float, float, float]  # (min_lon, min_lat, max_lon, max_lat)
    polygon: list[list[tuple[float, float]]]  # RFC 7946 Polygon coordinates
    area_ha: float
    canopy_cover_pct: float
    area_loss_ha: float
    primary_driver: str
    recommended_intervention: str
    before_label: str
    after_label: str
    ndvi_baseline: float
    ndvi_current: float
    ndvi_delta: float
    unet_confidence: float
    severity: SeverityLevel
    detected_date: str


MONITORED_REGIONS: tuple[MonitoredRegionSeed, ...] = (
    MonitoredRegionSeed(
        id="SEC-IND-EGH",
        name="Eastern Ghats · Visakhapatnam Foothills",
        watershed="Gosthani–Champavati Catchment",
        coordinates=(17.92, 82.88),
        bbox=(82.76, 17.83, 83.00, 18.01),
        polygon=[
            [
                (82.76, 17.84),
                (82.99, 17.83),
                (83.00, 18.00),
                (82.77, 18.01),
                (82.76, 17.84),
            ]
        ],
        area_ha=42_800.0,
        canopy_cover_pct=81.4,
        area_loss_ha=390.0,
        primary_driver="Hill-slope shifting cultivation & scrub edge quarries",
        recommended_intervention=(
            "Expand tribal-led agroforestry hedgerows, contour bunding, and dry-season "
            "community firebreaks along foothill ridges."
        ),
        before_label="2024 Baseline",
        after_label="2026 Current",
        ndvi_baseline=0.72,
        ndvi_current=0.61,
        ndvi_delta=-0.11,
        unet_confidence=0.89,
        severity="warning",
        detected_date="2026-11-18",
    ),
    MonitoredRegionSeed(
        id="SEC-IND-WGH",
        name="Western Ghats · Wayanad Corridor",
        watershed="Kabini Headwaters",
        coordinates=(11.68, 76.16),
        bbox=(76.04, 11.59, 76.28, 11.77),
        polygon=[
            [
                (76.04, 11.60),
                (76.27, 11.59),
                (76.28, 11.76),
                (76.05, 11.77),
                (76.04, 11.60),
            ]
        ],
        area_ha=38_400.0,
        canopy_cover_pct=93.6,
        area_loss_ha=28.0,
        primary_driver="Native shola–bamboo corridor recovery under community stewardship",
        recommended_intervention=(
            "Sustain invasive Lantana camara removal and monitor 2024 riparian "
            "reforestation plots for multi-strata canopy closure."
        ),
        before_label="2024 Baseline",
        after_label="2026 Current",
        ndvi_baseline=0.71,
        ndvi_current=0.80,
        ndvi_delta=0.09,
        unet_confidence=0.92,
        severity="healthy",
        detected_date="2026-11-24",
    ),
    MonitoredRegionSeed(
        id="SEC-IND-SUN",
        name="Sundarbans Mangrove Edge",
        watershed="Matla–Raimangal Tidal Basin",
        coordinates=(21.84, 88.94),
        bbox=(88.82, 21.75, 89.06, 21.93),
        polygon=[
            [
                (88.82, 21.76),
                (89.05, 21.75),
                (89.06, 21.92),
                (88.83, 21.93),
                (88.82, 21.76),
            ]
        ],
        area_ha=46_200.0,
        canopy_cover_pct=78.5,
        area_loss_ha=460.0,
        primary_driver="Cyclonic tidal scouring & perimeter aquaculture encroachment",
        recommended_intervention=(
            "Replant multi-species Rhizophora & Avicennia bioshield belts and "
            "reinforce community mangrove nurseries along breached embankments."
        ),
        before_label="2024 Baseline",
        after_label="2026 Current",
        ndvi_baseline=0.69,
        ndvi_current=0.60,
        ndvi_delta=-0.09,
        unet_confidence=0.87,
        severity="warning",
        detected_date="2026-11-12",
    ),
    MonitoredRegionSeed(
        id="SEC-AMZ-RON",
        name="Rondônia Amazon Arc · Ariquemes",
        watershed="Jamari–Madeira Sub-Basin",
        coordinates=(-9.72, -63.04),
        bbox=(-63.16, -9.85, -62.92, -9.60),
        polygon=[
            [
                (-63.16, -9.83),
                (-62.93, -9.85),
                (-62.92, -9.62),
                (-63.15, -9.60),
                (-63.16, -9.83),
            ]
        ],
        area_ha=54_900.0,
        canopy_cover_pct=67.8,
        area_loss_ha=1_420.0,
        primary_driver="Unpermitted timber feeder roads & rapid pasture conversion",
        recommended_intervention=(
            "Deploy rapid-verification ground teams, close illicit logging spurs, "
            "and enroll degraded pastures in assisted native regeneration."
        ),
        before_label="2024 Baseline",
        after_label="2026 Current",
        ndvi_baseline=0.78,
        ndvi_current=0.41,
        ndvi_delta=-0.37,
        unet_confidence=0.94,
        severity="critical",
        detected_date="2026-11-10",
    ),
    MonitoredRegionSeed(
        id="SEC-BOR-KLM",
        name="Borneo Peatland Zone · Central Kalimantan",
        watershed="Sebangau–Kahayan Peat Dome",
        coordinates=(-2.42, 113.88),
        bbox=(113.76, -2.51, 114.00, -2.33),
        polygon=[
            [
                (113.76, -2.50),
                (113.99, -2.51),
                (114.00, -2.34),
                (113.77, -2.33),
                (113.76, -2.50),
            ]
        ],
        area_ha=51_600.0,
        canopy_cover_pct=71.2,
        area_loss_ha=1_180.0,
        primary_driver="Peatland drainage canal cuts & seasonal palm-edge clearing",
        recommended_intervention=(
            "Install compacted peat-dam canal blocks to restore water tables and "
            "seed fast-establishing Shorea balangeran pioneer guilds."
        ),
        before_label="2024 Baseline",
        after_label="2026 Current",
        ndvi_baseline=0.76,
        ndvi_current=0.49,
        ndvi_delta=-0.27,
        unet_confidence=0.91,
        severity="critical",
        detected_date="2026-11-19",
    ),
    MonitoredRegionSeed(
        id="SEC-CGO-ITR",
        name="Congo Basin · Ituri Canopy Core",
        watershed="Ituri–Aruwimi Basin",
        coordinates=(1.44, 28.56),
        bbox=(28.44, 1.35, 28.68, 1.53),
        polygon=[
            [
                (28.44, 1.36),
                (28.67, 1.35),
                (28.68, 1.52),
                (28.45, 1.53),
                (28.44, 1.36),
            ]
        ],
        area_ha=64_100.0,
        canopy_cover_pct=96.2,
        area_loss_ha=34.0,
        primary_driver="Intact primary canopy & indigenous buffer regeneration",
        recommended_intervention=(
            "Continue community ranger transects and quarterly Sentinel-2 multispectral "
            "screening along peri-urban buffer edges."
        ),
        before_label="2024 Baseline",
        after_label="2026 Current",
        ndvi_baseline=0.81,
        ndvi_current=0.85,
        ndvi_delta=0.04,
        unet_confidence=0.95,
        severity="healthy",
        detected_date="2026-11-26",
    ),
)

REGION_BY_ID: dict[str, MonitoredRegionSeed] = {
    region.id: region for region in MONITORED_REGIONS
}


def get_region_seed(region_id: str) -> MonitoredRegionSeed | None:
    """Look up a monitored sector seed by ID."""
    return REGION_BY_ID.get(region_id)
