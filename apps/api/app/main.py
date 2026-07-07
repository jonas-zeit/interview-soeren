import re
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.db.bootstrap import bootstrap_database
from app.db.orm import Source, WarehouseTable, engine, get_session
from app.sources.routes import router as sources_router
from app.sources.service import seed_default_sources

IDENTIFIER_PATTERN = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")


class TablePreviewInput(BaseModel):
    schema_name: str = Field(alias="schemaName", min_length=1)
    table_name: str = Field(alias="tableName", min_length=1)
    limit: int = Field(default=25, ge=1, le=100)


class PreviewDerivedTableQueryInput(BaseModel):
    query: str = Field(min_length=1)
    limit: int = Field(default=20, ge=1, le=100)


class CreateTableInput(BaseModel):
    name: str = Field(min_length=1, max_length=63, pattern=r"^[a-zA-Z_][a-zA-Z0-9_]*$")
    query: str = Field(min_length=1)


def quote_identifier(value: str) -> str:
    if not IDENTIFIER_PATTERN.match(value):
        raise HTTPException(status_code=400, detail=f"Unsafe SQL identifier: {value}")
    return f'"{value}"'


def assert_preview_query(query: str) -> str:
    trimmed = query.strip()
    if not re.match(r"^(select|with)\b", trimmed, re.IGNORECASE):
        raise HTTPException(status_code=400, detail="Preview queries must start with SELECT or WITH.")
    if ";" in trimmed:
        raise HTTPException(status_code=400, detail="Preview queries must be a single SQL statement without semicolons.")
    return trimmed


def serialize_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def serialize_row(row: Mapping[str, Any]) -> dict[str, Any]:
    return {key: serialize_value(value) for key, value in row.items()}


app = FastAPI(title="Backend Interview API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(sources_router)


@app.on_event("startup")
def on_startup() -> None:
    bootstrap_database()
    seed_default_sources()


@app.post("/create-table")
def create_table(_: CreateTableInput) -> None:
    raise HTTPException(status_code=500, detail="not implemented")


@app.get("/warehouse-tables")
def warehouse_tables() -> list[dict[str, Any]]:
    with get_session() as session:
        rows = session.execute(
            select(WarehouseTable, Source.name, Source.type)
            .outerjoin(Source, WarehouseTable.source_id == Source.id)
            .order_by(WarehouseTable.warehouse_table.asc())
        ).all()

    return [
        {
            "schemaName": table.warehouse_schema,
            "tableName": table.warehouse_table,
            "tableType": table.table_type,
            "rowCount": table.row_count,
            "remoteName": table.remote_name,
            "sourceName": source_name,
            "sourceType": source_type,
            "latestStatus": table.latest_status,
            "latestFinishedAt": serialize_value(table.last_attempted_at),
        }
        for table, source_name, source_type in rows
    ]


@app.post("/preview-derived-table-query")
def preview_derived_table_query(input: PreviewDerivedTableQueryInput) -> dict[str, Any]:
    query = assert_preview_query(input.query)
    with engine.connect() as conn:
        rows = conn.exec_driver_sql(f"SELECT * FROM ({query}) derived_preview LIMIT %s", (input.limit,)).mappings().all()

    columns = list(rows[0].keys()) if rows else []
    return {"columns": columns, "rows": [serialize_row(dict(row)) for row in rows]}


@app.get("/table-preview")
def table_preview(schemaName: str, tableName: str, limit: int = 25) -> dict[str, Any]:
    input = TablePreviewInput(schemaName=schemaName, tableName=tableName, limit=limit)
    table_name = f"{quote_identifier(input.schema_name)}.{quote_identifier(input.table_name)}"
    with engine.connect() as conn:
        rows = conn.exec_driver_sql(f"SELECT * FROM {table_name} LIMIT %s", (input.limit,)).mappings().all()

    columns = list(rows[0].keys()) if rows else []
    return {"columns": columns, "rows": [serialize_row(dict(row)) for row in rows]}
