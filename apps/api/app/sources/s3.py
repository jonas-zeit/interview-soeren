from typing import cast

import boto3
import pyarrow as pa
import pyarrow.parquet as pq
from botocore.config import Config as BotoConfig
from sqlalchemy.engine import Connection

from app.constants import WAREHOUSE_SCHEMA
from app.sources.base import DiscoveredTable, ImportResult, enforce_row_cap, to_snake_identifier, write_warehouse_table
from app.sources.schemas import S3Config


def dataset_of(key: str, prefix: str) -> str:
    """Return the dataset name: the first path segment of a key after the configured prefix."""
    remainder = key[len(prefix):].lstrip("/") if prefix else key
    return remainder.split("/")[0]


def arrow_type_to_postgres(arrow_type: pa.DataType) -> str:
    """Map a PyArrow column type to a Postgres column type."""
    if pa.types.is_integer(arrow_type):
        return "bigint"
    if pa.types.is_floating(arrow_type) or pa.types.is_decimal(arrow_type):
        return "double precision"
    if pa.types.is_boolean(arrow_type):
        return "boolean"
    if pa.types.is_timestamp(arrow_type) or pa.types.is_date(arrow_type):
        return "timestamptz"
    return "text"


class S3Connector:
    """Syncs parquet datasets from an S3/MinIO bucket into the warehouse schema.

    A dataset is the first path segment after the configured prefix; all parquet
    files under that segment are unioned into one warehouse table.
    """

    def __init__(self, config: S3Config) -> None:
        """Create an S3 client using path-style addressing for MinIO compatibility."""
        self.config = config
        self.client = boto3.client(
            "s3",
            endpoint_url=config.endpoint,
            aws_access_key_id=config.access_key,
            aws_secret_access_key=config.secret_key,
            region_name=config.region,
            config=BotoConfig(s3={"addressing_style": "path"}),
        )

    def _list_parquet_keys(self, prefix: str) -> list[str]:
        """List all parquet object keys under a prefix in the configured bucket."""
        keys: list[str] = []
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.config.bucket, Prefix=prefix):
            for obj in page.get("Contents", []):
                if obj["Key"].endswith(".parquet"):
                    keys.append(obj["Key"])
        return keys

    def discover(self) -> list[DiscoveredTable]:
        """List the parquet datasets available under the configured prefix."""
        datasets = sorted({dataset_of(key, self.config.prefix) for key in self._list_parquet_keys(self.config.prefix)})
        return [
            DiscoveredTable(remote_name=f"{self.config.prefix}{name}", warehouse_table=to_snake_identifier(name))
            for name in datasets
        ]

    def _read_parquet(self, key: str) -> pa.Table:
        """Download one parquet object and read it into an Arrow table."""
        body = self.client.get_object(Bucket=self.config.bucket, Key=key)["Body"].read()
        return pq.read_table(pa.BufferReader(body))

    def import_table(self, table: DiscoveredTable, pg_conn: Connection) -> ImportResult:
        """Union all parquet files for a dataset and write them into the warehouse schema."""
        keys = self._list_parquet_keys(f"{table.remote_name}/")
        tables = [self._read_parquet(key) for key in keys]
        combined = pa.concat_tables(tables) if tables else None

        if combined is None:
            write_warehouse_table(pg_conn, WAREHOUSE_SCHEMA, table.warehouse_table, [("_empty", "text")], [])
            return ImportResult(rows_read=0, rows_written=0, logs=[f"No parquet files under {table.remote_name}"])

        enforce_row_cap(combined.num_rows, table.remote_name)
        columns = [(field.name, arrow_type_to_postgres(field.type)) for field in combined.schema]
        pydict = combined.to_pylist()
        rows: list[tuple[object, ...]] = [tuple(cast(dict, row).get(name) for name, _ in columns) for row in pydict]
        write_warehouse_table(pg_conn, WAREHOUSE_SCHEMA, table.warehouse_table, columns, rows)
        return ImportResult(
            rows_read=len(rows),
            rows_written=len(rows),
            logs=[
                f"Read {len(rows)} rows from {len(keys)} file(s) under {self.config.bucket}/{table.remote_name}",
                f"Loaded {WAREHOUSE_SCHEMA}.{table.warehouse_table}",
            ],
        )
