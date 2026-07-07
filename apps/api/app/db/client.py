import os
from collections.abc import Iterator
from contextlib import contextmanager

import psycopg


def postgres_url() -> str:
    return os.getenv("POSTGRES_URL", "postgres://warehouse:warehouse@localhost:5432/warehouse")


@contextmanager
def get_connection(*, autocommit: bool = False) -> Iterator[psycopg.Connection[tuple[object, ...]]]:
    with psycopg.connect(postgres_url(), autocommit=autocommit) as conn:
        yield conn
