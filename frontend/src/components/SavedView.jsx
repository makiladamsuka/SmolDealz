import { ArrowUpRight, Bookmark, Trash2 } from "lucide-react";

function formatPrice(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export default function SavedView({ items, onRemove }) {
  const total = items.reduce((sum, item) => sum + (Number(item.price) || 0), 0);

  return (
    <div className="full-panel">
      <div className="panel-head">
        <div>
          <h2>Saved Deals</h2>
          <p className="muted">Stored locally in this browser</p>
        </div>
        {items.length > 0 && (
          <div className="panel-total">
            <span>Est. Total</span>
            <strong className="mono-num">LKR {formatPrice(total)}</strong>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="panel-empty">
          <div className="inspector-empty-icon">
            <Bookmark size={20} strokeWidth={1.6} />
          </div>
          <div>
            No saved deals yet. Click <strong>Save Deal</strong> in the product
            inspector to bookmark an offer.
          </div>
        </div>
      ) : (
        <div className="saved-grid">
          {items.map((item) => (
            <div key={item.url} className="saved-card">
              <div className="saved-top">
                <span className="saved-store">{item.store}</span>
                <button
                  type="button"
                  className="icon-sq sm"
                  onClick={() => onRemove(item.url)}
                  title="Remove saved item"
                  aria-label={`Remove ${item.title}`}
                >
                  <Trash2 size={13} strokeWidth={1.75} />
                </button>
              </div>
              <div className="saved-title">{item.title}</div>
              {item.snippet && <div className="saved-specs">{item.snippet}</div>}
              <div className="saved-foot">
                <strong className="mono-num">
                  {item.currency || "LKR"} {formatPrice(item.price)}
                </strong>
                {item.url && (
                  <a href={item.url} target="_blank" rel="noreferrer">
                    Open <ArrowUpRight size={13} strokeWidth={1.85} />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
