"""OpenStreetMap Nominatim place search proxy with 1-hour in-memory TTLCache."""

from __future__ import annotations

import asyncio
import logging
from functools import lru_cache
from threading import Lock

import httpx
from cachetools import TTLCache

from app.schemas import GeocodeResponse, GeocodeResult

logger = logging.getLogger(__name__)

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_USER_AGENT = "ProjectBhoomi/1.0"
GEOCODE_CACHE_TTL_SECONDS = 3600  # 1 hour


class GeocodeService:
    """Proxies place search queries to OpenStreetMap Nominatim with TTL caching."""

    def __init__(
        self,
        *,
        ttl_seconds: int = GEOCODE_CACHE_TTL_SECONDS,
        timeout_seconds: float = 8.0,
    ) -> None:
        self.timeout_seconds = timeout_seconds
        self._cache: TTLCache[str, list[GeocodeResult]] = TTLCache(
            maxsize=256,
            ttl=max(1, ttl_seconds),
        )
        self._lock = Lock()

    async def search(
        self,
        query: str,
        *,
        limit: int = 5,
        http_client: httpx.AsyncClient | None = None,
    ) -> GeocodeResponse:
        cleaned = " ".join(query.strip().split())
        cache_key = f"{cleaned.lower()}::{limit}"

        with self._lock:
            cached_results = self._cache.get(cache_key)
        if cached_results is not None:
            return GeocodeResponse(query=cleaned, results=cached_results, cached=True)

        headers = {
            "User-Agent": NOMINATIM_USER_AGENT,
            "Accept": "application/json",
        }
        params = {
            "format": "json",
            "limit": str(limit),
            "q": cleaned,
        }

        if http_client is not None:
            response = await http_client.get(
                NOMINATIM_SEARCH_URL,
                params=params,
                headers=headers,
                timeout=self.timeout_seconds,
            )
        else:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                response = await client.get(
                    NOMINATIM_SEARCH_URL,
                    params=params,
                    headers=headers,
                )

        response.raise_for_status()
        raw_items = response.json()

        results: list[GeocodeResult] = []
        if isinstance(raw_items, list):
            for item in raw_items[:limit]:
                if not isinstance(item, dict):
                    continue
                try:
                    lat = float(item["lat"])
                    lon = float(item["lon"])
                    display_name = str(item.get("display_name", cleaned))
                    place_type = str(item.get("type") or item.get("class") or "place")
                    raw_bb = item.get("boundingbox")
                    bbox: tuple[float, float, float, float] | None = None
                    if isinstance(raw_bb, list) and len(raw_bb) == 4:
                        bbox = (
                            float(raw_bb[0]),
                            float(raw_bb[1]),
                            float(raw_bb[2]),
                            float(raw_bb[3]),
                        )
                    results.append(
                        GeocodeResult(
                            display_name=display_name,
                            lat=lat,
                            lon=lon,
                            type=place_type,
                            boundingbox=bbox,
                        )
                    )
                except (KeyError, TypeError, ValueError):
                    continue

        with self._lock:
            self._cache[cache_key] = results

        return GeocodeResponse(query=cleaned, results=results, cached=False)


@lru_cache
def get_geocode_service() -> GeocodeService:
    """Return the cached singleton Nominatim geocode proxy service."""
    return GeocodeService()
