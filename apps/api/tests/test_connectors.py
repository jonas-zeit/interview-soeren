import pyarrow as pa
import pytest

from app.constants import MAX_SYNC_ROWS
from app.sources.base import enforce_row_cap, to_snake_identifier
from app.sources.mssql import sql_server_type_to_postgres
from app.sources.s3 import arrow_type_to_postgres, dataset_of
from app.sources.schemas import S3Config


def test_dataset_of_strips_prefix_and_takes_first_segment():
    config = S3Config(endpoint="http://x", bucket="b", prefix="customer-a/", access_key="k", secret_key="s")
    assert dataset_of("customer-a/line_events/2026-06-25/events.parquet", config.prefix) == "line_events"


def test_dataset_of_handles_empty_prefix():
    assert dataset_of("machine_metrics/2026/metrics.parquet", "") == "machine_metrics"


def test_arrow_type_mapping():
    assert arrow_type_to_postgres(pa.int64()) == "bigint"
    assert arrow_type_to_postgres(pa.float64()) == "double precision"
    assert arrow_type_to_postgres(pa.bool_()) == "boolean"
    assert arrow_type_to_postgres(pa.timestamp("ms")) == "timestamptz"
    assert arrow_type_to_postgres(pa.string()) == "text"


def test_snake_identifier():
    assert to_snake_identifier("ProductionOrders") == "production_orders"
    assert to_snake_identifier("line-events") == "line_events"


def test_sql_server_type_mapping():
    assert sql_server_type_to_postgres("NVARCHAR") == "text"
    assert sql_server_type_to_postgres("bit") == "boolean"
    assert sql_server_type_to_postgres("datetime2") == "timestamptz"


def test_postgres_type_passthrough_and_fallback():
    from app.sources.postgres import postgres_type

    assert postgres_type("integer") == "integer"
    assert postgres_type("numeric") == "numeric"
    assert postgres_type("text") == "text"
    assert postgres_type("timestamp with time zone") == "timestamp with time zone"
    assert postgres_type("USER-DEFINED") == "text"
    assert postgres_type("ARRAY") == "text"


def test_enforce_row_cap():
    enforce_row_cap(MAX_SYNC_ROWS, "src.small")
    with pytest.raises(ValueError, match="row sync cap"):
        enforce_row_cap(MAX_SYNC_ROWS + 1, "src.huge")
