import { Clock, RotateCw, Trash2 } from "lucide-react";

function formatPrice(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export default function HistoryView({ history, onOpenRun, onRerun, onClear }) {
  return (
    <div className="full-panel flush-right">
      <div className="panel-head">
        <div>
          <h2>Search History</h2>
          <p className="muted">Re-open cached results or trigger a fresh live scrape</p>
        </div>
        {history.length > 0 && (
          <button type="button" className="btn-secondary sm-inline" onClick={onClear}>
            <Trash2 size={13} strokeWidth={1.75} />
            <span>Clear All</span>
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div className="panel-empty">
          <div className="inspector-empty-icon">
            <Clock size={20} strokeWidth={1.6} />
          </div>
          <div>Completed searches appear here automatically.</div>
        </div>
      ) : (
        <div className="history-list">
          {history.map((entry) => (
            <div key={entry.id} className="history-row">
              <div
                className="history-info"
                onClick={() => onOpenRun(entry)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenRun(entry);
                  }
                }}
              >
                <div className="history-query">{entry.query}</div>
                <div className="history-meta mono-num">
                  {entry.createdAt} ·{" "}
                  {entry.bestDeal?.store
                    ? `${entry.bestDeal.store} · ${entry.currency} ${formatPrice(entry.bestDeal.total_price)}`
                    : "No deal found"}
                </div>
              </div>
              <button
                type="button"
                className="icon-sq sm"
                onClick={() => onRerun(entry.query)}
                title="Re-run live search"
                aria-label={`Re-run search for ${entry.query}`}
              >
                <RotateCw size={13} strokeWidth={1.75} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
