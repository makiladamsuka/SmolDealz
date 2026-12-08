import { useEffect, useState } from "react";

export default function TypewriterText({ text = "", animate = true }) {
  const [visibleCount, setVisibleCount] = useState(() => {
    if (!animate) return text.length;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    return reduced ? text.length : 0;
  });

  useEffect(() => {
    if (!text) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (!animate || reduced) {
      setVisibleCount(text.length);
      return;
    }

    setVisibleCount(0);
    // Keep total reveal snappy (~0.8s-1.5s) even for longer replies
    const step = text.length > 220 ? 4 : text.length > 120 ? 3 : 2;
    const intervalMs = 16;

    const timer = setInterval(() => {
      setVisibleCount((prev) => {
        if (prev + step >= text.length) {
          clearInterval(timer);
          return text.length;
        }
        return prev + step;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [text, animate]);

  const isTyping = animate && visibleCount < text.length;

  return (
    <>
      {text.slice(0, visibleCount)}
      {isTyping && <span className="tw-cursor" aria-hidden="true" />}
    </>
  );
}
