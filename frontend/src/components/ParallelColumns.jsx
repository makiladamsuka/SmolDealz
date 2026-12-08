import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import WorkerColumnCard from "./WorkerColumnCard";

const DESKTOP_VISIBLE = 3;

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
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 768px)").matches : false
  );
  const viewportRef = useRef(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const onChange = (e) => setIsMobile(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const sortedWorkers = useMemo(() => {
    return Object.values(workers || {}).sort((a, b) => {
      const rankDiff = getSortRank(a) - getSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      if (a.price != null && b.price != null) return a.price - b.price;
      return 0;
    });
  }, [workers]);

  if (sortedWorkers.length === 0) return null;

  const visibleCount = isMobile ? 1 : DESKTOP_VISIBLE;
  const maxOffset = Math.max(0, sortedWorkers.length - visibleCount);
  const safeOffset = Math.min(offset, maxOffset);
  const matchedCount = sortedWorkers.filter((w) => w.success).length;

  const handleSlide = (dir) => {
    if (isMobile && viewportRef.current) {
      const cardWidth = viewportRef.current.clientWidth * 0.84;
      viewportRef.current.scrollBy({ left: dir * cardWidth, behavior: "smooth" });
      return;
    }
    setOffset((v) => Math.max(0, Math.min(maxOffset, v + dir)));
  };

  return (
    <div className="parallel-wrap">
      <div className="parallel-top">
        <span className="parallel-meta">
          {matchedCount > 0
            ? `${matchedCount} of ${sortedWorkers.length} stores matched`
            : `Scanning ${sortedWorkers.length} stores`}
        </span>

        {sortedWorkers.length > visibleCount && (
          <div className="slider-nav">
            <button
              type="button"
              className="icon-sq sm"
              onClick={() => handleSlide(-1)}
              disabled={!isMobile && safeOffset === 0}
              aria-label="Previous stores"
            >
              <ChevronLeft size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="icon-sq sm lime-dark"
              onClick={() => handleSlide(1)}
              disabled={!isMobile && safeOffset >= maxOffset}
              aria-label="Next stores"
            >
              <ChevronRight size={14} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>

      <div className="slider-viewport" ref={viewportRef}>
        <div
          className="slider-track"
          style={
            isMobile
              ? undefined
              : { transform: `translateX(-${safeOffset * (100 / DESKTOP_VISIBLE)}%)` }
          }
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
