from typing import Any, cast

import psycopg
from sqlalchemy.engine import Connection

from app.constants import SOURCE_QUERY_TIMEOUT_SECONDS, WAREHOUSE_SCHEMA
from app.sources.base import (
    DiscoveredTable,
    ImportResult,
    enforce_row_cap,
    quote_identifier,
    to_snake_identifier,
    write_warehouse_table,
)
from app.sources.schemas import PostgresConfig

SAFE_POSTGRES_TYPES = {
    "smallint",
    "integer",
    "bigint",
    "boolean",
    "text",
    "real",
    "double precision",
    "numeric",
    "date",
    "uuid",
    "jsonb",
    "timestamp with time zone",
    "timestamp without time zone",
}


def postgres_type(data_type: str) -> str:
    """Pass through a known-safe Postgres column type, falling back to text."""
    return data_type if data_type in SAFE_POSTGRES_TYPES else "text"


class PostgresConnector:
    """Syncs base tables from one schema of an external Postgres database into the warehouse."""

    def __init__(self, config: PostgresConfig) -> None:
        """Store the Postgres connection config for this connector."""
        self.config = config

    def _connect(self) -> Any:
        """Open a psycopg connection to the external Postgres using this connector's config."""
        return psycopg.connect(
            host=self.config.host,
            port=self.config.port,
            user=self.config.user,
            password=self.config.password,
            dbname=self.config.database,
            options=f"-c statement_timeout={SOURCE_QUERY_TIMEOUT_SECONDS * 1000}",
        )

    def discover(self) -> list[DiscoveredTable]:
        """List base tables in the configured schema as discovered warehouse targets."""
        with self._connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT table_name
                FROM information_schema.tables
                WHERE table_schema = %s AND table_type = 'BASE TABLE'
                ORDER BY table_name
                """,
                (self.config.db_schema,),
            )
            rows = cursor.fetchall()
        return [
            DiscoveredTable(remote_name=f"{self.config.db_schema}.{row[0]}", warehouse_table=to_snake_identifier(row[0]))
            for row in rows
        ]

    def import_table(self, table: DiscoveredTable, pg_conn: Connection) -> ImportResult:
        """Read one Postgres table and write it into the warehouse schema."""
        schema_name, table_name = table.remote_name.split(".")
        with self._connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT column_name, data_type
                FROM information_schema.columns
                WHERE table_schema = %s AND table_name = %s
                ORDER BY ordinal_position
                """,
                (schema_name, table_name),
            )
            columns = cast(list[tuple[str, str]], cursor.fetchall())
            qualified = f"{quote_identifier(schema_name)}.{quote_identifier(table_name)}"
            cursor.execute(f"SELECT COUNT(*) FROM {qualified}")
            enforce_row_cap(cast(tuple[int], cursor.fetchone())[0], table.remote_name)
            cursor.execute(f"SELECT * FROM {qualified}")
            rows: list[tuple[object, ...]] = [tuple(row) for row in cursor.fetchall()]

        pg_columns = [(name, postgres_type(data_type)) for name, data_type in columns]
        write_warehouse_table(pg_conn, WAREHOUSE_SCHEMA, table.warehouse_table, pg_columns, rows)
        return ImportResult(
            rows_read=len(rows),
            rows_written=len(rows),
            logs=[f"Read {len(rows)} rows from {table.remote_name}", f"Loaded {WAREHOUSE_SCHEMA}.{table.warehouse_table}"],
        )
