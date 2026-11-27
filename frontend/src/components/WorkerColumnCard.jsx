const BACKEND_URL = "http://localhost:8000";

const STATUS_LABELS = {
  queued: "Queued",
  searching: "Searching...",
  extracting: "Extracting...",
  done: "Done",
  failed: "No Match",
};

export default function WorkerColumnCard({ worker }) {
  const statusLabel = STATUS_LABELS[worker.status] || worker.status;

  return (
    <div className={`worker-card status-${worker.status}`}>
      <div className="worker-header">
        <div className="worker-store-info">
          <div className="worker-name">{worker.name || worker.store_id}</div>
          {worker.base_url && (
            <a
              className="worker-base-link"
              href={worker.base_url}
              target="_blank"
              rel="noreferrer"
            >
              {worker.store_id} ↗
            </a>
          )}
        </div>
        <span className={`worker-badge ${worker.status}`}>{statusLabel}</span>
      </div>

      <div className="worker-image-box">
        {worker.screenshot_url ? (
          <img
            src={`${BACKEND_URL}${worker.screenshot_url}`}
            alt={worker.title || worker.name}
            className="worker-screenshot"
          />
        ) : (
          <div className={`worker-image-placeholder ${worker.status === "searching" || worker.status === "extracting" ? "shimmer" : ""}`}>
            {worker.status === "failed" ? "No screenshot" : "Scanning page..."}
          </div>
        )}
      </div>

      <div className="worker-details">
        <div className="worker-title">
          {worker.title || (worker.status === "failed" ? worker.error || "No match found" : "Waiting for product...")}
        </div>

        <div className="worker-meta-row">
          {worker.price != null ? (
            <span className="worker-price">
              {worker.currency || "LKR"} {worker.price}
            </span>
          ) : (
            <span className="worker-skeleton-pill" />
          )}

          {worker.stock && (
            <span
              className={`worker-stock ${
                worker.stock.toLowerCase().includes("in") ? "in-stock" : "out-stock"
              }`}
            >
              {worker.stock}
            </span>
          )}
        </div>

        {worker.product_url && (
          <a
            className="worker-product-link"
            href={worker.product_url}
            target="_blank"
            rel="noreferrer"
          >
            View Product →
          </a>
        )}
      </div>
    </div>
  );
}
