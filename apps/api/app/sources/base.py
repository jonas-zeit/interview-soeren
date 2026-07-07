import re
from dataclasses import dataclass, field
from typing import Protocol

from sqlalchemy.engine import Connection

from app.constants import MAX_SYNC_ROWS
from app.db.orm import Source
from app.sources.schemas import parse_config

IDENTIFIER_PATTERN = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")


def enforce_row_cap(row_count: int, remote_name: str) -> None:
    """Raise if a source table exceeds MAX_SYNC_ROWS, before its rows are materialized."""
    if row_count > MAX_SYNC_ROWS:
        raise ValueError(
            f"{remote_name} has {row_count} rows, exceeding the {MAX_SYNC_ROWS} row sync cap. "
            "Narrow the source or raise MAX_SYNC_ROWS."
        )


@dataclass(frozen=True)
class DiscoveredTable:
    """One unit to sync: a source-side locator and its target warehouse table name."""

    remote_name: str
    warehouse_table: str


@dataclass
class ImportResult:
    """The outcome of importing one discovered table into the warehouse."""

    rows_read: int
    rows_written: int
    logs: list[str] = field(default_factory=list)


class SourceConnector(Protocol):
    def discover(self) -> list[DiscoveredTable]:
        """List the tables/datasets available from this source."""
        ...

    def import_table(self, table: DiscoveredTable, pg_conn: Connection) -> ImportResult:
        """Read one discovered table and write it into the warehouse schema."""
        ...


def quote_identifier(value: str) -> str:
    """Quote a Postgres identifier, rejecting anything not [A-Za-z_][A-Za-z0-9_]*."""
    if not IDENTIFIER_PATTERN.match(value):
        raise ValueError(f"Unsafe SQL identifier: {value}")
    return f'"{value}"'


def to_snake_identifier(value: str) -> str:
    """Normalize an arbitrary name into a safe snake_case Postgres identifier."""
    normalized = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", value)
    normalized = re.sub(r"[^a-zA-Z0-9]+", "_", normalized)
    normalized = normalized.strip("_").lower()
    identifier = normalized or "table"
    return identifier if re.match(r"^[a-zA-Z_]", identifier) else f"_{identifier}"


def write_warehouse_table(
    pg_conn: Connection,
    warehouse_schema: str,
    warehouse_table: str,
    columns: list[tuple[str, str]],
    rows: list[tuple[object, ...]],
) -> None:
    """Drop-and-recreate a warehouse table from (name, pg_type) columns and bulk-insert rows."""
    schema_ident = quote_identifier(warehouse_schema)
    table_ident = f"{schema_ident}.{quote_identifier(warehouse_table)}"
    col_defs = ", ".join(f"{quote_identifier(name)} {pg_type}" for name, pg_type in columns)
    pg_conn.exec_driver_sql(f"CREATE SCHEMA IF NOT EXISTS {schema_ident}")
    pg_conn.exec_driver_sql(f"DROP TABLE IF EXISTS {table_ident}")
    pg_conn.exec_driver_sql(f"CREATE TABLE {table_ident} ({col_defs})")
    if rows:
        col_list = ", ".join(quote_identifier(name) for name, _ in columns)
        placeholders = ", ".join(["%s"] * len(columns))
        pg_conn.exec_driver_sql(f"INSERT INTO {table_ident} ({col_list}) VALUES ({placeholders})", rows)


def build_connector(source: Source) -> SourceConnector:
    """Instantiate the connector for a source based on its type."""
    config = parse_config(source.type, source.config)
    if source.type == "mssql":
        from app.sources.mssql import MssqlConnector

        return MssqlConnector(config)  # type: ignore[arg-type]
    if source.type == "postgres":
        from app.sources.postgres import PostgresConnector

        return PostgresConnector(config)  # type: ignore[arg-type]
    from app.sources.s3 import S3Connector

    return S3Connector(config)  # type: ignore[arg-type]
