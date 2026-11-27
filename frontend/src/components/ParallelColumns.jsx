import { useMemo, useState } from "react";
import WorkerColumnCard from "./WorkerColumnCard";

const VISIBLE_COUNT = 3;

function getSortRank(worker) {
  if (worker.success === true) return 0; // Completed & in-stock first
  if (worker.status === "extracting") return 1;
  if (worker.status === "searching") return 2;
  if (worker.status === "queued") return 3;
  return 4; // Failed last
}

export default function ParallelColumns({ workers }) {
  const [offset, setOffset] = useState(0);

  const sortedWorkers = useMemo(() => {
    const list = Object.values(workers || {});
    return list.sort((a, b) => {
      const rankDiff = getSortRank(a) - getSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      // Within successful cards, sort lowest price first
      if (a.price != null && b.price != null) return a.price - b.price;
      return 0;
    });
  }, [workers]);

  if (sortedWorkers.length === 0) return null;

  const maxOffset = Math.max(0, sortedWorkers.length - VISIBLE_COUNT);
  const safeOffset = Math.min(offset, maxOffset);
  const remainingRight = maxOffset - safeOffset;

  return (
    <div className="parallel-section">
      <div className="parallel-header">
        <span className="parallel-title">
          Live Parallel Store Searches ({sortedWorkers.length})
        </span>

        {sortedWorkers.length > VISIBLE_COUNT && (
          <div className="slider-controls">
            <button
              type="button"
              className="slider-btn"
              onClick={() => setOffset((v) => Math.max(0, v - 1))}
              disabled={safeOffset === 0}
              aria-label="Previous stores"
            >
              ‹
            </button>
            <span className="slider-count">
              {safeOffset + 1}–{Math.min(safeOffset + VISIBLE_COUNT, sortedWorkers.length)} of{" "}
              {sortedWorkers.length}
            </span>
            <button
              type="button"
              className="slider-btn"
              onClick={() => setOffset((v) => Math.min(maxOffset, v + 1))}
              disabled={safeOffset >= maxOffset}
              aria-label="Next stores"
            >
              › {remainingRight > 0 && <span className="more-badge">+{remainingRight}</span>}
            </button>
          </div>
        )}
      </div>

      <div className="slider-viewport">
        <div
          className="slider-track"
          style={{
            transform: `translateX(-${safeOffset * (100 / VISIBLE_COUNT)}%)`,
          }}
        >
          {sortedWorkers.map((worker) => (
            <div key={worker.store_id} className="slider-slide">
              <WorkerColumnCard worker={worker} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
