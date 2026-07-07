import os
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.constants import WAREHOUSE_SCHEMA
from app.db.orm import Source, SyncRun, WarehouseTable, get_session
from app.sources.base import build_connector


def _serialize(value: Any) -> Any:
    """Convert datetimes to ISO strings, passing other values through unchanged."""
    return value.isoformat() if isinstance(value, datetime) else value


def format_sync_run(run: SyncRun) -> dict[str, Any]:
    """Serialize a SyncRun row for the API."""
    return {
        "id": str(run.id),
        "sourceId": str(run.source_id) if run.source_id else None,
        "remoteName": run.remote_name,
        "warehouseSchema": run.warehouse_schema,
        "warehouseTable": run.warehouse_table,
        "status": run.status,
        "startedAt": _serialize(run.started_at),
        "finishedAt": _serialize(run.finished_at),
        "rowsRead": run.rows_read,
        "rowsWritten": run.rows_written,
        "error": run.error,
        "logs": run.logs,
    }


def record_warehouse_catalog(session: Session, run: SyncRun) -> None:
    """Upsert the warehouse_tables catalog row for a completed sync run."""
    now = datetime.now(timezone.utc)
    attempted_at = run.finished_at or now
    table = session.get(WarehouseTable, (run.warehouse_schema, run.warehouse_table))
    if table is None:
        table = WarehouseTable(
            warehouse_schema=run.warehouse_schema,
            warehouse_table=run.warehouse_table,
            table_type="source",
            row_count=0,
            latest_status=run.status,
        )
        session.add(table)

    table.table_type = "source"
    table.source_id = run.source_id
    table.remote_name = run.remote_name
    table.latest_status = run.status
    table.latest_sync_run_id = run.id
    table.last_attempted_at = attempted_at
    table.updated_at = now
    if run.status == "succeeded":
        table.row_count = run.rows_written
        table.last_synced_at = attempted_at


def run_source_sync(source: Source, force: bool) -> list[dict[str, Any]]:
    """Discover and import every table for a source, recording a sync_run per table."""
    connector = build_connector(source)
    discovered = connector.discover()
    runs: list[dict[str, Any]] = []

    with get_session() as session:
        for table in discovered:
            run = SyncRun(
                source_id=source.id,
                remote_name=table.remote_name,
                warehouse_schema=WAREHOUSE_SCHEMA,
                warehouse_table=table.warehouse_table,
                status="running",
                started_at=datetime.now(timezone.utc),
                logs=[f"{source.type} sync started"],
            )
            session.add(run)
            session.commit()
            session.refresh(run)

            try:
                result = connector.import_table(table, session.connection())
                run.status = "succeeded"
                run.finished_at = datetime.now(timezone.utc)
                run.rows_read = result.rows_read
                run.rows_written = result.rows_written
                run.logs = [f"{source.type} sync started", *result.logs, f"{source.type} sync succeeded"]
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
                run.logs = [f"{source.type} sync started", message]
                record_warehouse_catalog(session, run)
                session.commit()
                runs.append(format_sync_run(run))
                if not force:
                    break

    return runs


def source_summary(session: Session, source: Source) -> dict[str, Any]:
    """Serialize a source with aggregate sync status for the Sources list."""
    table_count = session.scalar(
        select(func.count()).select_from(WarehouseTable).where(WarehouseTable.source_id == source.id)
    )
    latest_run = session.scalars(
        select(SyncRun).where(SyncRun.source_id == source.id).order_by(SyncRun.started_at.desc()).limit(1)
    ).first()
    return {
        "id": str(source.id),
        "name": source.name,
        "type": source.type,
        "config": source.config,
        "tableCount": table_count or 0,
        "latestStatus": latest_run.status if latest_run else None,
        "lastSyncedAt": _serialize(latest_run.finished_at) if latest_run else None,
    }


def seed_default_sources() -> None:
    """Insert the two local docker sources on first run if no sources exist yet."""
    with get_session() as session:
        if session.scalar(select(func.count()).select_from(Source)):
            return
        session.add_all(
            [
                Source(
                    name="PlantOps MSSQL",
                    type="mssql",
                    config={
                        "host": os.getenv("MSSQL_HOST", "localhost"),
                        "port": int(os.getenv("MSSQL_PORT", "1433")),
                        "user": os.getenv("MSSQL_USER", "sa"),
                        "password": os.getenv("MSSQL_PASSWORD", "Str0ng_Plant_Password!"),
                        "database": os.getenv("MSSQL_DATABASE", "PlantOps"),
                    },
                ),
                Source(
                    name="Plant exports",
                    type="s3",
                    config={
                        "endpoint": os.getenv("S3_ENDPOINT", "http://localhost:9000"),
                        "bucket": os.getenv("S3_BUCKET", "plant-exports"),
                        "prefix": "customer-a/",
                        "access_key": os.getenv("S3_ACCESS_KEY", "minioadmin"),
                        "secret_key": os.getenv("S3_SECRET_KEY", "minioadmin"),
                        "region": "eu-central-1",
                    },
                ),
            ]
        )
        session.commit()


def get_source_or_404(session: Session, source_id: UUID) -> Source:
    """Fetch a source by id or raise 404."""
    source = session.get(Source, source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found")
    return source
