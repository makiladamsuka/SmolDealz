import { useState } from "react";
import { Check, X } from "lucide-react";

import { BACKEND_URL } from "../config";

function formatPrice(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export default function WorkerColumnCard({ worker, isSelected, onSelect }) {
  const [imgFailed, setImgFailed] = useState(false);
  const isScanning =
    worker.status === "searching" ||
    worker.status === "extracting" ||
    worker.status === "queued";

  const proofUrl = worker.screenshot_url ? `${BACKEND_URL}${worker.screenshot_url}` : null;
  const displayImg = !imgFailed && worker.image_url ? worker.image_url : proofUrl;
  const isOut = worker.stock && worker.stock.toLowerCase().includes("out");

  if (isScanning && !worker.title) {
    return (
      <div
        className="min-card skeleton-card"
        aria-busy="true"
        aria-label={`Loading ${worker.name || worker.store_id}`}
      >
        <div className="min-card-pic yt-skel" />

        <div className="min-card-top">
          <span className="min-card-store">{worker.name || worker.store_id}</span>
          <span className="yt-skel yt-skel-pill" />
        </div>

        <div className="yt-skel-stack">
          <div className="yt-skel yt-skel-line" style={{ width: "92%" }} />
          <div className="yt-skel yt-skel-line" style={{ width: "68%" }} />
        </div>

        <div className="min-card-price-row">
          <div className="yt-skel yt-skel-price" />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`min-card ${isSelected ? "selected" : ""} ${worker.status === "failed" ? "failed" : ""}`}
      onClick={() => onSelect(worker)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(worker);
        }
      }}
    >
      <div className={`min-card-pic ${!displayImg && isScanning ? "yt-skel" : ""}`}>
        {displayImg ? (
          <img
            src={displayImg}
            alt={worker.title || worker.name}
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : !isScanning ? (
          <span className="no-match-label">No match</span>
        ) : null}
      </div>

      <div className="min-card-top">
        <span className="min-card-store">{worker.name || worker.store_id}</span>
        {worker.stock && (
          <span className={`stock-pill ${isOut ? "out" : "in"}`}>
            {isOut ? <X size={10} strokeWidth={2.5} /> : <Check size={10} strokeWidth={2.5} />}
            <span>{worker.stock}</span>
          </span>
        )}
      </div>

      <div className="min-card-title">
        {worker.title ||
          (worker.error && /^TimeoutError/i.test(worker.error.trim())
            ? "Store timed out (slow site)"
            : worker.error) ||
          "No match found"}
      </div>

      <div className="min-card-price-row">
        {worker.price != null ? (
          <span className="min-card-price">
            <span className="min-card-curr">{worker.currency || "LKR"}</span>
            {formatPrice(worker.price)}
          </span>
        ) : (
          <span className="min-card-price muted-price">—</span>
        )}
      </div>
    </div>
  );
}
