export default function DealResult({ bestDeal, currency, quantity }) {
  if (!bestDeal) return null;

  if (bestDeal.error) {
    return <div className="deal-error">{bestDeal.error}</div>;
  }

  return (
    <div className="deal-card">
      <div className="deal-header">
        <span className="deal-badge">Best Deal</span>
        <span className="deal-store">{bestDeal.store}</span>
      </div>

      <h3 className="deal-title">
        {quantity}x {bestDeal.matched_item}
      </h3>

      <div className="deal-metrics">
        <div>
          <span className="metric-label">Unit Price</span>
          <span className="metric-value">
            {currency} {bestDeal.unit_price}
          </span>
        </div>
        <div>
          <span className="metric-label">Total</span>
          <span className="metric-value highlight">
            {currency} {bestDeal.total_price}
          </span>
        </div>
        <div>
          <span className="metric-label">Stock</span>
          <span className="metric-value">{bestDeal.stock ?? "In Stock"}</span>
        </div>
      </div>

      {bestDeal.reasoning && <p className="deal-reason">{bestDeal.reasoning}</p>}

      {bestDeal.url && (
        <a className="deal-link" href={bestDeal.url} target="_blank" rel="noreferrer">
          Open Product Page →
        </a>
      )}
    </div>
  );
}
