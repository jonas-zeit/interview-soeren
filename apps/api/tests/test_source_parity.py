"""End-to-end parity tests: assert each warehouse table holds exactly the data in its source.

These are integration tests that require the local docker stack (postgres + mssql + minio,
seeded via `docker compose up -d postgres mssql minio seed`). They are skipped automatically
when the infrastructure ports are not reachable, so the offline unit suite stays green.

The strategy: read the raw source (MSSQL / parquet) directly as an independent oracle, run the
real connector sync, then compare the warehouse rows to the source rows as order-independent,
type-normalized multisets.
"""

import socket
from datetime import datetime, timezone
from typing import Any

import boto3
import psycopg
import pyarrow as pa
import pyarrow.parquet as pq
import pymssql
import pytest
from botocore.config import Config as BotoConfig
from psycopg import sql
from psycopg.rows import dict_row
from sqlalchemy import select

from app.db.client import postgres_url
from app.db.orm import Source, get_session
from app.sources.service import run_source_sync, seed_default_sources

MSSQL_TABLES = {
    "dbo.ProductionOrders": "production_orders",
    "dbo.Workstations": "workstations",
    "dbo.Suppliers": "suppliers",
    "dbo.Parts": "parts",
    "dbo.ShiftSchedules": "shift_schedules",
}
S3_DATASETS = ["line_events", "quality_checks", "machine_metrics"]


def _port_open(host: str, port: int) -> bool:
    """Return True if a TCP connection to host:port succeeds within 1s."""
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def _infra_up() -> bool:
    """Return True when postgres, mssql, and minio ports are all reachable."""
    return _port_open("localhost", 5432) and _port_open("localhost", 1433) and _port_open("localhost", 9000)


pytestmark = pytest.mark.skipif(
    not _infra_up(),
    reason="requires local docker infra (postgres/mssql/minio) seeded via `docker compose up -d ... seed`",
)


def _canon(value: Any) -> Any:
    """Normalize a cell value to a canonical form comparable across MSSQL/parquet/Postgres.

    Datetimes collapse to UTC ISO seconds, bools to '0'/'1' (matching bit columns), floats to 6
    significant figures, everything else to its string form (None stays None).
    """
    if isinstance(value, datetime):
        aware = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
        return aware.replace(microsecond=0).isoformat()
    if isinstance(value, bool):
        return str(int(value))
    if isinstance(value, float):
        return f"{value:.6g}"
    if value is None:
        return None
    return str(value)


def _rowset(rows: list[dict[str, Any]]) -> list[tuple[tuple[str, Any], ...]]:
    """Turn a list of row dicts into a sorted multiset of (column, canonical-value) tuples."""
    return sorted(tuple(sorted((key, _canon(val)) for key, val in row.items())) for row in rows)


def _read_warehouse(table: str) -> list[dict[str, Any]]:
    """Read every row of a warehouse table as dicts."""
    query = sql.SQL("SELECT * FROM warehouse.{}").format(sql.Identifier(table))
    with psycopg.connect(postgres_url()) as conn, conn.cursor(row_factory=dict_row) as cursor:
        return cursor.execute(query).fetchall()


def _read_mssql(config: dict[str, Any], remote_name: str) -> list[dict[str, Any]]:
    """Read every row of a source MSSQL table as dicts, using the source's own config."""
    schema, name = remote_name.split(".")
    with pymssql.connect(
        server=config["host"],
        port=str(config["port"]),
        user=config["user"],
        password=config["password"],
        database=config["database"],
        as_dict=True,
    ) as conn, conn.cursor() as cursor:
        cursor.execute(f"SELECT * FROM [{schema}].[{name}]")
        return list(cursor.fetchall())


def _read_s3(config: dict[str, Any], dataset: str) -> list[dict[str, Any]]:
    """Read and union every parquet file for a dataset as dicts, using the source's own config."""
    client = boto3.client(
        "s3",
        endpoint_url=config["endpoint"],
        aws_access_key_id=config["access_key"],
        aws_secret_access_key=config["secret_key"],
        region_name=config["region"],
        config=BotoConfig(s3={"addressing_style": "path"}),
    )
    prefix = f"{config['prefix']}{dataset}/"
    rows: list[dict[str, Any]] = []
    for obj in client.list_objects_v2(Bucket=config["bucket"], Prefix=prefix).get("Contents", []):
        body = client.get_object(Bucket=config["bucket"], Key=obj["Key"])["Body"].read()
        rows.extend(pq.read_table(pa.BufferReader(body)).to_pylist())
    return rows


@pytest.fixture(scope="module")
def synced_sources() -> dict[str, Source]:
    """Seed the default sources, run a full sync for each, and return them keyed by type."""
    seed_default_sources()
    with get_session() as session:
        sources = list(session.scalars(select(Source)).all())
    for source in sources:
        run_source_sync(source, force=True)
    return {source.type: source for source in sources}


@pytest.mark.parametrize("remote_name,warehouse_table", MSSQL_TABLES.items())
def test_mssql_warehouse_matches_source(synced_sources: dict[str, Source], remote_name: str, warehouse_table: str) -> None:
    """Every synced MSSQL warehouse table holds exactly the rows of its source table."""
    source = synced_sources["mssql"]
    source_rows = _read_mssql(source.config, remote_name)
    warehouse_rows = _read_warehouse(warehouse_table)
    assert len(warehouse_rows) == len(source_rows)
    assert _rowset(warehouse_rows) == _rowset(source_rows)


@pytest.mark.parametrize("dataset", S3_DATASETS)
def test_s3_warehouse_matches_source(synced_sources: dict[str, Source], dataset: str) -> None:
    """Every synced S3 warehouse table holds exactly the rows of its parquet dataset."""
    source = synced_sources["s3"]
    source_rows = _read_s3(source.config, dataset)
    warehouse_rows = _read_warehouse(dataset)
    assert len(warehouse_rows) == len(source_rows)
    assert _rowset(warehouse_rows) == _rowset(source_rows)
