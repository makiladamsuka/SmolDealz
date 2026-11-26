export default function StageTracker({ stages }) {
  return (
    <div className="stages-box">
      {stages.map((stage) => (
        <div key={stage.id} className={`stage-row ${stage.status}`}>
          <div className="stage-indicator">
            {stage.status === "done" ? "✓" : stage.status === "running" ? "●" : stage.step}
          </div>

          <div className="stage-body">
            <div className="stage-title">{stage.title}</div>
            <div className="stage-detail">{stage.detail}</div>

            {stage.id === "intent" && stage.data && (
              <div className="chips">
                <span className="chip">Item: {stage.data.item}</span>
                <span className="chip">Qty: {stage.data.quantity}</span>
                <span className="chip">Region: {stage.data.region}</span>
                {stage.data.max_budget != null && (
                  <span className="chip">
                    Budget: {stage.data.currency} {stage.data.max_budget}
                  </span>
                )}
              </div>
            )}

            {stage.id === "search" && stage.data?.stores?.length > 0 && (
              <div className="chips">
                {stage.data.stores.map((store) => (
                  <span key={store} className="chip store-chip">
                    {store}
                  </span>
                ))}
                <span className="chip count-chip">
                  {stage.data.offers_count} offers found
                </span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
