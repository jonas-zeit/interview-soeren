import re
from collections.abc import Mapping
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.db.bootstrap import bootstrap_database
from app.db.orm import SyncRun, WarehouseTable, engine, get_session
from app.sync.mssql import discover_mssql_tables, import_mssql_table

IDENTIFIER_PATTERN = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")


class RunSyncInput(BaseModel):
    force: bool | None = None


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


def record_warehouse_catalog(session, run: SyncRun) -> None:
    attempted_at = run.finished_at or datetime.now(timezone.utc)
    warehouse_table = session.get(WarehouseTable, (run.warehouse_schema, run.warehouse_table))
    if warehouse_table is None:
        warehouse_table = WarehouseTable(
            warehouse_schema=run.warehouse_schema,
            warehouse_table=run.warehouse_table,
            table_type="source",
            remote_name=run.remote_name,
            row_count=0,
            latest_status=run.status,
        )
        session.add(warehouse_table)

    warehouse_table.table_type = "source"
    warehouse_table.remote_name = run.remote_name
    warehouse_table.latest_status = run.status
    warehouse_table.latest_sync_run_id = run.id
    warehouse_table.last_attempted_at = attempted_at
    warehouse_table.updated_at = datetime.now(timezone.utc)

    if run.status == "succeeded":
        warehouse_table.row_count = run.rows_written
        warehouse_table.last_synced_at = attempted_at


def format_sync_run(row: SyncRun) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "remoteName": row.remote_name,
        "warehouseSchema": row.warehouse_schema,
        "warehouseTable": row.warehouse_table,
        "status": row.status,
        "startedAt": serialize_value(row.started_at),
        "finishedAt": serialize_value(row.finished_at),
        "rowsRead": row.rows_read,
        "rowsWritten": row.rows_written,
        "error": row.error,
        "logs": row.logs,
        "createdAt": serialize_value(row.created_at),
    }


app = FastAPI(title="Backend Interview API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    bootstrap_database()


@app.post("/create-table")
def create_table(_: CreateTableInput) -> None:
    raise HTTPException(status_code=500, detail="not implemented")


@app.get("/warehouse-tables")
def warehouse_tables() -> list[dict[str, Any]]:
    with get_session() as session:
        rows = session.scalars(select(WarehouseTable).order_by(WarehouseTable.warehouse_table.asc())).all()

    return [
        {
            "schemaName": row.warehouse_schema,
            "tableName": row.warehouse_table,
            "tableType": row.table_type,
            "rowCount": row.row_count,
            "remoteName": row.remote_name,
            "latestStatus": row.latest_status,
            "latestFinishedAt": serialize_value(row.last_attempted_at),
        }
        for row in rows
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


@app.post("/run-sync")
def run_sync(input: RunSyncInput | None = None) -> list[dict[str, Any]]:
    payload = input or RunSyncInput()
    runs: list[dict[str, Any]] = []
    mssql_tables = discover_mssql_tables()

    with get_session() as session:
        for table in mssql_tables:
            run = SyncRun(
                remote_name=table.remote_name,
                warehouse_schema=table.warehouse_schema,
                warehouse_table=table.warehouse_table,
                status="running",
                started_at=datetime.now(timezone.utc),
                logs=["MSSQL sync started"],
            )
            session.add(run)
            session.commit()
            session.refresh(run)

            try:
                result = import_mssql_table(table, session.connection())
                run.status = "succeeded"
                run.finished_at = datetime.now(timezone.utc)
                run.rows_read = result["rows_read"]
                run.rows_written = result["rows_written"]
                run.logs = ["MSSQL sync started", *result["logs"], "MSSQL sync succeeded"]
                record_warehouse_catalog(session, run)
                session.commit()
                runs.append(format_sync_run(run))
            except Exception as error:
                session.rollback()
                run = session.get(SyncRun, run.id)
                if run is None:
                    raise
                message = str(error) or "Unknown sync error"
                run.status = "failed"
                run.finished_at = datetime.now(timezone.utc)
                run.error = message
                run.logs = ["MSSQL sync started", message]
                record_warehouse_catalog(session, run)
                session.commit()
                runs.append(format_sync_run(run))
                if not payload.force:
                    break

    return runs
