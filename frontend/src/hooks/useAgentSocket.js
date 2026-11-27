import { useEffect, useRef, useState } from "react";

const INITIAL_STAGES = () => [
  { id: "intent", step: 1, title: "Understanding Request", status: "pending", detail: "Waiting...", data: null },
  { id: "search", step: 2, title: "Discovering & Scanning Stores", status: "pending", detail: "Waiting...", data: null },
  { id: "evaluate", step: 3, title: "Evaluating Best Deal", status: "pending", detail: "Waiting...", data: null },
];

export function useAgentSocket() {
  const [connected, setConnected] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [messages, setMessages] = useState([]);
  const wsRef = useRef(null);

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:8000/ws");
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      setIsRunning(false);
    };

    ws.onmessage = (event) => {
      const ev = JSON.parse(event.data);

      setMessages((prev) => {
        const idx = prev.findLastIndex((m) => m.role === "assistant");
        if (idx === -1) return prev;

        const updated = [...prev];
        const current = { ...updated[idx] };

        if (ev.type === "stage") {
          current.stages = current.stages.map((s) =>
            s.id === ev.id
              ? { ...s, status: ev.status, detail: ev.detail, data: ev.data ?? s.data }
              : s
          );
        } else if (ev.type === "stores_discovered") {
          const nextWorkers = { ...current.workers };
          for (const store of ev.stores || []) {
            nextWorkers[store.store_id] = {
              store_id: store.store_id,
              name: store.name,
              base_url: store.base_url,
              status: "queued",
              success: null,
              title: "",
              price: null,
              currency: current.currency || "LKR",
              stock: null,
              product_url: null,
              screenshot_url: null,
              error: null,
            };
          }
          current.workers = nextWorkers;
        } else if (ev.type === "worker_update") {
          const existing = current.workers[ev.store_id] || { store_id: ev.store_id };
          current.workers = {
            ...current.workers,
            [ev.store_id]: { ...existing, ...ev },
          };
        } else if (ev.type === "log") {
          current.logs = [...current.logs, ev.text];
        } else if (ev.type === "complete") {
          current.bestDeal = ev.best_deal;
          current.offers = ev.offers || [];
          current.currency = ev.currency || "LKR";
          current.quantity = ev.quantity || 1;
          current.done = true;
          setIsRunning(false);
        } else if (ev.type === "error") {
          current.error = ev.message;
          current.done = true;
          setIsRunning(false);
        }

        updated[idx] = current;
        return updated;
      });
    };

    return () => ws.close();
  }, []);

  const sendQuery = (query) => {
    const text = query.trim();
    if (!text || isRunning || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    setIsRunning(true);
    setMessages((prev) => [
      ...prev,
      { role: "user", text },
      {
        role: "assistant",
        stages: INITIAL_STAGES(),
        workers: {},
        logs: [],
        bestDeal: null,
        offers: [],
        currency: "LKR",
        quantity: 1,
        error: null,
        done: false,
      },
    ]);

    wsRef.current.send(JSON.stringify({ type: "start", query: text }));
  };

  return { connected, isRunning, messages, sendQuery };
}
