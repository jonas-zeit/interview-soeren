import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Boxes,
  Database,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  TableProperties,
  X,
} from "lucide-react";
import {
  api,
  type MssqlConfig,
  type S3Config,
  type Source,
  type SourceConfig,
  type SourceType,
  type WarehouseTable,
} from "./api";

type Page = "warehouse" | "sources";

type PreviewTarget = {
  schemaName: string;
  tableName: string;
};

const pages: Array<{ id: Page; label: string; icon: React.ReactNode }> = [
  { id: "warehouse", label: "Warehouse", icon: <Database size={16} /> },
  { id: "sources", label: "Sources", icon: <Server size={16} /> },
];

function formatDate(value: string | null) {
  if (!value) return "Never";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function statusClass(status: string | null) {
  if (status === "succeeded") return "badge badgeSuccess";
  if (status === "failed") return "badge badgeDanger";
  if (status === "running") return "badge badgeRunning";
  return "badge";
}

export function App() {
  const [page, setPage] = useState<Page>("warehouse");

  return (
    <main>
      <header className="appBar">
        <div className="brand">
          <span className="brandMark" aria-hidden="true" />
          <div>
            <strong>Bavaria Motors</strong>
            <span>Data Platform</span>
          </div>
        </div>

        <div className="navDivider" />

        <nav className="pageNav" aria-label="Main sections">
          {pages.map((item) => (
            <button
              key={item.id}
              className={item.id === page ? "navButton navButtonActive" : "navButton"}
              onClick={() => setPage(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </header>

      {page === "warehouse" ? <WarehousePage /> : null}
      {page === "sources" ? <SourcesPage /> : null}
    </main>
  );
}

const EMPTY_MSSQL: MssqlConfig = { host: "localhost", port: 1433, user: "sa", password: "", database: "" };
const EMPTY_S3: S3Config = { endpoint: "http://localhost:9000", bucket: "", prefix: "", access_key: "minioadmin", secret_key: "minioadmin", region: "eu-central-1" };

function sourceSubtitle(source: Source): string {
  if (source.type === "mssql") {
    const c = source.config as MssqlConfig;
    return `${c.host}:${c.port} / ${c.database}`;
  }
  const c = source.config as S3Config;
  return `${c.bucket}/${c.prefix}`;
}

function SourcesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Source | "new" | null>(null);
  const [notification, setNotification] = useState<string | null>(null);
  const sources = useQuery({ queryKey: ["sources"], queryFn: api.sources });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["sources"] });
    await queryClient.invalidateQueries({ queryKey: ["warehouseTables"] });
  };

  const syncSource = useMutation({
    mutationFn: (id: string) => api.syncSource(id),
    onSuccess: invalidate,
    onError: (error: Error) => setNotification(error.message),
  });
  const deleteSource = useMutation({
    mutationFn: (id: string) => api.deleteSource(id),
    onSuccess: invalidate,
    onError: (error: Error) => setNotification(error.message),
  });

  const rows = sources.data ?? [];

  return (
    <div className="pageStack">
      {notification ? <Notification message={notification} onDismiss={() => setNotification(null)} /> : null}
      <div className="pageHeaderRow">
        <PageHeader title="Sources" subtitle="Configure connections and trigger syncs into the warehouse." />
        <button className="primaryButton" onClick={() => setEditing("new")}>
          <Plus size={16} />
          <span>Add source</span>
        </button>
      </div>

      <div className="sourceGrid">
        {rows.map((source) => (
          <SourceCard
            key={source.id}
            source={source}
            syncing={syncSource.isPending && syncSource.variables === source.id}
            onSync={() => syncSource.mutate(source.id)}
            onEdit={() => setEditing(source)}
            onDelete={() => {
              if (window.confirm(`Delete source "${source.name}"?`)) deleteSource.mutate(source.id);
            }}
          />
        ))}
        {rows.length === 0 && !sources.isLoading ? <p className="muted">No sources yet. Add one to get started.</p> : null}
      </div>

      {editing ? (
        <SourceFormModal
          source={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await invalidate();
          }}
          onError={setNotification}
        />
      ) : null}
    </div>
  );
}

function SourceCard(props: {
  source: Source;
  syncing: boolean;
  onSync: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { source } = props;
  const Icon = source.type === "s3" ? Boxes : Database;
  return (
    <section className="sourceCard">
      <div className="sourceCardHead">
        <div className="sourceCardTitle">
          <Icon size={18} />
          <div>
            <strong>{source.name}</strong>
            <span className="rowMeta">{sourceSubtitle(source)}</span>
          </div>
        </div>
        <span className="badge">{source.type}</span>
      </div>
      <div className="sourceCardMeta">
        <span className={statusClass(source.latestStatus)}>{source.latestStatus ?? "never synced"}</span>
        <span className="rowMeta">
          {source.tableCount} table{source.tableCount === 1 ? "" : "s"} · {formatDate(source.lastSyncedAt)}
        </span>
      </div>
      <div className="sourceCardActions">
        <button className="primaryButton" disabled={props.syncing} onClick={props.onSync}>
          <RefreshCw size={15} />
          <span>{props.syncing ? "Syncing" : "Sync now"}</span>
        </button>
        <button className="secondaryButton" onClick={props.onEdit}>
          <Pencil size={15} />
          <span>Edit</span>
        </button>
        <button className="iconButton" aria-label="Delete source" onClick={props.onDelete}>
          <X size={16} />
        </button>
      </div>
    </section>
  );
}

function SourceFormModal(props: {
  source: Source | null;
  onClose: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const isEdit = props.source !== null;
  const [name, setName] = useState(props.source?.name ?? "");
  const [type, setType] = useState<SourceType>(props.source?.type ?? "mssql");
  const [mssql, setMssql] = useState<MssqlConfig>(
    props.source?.type === "mssql" ? (props.source.config as MssqlConfig) : EMPTY_MSSQL,
  );
  const [s3, setS3] = useState<S3Config>(
    props.source?.type === "s3" ? (props.source.config as S3Config) : EMPTY_S3,
  );

  const save = useMutation({
    mutationFn: () => {
      const config: SourceConfig = type === "mssql" ? mssql : s3;
      if (isEdit) return api.updateSource(props.source!.id, { name, config });
      return api.createSource({ name, type, config });
    },
    onSuccess: props.onSaved,
    onError: (error: Error) => props.onError(error.message),
  });

  return (
    <div className="modalOverlay" role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="source-form-title">
        <div className="modalHeader">
          <h2 id="source-form-title">{isEdit ? "Edit source" : "Add source"}</h2>
          <button className="iconButton" aria-label="Close" onClick={props.onClose}>
            <X size={18} />
          </button>
        </div>
        <form
          className="modalForm"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label>
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="PlantOps MSSQL" />
          </label>
          <label>
            <span>Type</span>
            <select value={type} onChange={(e) => setType(e.target.value as SourceType)} disabled={isEdit}>
              <option value="mssql">MSSQL</option>
              <option value="s3">S3 / MinIO</option>
            </select>
          </label>

          {type === "mssql" ? (
            <MssqlFields config={mssql} onChange={setMssql} />
          ) : (
            <S3Fields config={s3} onChange={setS3} />
          )}

          <div className="modalActions">
            <button type="button" className="secondaryButton" onClick={props.onClose}>
              Cancel
            </button>
            <button type="submit" className="primaryButton" disabled={save.isPending || name.trim() === ""}>
              {save.isPending ? "Saving" : isEdit ? "Save" : "Create"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function MssqlFields(props: { config: MssqlConfig; onChange: (c: MssqlConfig) => void }) {
  const { config, onChange } = props;
  return (
    <>
      <label><span>Host</span><input value={config.host} onChange={(e) => onChange({ ...config, host: e.target.value })} /></label>
      <label><span>Port</span><input type="number" value={config.port} onChange={(e) => onChange({ ...config, port: Number(e.target.value) })} /></label>
      <label><span>User</span><input value={config.user} onChange={(e) => onChange({ ...config, user: e.target.value })} /></label>
      <label><span>Password</span><input type="password" value={config.password} onChange={(e) => onChange({ ...config, password: e.target.value })} /></label>
      <label><span>Database</span><input value={config.database} onChange={(e) => onChange({ ...config, database: e.target.value })} /></label>
    </>
  );
}

function S3Fields(props: { config: S3Config; onChange: (c: S3Config) => void }) {
  const { config, onChange } = props;
  return (
    <>
      <label><span>Endpoint</span><input value={config.endpoint} onChange={(e) => onChange({ ...config, endpoint: e.target.value })} /></label>
      <label><span>Bucket</span><input value={config.bucket} onChange={(e) => onChange({ ...config, bucket: e.target.value })} /></label>
      <label><span>Prefix</span><input value={config.prefix} onChange={(e) => onChange({ ...config, prefix: e.target.value })} placeholder="customer-a/" /></label>
      <label><span>Access key</span><input value={config.access_key} onChange={(e) => onChange({ ...config, access_key: e.target.value })} /></label>
      <label><span>Secret key</span><input type="password" value={config.secret_key} onChange={(e) => onChange({ ...config, secret_key: e.target.value })} /></label>
      <label><span>Region</span><input value={config.region} onChange={(e) => onChange({ ...config, region: e.target.value })} /></label>
    </>
  );
}

function WarehousePage() {
  const queryClient = useQueryClient();
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [isDerivedModalOpen, setIsDerivedModalOpen] = useState(false);
  const [derivedName, setDerivedName] = useState("");
  const [derivedQuery, setDerivedQuery] = useState("");
  const [notification, setNotification] = useState<string | null>(null);
  const warehouseTables = useQuery({
    queryKey: ["warehouseTables"],
    queryFn: api.warehouseTables,
  });
  const createTable = useMutation({
    mutationFn: api.createTable,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["warehouseTables"] });
    },
    onError: (error) => {
      setNotification(error.message);
    },
  });
  const previewDerivedTableQuery = useMutation({
    mutationFn: api.previewDerivedTableQuery,
  });
  const warehouseRows = (warehouseTables.data ?? []) as WarehouseTable[];
  const selectedWarehouseTable =
    warehouseRows.find((table) => previewTarget && table.schemaName === previewTarget.schemaName && table.tableName === previewTarget.tableName) ?? null;
  const tablePreview = useQuery({
    queryKey: ["tablePreview", previewTarget?.schemaName, previewTarget?.tableName],
    queryFn: () => api.tablePreview({ ...previewTarget!, limit: 20 }),
    enabled: previewTarget !== null,
  });

  function submitDerivedTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotification(null);
    createTable.mutate({
      name: derivedName.trim(),
      query: derivedQuery.trim(),
    });
  }

  function runDerivedPreview() {
    previewDerivedTableQuery.mutate({
      query: derivedQuery.trim(),
      limit: 20,
    });
  }

  function updateDerivedQuery(value: string) {
    setDerivedQuery(value);
    previewDerivedTableQuery.reset();
  }

  return (
    <div className="pageStack">
      {notification ? <Notification message={notification} onDismiss={() => setNotification(null)} /> : null}
      <div className="pageHeaderRow">
        <PageHeader title="Warehouse Tables" subtitle="Synced Postgres warehouse tables and sample rows." />
        <div className="headerActions">
          <button className="secondaryButton" onClick={() => setIsDerivedModalOpen(true)}>
            <Plus size={16} />
            <span>Create derived table</span>
          </button>
        </div>
      </div>

      <section className="warehousePageGrid">
        <Panel title="Tables" icon={<Database size={18} />}>
          <div className="warehouseList">
            {warehouseRows.map((table) => (
              <button
                className={isSelectedTable(previewTarget, table.schemaName, table.tableName) ? "warehouseButton warehouseButtonActive" : "warehouseButton"}
                key={`${table.schemaName}.${table.tableName}`}
                onClick={() => setPreviewTarget({ schemaName: table.schemaName, tableName: table.tableName })}
              >
                <span className="warehouseButtonName">
                  <span>{table.tableName}</span>
                  {table.tableType === "derived" ? (
                    <span className="badge">derived</span>
                  ) : (
                    <span className="warehouseButtonSource">
                      <span className="badge">{table.sourceType ?? "source"}</span>
                      {table.sourceName ? <span className="rowMeta">{table.sourceName}</span> : null}
                    </span>
                  )}
                </span>
                <span>{table.rowCount} rows</span>
              </button>
            ))}
            {warehouseTables.data?.length === 0 ? <p className="muted">Run a sync to create warehouse tables.</p> : null}
          </div>
        </Panel>

        <Panel title={previewTarget ? `${previewTarget.schemaName}.${previewTarget.tableName}` : "Table Preview"} icon={<TableProperties size={18} />}>
          {previewTarget === null ? (
            <p className="muted">Select a warehouse table to inspect sample rows.</p>
          ) : tablePreview.isLoading ? (
            <p className="muted">Loading rows...</p>
          ) : (
            <>
              <SyncSummary table={selectedWarehouseTable} />
              <DataTable columns={tablePreview.data?.columns ?? []} rows={tablePreview.data?.rows ?? []} />
            </>
          )}
        </Panel>
      </section>

      {isDerivedModalOpen ? (
        <div className="modalOverlay" role="presentation">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="derived-table-title">
            <div className="modalHeader">
              <h2 id="derived-table-title">Create derived table</h2>
              <button className="iconButton" aria-label="Close" onClick={() => setIsDerivedModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form className="modalForm" onSubmit={submitDerivedTable}>
              <label>
                <span>Name</span>
                <input value={derivedName} onChange={(event) => setDerivedName(event.target.value)} placeholder="daily_output" />
              </label>
              <label>
                <span>Query</span>
                <textarea value={derivedQuery} onChange={(event) => updateDerivedQuery(event.target.value)} rows={8} placeholder="select * from warehouse.production_orders" />
              </label>
              <DerivedQueryPreview
                isLoading={previewDerivedTableQuery.isPending}
                errorMessage={previewDerivedTableQuery.error?.message}
                columns={previewDerivedTableQuery.data?.columns ?? []}
                rows={previewDerivedTableQuery.data?.rows ?? []}
              />
              <div className="modalActions">
                <button type="button" className="secondaryButton" onClick={() => setIsDerivedModalOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="secondaryButton" disabled={previewDerivedTableQuery.isPending || derivedQuery.trim() === ""} onClick={runDerivedPreview}>
                  {previewDerivedTableQuery.isPending ? "Running" : "Run query"}
                </button>
                <button type="submit" className="primaryButton" disabled={createTable.isPending || derivedName.trim() === "" || derivedQuery.trim() === ""}>
                  {createTable.isPending ? "Creating" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Notification(props: { message: string; onDismiss: () => void }) {
  return (
    <div className="notification" role="alert">
      <AlertCircle size={18} />
      <span>{props.message}</span>
      <button className="iconButton notificationClose" aria-label="Dismiss notification" onClick={props.onDismiss}>
        <X size={16} />
      </button>
    </div>
  );
}

function DerivedQueryPreview(props: { isLoading: boolean; errorMessage?: string; columns: string[]; rows: Array<Record<string, unknown>> }) {
  if (props.isLoading) {
    return <p className="previewState muted">Running query...</p>;
  }

  if (props.errorMessage) {
    return <p className="previewState previewError">{props.errorMessage}</p>;
  }

  if (props.columns.length === 0) {
    return null;
  }

  return (
    <div className="derivedPreview">
      <div className="derivedPreviewHeader">
        <h3>Preview</h3>
        <span className="rowMeta">{props.rows.length} rows</span>
      </div>
      <DataTable columns={props.columns} rows={props.rows} />
    </div>
  );
}

function isSelectedTable(target: PreviewTarget | null, schemaName: string, tableName: string) {
  return target !== null && target.schemaName === schemaName && target.tableName === tableName;
}

function DataTable(props: { columns: string[]; rows: Array<Record<string, unknown>> }) {
  if (props.columns.length === 0) {
    return <p className="muted">This table has no rows to preview.</p>;
  }

  return (
    <div className="dataScroller">
      <table>
        <thead>
          <tr>
            {props.columns.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {props.columns.map((column) => (
                <td key={column}>{String(row[column] ?? "")}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SyncSummary(props: { table: WarehouseTable | null }) {
  if (!props.table?.remoteName) {
    return <p className="mappingSummary muted">No source sync recorded for this warehouse table.</p>;
  }

  return (
    <div className="mappingSummary">
      <div>
        <span>Synced from {props.table.sourceName ?? "source"}</span>
        <code>{props.table.remoteName}</code>
      </div>
      <div className="mappingStatus">
        <span className={statusClass(props.table.latestStatus)}>{props.table.latestStatus ?? "not synced"}</span>
        <span className="rowMeta">{formatDate(props.table.latestFinishedAt)}</span>
      </div>
    </div>
  );
}

function PageHeader(props: { title: string; subtitle: string }) {
  return (
    <div className="pageHeader">
      <h2>{props.title}</h2>
      <p>{props.subtitle}</p>
    </div>
  );
}

function Panel(props: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panelHeader">
        <div className="panelTitle">
          {props.icon}
          <h2>{props.title}</h2>
        </div>
      </div>
      {props.children}
    </section>
  );
}
