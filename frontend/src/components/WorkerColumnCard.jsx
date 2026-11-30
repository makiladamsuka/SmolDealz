const BACKEND_URL = "http://localhost:8000";

export default function WorkerColumnCard({ worker, isSelected, onSelect }) {
  const isScanning = worker.status === "searching" || worker.status === "extracting" || worker.status === "queued";

  return (
    <div
      className={`min-card ${isSelected ? "selected" : ""} ${worker.status === "failed" ? "failed" : ""}`}
      onClick={() => onSelect(worker)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onSelect(worker)}
    >
      <div className="min-card-pic">
        {worker.screenshot_url ? (
          <img
            src={`${BACKEND_URL}${worker.screenshot_url}`}
            alt={worker.title || worker.name}
          />
        ) : (
          <span className={isScanning ? "pulse-text" : ""}>
            {worker.status === "failed" ? "No image" : "Scanning..."}
          </span>
        )}
      </div>

      <div className="min-card-top">
        <span className="min-card-store">{worker.name || worker.store_id}</span>
        <span className="min-card-price">
          {worker.price != null ? `${worker.currency || "LKR"} ${worker.price}` : "—"}
        </span>
      </div>

      <div className="min-card-title">
        {worker.title || (worker.status === "failed" ? worker.error || "No match" : "Extracting product...")}
      </div>

      {worker.snippet && (
        <div className="min-card-specs">{worker.snippet}</div>
      )}

      {(worker.product_url || worker.base_url) && (
        <a
          className="min-card-url"
          href={worker.product_url || worker.base_url}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          {worker.product_url || worker.base_url}
        </a>
      )}
    </div>
  );
}
