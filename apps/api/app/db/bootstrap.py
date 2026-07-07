from pathlib import Path

from app.constants import APP_SCHEMA, WAREHOUSE_SCHEMA
from app.db.client import get_connection

IDENTIFIER_PATTERN = r"^[a-zA-Z_][a-zA-Z0-9_]*$"


def quote_identifier(value: str) -> str:
    import re

    if not re.match(IDENTIFIER_PATTERN, value):
        raise ValueError(f"Unsafe SQL identifier: {value}")
    return f'"{value}"'


def quote_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def render_schema_sql(schema_sql: str) -> str:
    return (
        schema_sql.replace("__APP_SCHEMA_IDENT__", quote_identifier(APP_SCHEMA))
        .replace("__WAREHOUSE_SCHEMA_IDENT__", quote_identifier(WAREHOUSE_SCHEMA))
        .replace("__APP_SCHEMA_LITERAL__", quote_literal(APP_SCHEMA))
        .replace("__WAREHOUSE_SCHEMA_LITERAL__", quote_literal(WAREHOUSE_SCHEMA))
    )


def bootstrap_database() -> None:
    schema_sql = Path(__file__).with_name("schema.sql").read_text()
    with get_connection(autocommit=True) as conn:
        conn.execute(render_schema_sql(schema_sql).encode())
