import { useState } from "react";
import { Bookmark, Check, ExternalLink, X } from "lucide-react";

const BACKEND_URL = "http://localhost:8000";

function toScreenshotUrl(pathOrUrl) {
  if (!pathOrUrl) return null;
  if (pathOrUrl.startsWith("/screenshots/")) return `${BACKEND_URL}${pathOrUrl}`;
  const file = pathOrUrl.replace(/\\/g, "/").split("/").pop();
  return file ? `${BACKEND_URL}/screenshots/${file}` : null;
}

export default function RightInspector({
  selected,
  isRunning,
  workers,
  quantity,
  currency,
  isSaved,
  onSave,
}) {
  const [dismissedProgress, setDismissedProgress] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);

  const workerList = Object.values(workers || {});
  const finishedCount = workerList.filter(
    (w) => w.status === "done" || w.status === "failed"
  ).length;
  const pct =
    workerList.length > 0 ? Math.round((finishedCount / workerList.length) * 100) : 25;

  const title = selected?.matched_item || selected?.title;
  const store = selected?.store || selected?.name;
  const price = selected?.unit_price ?? selected?.price;
  const imgUrl = toScreenshotUrl(selected?.screenshot_url || selected?.screenshot_path);
  const productUrl = selected?.url || selected?.product_url;
  const description =
    selected?.reasoning ||
    selected?.snippet ||
    (price != null
      ? `Verified in stock at ${store} for ${selected?.currency || currency} ${price} each.`
      : "");

  return (
    <section className="right-col">
      {!selected || !title ? (
        <div className="inspector-empty">
          <div className="inspector-empty-title">Product Inspector</div>
          <p>
            Run a search or click any store card on the left to inspect its proof
            screenshot, specifications, and price.
          </p>
        </div>
      ) : (
        <>
          <div className="inspector-header">
            <div className="inspector-title-wrap">
              <h2>{title}</h2>
              <span className="inspector-sub">{store}</span>
            </div>

            {price != null && (
              <div className="inspector-price">
                <span className="price-curr">{selected?.currency || currency}</span>
                <span className="price-num">{price}</span>
              </div>
            )}
          </div>

          <div
            className={`inspector-banner ${imgUrl ? "clickable" : ""}`}
            onClick={() => imgUrl && setZoomOpen(true)}
          >
            {imgUrl ? (
              <img src={imgUrl} alt={title} />
            ) : (
              <span>Playwright proof screenshot will appear here</span>
            )}
          </div>

          {description && <p className="inspector-desc">{description}</p>}

          {quantity > 1 && price != null && (
            <div className="inspector-total">
              Total for {quantity} units:{" "}
              <strong>
                {selected?.currency || currency} {Math.round(price * quantity * 100) / 100}
              </strong>
            </div>
          )}

          <div className="inspector-actions">
            <button
              type="button"
              className={`btn-primary ${isSaved ? "saved" : ""}`}
              onClick={() => onSave(selected)}
            >
              {isSaved ? <Check size={14} /> : <Bookmark size={14} />}
              <span>{isSaved ? "Saved" : "Save"}</span>
            </button>

            {productUrl && (
              <a
                className="btn-secondary"
                href={productUrl}
                target="_blank"
                rel="noreferrer"
              >
                <span>Open Store</span>
                <ExternalLink size={13} />
              </a>
            )}
          </div>
        </>
      )}

      <div className="flex-spacer" />

      {isRunning && !dismissedProgress && (
        <div className="frosted-progress">
          <span className="prog-label">Preparing the result</span>
          <div className="prog-right">
            <span className="prog-pct">{pct}%</span>
            <button
              type="button"
              className="prog-close"
              onClick={() => setDismissedProgress(true)}
              aria-label="Dismiss progress"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {zoomOpen && imgUrl && (
        <div className="lightbox" onClick={() => setZoomOpen(false)}>
          <img src={imgUrl} alt={title} />
        </div>
      )}
    </section>
  );
}
