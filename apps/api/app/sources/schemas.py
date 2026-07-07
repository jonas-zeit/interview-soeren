from typing import Any, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field


class MssqlConfig(BaseModel):
    host: str
    port: int = 1433
    user: str
    password: str
    database: str


class S3Config(BaseModel):
    endpoint: str
    bucket: str
    prefix: str = ""
    access_key: str
    secret_key: str
    region: str = "eu-central-1"


class PostgresConfig(BaseModel):
    host: str
    port: int = 5432
    user: str
    password: str
    database: str
    db_schema: str = "public"


def parse_config(source_type: str, config: dict[str, Any]) -> MssqlConfig | S3Config | PostgresConfig:
    """Validate a source's config dict against the model for its type."""
    try:
        if source_type == "mssql":
            return MssqlConfig(**config)
        if source_type == "postgres":
            return PostgresConfig(**config)
        return S3Config(**config)
    except Exception as error:
        raise HTTPException(status_code=422, detail=f"Invalid {source_type} config: {error}")


class SourceCreate(BaseModel):
    name: str = Field(min_length=1)
    type: Literal["mssql", "s3", "postgres"]
    config: dict[str, Any]


class SourceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1)
    config: dict[str, Any] | None = None


class SyncInput(BaseModel):
    force: bool | None = None


class SourceOut(BaseModel):
    id: UUID
    name: str
    type: str
    config: dict[str, Any]
    tableCount: int
    latestStatus: str | None
    lastSyncedAt: str | None
