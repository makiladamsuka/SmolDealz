import { useState } from "react";
import { ArrowUpRight, Bookmark, Package, Trash2 } from "lucide-react";

function formatPrice(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

const SEO_NOISE_RE =
  /\b(high performance|original|brand new|hot sale|best quality|new arrival|for arduino|with cable|module|applications?|peak|dual|set|pcs?|pack)\b/gi;

function toShortName(item) {
  if (item.shortTitle && item.shortTitle.trim().length >= 3) {
    return item.shortTitle.trim();
  }
  const raw = (item.title || "").trim();
  if (!raw) return "Saved Product";
  const cleaned = raw
    .replace(/^\d+\s*(?:x|set|pcs?)\s+/i, "")
    .replace(SEO_NOISE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = (cleaned || raw).split(" ").filter(Boolean);
  return words.slice(0, 5).join(" ");
}

function SavedCard({ item, onRemove }) {
  const [imgFailed, setImgFailed] = useState(false);
  const displayImg = !imgFailed && item.imageUrl ? item.imageUrl : item.proofUrl || null;
  const shortName = toShortName(item);

  return (
    <div className="saved-card">
      <div className="saved-card-pic">
        {displayImg ? (
          <img
            src={displayImg}
            alt={shortName}
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <Package size={24} strokeWidth={1.5} className="saved-pic-placeholder" />
        )}
      </div>

      <div className="saved-top">
        <span className="saved-store">{item.store}</span>
        <button
          type="button"
          className="icon-sq sm"
          onClick={() => onRemove(item.url)}
          title="Remove saved item"
          aria-label={`Remove ${shortName}`}
        >
          <Trash2 size={13} strokeWidth={1.75} />
        </button>
      </div>

      <div className="saved-title" title={item.title}>
        {shortName}
      </div>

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
  );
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
            <SavedCard key={item.url} item={item} onRemove={onRemove} />
          ))}
        </div>
      )}
    </div>
  );
}
