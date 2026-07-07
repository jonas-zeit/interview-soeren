import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, Plus, TableProperties, X } from "lucide-react";
import { api, type WarehouseTable } from "./api";
import { DataTable, Notification, PageHeader, Panel, formatDate, statusClass } from "./ui";

type PreviewTarget = {
  schemaName: string;
  tableName: string;
};

export function WarehousePage() {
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
