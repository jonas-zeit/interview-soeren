CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE SCHEMA IF NOT EXISTS __APP_SCHEMA_IDENT__;
CREATE SCHEMA IF NOT EXISTS __WAREHOUSE_SCHEMA_IDENT__;

DROP TABLE IF EXISTS __WAREHOUSE_SCHEMA_IDENT__.line_events;
DROP TABLE IF EXISTS __WAREHOUSE_SCHEMA_IDENT__.quality_checks;
DROP TABLE IF EXISTS __WAREHOUSE_SCHEMA_IDENT__.machine_metrics;

CREATE TABLE IF NOT EXISTS __APP_SCHEMA_IDENT__.sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  type text NOT NULL CHECK (type IN ('mssql', 's3', 'postgres')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE __APP_SCHEMA_IDENT__.sources DROP CONSTRAINT IF EXISTS sources_type_check;
ALTER TABLE __APP_SCHEMA_IDENT__.sources ADD CONSTRAINT sources_type_check CHECK (type IN ('mssql', 's3', 'postgres'));

CREATE TABLE IF NOT EXISTS __APP_SCHEMA_IDENT__.sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  remote_name text NOT NULL,
  warehouse_schema text NOT NULL DEFAULT __WAREHOUSE_SCHEMA_LITERAL__,
  warehouse_table text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  started_at timestamptz,
  finished_at timestamptz,
  rows_read integer NOT NULL DEFAULT 0,
  rows_written integer NOT NULL DEFAULT 0,
  error text,
  logs text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE __APP_SCHEMA_IDENT__.sync_runs
  ADD COLUMN IF NOT EXISTS source_id uuid REFERENCES __APP_SCHEMA_IDENT__.sources(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS __APP_SCHEMA_IDENT__.warehouse_tables (
  warehouse_schema text NOT NULL DEFAULT __WAREHOUSE_SCHEMA_LITERAL__,
  warehouse_table text NOT NULL,
  table_type text NOT NULL DEFAULT 'source' CHECK (table_type IN ('source', 'derived')),
  remote_name text,
  definition_sql text,
  row_count integer NOT NULL DEFAULT 0,
  latest_status text NOT NULL CHECK (latest_status IN ('queued', 'running', 'succeeded', 'failed')),
  latest_sync_run_id uuid REFERENCES __APP_SCHEMA_IDENT__.sync_runs(id) ON DELETE SET NULL,
  last_synced_at timestamptz,
  last_attempted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (warehouse_schema, warehouse_table)
);

ALTER TABLE __APP_SCHEMA_IDENT__.warehouse_tables
  ADD COLUMN IF NOT EXISTS source_id uuid REFERENCES __APP_SCHEMA_IDENT__.sources(id) ON DELETE SET NULL;

ALTER TABLE __APP_SCHEMA_IDENT__.warehouse_tables
  ADD COLUMN IF NOT EXISTS table_type text NOT NULL DEFAULT 'source',
  ADD COLUMN IF NOT EXISTS definition_sql text;

ALTER TABLE __APP_SCHEMA_IDENT__.warehouse_tables
  ALTER COLUMN remote_name DROP NOT NULL;

UPDATE __APP_SCHEMA_IDENT__.warehouse_tables
SET table_type = 'source'
WHERE table_type IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'warehouse_tables_table_type_check'
      AND conrelid = to_regclass(__APP_SCHEMA_LITERAL__ || '.warehouse_tables')
  ) THEN
    ALTER TABLE __APP_SCHEMA_IDENT__.warehouse_tables
      ADD CONSTRAINT warehouse_tables_table_type_check CHECK (table_type IN ('source', 'derived'));
  END IF;
END $$;

INSERT INTO __APP_SCHEMA_IDENT__.warehouse_tables (
  warehouse_schema,
  warehouse_table,
  table_type,
  remote_name,
  row_count,
  latest_status,
  latest_sync_run_id,
  last_synced_at,
  last_attempted_at,
  created_at,
  updated_at
)
SELECT DISTINCT ON (sr.warehouse_schema, sr.warehouse_table)
  sr.warehouse_schema,
  sr.warehouse_table,
  'source',
  sr.remote_name,
  sr.rows_written,
  sr.status,
  sr.id,
  sr.finished_at,
  sr.finished_at,
  sr.created_at,
  now()
FROM __APP_SCHEMA_IDENT__.sync_runs sr
WHERE sr.status = 'succeeded'
ORDER BY sr.warehouse_schema, sr.warehouse_table, sr.finished_at DESC NULLS LAST, sr.created_at DESC
ON CONFLICT (warehouse_schema, warehouse_table) DO NOTHING;

CREATE SCHEMA IF NOT EXISTS demo_source;
DROP TABLE IF EXISTS demo_source.regional_sales;
CREATE TABLE demo_source.regional_sales (
  id integer PRIMARY KEY,
  region text NOT NULL,
  product text NOT NULL,
  revenue numeric NOT NULL
);
INSERT INTO demo_source.regional_sales (id, region, product, revenue) VALUES
  (1, 'North', 'i4 eDrive40', 82000),
  (2, 'South', 'iX xDrive50', 95000),
  (3, 'East', '330e Touring', 61000),
  (4, 'West', 'M3 Competition', 88000),
  (5, 'Central', 'i5 M60', 73000);
