from typing import Any, cast

import pymssql
from sqlalchemy.engine import Connection

from app.constants import SOURCE_QUERY_TIMEOUT_SECONDS, WAREHOUSE_SCHEMA
from app.sources.base import (
    DiscoveredTable,
    ImportResult,
    enforce_row_cap,
    to_snake_identifier,
    write_warehouse_table,
)
from app.sources.schemas import MssqlConfig


def quote_mssql_table_name(remote_name: str) -> str:
    """Bracket-quote a two-part MSSQL table name (schema.table)."""
    parts = remote_name.split(".")
    if len(parts) != 2 or any(part == "" for part in parts):
        raise ValueError(f"Unsupported MSSQL table name: {remote_name}")
    return ".".join(f"[{part.replace(']', ']]')}]" for part in parts)


def sql_server_type_to_postgres(data_type: str) -> str:
    """Map a SQL Server column type to a Postgres column type."""
    normalized = data_type.lower()
    if normalized in {"int", "smallint", "tinyint", "bigint"}:
        return "bigint"
    if normalized in {"decimal", "numeric", "money", "smallmoney", "float", "real"}:
        return "double precision"
    if normalized == "bit":
        return "boolean"
    if normalized in {"datetime", "datetime2", "smalldatetime", "date"}:
        return "timestamptz"
    return "text"


class MssqlConnector:
    """Syncs base tables from a SQL Server database into the warehouse schema."""

    def __init__(self, config: MssqlConfig) -> None:
        """Store the MSSQL connection config for this connector."""
        self.config = config

    def _connect(self) -> Any:
        """Open a pymssql connection using this connector's config."""
        return pymssql.connect(
            server=self.config.host,
            port=str(self.config.port),
            user=self.config.user,
            password=self.config.password,
            database=self.config.database,
            as_dict=True,
            timeout=SOURCE_QUERY_TIMEOUT_SECONDS,
        )

    def discover(self) -> list[DiscoveredTable]:
        """List all base tables in the database as discovered warehouse targets."""
        with self._connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT TABLE_SCHEMA as schemaName, TABLE_NAME as tableName
                FROM INFORMATION_SCHEMA.TABLES
                WHERE TABLE_TYPE = 'BASE TABLE'
                ORDER BY TABLE_SCHEMA, TABLE_NAME
                """
            )
            rows = cast(list[dict[str, Any]], cursor.fetchall())

        used: dict[str, int] = {}
        tables: list[DiscoveredTable] = []
        for row in rows:
            schema_name, table_name = row["schemaName"], row["tableName"]
            base = to_snake_identifier(table_name if schema_name.lower() == "dbo" else f"{schema_name}_{table_name}")
            seen = used.get(base, 0)
            used[base] = seen + 1
            warehouse_table = base if seen == 0 else f"{base}_{seen + 1}"
            tables.append(DiscoveredTable(remote_name=f"{schema_name}.{table_name}", warehouse_table=warehouse_table))
        return tables

    def import_table(self, table: DiscoveredTable, pg_conn: Connection) -> ImportResult:
        """Read one MSSQL table and write it into the warehouse schema."""
        schema_name, table_name = table.remote_name.split(".")
        with self._connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT COLUMN_NAME as columnName, DATA_TYPE as dataType
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s
                ORDER BY ORDINAL_POSITION
                """,
                (schema_name, table_name),
            )
            columns = cast(list[dict[str, Any]], cursor.fetchall())
            cursor.execute(f"SELECT COUNT(*) AS n FROM {quote_mssql_table_name(table.remote_name)}")
            enforce_row_cap(cast(dict[str, Any], cursor.fetchone())["n"], table.remote_name)
            cursor.execute(f"SELECT * FROM {quote_mssql_table_name(table.remote_name)}")
            source_rows = cast(list[dict[str, Any]], cursor.fetchall())

        column_names = [c["columnName"] for c in columns]
        pg_columns = [(c["columnName"], sql_server_type_to_postgres(c["dataType"])) for c in columns]
        rows = [tuple(row[name] for name in column_names) for row in source_rows]
        write_warehouse_table(pg_conn, WAREHOUSE_SCHEMA, table.warehouse_table, pg_columns, rows)
        return ImportResult(
            rows_read=len(rows),
            rows_written=len(rows),
            logs=[f"Read {len(rows)} rows from {table.remote_name}", f"Loaded {WAREHOUSE_SCHEMA}.{table.warehouse_table}"],
        )
