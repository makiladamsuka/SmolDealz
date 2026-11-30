import { useEffect, useMemo, useState } from "react";
import {
  Filter,
  Layers,
  Link2,
  Paperclip,
  RotateCw,
  Send,
  SlidersHorizontal,
  Terminal,
  X,
} from "lucide-react";
import { useAgentSocket } from "./hooks/useAgentSocket";
import Sidebar from "./components/Sidebar";
import TopTabs from "./components/TopTabs";
import ParallelColumns from "./components/ParallelColumns";
import RightInspector from "./components/RightInspector";
import TerminalLogs from "./components/TerminalLogs";
import SavedView from "./components/SavedView";
import HistoryView from "./components/HistoryView";
import "./App.css";

const QUICK_PROMPTS = [
  "3 mg90 servo motors in Sri Lanka under Rs. 3500",
  "ESP32 DevKit V1 in Sri Lanka",
  "HC-SR04 ultrasonic sensor",
];

function loadLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activePage, setActivePage] = useState("home"); // home | saved | history | settings
  const [activeTab, setActiveTab] = useState("chat");   // chat | history
  const [selectedStoreId, setSelectedStoreId] = useState(null);
  const [showLogs, setShowLogs] = useState(false);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [input, setInput] = useState("");

  const [savedItems, setSavedItems] = useState(() => loadLS("smoldealz_saved", []));
  const [history, setHistory] = useState(() => loadLS("smoldealz_history", []));

  useEffect(() => {
    localStorage.setItem("smoldealz_saved", JSON.stringify(savedItems));
  }, [savedItems]);

  useEffect(() => {
    localStorage.setItem("smoldealz_history", JSON.stringify(history));
  }, [history]);

  const { connected, isRunning, currentRun, sendQuery, resetRun, loadSavedRun } = useAgentSocket({
    onRunComplete: (completedRun) => {
      setHistory((prev) => [completedRun, ...prev.slice(0, 19)]);
    },
  });

  const filteredWorkers = useMemo(() => {
    const raw = currentRun?.workers || {};
    if (!inStockOnly) return raw;
    return Object.fromEntries(
      Object.entries(raw).filter(([, w]) => w.success || w.status === "searching" || w.status === "extracting")
    );
  }, [currentRun?.workers, inStockOnly]);

  // Auto-select winning deal or clicked worker for RightInspector
  const selectedOffer = useMemo(() => {
    if (!currentRun) return null;
    if (selectedStoreId && currentRun.workers?.[selectedStoreId]) {
      return currentRun.workers[selectedStoreId];
    }
    if (currentRun.bestDeal && !currentRun.bestDeal.error) {
      return currentRun.bestDeal;
    }
    const firstDone = Object.values(currentRun.workers || {}).find((w) => w.success);
    return firstDone || null;
  }, [currentRun, selectedStoreId]);

  const selectedUrl = selectedOffer?.url || selectedOffer?.product_url;
  const isSaved = Boolean(selectedUrl && savedItems.some((i) => i.url === selectedUrl));

  const handleToggleSave = (offer) => {
    const url = offer?.url || offer?.product_url;
    if (!url) return;
    setSavedItems((prev) => {
      if (prev.some((i) => i.url === url)) {
        return prev.filter((i) => i.url !== url);
      }
      return [
        {
          url,
          title: offer.matched_item || offer.title,
          store: offer.store || offer.name,
          price: offer.unit_price ?? offer.price,
          currency: offer.currency || currentRun?.currency || "LKR",
          snippet: offer.snippet || offer.reasoning || "",
        },
        ...prev,
      ];
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!input.trim() || isRunning) return;
    setSelectedStoreId(null);
    setActivePage("home");
    setActiveTab("chat");
    sendQuery(input);
    setInput("");
  };

  const handleNavigate = (page) => {
    setActivePage(page);
    if (page === "history") setActiveTab("history");
    else if (page === "home") setActiveTab("chat");
  };

  const activeStage = currentRun?.stages?.find((s) => s.status === "running");

  return (
    <div className="bento-root">
      <Sidebar
        activePage={activePage}
        onNavigate={handleNavigate}
        savedCount={savedItems.length}
        connected={connected}
      />

      <div className="workspace">
        <TopTabs
          activeTab={activePage === "saved" || activePage === "settings" ? "" : activeTab}
          onSelectTab={(tab) => {
            setActiveTab(tab);
            setActivePage(tab === "history" ? "history" : "home");
          }}
          activeTitle={currentRun?.query}
          historyCount={history.length}
          onNewChat={() => {
            resetRun();
            setSelectedStoreId(null);
            setActivePage("home");
            setActiveTab("chat");
          }}
        />

        {activePage === "saved" ? (
          <SavedView
            items={savedItems}
            onRemove={(url) => setSavedItems((prev) => prev.filter((i) => i.url !== url))}
          />
        ) : activePage === "history" || activeTab === "history" ? (
          <HistoryView
            history={history}
            onOpenRun={(entry) => {
              loadSavedRun(entry);
              setSelectedStoreId(null);
              setActivePage("home");
              setActiveTab("chat");
            }}
            onRerun={(q) => {
              setSelectedStoreId(null);
              setActivePage("home");
              setActiveTab("chat");
              sendQuery(q);
            }}
            onClear={() => setHistory([])}
          />
        ) : activePage === "settings" ? (
          <div className="full-panel">
            <h2>Preferences</h2>
            <p className="muted">
              Default region: <strong>Sri Lanka</strong> • Currency: <strong>LKR</strong> •
              WebSocket: <code>ws://localhost:8000/ws</code> (
              {connected ? "Connected" : "Disconnected"})
            </p>
          </div>
        ) : (
          <div className="two-cols">
            {/* ── LEFT COLUMN: CHAT + PARALLEL CARDS ── */}
            <section className="left-col">
              <div className="mini-toolbar">
                <div className="toolbar-group">
                  <button
                    type="button"
                    className={`icon-sq ${!showLogs ? "active" : ""}`}
                    onClick={() => setShowLogs(false)}
                    title="Live Store View"
                  >
                    <Layers size={15} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className={`icon-sq ${showLogs ? "active" : ""}`}
                    onClick={() => setShowLogs((v) => !v)}
                    title="Toggle Terminal Logs"
                  >
                    <Terminal size={15} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className={`icon-sq ${inStockOnly ? "active" : ""}`}
                    onClick={() => setInStockOnly((v) => !v)}
                    title="Filter In-Stock / Active"
                  >
                    <Filter size={15} strokeWidth={1.75} />
                  </button>
                  <button type="button" className="icon-sq" title="Links">
                    <Link2 size={15} strokeWidth={1.75} />
                  </button>
                  <button type="button" className="icon-sq" title="Parameters">
                    <SlidersHorizontal size={15} strokeWidth={1.75} />
                  </button>
                </div>

                <div className="toolbar-group">
                  <button
                    type="button"
                    className="icon-sq"
                    onClick={() => currentRun?.query && !isRunning && sendQuery(currentRun.query)}
                    disabled={!currentRun?.query || isRunning}
                    title="Re-run Search"
                  >
                    <RotateCw size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className="icon-sq"
                    onClick={resetRun}
                    disabled={isRunning}
                    title="Clear"
                  >
                    <X size={14} strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              <div className="left-scroll">
                {!currentRun ? (
                  <div className="hero-greeting">
                    <div className="greeting-copy">
                      <h1>
                        Hi there! I’m <strong>your AI shopping assistant:</strong>
                        <br />
                        Find the <strong>best deals</strong> effortlessly!
                      </h1>
                      <div className="prompt-chips">
                        {QUICK_PROMPTS.map((q) => (
                          <button
                            key={q}
                            type="button"
                            className="prompt-chip"
                            onClick={() => sendQuery(q)}
                            disabled={!connected}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="stage-pills">
                      {currentRun.stages.map((s) => (
                        <span key={s.id} className={`stage-pill ${s.status}`}>
                          {s.status === "done" ? "✓" : s.status === "running" ? "●" : s.step}{" "}
                          {s.title}
                        </span>
                      ))}
                    </div>

                    <ParallelColumns
                      workers={filteredWorkers}
                      selectedId={selectedStoreId || selectedOffer?.store_id}
                      onSelectWorker={(w) => setSelectedStoreId(w.store_id)}
                    />

                    {showLogs && <TerminalLogs logs={currentRun.logs} />}

                    <div className="bot-status-row">
                      <div className="bot-status-text">
                        {currentRun.error ? (
                          <span className="err-text">{currentRun.error}</span>
                        ) : currentRun.done && currentRun.bestDeal && !currentRun.bestDeal.error ? (
                          <>
                            Found best deal at <strong>{currentRun.bestDeal.store}</strong> for{" "}
                            <strong>
                              {currentRun.currency} {currentRun.bestDeal.total_price}
                            </strong>
                            .
                          </>
                        ) : currentRun.done && currentRun.bestDeal?.error ? (
                          <span>{currentRun.bestDeal.error}</span>
                        ) : (
                          <span>{activeStage?.detail || "Working on your request..."}</span>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <form className="floating-input" onSubmit={handleSubmit}>
                <Paperclip size={16} strokeWidth={1.75} className="clip-icon" />
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="I need 3 mg90 servo motors in Sri Lanka under Rs. 3500"
                  disabled={!connected || isRunning}
                />
                <button
                  type="submit"
                  className="send-circle"
                  disabled={!connected || isRunning || !input.trim()}
                  aria-label="Send"
                >
                  <Send size={15} strokeWidth={1.8} />
                </button>
              </form>
            </section>

            {/* ── RIGHT COLUMN: SELECTED PRODUCT INSPECTOR ── */}
            <RightInspector
              selected={selectedOffer}
              isRunning={isRunning}
              workers={currentRun?.workers}
              quantity={currentRun?.quantity || 1}
              currency={currentRun?.currency || "LKR"}
              isSaved={isSaved}
              onSave={handleToggleSave}
            />
          </div>
        )}
      </div>
    </div>
  );
}
