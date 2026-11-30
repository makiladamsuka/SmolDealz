import { ExternalLink, Trash2 } from "lucide-react";

export default function SavedView({ items, onRemove }) {
  const total = items.reduce((sum, item) => sum + (Number(item.price) || 0), 0);

  return (
    <div className="full-panel">
      <div className="panel-head">
        <div>
          <h2>Saved Items</h2>
          <p className="muted">Stored locally in your browser</p>
        </div>
        {items.length > 0 && (
          <div className="panel-total">
            <span>Est. Total</span>
            <strong>LKR {Math.round(total * 100) / 100}</strong>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="panel-empty">
          No saved items yet. Click <strong>Save</strong> on any product in the
          inspector to add it here.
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
                  title="Remove"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="saved-title">{item.title}</div>
              {item.snippet && <div className="saved-specs">{item.snippet}</div>}
              <div className="saved-foot">
                <strong>
                  {item.currency || "LKR"} {item.price}
                </strong>
                {item.url && (
                  <a href={item.url} target="_blank" rel="noreferrer">
                    Open <ExternalLink size={12} />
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
