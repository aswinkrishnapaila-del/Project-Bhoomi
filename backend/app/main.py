"""FastAPI application entrypoint for Project Bhoomi."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from cachetools import TTLCache
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.routes import router as api_v1_router
from app.core.config import settings
from app.schemas.bhoomi import HealthResponse
from app.services.cache import get_region_cache_service


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Manage shared HTTP client and TTL cache across app startup/shutdown."""
    app.state.settings = settings
    app.state.cache = TTLCache(maxsize=256, ttl=settings.CACHE_TTL_SECONDS)
    app.state.region_cache = get_region_cache_service()
    app.state.http_client = httpx.AsyncClient(timeout=httpx.Timeout(15.0))
    try:
        yield
    finally:
        await app.state.http_client.aclose()


def create_app() -> FastAPI:
    """Construct and configure the Project Bhoomi FastAPI instance."""
    application = FastAPI(
        title=settings.PROJECT_NAME,
        version="0.1.0",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    application.include_router(api_v1_router, prefix=settings.API_V1_PREFIX)

    @application.get(
        "/health",
        response_model=HealthResponse,
        tags=["health"],
        summary="Service health check",
    )
    async def health_check() -> HealthResponse:
        return HealthResponse(status="ok", service="project-bhoomi-api")

    return application


app = create_app()

