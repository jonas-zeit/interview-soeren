import os
import re
from dataclasses import dataclass
from typing import Any, cast

import pymssql
from sqlalchemy.engine import Connection

from app.constants import WAREHOUSE_SCHEMA

IDENTIFIER_PATTERN = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")


@dataclass(frozen=True)
class MssqlTableImport:
    remote_name: str
    warehouse_schema: str
    warehouse_table: str


def quote_identifier(value: str) -> str:
    if not IDENTIFIER_PATTERN.match(value):
        raise ValueError(f"Unsafe SQL identifier: {value}")
    return f'"{value}"'


def quote_mssql_identifier(value: str) -> str:
    return f"[{value.replace(']', ']]')}]"


def quote_mssql_table_name(remote_name: str) -> str:
    parts = remote_name.split(".")
    if len(parts) != 2 or any(part == "" for part in parts):
        raise ValueError(f"Unsupported MSSQL table name: {remote_name}")
    return ".".join(quote_mssql_identifier(part) for part in parts)


def to_snake_identifier(value: str) -> str:
    normalized = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", value)
    normalized = re.sub(r"[^a-zA-Z0-9]+", "_", normalized)
    normalized = normalized.strip("_").lower()
    identifier = normalized or "table"
    return identifier if re.match(r"^[a-zA-Z_]", identifier) else f"_{identifier}"


def sql_server_type_to_postgres(data_type: str) -> str:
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


def connect_mssql() -> Any:
    return pymssql.connect(
        server=os.getenv("MSSQL_HOST", "localhost"),
        port=os.getenv("MSSQL_PORT", "1433"),
        user=os.getenv("MSSQL_USER", "sa"),
        password=os.getenv("MSSQL_PASSWORD", "Str0ng_Plant_Password!"),
        database=os.getenv("MSSQL_DATABASE", "PlantOps"),
        as_dict=True,
    )


def discover_mssql_tables() -> list[MssqlTableImport]:
    with connect_mssql() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT TABLE_SCHEMA as schemaName, TABLE_NAME as tableName
                FROM INFORMATION_SCHEMA.TABLES
                WHERE TABLE_TYPE = 'BASE TABLE'
                ORDER BY TABLE_SCHEMA, TABLE_NAME
                """
            )
            rows = cast(list[dict[str, Any]], cursor.fetchall())

    used_warehouse_tables: dict[str, int] = {}
    tables: list[MssqlTableImport] = []
    for row in rows:
        schema_name = row["schemaName"]
        table_name = row["tableName"]
        base_warehouse_name = (
            to_snake_identifier(table_name)
            if schema_name.lower() == "dbo"
            else to_snake_identifier(f"{schema_name}_{table_name}")
        )
        seen_count = used_warehouse_tables.get(base_warehouse_name, 0)
        used_warehouse_tables[base_warehouse_name] = seen_count + 1
        warehouse_table = base_warehouse_name if seen_count == 0 else f"{base_warehouse_name}_{seen_count + 1}"
        tables.append(
            MssqlTableImport(
                remote_name=f"{schema_name}.{table_name}",
                warehouse_schema=WAREHOUSE_SCHEMA,
                warehouse_table=warehouse_table,
            )
        )
    return tables


def import_mssql_table(input: MssqlTableImport, pg_conn: Connection) -> dict[str, Any]:
    schema_name, table_name = input.remote_name.split(".")

    with connect_mssql() as mssql_conn:
        with mssql_conn.cursor() as cursor:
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
            cursor.execute(f"SELECT * FROM {quote_mssql_table_name(input.remote_name)}")
            rows = cast(list[dict[str, Any]], cursor.fetchall())

    column_defs = ", ".join(
        f"{quote_identifier(column['columnName'])} {sql_server_type_to_postgres(column['dataType'])}" for column in columns
    )
    pg_conn.exec_driver_sql(f"CREATE SCHEMA IF NOT EXISTS {quote_identifier(input.warehouse_schema)}")
    pg_conn.exec_driver_sql(
        f"DROP TABLE IF EXISTS {quote_identifier(input.warehouse_schema)}.{quote_identifier(input.warehouse_table)}"
    )
    pg_conn.exec_driver_sql(
        f"CREATE TABLE {quote_identifier(input.warehouse_schema)}.{quote_identifier(input.warehouse_table)} ({column_defs})"
    )

    if rows:
        column_names = [column["columnName"] for column in columns]
        column_list = ", ".join(quote_identifier(column_name) for column_name in column_names)
        placeholders = ", ".join(["%s"] * len(column_names))
        insert_sql = (
            f"INSERT INTO {quote_identifier(input.warehouse_schema)}.{quote_identifier(input.warehouse_table)} "
            f"({column_list}) VALUES ({placeholders})"
        )
        pg_conn.exec_driver_sql(insert_sql, [tuple(row[column_name] for column_name in column_names) for row in rows])

    return {
        "rows_read": len(rows),
        "rows_written": len(rows),
        "logs": [f"Read {len(rows)} rows from {input.remote_name}", f"Loaded {input.warehouse_schema}.{input.warehouse_table}"],
    }
