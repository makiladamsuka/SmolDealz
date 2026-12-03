import { useEffect, useRef, useState } from "react";

const INITIAL_STAGES = () => [
  { id: "intent", step: 1, title: "Intent", status: "pending", detail: "Waiting...", data: null },
  { id: "search", step: 2, title: "Stores", status: "pending", detail: "Waiting...", data: null },
  { id: "evaluate", step: 3, title: "Best Deal", status: "pending", detail: "Waiting...", data: null },
];

export function useAgentSocket({ onRunComplete } = {}) {
  const [connected, setConnected] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [currentRun, setCurrentRun] = useState(null);

  const [isDiscoveringStores, setIsDiscoveringStores] = useState(false);
  const [discoveredStores, setDiscoveredStores] = useState([]);

  const wsRef = useRef(null);
  const onCompleteRef = useRef(onRunComplete);
  onCompleteRef.current = onRunComplete;

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:8000/ws");
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      setIsRunning(false);
      setIsDiscoveringStores(false);
    };

    ws.onmessage = (event) => {
      const ev = JSON.parse(event.data);

      // Store Discovery events
      if (ev.type === "stores_discovery_list") {
        setDiscoveredStores(ev.stores || []);
        return;
      }
      if (ev.type === "store_details") {
        setDiscoveredStores((prev) => {
          const idx = prev.findIndex((s) => s.store_id === ev.store_id);
          if (idx === -1) return [...prev, ev];
          const next = [...prev];
          next[idx] = { ...next[idx], ...ev };
          return next;
        });
        return;
      }
      if (ev.type === "store_discovery_complete") {
        setIsDiscoveringStores(false);
        return;
      }

      // Deal Finder run events
      setCurrentRun((prev) => {
        if (!prev) return prev;
        const next = { ...prev };

        if (ev.type === "stage") {
          next.stages = next.stages.map((s) =>
            s.id === ev.id
              ? { ...s, status: ev.status, detail: ev.detail, data: ev.data ?? s.data }
              : s
          );
        } else if (ev.type === "stores_discovered") {
          const nextWorkers = { ...next.workers };
          for (const store of ev.stores || []) {
            nextWorkers[store.store_id] = {
              store_id: store.store_id,
              name: store.name,
              base_url: store.base_url,
              status: "queued",
              success: null,
              title: "",
              snippet: "",
              price: null,
              currency: next.currency || "LKR",
              stock: null,
              product_url: null,
              screenshot_url: null,
              error: null,
            };
          }
          next.workers = nextWorkers;
        } else if (ev.type === "worker_update") {
          const existing = next.workers[ev.store_id] || { store_id: ev.store_id };
          next.workers = {
            ...next.workers,
            [ev.store_id]: { ...existing, ...ev },
          };
        } else if (ev.type === "log") {
          next.logs = [...next.logs, ev.text];
        } else if (ev.type === "complete") {
          next.bestDeal = ev.best_deal;
          next.offers = ev.offers || [];
          next.currency = ev.currency || "LKR";
          next.quantity = ev.quantity || 1;
          next.done = true;
          setIsRunning(false);
          onCompleteRef.current?.(next);
        } else if (ev.type === "error") {
          next.error = ev.message;
          next.done = true;
          setIsRunning(false);
          setIsDiscoveringStores(false);
        }

        return next;
      });
    };

    return () => ws.close();
  }, []);

  const sendQuery = (query, { selectedStores = [], apiKey = "", modelId = "" } = {}) => {
    const text = query.trim();
    if (!text || isRunning || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    setIsRunning(true);
    setCurrentRun({
      id: Date.now().toString(),
      query: text,
      createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      stages: INITIAL_STAGES(),
      workers: {},
      logs: [],
      bestDeal: null,
      offers: [],
      currency: "LKR",
      quantity: 1,
      error: null,
      done: false,
    });

    wsRef.current.send(
      JSON.stringify({
        type: "start",
        query: text,
        selected_stores: selectedStores.length > 0 ? selectedStores : null,
        api_key: apiKey || null,
        model_id: modelId || null,
      })
    );
  };

  const discoverStores = (query, { region = "Sri Lanka", apiKey = "", modelId = "" } = {}) => {
    const text = query.trim();
    if (!text || isDiscoveringStores || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    setIsDiscoveringStores(true);
    setDiscoveredStores([]);

    wsRef.current.send(
      JSON.stringify({
        type: "discover_stores",
        query: text,
        region,
        api_key: apiKey || null,
        model_id: modelId || null,
      })
    );
  };

  const resetRun = () => {
    if (!isRunning) setCurrentRun(null);
  };

  const loadSavedRun = (savedRun) => {
    if (!isRunning) setCurrentRun(savedRun);
  };

  return {
    connected,
    isRunning,
    currentRun,
    sendQuery,
    resetRun,
    loadSavedRun,
    isDiscoveringStores,
    discoveredStores,
    discoverStores,
  };
}
