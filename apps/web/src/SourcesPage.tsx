import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, Database, Pencil, Plus, RefreshCw, X } from "lucide-react";
import { api, type MssqlConfig, type PostgresConfig, type S3Config, type Source, type SourceConfig, type SourceType } from "./api";
import { ConfirmDialog, Notification, PageHeader, formatDate, statusClass } from "./ui";

const EMPTY_MSSQL: MssqlConfig = { host: "localhost", port: 1433, user: "sa", password: "", database: "" };
const EMPTY_S3: S3Config = { endpoint: "http://localhost:9000", bucket: "", prefix: "", access_key: "minioadmin", secret_key: "minioadmin", region: "eu-central-1" };
const EMPTY_POSTGRES: PostgresConfig = { host: "localhost", port: 5432, user: "warehouse", password: "warehouse", database: "warehouse", db_schema: "demo_source" };

function sourceSubtitle(source: Source): string {
  if (source.type === "mssql") {
    const c = source.config as MssqlConfig;
    return `${c.host}:${c.port} / ${c.database}`;
  }
  if (source.type === "postgres") {
    const c = source.config as PostgresConfig;
    return `${c.host}:${c.port} / ${c.database} (${c.db_schema})`;
  }
  const c = source.config as S3Config;
  return `${c.bucket}/${c.prefix}`;
}

export function SourcesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Source | "new" | null>(null);
  const [deleting, setDeleting] = useState<Source | null>(null);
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
            onDelete={() => setDeleting(source)}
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

      {deleting ? (
        <ConfirmDialog
          title="Delete source"
          message={`Delete source "${deleting.name}"? This removes its sync history but leaves already-synced warehouse tables in place.`}
          confirmLabel="Delete"
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            deleteSource.mutate(deleting.id);
            setDeleting(null);
          }}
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
  const [postgres, setPostgres] = useState<PostgresConfig>(
    props.source?.type === "postgres" ? (props.source.config as PostgresConfig) : EMPTY_POSTGRES,
  );

  const save = useMutation({
    mutationFn: () => {
      const config: SourceConfig = type === "mssql" ? mssql : type === "postgres" ? postgres : s3;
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
              <option value="postgres">Postgres</option>
            </select>
          </label>

          {type === "mssql" ? (
            <MssqlFields config={mssql} onChange={setMssql} />
          ) : type === "postgres" ? (
            <PostgresFields config={postgres} onChange={setPostgres} />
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

function PostgresFields(props: { config: PostgresConfig; onChange: (c: PostgresConfig) => void }) {
  const { config, onChange } = props;
  return (
    <>
      <label><span>Host</span><input value={config.host} onChange={(e) => onChange({ ...config, host: e.target.value })} /></label>
      <label><span>Port</span><input type="number" value={config.port} onChange={(e) => onChange({ ...config, port: Number(e.target.value) })} /></label>
      <label><span>User</span><input value={config.user} onChange={(e) => onChange({ ...config, user: e.target.value })} /></label>
      <label><span>Password</span><input type="password" value={config.password} onChange={(e) => onChange({ ...config, password: e.target.value })} /></label>
      <label><span>Database</span><input value={config.database} onChange={(e) => onChange({ ...config, database: e.target.value })} /></label>
      <label><span>Schema</span><input value={config.db_schema} onChange={(e) => onChange({ ...config, db_schema: e.target.value })} placeholder="demo_source" /></label>
    </>
  );
}
