from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from app.db.orm import Source, get_session
from app.sources.schemas import SourceCreate, SourceUpdate, SyncInput, parse_config
from app.sources.service import get_source_or_404, run_source_sync, source_summary

router = APIRouter(prefix="/sources", tags=["sources"])


@router.get("")
def list_sources() -> list[dict[str, Any]]:
    """List all configured sources with aggregate sync status."""
    with get_session() as session:
        sources = session.scalars(select(Source).order_by(Source.name.asc())).all()
        return [source_summary(session, source) for source in sources]


@router.post("", status_code=201)
def create_source(input: SourceCreate) -> dict[str, Any]:
    """Create a source after validating its config for the chosen type."""
    parse_config(input.type, input.config)
    with get_session() as session:
        source = Source(name=input.name, type=input.type, config=input.config)
        session.add(source)
        session.commit()
        return source_summary(session, source)


@router.patch("/{source_id}")
def update_source(source_id: UUID, input: SourceUpdate) -> dict[str, Any]:
    """Update a source's name and/or config."""
    with get_session() as session:
        source = get_source_or_404(session, source_id)
        if input.name is not None:
            source.name = input.name
        if input.config is not None:
            parse_config(source.type, input.config)
            source.config = input.config
        source.updated_at = datetime.now(timezone.utc)
        session.commit()
        return source_summary(session, source)


@router.delete("/{source_id}", status_code=204)
def delete_source(source_id: UUID) -> None:
    """Delete a source (its sync_runs cascade; warehouse tables are kept, source_id nulled)."""
    with get_session() as session:
        source = get_source_or_404(session, source_id)
        session.delete(source)
        session.commit()


@router.post("/{source_id}/sync")
def sync_source(source_id: UUID, input: SyncInput | None = None) -> list[dict[str, Any]]:
    """Run a full sync for one source and return a run summary per table."""
    payload = input or SyncInput()
    with get_session() as session:
        source = get_source_or_404(session, source_id)
    return run_source_sync(source, force=bool(payload.force))
