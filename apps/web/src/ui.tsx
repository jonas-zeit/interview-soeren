import { AlertCircle, X } from "lucide-react";

export function formatDate(value: string | null) {
  if (!value) return "Never";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function statusClass(status: string | null) {
  if (status === "succeeded") return "badge badgeSuccess";
  if (status === "failed") return "badge badgeDanger";
  if (status === "running") return "badge badgeRunning";
  return "badge";
}

export function Notification(props: { message: string; onDismiss: () => void }) {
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

export function PageHeader(props: { title: string; subtitle: string }) {
  return (
    <div className="pageHeader">
      <h2>{props.title}</h2>
      <p>{props.subtitle}</p>
    </div>
  );
}

export function Panel(props: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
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

export function DataTable(props: { columns: string[]; rows: Array<Record<string, unknown>> }) {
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
