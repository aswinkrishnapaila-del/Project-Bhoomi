"""Application settings loaded from environment variables and `.env`."""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

DEFAULT_ALLOWED_ORIGINS: tuple[str, ...] = (
    "https://project-bhoomi.aswinkrishna-paila.workers.dev",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)


class Settings(BaseSettings):
    """Runtime settings for the Project Bhoomi FastAPI service."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    PROJECT_NAME: str = "Project Bhoomi API"
    API_V1_PREFIX: str = "/api/v1"
    ALLOWED_ORIGINS: Annotated[list[str], NoDecode] = Field(
        default_factory=list,
        description="Extra comma-separated CORS origins from ALLOWED_ORIGINS.",
    )
    STAC_API_URL: str = "https://earth-search.aws.element84.com/v1"
    UNET_MODEL_PATH: str = "./models/bhoomi_unet.onnx"
    CACHE_TTL_SECONDS: int = Field(default=900, ge=0)

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def _parse_allowed_origins(cls, value: object) -> list[str]:
        if value is None or value == "":
            return []
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("["):
                parsed = json.loads(stripped)
                if not isinstance(parsed, list):
                    raise ValueError("ALLOWED_ORIGINS JSON value must be a list.")
                return [
                    str(origin).strip().rstrip("/")
                    for origin in parsed
                    if str(origin).strip()
                ]
            return [
                origin.strip().rstrip("/")
                for origin in stripped.split(",")
                if origin.strip()
            ]
        if isinstance(value, (list, tuple, set)):
            return [
                str(origin).strip().rstrip("/")
                for origin in value
                if str(origin).strip()
            ]
        raise ValueError("ALLOWED_ORIGINS must be a comma-separated string or sequence.")

    @property
    def cors_origins(self) -> list[str]:
        """Deduplicated CORS allowlist combining defaults and `ALLOWED_ORIGINS`."""
        merged: list[str] = []
        for origin in (*DEFAULT_ALLOWED_ORIGINS, *self.ALLOWED_ORIGINS):
            normalized = origin.strip().rstrip("/")
            if normalized and normalized not in merged:
                merged.append(normalized)
        return merged


@lru_cache
def get_settings() -> Settings:
    """Return the cached application settings instance."""
    return Settings()


settings = get_settings()

