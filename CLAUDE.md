# Backend Interview Data Platform

## Project Overview
A data platform prototype that syncs operational data from external sources (MSSQL, S3/MinIO) into a Postgres warehouse. The task is to make the data source configurable and extensible beyond the hardcoded MSSQL sync.

## Project Structure
This is a monorepo managed with bun workspaces:
- **Backend**: `apps/api/` — Python with FastAPI, managed with PDM
- **Frontend**: `apps/web/` — React 18 + TypeScript + Vite, managed with bun
- **Shared**: `packages/shared/` — shared TypeScript types
- **Seed**: `seed/` — bun script that seeds MSSQL and MinIO with test data

## Tech Stack

**Backend** (`apps/api/`)
- FastAPI + Pydantic v2
- `uv` for package management (`uv sync`, `uv run uvicorn ...`)
- SQLAlchemy 2.0 (sync) for ORM — app metadata in `app` schema, synced data in `warehouse` schema
- `psycopg` for Postgres, `pymssql` for MSSQL
- `ruff` for lint/format, `pyright` (standard mode) for types

**Frontend** (`apps/web/`)
- React 18 + TypeScript + Vite, bun package manager
- TanStack Query for server state
- No routing library, no UI component library, no Tailwind — keep it minimal

**Infrastructure** (`docker-compose.yml`)
- Postgres: `postgres://warehouse:warehouse@localhost:5432/warehouse`
- MSSQL: `sa` / `Str0ng_Plant_Password!` / `PlantOps` on port 1433
- MinIO: `minioadmin` / `minioadmin`, bucket `plant-exports`, port 9000 (console 9001)

## Running Locally

```bash
# Start infrastructure
docker compose up -d postgres mssql minio seed

# Backend
cd apps/api && uv sync && uv run uvicorn app.main:app --host 0.0.0.0 --port 4000 --reload

# Frontend (from repo root)
bun install
bun dev:web

# Both together (from repo root)
bun dev
```

## Core Philosophy

### Code Style — No bloat, ever

There is zero tolerance for over-engineering. Read this before writing any code.

**Hard rules:**

- **No wrappers around 1-3 line operations.** A function whose body is a single library call is bloat. Inline it.
- **No pass-through methods.** A class method that does `return _underscore_function(args)` adds nothing. Either move the work into the method or call the function directly at the call site.
- **No service classes that hold only `db` and a couple of IDs.** That's argument-passing, not state. Use plain functions.
- **No registries / dispatchers for 3 entries or fewer.** A 25-line `_REGISTRY = {1: A, 2: B}` with a `get_X(id)` lookup is worse than `if id == 2: return B(...) else: return A(...)` at the call site.
- **No abstractions for one caller.** If only one place uses the helper, inline it.
- **No backwards-compatibility shims.** Rename freely, delete dead code, don't keep `_old` aliases.
- **No `# removed: ...` comments, no `_unused` prefix renames.** Delete the code.

**Red flags:**

| Pattern | Why it's bloat |
|---|---|
| Module imports multiple `_underscore` helpers from another file in the same directory | The other file is probably 80% pass-through. Merge it. |
| Class with only `__init__` storing args + methods that delegate elsewhere | The class earns nothing. Plain functions. |
| Try/except wrapping a single one-line call | Inline. Let the caller catch. |
| Helper function used by exactly one caller | Inline. |
| Registry / dispatcher pattern for 2 entries | `if/else`. |

**Trust input data and framework guarantees.** Validate at system boundaries (external APIs, user input). Don't validate output of internal functions. Don't add error handling for scenarios that can't happen.

**Don't add what wasn't asked.** A bug fix doesn't need surrounding cleanup. A simple feature doesn't need extra configurability.

**Other standards:**
- **NEVER preserve backwards compatibility** unless explicitly asked
- **NEVER use emojis** in code, comments, commits, or chat responses
- **Never use `--` as a dash or separator** in UI text, code comments, or copy. Use an em dash, a period, or rephrase.
- When referencing code, use `file_path:line_number` so the user can navigate.

## Development Workflow

### Commits
Commit frequently after each logical change, then push. Use conventional commits.

### Before Every Commit
```bash
# backend
cd apps/api && uv run ruff check app/ --fix && uv run pyright app/

# frontend
cd apps/web && bun run typecheck
```

### Language Standards
- **Backend**: Always include type hints on all function parameters and return types. Add a short, concise docstring to every function. PEP 8.
- **Frontend**: TypeScript strict mode, proper component typing. No emojis in code or comments.

### Python File Size Guidelines
- Target 100-300 lines per file
- Maximum ~500 lines — beyond this, split into logical modules
- Each file should have a single, clear responsibility

## Feature Development

### Adding Backend Features
1. Create feature module in `apps/api/app/{feature_name}/`
2. Structure: `routes.py`, `schemas.py` (Pydantic), `service.py`; add `models.py` when DB-backed
3. Register router in `apps/api/app/main.py`

Don't add a `repositories.py` layer. SQLAlchemy is the data-access layer — call it directly from `service.py`.

**Error handling:** raise `HTTPException` directly in route handlers. Don't wrap service calls in try/except to reshape errors.

### Adding Frontend Features
1. Add feature component in `apps/web/src/`
2. Add fetch functions alongside the component or in `api.ts` if reused
3. Use TanStack Query for data fetching

## Sources of Truth

| What | Where |
|---|---|
| API response shapes | `apps/web/src/api.ts` (TypeScript types) |
| Backend request/response contracts | `apps/api/app/*/schemas.py` (Pydantic) |
| DB models | `apps/api/app/db/orm.py` (SQLAlchemy) |
| DB schema | `apps/api/app/db/schema.sql` |
| Source connection constants | `apps/api/app/constants.py` |
| Seed data definitions | `seed/seed.ts` |

## Environment Setup
Infrastructure runs entirely via Docker Compose — no `.env` needed for local development. All credentials are hardcoded in `docker-compose.yml` and `apps/api/app/constants.py` for the interview setup.
