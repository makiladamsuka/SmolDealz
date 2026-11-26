import { useEffect, useRef, useState } from "react";

export default function TerminalLogs({ logs }) {
  const [open, setOpen] = useState(true);
  const bottomRef = useRef(null);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs.length, open]);

  return (
    <div className="logs-wrapper">
      <button type="button" className="logs-toggle" onClick={() => setOpen((v) => !v)}>
        <span>Live Agent Logs ({logs.length})</span>
        <span>{open ? "Hide" : "Show"}</span>
      </button>

      {open && (
        <div className="logs-box">
          {logs.length === 0 ? (
            <div className="log-empty">Waiting for agent output...</div>
          ) : (
            logs.map((line, i) => (
              <div key={i} className="log-line">
                {line}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      )}
    </div>
  );
}
