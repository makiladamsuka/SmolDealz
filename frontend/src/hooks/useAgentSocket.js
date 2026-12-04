import { useEffect, useRef, useState } from "react";

const INITIAL_STAGES = () => [
  { id: "intent", step: 1, title: "Intent", status: "pending", detail: "Waiting...", data: null },
  { id: "search", step: 2, title: "Stores", status: "pending", detail: "Waiting...", data: null },
  { id: "evaluate", step: 3, title: "Best Deal", status: "pending", detail: "Waiting...", data: null },
];

export function useAgentSocket({ onRunComplete } = {}) {
  const [connected, setConnected] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [turns, setTurns] = useState([]);

  const [isDiscoveringStores, setIsDiscoveringStores] = useState(false);
  const [discoveredStores, setDiscoveredStores] = useState([]);

  const wsRef = useRef(null);
  const turnsRef = useRef([]);
  turnsRef.current = turns;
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

      // Deal Finder turn events (update the latest turn)
      setTurns((prev) => {
        if (prev.length === 0) return prev;
        const updated = [...prev];
        const idx = updated.length - 1;
        const next = { ...updated[idx] };

        if (ev.type === "stage") {
          next.stages = next.stages.map((s) =>
            s.id === ev.id
              ? { ...s, status: ev.status, detail: ev.detail, data: ev.data ?? s.data }
              : s
          );
          if (ev.id === "intent" && ev.status === "done" && ev.data) {
            next.intentData = ev.data;
          }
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
          next.reply = ev.reply || null;
          next.currency = ev.currency || "LKR";
          next.quantity = ev.quantity || 1;
          next.done = true;
          setIsRunning(false);
          if (!ev.reply) {
            onCompleteRef.current?.(next);
          }
        } else if (ev.type === "error") {
          next.error = ev.message;
          next.done = true;
          setIsRunning(false);
          setIsDiscoveringStores(false);
        }

        updated[idx] = next;
        return updated;
      });
    };

    return () => ws.close();
  }, []);

  const sendQuery = (query, { selectedStores = [], apiKey = "", modelId = "" } = {}) => {
    const text = query.trim();
    if (!text || isRunning || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    // Grab latest parsed intent in this session so follow-ups keep context
    const lastIntentTurn = [...turnsRef.current].reverse().find((t) => t.intentData);

    setIsRunning(true);
    setTurns((prev) => [
      ...prev,
      {
        id: Date.now().toString(),
        query: text,
        createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        intentData: null,
        stages: INITIAL_STAGES(),
        workers: {},
        logs: [],
        bestDeal: null,
        offers: [],
        reply: null,
        currency: "LKR",
        quantity: 1,
        error: null,
        done: false,
      },
    ]);

    wsRef.current.send(
      JSON.stringify({
        type: "start",
        query: text,
        previous_intent: lastIntentTurn?.intentData || null,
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
    if (!isRunning) setTurns([]);
  };

  const loadSavedRun = (savedRun) => {
    if (!isRunning) setTurns([savedRun]);
  };

  return {
    connected,
    isRunning,
    turns,
    currentRun: turns[turns.length - 1] || null,
    sendQuery,
    resetRun,
    loadSavedRun,
    isDiscoveringStores,
    discoveredStores,
    discoverStores,
  };
}
