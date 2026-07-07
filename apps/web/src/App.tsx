import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Database,
  Plus,
  Play,
  Server,
  TableProperties,
  X,
} from "lucide-react";
import { api, type WarehouseTable } from "./api";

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

function SourcesPage() {
  return <div className="pageStack" />;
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
  const runSync = useMutation({
    mutationFn: api.runSync,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["warehouseTables"] });
    },
  });
  const createTable = useMutation({
    mutationFn: api.createTable,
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
          <button className="primaryButton" disabled={runSync.isPending} onClick={() => runSync.mutate({})}>
            <Play size={16} />
            <span>{runSync.isPending ? "Syncing" : "Sync MSSQL"}</span>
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
                  <span className="badge">{table.tableType}</span>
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
    return <p className="mappingSummary muted">No MSSQL sync recorded for this warehouse table.</p>;
  }

  return (
    <div className="mappingSummary">
      <div>
        <span>Synced from MSSQL</span>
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
