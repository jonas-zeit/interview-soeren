# Backend Interview Data Platform

- React + Vite + TypeScript frontend
- JSON API surface with Pydantic input validation
- Python backend managed with PDM
- SQLAlchemy ORM for app metadata
- Postgres for warehouse + app data (postgres://warehouse:warehouse@localhost:5432/warehouse)
- MSSQL customer operational database


## Current state
The app currently syncs a fixed set of MSSQL tables directly into Postgres. The Sources tab is intentionally empty so candidates can design a source abstraction and add another source back in.

App data is written into the `app` schema, while we sync the data for our warehouse into the `warehouse` schema.

## Run it

```bash
bun install
cd apps/api && pdm install && cd ../..
docker compose up -d postgres mssql minio seed
cd apps/api && pdm run dev
bun dev:web
```

## Task
We've built a prototype for a single customer that uses mssql.
Now we have a second customer, and need to
- make a data source configureable (not hardcode credentials)
- allow for other data sources than mssql (we got a minio bucket)
- we can ignore tenant separation for now, we want to focus on the syncs itself.


## Sources
### MSSQL operational database

Seeded local customer database.

- Type: MSSQL
- Host from host machine: `localhost`
- Host from Docker Compose network: `mssql`
- Port: `1433`
- User: `sa`
- Password: `Str0ng_Plant_Password!`
- Database: `PlantOps`

### S3 / MinIO exports

Seeded local object store with Parquet exports.

- Type: S3-compatible object storage
- API endpoint from host machine: `http://localhost:9000`
- Access key: `minioadmin`
- Secret key: `minioadmin`
- Bucket: `plant-exports`
- Region: `eu-central-1`
- Path style: enabled

MinIO console is available at `http://localhost:9001` with `minioadmin` / `minioadmin`. The seed still writes Parquet exports there, but the application no longer imports them.
