import { RotateCw, Trash2 } from "lucide-react";

export default function HistoryView({ history, onOpenRun, onRerun, onClear }) {
  return (
    <div className="full-panel">
      <div className="panel-head">
        <div>
          <h2>Search History</h2>
          <p className="muted">Re-open past results or run them again live</p>
        </div>
        {history.length > 0 && (
          <button type="button" className="btn-secondary" onClick={onClear}>
            <Trash2 size={13} />
            <span>Clear All</span>
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div className="panel-empty">
          No search history yet. Completed searches appear here automatically.
        </div>
      ) : (
        <div className="history-list">
          {history.map((entry) => (
            <div key={entry.id} className="history-row">
              <div className="history-info" onClick={() => onOpenRun(entry)}>
                <div className="history-query">{entry.query}</div>
                <div className="history-meta">
                  {entry.createdAt} •{" "}
                  {entry.bestDeal?.store
                    ? `${entry.bestDeal.store} • ${entry.currency} ${entry.bestDeal.total_price}`
                    : "No deal found"}
                </div>
              </div>
              <button
                type="button"
                className="icon-sq sm"
                onClick={() => onRerun(entry.query)}
                title="Re-run live search"
              >
                <RotateCw size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
