import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import WorkerColumnCard from "./WorkerColumnCard";

const VISIBLE_COUNT = 3;

function getSortRank(worker) {
  if (worker.success === true) {
    const isOut = worker.in_stock === false || (worker.stock && worker.stock.toLowerCase().includes("out"));
    return isOut ? 1 : 0;
  }
  if (worker.status === "extracting") return 2;
  if (worker.status === "searching") return 3;
  if (worker.status === "queued") return 4;
  return 5;
}

export default function ParallelColumns({ workers, selectedId, onSelectWorker }) {
  const [offset, setOffset] = useState(0);

  const sortedWorkers = useMemo(() => {
    return Object.values(workers || {}).sort((a, b) => {
      const rankDiff = getSortRank(a) - getSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      if (a.price != null && b.price != null) return a.price - b.price;
      return 0;
    });
  }, [workers]);

  if (sortedWorkers.length === 0) return null;

  const maxOffset = Math.max(0, sortedWorkers.length - VISIBLE_COUNT);
  const safeOffset = Math.min(offset, maxOffset);
  const matchedCount = sortedWorkers.filter((w) => w.success).length;

  return (
    <div className="parallel-wrap">
      <div className="parallel-top">
        <span className="parallel-meta">
          {matchedCount > 0
            ? `${matchedCount} of ${sortedWorkers.length} stores matched`
            : `Scanning ${sortedWorkers.length} stores`}
        </span>

        {sortedWorkers.length > VISIBLE_COUNT && (
          <div className="slider-nav">
            <button
              type="button"
              className="icon-sq sm"
              onClick={() => setOffset((v) => Math.max(0, v - 1))}
              disabled={safeOffset === 0}
              aria-label="Previous stores"
            >
              <ChevronLeft size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="icon-sq sm lime-dark"
              onClick={() => setOffset((v) => Math.min(maxOffset, v + 1))}
              disabled={safeOffset >= maxOffset}
              aria-label="Next stores"
            >
              <ChevronRight size={14} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>

      <div className="slider-viewport">
        <div
          className="slider-track"
          style={{ transform: `translateX(-${safeOffset * (100 / VISIBLE_COUNT)}%)` }}
        >
          {sortedWorkers.map((worker) => (
            <div key={worker.store_id} className="slider-slide">
              <WorkerColumnCard
                worker={worker}
                isSelected={selectedId === worker.store_id}
                onSelect={onSelectWorker}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
