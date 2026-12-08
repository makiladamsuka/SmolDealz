import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Camera,
  Check,
  Package,
  ScanSearch,
  X,
  ZoomIn,
} from "lucide-react";

import { BACKEND_URL } from "../config";

function toScreenshotUrl(pathOrUrl) {
  if (!pathOrUrl) return null;
  if (pathOrUrl.startsWith("/screenshots/")) return `${BACKEND_URL}${pathOrUrl}`;
  const file = pathOrUrl.replace(/\\/g, "/").split("/").pop();
  return file ? `${BACKEND_URL}/screenshots/${file}` : null;
}

function formatPrice(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 });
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

  useEffect(() => {
    if (!zoomOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setZoomOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomOpen]);
  const [viewMode, setViewMode] = useState("photo"); // photo | proof

  const workerList = Object.values(workers || {});
  const finishedCount = workerList.filter(
    (w) => w.status === "done" || w.status === "failed"
  ).length;
  const pct =
    workerList.length > 0 ? Math.round((finishedCount / workerList.length) * 100) : 20;

  const title = selected?.matched_item || selected?.title;
  const store = selected?.store || selected?.name;
  const price = selected?.unit_price ?? selected?.price;
  const proofUrl = toScreenshotUrl(selected?.screenshot_url || selected?.screenshot_path);
  const photoUrl = selected?.image_url || null;
  const activeImg = viewMode === "proof" ? proofUrl || photoUrl : photoUrl || proofUrl;
  const productUrl = selected?.url || selected?.product_url;
  const stockLabel = selected?.stock != null ? String(selected.stock) : null;
  const isOut = stockLabel && stockLabel.toLowerCase().includes("out");
  const description =
    selected?.reasoning ||
    selected?.snippet ||
    (price != null
      ? `Verified at ${store} for ${selected?.currency || currency} ${formatPrice(price)} each.`
      : "");

  return (
    <section className="right-col" aria-label="Product Inspector">
      {!selected || !title ? (
        isRunning ? (
          <div className="yt-skel-stack" style={{ gap: 16 }} aria-busy="true">
            <div className="inspector-header">
              <div className="yt-skel-stack" style={{ flex: 1 }}>
                <div className="yt-skel yt-skel-line xl" style={{ width: "86%" }} />
                <div className="yt-skel yt-skel-line xl" style={{ width: "58%" }} />
                <div className="yt-skel-row" style={{ marginTop: 4 }}>
                  <div className="yt-skel yt-skel-line" style={{ width: 80 }} />
                  <div className="yt-skel yt-skel-pill" />
                </div>
              </div>
              <div className="yt-skel yt-skel-line xl" style={{ width: 96, height: 34 }} />
            </div>

            <div className="yt-skel yt-skel-banner" />

            <div className="yt-skel-stack">
              <div className="yt-skel yt-skel-line" style={{ width: "95%" }} />
              <div className="yt-skel yt-skel-line" style={{ width: "74%" }} />
            </div>

            <div className="inspector-actions">
              <div className="yt-skel yt-skel-btn" />
              <div className="yt-skel yt-skel-btn" />
            </div>
          </div>
        ) : (
          <div className="inspector-empty">
            <div className="inspector-empty-icon">
              <ScanSearch size={22} strokeWidth={1.6} />
            </div>
            <div className="inspector-empty-title">Product Inspector</div>
            <p>
              Select any store card on the left to inspect its product image, live
              screenshot proof, and unit total.
            </p>
          </div>
        )
      ) : (
        <>
          <div className="inspector-header">
            <div className="inspector-title-wrap">
              <h2>{title}</h2>
              <div className="inspector-sub-row">
                <span className="inspector-sub">{store}</span>
                {stockLabel && (
                  <span className={`stock-pill ${isOut ? "out" : "in"}`}>
                    {isOut ? <X size={10} strokeWidth={2.5} /> : <Check size={10} strokeWidth={2.5} />}
                    <span>{stockLabel}</span>
                  </span>
                )}
              </div>
            </div>

            {price != null && (
              <div className="inspector-price">
                <span className="price-curr">{selected?.currency || currency}</span>
                <span className="price-num">{formatPrice(price)}</span>
              </div>
            )}
          </div>

          {photoUrl && proofUrl && (
            <div className="img-mode-tabs" role="tablist" aria-label="Image view">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "photo"}
                className={`img-tab ${viewMode === "photo" ? "active" : ""}`}
                onClick={() => setViewMode("photo")}
              >
                <Package size={13} strokeWidth={1.85} />
                <span>Product</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "proof"}
                className={`img-tab ${viewMode === "proof" ? "active" : ""}`}
                onClick={() => setViewMode("proof")}
              >
                <Camera size={13} strokeWidth={1.85} />
                <span>Proof</span>
              </button>
            </div>
          )}

          <div
            className={`inspector-banner ${activeImg ? "clickable" : ""}`}
            onClick={() => activeImg && setZoomOpen(true)}
            role={activeImg ? "button" : undefined}
            tabIndex={activeImg ? 0 : undefined}
            onKeyDown={(e) => {
              if (activeImg && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setZoomOpen(true);
              }
            }}
            aria-label={activeImg ? "Zoom product image" : undefined}
          >
            {activeImg ? (
              <>
                <img
                  src={activeImg}
                  alt={title}
                  className={viewMode === "proof" || (!photoUrl && proofUrl) ? "proof-preview" : ""}
                />
                <span className="zoom-hint" aria-hidden="true">
                  <ZoomIn size={14} strokeWidth={1.85} />
                </span>
              </>
            ) : (
              <span>No preview image available</span>
            )}
          </div>

          {description && <p className="inspector-desc">{description}</p>}

          {quantity > 1 && price != null && (
            <div className="inspector-total">
              <span>Total for {quantity} units</span>
              <strong>
                {selected?.currency || currency} {formatPrice(price * quantity)}
              </strong>
            </div>
          )}

          <div className="inspector-actions">
            <button
              type="button"
              className={`btn-primary ${isSaved ? "saved" : ""}`}
              onClick={() => onSave(selected)}
            >
              {isSaved ? <Check size={15} strokeWidth={2} /> : <Bookmark size={15} strokeWidth={1.85} />}
              <span>{isSaved ? "Saved" : "Save Deal"}</span>
            </button>

            {productUrl && (
              <a
                className="btn-secondary"
                href={productUrl}
                target="_blank"
                rel="noreferrer"
              >
                <span>Open Store</span>
                <ArrowUpRight size={15} strokeWidth={1.85} />
              </a>
            )}
          </div>
        </>
      )}

      <div className="flex-spacer" />

      {isRunning && !dismissedProgress && (
        <div className="live-progress-bar" role="status" aria-live="polite">
          <div className="live-progress-top">
            <span className="prog-label">
              Scraping {finishedCount}/{workerList.length || "…"} stores
            </span>
            <div className="prog-right">
              <span className="prog-pct">{pct}%</span>
              <button
                type="button"
                className="prog-close"
                onClick={() => setDismissedProgress(true)}
                aria-label="Dismiss progress"
              >
                <X size={13} strokeWidth={2} />
              </button>
            </div>
          </div>
          <div className="prog-track">
            <div className="prog-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {zoomOpen && activeImg && (
        <div
          className="lightbox"
          onClick={() => setZoomOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Expanded preview"
        >
          <div
            className={`lightbox-card ${
              viewMode === "proof" || (!photoUrl && proofUrl) ? "full-shot" : ""
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setZoomOpen(false)}
              aria-label="Close preview"
              title="Close (Esc)"
            >
              <X size={16} strokeWidth={2.2} />
            </button>
            <div className="lightbox-scroll">
              <img src={activeImg} alt={title} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
