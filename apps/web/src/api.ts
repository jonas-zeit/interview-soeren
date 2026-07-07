const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

export type WarehouseTable = {
  schemaName: string;
  tableName: string;
  tableType: "source" | "derived";
  rowCount: number;
  remoteName: string | null;
  sourceName: string | null;
  sourceType: string | null;
  latestStatus: string | null;
  latestFinishedAt: string | null;
};

export type SourceType = "mssql" | "s3" | "postgres";

export type MssqlConfig = { host: string; port: number; user: string; password: string; database: string };
export type S3Config = { endpoint: string; bucket: string; prefix: string; access_key: string; secret_key: string; region: string };
export type PostgresConfig = { host: string; port: number; user: string; password: string; database: string; db_schema: string };
export type SourceConfig = MssqlConfig | S3Config | PostgresConfig;

export type Source = {
  id: string;
  name: string;
  type: SourceType;
  config: SourceConfig;
  tableCount: number;
  latestStatus: string | null;
  lastSyncedAt: string | null;
};

export type TablePreview = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(payload?.detail ?? response.statusText);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export const api = {
  warehouseTables: () => request<WarehouseTable[]>("/warehouse-tables"),
  tablePreview: (input: { schemaName: string; tableName: string; limit: number }) => {
    const params = new URLSearchParams({
      schemaName: input.schemaName,
      tableName: input.tableName,
      limit: String(input.limit),
    });
    return request<TablePreview>(`/table-preview?${params}`);
  },
  previewDerivedTableQuery: (input: { query: string; limit: number }) =>
    request<TablePreview>("/preview-derived-table-query", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  createTable: (input: { name: string; query: string }) =>
    request<void>("/create-table", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  sources: () => request<Source[]>("/sources"),
  createSource: (input: { name: string; type: SourceType; config: SourceConfig }) =>
    request<Source>("/sources", { method: "POST", body: JSON.stringify(input) }),
  updateSource: (id: string, input: { name?: string; config?: SourceConfig }) =>
    request<Source>(`/sources/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteSource: (id: string) => request<void>(`/sources/${id}`, { method: "DELETE" }),
  syncSource: (id: string, force?: boolean) =>
    request<unknown[]>(`/sources/${id}/sync`, { method: "POST", body: JSON.stringify({ force }) }),
};
