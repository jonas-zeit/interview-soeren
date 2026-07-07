from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    DateTime,
    ForeignKeyConstraint,
    Integer,
    Text,
    create_engine,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from app.constants import APP_SCHEMA
from app.db.client import postgres_url


def sqlalchemy_postgres_url() -> str:
    url = postgres_url()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url.removeprefix("postgres://")
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url.removeprefix("postgresql://")
    return url


engine = create_engine(sqlalchemy_postgres_url(), future=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class Source(Base):
    __tablename__ = "sources"
    __table_args__ = {"schema": APP_SCHEMA}

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    name: Mapped[str] = mapped_column(Text, unique=True)
    type: Mapped[str] = mapped_column(Text)
    config: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))


class SyncRun(Base):
    __tablename__ = "sync_runs"
    __table_args__ = {"schema": APP_SCHEMA}

    id: Mapped[UUID] = mapped_column(primary_key=True, server_default=text("gen_random_uuid()"))
    source_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    remote_name: Mapped[str] = mapped_column(Text)
    warehouse_schema: Mapped[str] = mapped_column(Text)
    warehouse_table: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rows_read: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    rows_written: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    error: Mapped[str | None] = mapped_column(Text)
    logs: Mapped[list[str]] = mapped_column(ARRAY(Text), server_default=text("'{}'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))


class WarehouseTable(Base):
    __tablename__ = "warehouse_tables"
    __table_args__ = (
        ForeignKeyConstraint(
            ["latest_sync_run_id"],
            [f"{APP_SCHEMA}.sync_runs.id"],
            ondelete="SET NULL",
        ),
        {"schema": APP_SCHEMA},
    )

    warehouse_schema: Mapped[str] = mapped_column(Text, primary_key=True)
    warehouse_table: Mapped[str] = mapped_column(Text, primary_key=True)
    source_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    table_type: Mapped[str] = mapped_column(Text)
    remote_name: Mapped[str | None] = mapped_column(Text)
    definition_sql: Mapped[str | None] = mapped_column(Text)
    row_count: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    latest_status: Mapped[str] = mapped_column(Text)
    latest_sync_run_id: Mapped[UUID | None]
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_attempted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))


@contextmanager
def get_session() -> Iterator[Session]:
    with SessionLocal() as session:
        yield session
