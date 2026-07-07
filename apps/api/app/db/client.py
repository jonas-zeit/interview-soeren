from collections.abc import Iterator
from contextlib import contextmanager
import os

import psycopg
from psycopg.rows import dict_row


def postgres_url() -> str:
    return os.getenv("POSTGRES_URL", "postgres://warehouse:warehouse@localhost:5432/warehouse")


@contextmanager
def get_connection(*, autocommit: bool = False) -> Iterator[psycopg.Connection]:
    with psycopg.connect(postgres_url(), row_factory=dict_row, autocommit=autocommit) as conn:
        yield conn
