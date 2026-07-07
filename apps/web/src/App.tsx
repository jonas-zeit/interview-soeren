import { useState } from "react";
import { Database, Server } from "lucide-react";
import { SourcesPage } from "./SourcesPage";
import { WarehousePage } from "./WarehousePage";

type Page = "warehouse" | "sources";

const pages: Array<{ id: Page; label: string; icon: React.ReactNode }> = [
  { id: "warehouse", label: "Warehouse", icon: <Database size={16} /> },
  { id: "sources", label: "Sources", icon: <Server size={16} /> },
];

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
