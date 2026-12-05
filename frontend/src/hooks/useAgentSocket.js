import { useEffect, useRef, useState } from "react";

export function useAgentSocket({ onRunComplete } = {}) {
  const [connected, setConnected] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [turns, setTurns] = useState([]);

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
    };

    ws.onmessage = (event) => {
      const ev = JSON.parse(event.data);

      setTurns((prev) => {
        if (prev.length === 0) return prev;
        const updated = [...prev];
        const idx = updated.length - 1;
        const next = { ...updated[idx] };

        if (ev.type === "step1_result") {
          setIsRunning(false);
          if (ev.action === "CONFIRM_INTENT" && ev.intent) {
            next.step = "confirm_intent";
            next.intentData = ev.intent;
            next.currency = ev.intent.currency || "LKR";
            next.quantity = ev.intent.quantity || 1;
            next.clarificationQuestion = ev.clarification_question || null;
            next.clarificationOptions = ev.clarification_options || [];
            next.mustNotBe = ev.must_not_be || [];
          } else {
            next.step = "chat";
            next.reply = ev.reply || "Tell me what product you're looking for.";
            next.done = true;
          }
        } else if (ev.type === "step2_result") {
          setIsRunning(false);
          const stores = ev.stores || [];
          next.step = "select_stores";
          next.candidateStores = stores;
          // Default top 4 stores pre-ticked
          next.tickedStoreIds = stores.slice(0, 4).map((s) => s.store_id);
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
              image_url: null,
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
        } else if (ev.type === "complete") {
          next.step = "done";
          next.bestDeal = ev.best_deal;
          next.offers = ev.offers || [];
          next.reply = ev.reply || null;
          next.currency = ev.currency || next.currency || "LKR";
          next.quantity = ev.quantity || next.quantity || 1;
          next.done = true;
          setIsRunning(false);
          if (!ev.reply) {
            onCompleteRef.current?.(next);
          }
        } else if (ev.type === "error") {
          next.error = ev.message;
          next.errorCode = ev.code || "ERROR";
          next.step = "error";
          next.done = true;
          setIsRunning(false);
        }

        updated[idx] = next;
        return updated;
      });
    };

    return () => ws.close();
  }, []);

  const runStep1 = (query, { apiKey = "", modelId = "" } = {}) => {
    const text = query.trim();
    if (!text || isRunning || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }

    const lastIntentTurn = [...turnsRef.current].reverse().find((t) => t.intentData);
    setIsRunning(true);
    setTurns((prev) => [
      ...prev,
      {
        id: Date.now().toString(),
        query: text,
        createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        step: "analyzing",
        intentData: null,
        clarificationQuestion: null,
        clarificationOptions: [],
        mustNotBe: [],
        candidateStores: [],
        tickedStoreIds: [],
        scrapedStoreIds: [],
        workers: {},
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
        type: "step1_intent",
        query: text,
        previous_intent: lastIntentTurn?.intentData || null,
        api_key: apiKey || null,
        model_id: modelId || null,
      })
    );
  };

  const updateLatestTurn = (updater) => {
    setTurns((prev) => {
      if (prev.length === 0) return prev;
      const updated = [...prev];
      updated[updated.length - 1] = updater(updated[updated.length - 1]);
      return updated;
    });
  };

  const runStep2 = (intentData, { apiKey = "", modelId = "" } = {}) => {
    if (isRunning || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    setIsRunning(true);
    updateLatestTurn((t) => ({ ...t, step: "finding_stores", intentData }));

    wsRef.current.send(
      JSON.stringify({
        type: "step2_stores",
        intent: intentData,
        api_key: apiKey || null,
        model_id: modelId || null,
      })
    );
  };

  const runStep3 = (
    intentData,
    selectedStores,
    mustNotBe = [],
    { apiKey = "", modelId = "", append = false } = {}
  ) => {
    if (
      isRunning ||
      !selectedStores?.length ||
      !wsRef.current ||
      wsRef.current.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    setIsRunning(true);
    const newlyScrapedIds = selectedStores.map((s) => s.store_id);
    updateLatestTurn((t) => ({
      ...t,
      step: "scraping",
      done: false,
      scrapedStoreIds: Array.from(new Set([...(t.scrapedStoreIds || []), ...newlyScrapedIds])),
    }));

    wsRef.current.send(
      JSON.stringify({
        type: "step3_scrape",
        intent: intentData,
        selected_stores: selectedStores,
        must_not_be: mustNotBe,
        append,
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
    runStep1,
    runStep2,
    runStep3,
    updateLatestTurn,
    resetRun,
    loadSavedRun,
  };
}
