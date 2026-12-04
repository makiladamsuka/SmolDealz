import { useEffect, useMemo, useState } from "react";
import { Check, Plus, RotateCw, Send, Terminal, X } from "lucide-react";
import { useAgentSocket } from "./hooks/useAgentSocket";
import Sidebar from "./components/Sidebar";
import TopTabs from "./components/TopTabs";
import ParallelColumns from "./components/ParallelColumns";
import RightInspector from "./components/RightInspector";
import StoreInspector from "./components/StoreInspector";
import TerminalLogs from "./components/TerminalLogs";
import SavedView from "./components/SavedView";
import HistoryView from "./components/HistoryView";
import SettingsView from "./components/SettingsView";
import "./App.css";

const QUICK_PROMPTS = [
  "3 mg90 servo motors in Sri Lanka under Rs. 3500",
  "ESP32 DevKit V1 in Sri Lanka",
  "HC-SR04 ultrasonic sensor",
];

const STORE_PROMPTS = [
  "Electronics & robotics component stores in Sri Lanka",
  "3D printing & Arduino shops in Colombo",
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
  const [activePage, setActivePage] = useState("home"); // home | stores | saved | history | settings
  const [activeTab, setActiveTab] = useState("chat");   // chat | stores | history
  const [selectedWorkerId, setSelectedWorkerId] = useState(null);
  const [selectedStoreInfoId, setSelectedStoreInfoId] = useState(null);
  const [showLogs, setShowLogs] = useState(false);
  const [input, setInput] = useState("");
  const [customUrl, setCustomUrl] = useState("");

  const [savedItems, setSavedItems] = useState(() => loadLS("smoldealz_saved", []));
  const [history, setHistory] = useState(() => loadLS("smoldealz_history", []));
  const [selectedStores, setSelectedStores] = useState(() => loadLS("smoldealz_stores", []));
  const [settings, setSettings] = useState(() =>
    loadLS("smoldealz_settings", {
      apiKey: "",
      modelId: "",
      region: "Sri Lanka",
      currency: "LKR",
    })
  );

  useEffect(() => {
    localStorage.setItem("smoldealz_saved", JSON.stringify(savedItems));
  }, [savedItems]);

  useEffect(() => {
    localStorage.setItem("smoldealz_history", JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    localStorage.setItem("smoldealz_stores", JSON.stringify(selectedStores));
  }, [selectedStores]);

  useEffect(() => {
    localStorage.setItem("smoldealz_settings", JSON.stringify(settings));
  }, [settings]);

  const {
    connected,
    isRunning,
    turns,
    currentRun,
    sendQuery,
    resetRun,
    loadSavedRun,
    isDiscoveringStores,
    discoveredStores,
    discoverStores,
  } = useAgentSocket({
    onRunComplete: (completedRun) => {
      setHistory((prev) => [completedRun, ...prev.slice(0, 19)]);
    },
  });

  // Auto-select winning deal or clicked worker for RightInspector
  const selectedOffer = useMemo(() => {
    if (!currentRun) return null;
    if (selectedWorkerId && currentRun.workers?.[selectedWorkerId]) {
      return currentRun.workers[selectedWorkerId];
    }
    if (currentRun.bestDeal && !currentRun.bestDeal.error) {
      return currentRun.bestDeal;
    }
    const firstDone = Object.values(currentRun.workers || {}).find((w) => w.success);
    return firstDone || null;
  }, [currentRun, selectedWorkerId]);

  const activeDiscoveredStore = useMemo(() => {
    if (discoveredStores.length === 0) return null;
    return (
      discoveredStores.find((s) => s.store_id === selectedStoreInfoId) ||
      discoveredStores[0]
    );
  }, [discoveredStores, selectedStoreInfoId]);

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
          currency: offer.currency || currentRun?.currency || settings.currency || "LKR",
          snippet: offer.snippet || offer.reasoning || "",
        },
        ...prev,
      ];
    });
  };

  const handleToggleSelectedStore = (store) => {
    const id = store.store_id;
    setSelectedStores((prev) => {
      if (prev.some((s) => s.store_id === id)) {
        return prev.filter((s) => s.store_id !== id);
      }
      return [
        ...prev,
        { store_id: id, name: store.name, base_url: store.base_url },
      ];
    });
  };

  const handleAddCustomStore = (e) => {
    e.preventDefault();
    let url = customUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      const host = new URL(url).hostname.replace(/^www\./, "");
      if (!selectedStores.some((s) => s.store_id === host)) {
        setSelectedStores((prev) => [
          ...prev,
          { store_id: host, name: host, base_url: url },
        ]);
      }
      setCustomUrl("");
    } catch {
      // ignore invalid URL
    }
  };

  const isStoreMode = activePage === "stores";
  const isEmptyCenter = isStoreMode
    ? discoveredStores.length === 0 && !isDiscoveringStores
    : turns.length === 0;
  const busy = isStoreMode ? isDiscoveringStores : isRunning;

  const handleSubmit = (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    if (isStoreMode) {
      setSelectedStoreInfoId(null);
      discoverStores(text, {
        region: settings.region,
        apiKey: settings.apiKey,
        modelId: settings.modelId,
      });
    } else {
      setSelectedWorkerId(null);
      sendQuery(text, {
        selectedStores,
        apiKey: settings.apiKey,
        modelId: settings.modelId,
      });
    }
    setInput("");
  };

  const handleNavigate = (page) => {
    setActivePage(page);
    if (page === "home") setActiveTab("chat");
    else if (page === "stores") setActiveTab("stores");
    else if (page === "history") setActiveTab("history");
  };

  const activeStage = currentRun?.stages?.find((s) => s.status === "running");

  const renderChatInput = () => (
    <form className="floating-input" onSubmit={handleSubmit}>
      <input
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder=""
        disabled={!connected || busy}
      />
      <button
        type="submit"
        className="send-circle"
        disabled={!connected || busy || !input.trim()}
        aria-label="Send"
      >
        <Send size={15} strokeWidth={1.8} />
      </button>
    </form>
  );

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
            if (tab === "chat") setActivePage("home");
            else if (tab === "stores") setActivePage("stores");
            else if (tab === "history") setActivePage("history");
          }}
          activeTitle={currentRun?.query}
          historyCount={history.length}
          onNewChat={() => {
            resetRun();
            setSelectedWorkerId(null);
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
              setSelectedWorkerId(null);
              setActivePage("home");
              setActiveTab("chat");
            }}
            onRerun={(q) => {
              setSelectedWorkerId(null);
              setActivePage("home");
              setActiveTab("chat");
              sendQuery(q, {
                selectedStores,
                apiKey: settings.apiKey,
                modelId: settings.modelId,
              });
            }}
            onClear={() => setHistory([])}
          />
        ) : activePage === "settings" ? (
          <SettingsView
            settings={settings}
            onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onClearHistory={() => setHistory([])}
            onClearSaved={() => setSavedItems([])}
            connected={connected}
          />
        ) : (
          <div className="two-cols">
            {/* ── LEFT COLUMN (SHARED BY HOME & STORE FIND) ── */}
            <section className={`left-col ${isEmptyCenter ? "centered-mode" : ""}`}>
              {!isEmptyCenter && !isStoreMode && (
                <div className="mini-toolbar">
                  <div className="toolbar-group">
                    <button
                      type="button"
                      className={`icon-sq ${showLogs ? "active" : ""}`}
                      onClick={() => setShowLogs((v) => !v)}
                      title="Toggle Terminal Logs"
                    >
                      <Terminal size={15} strokeWidth={1.75} />
                    </button>
                  </div>
                  <div className="toolbar-group">
                    <button
                      type="button"
                      className="icon-sq"
                      onClick={() =>
                        currentRun?.query &&
                        !isRunning &&
                        sendQuery(currentRun.query, {
                          selectedStores,
                          apiKey: settings.apiKey,
                          modelId: settings.modelId,
                        })
                      }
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
              )}

              {isEmptyCenter ? (
                <div className="center-hero">
                  <h1>
                    {isStoreMode ? (
                      <>
                        Find & manage <strong>top stores</strong>
                        <br />
                        for your searches
                      </>
                    ) : (
                      <>
                        Hi there! I’m <strong>your AI shopping assistant:</strong>
                        <br />
                        Find the <strong>best deals</strong> effortlessly!
                      </>
                    )}
                  </h1>

                  <div className="center-input-wrap">{renderChatInput()}</div>

                  {!isStoreMode && selectedStores.length > 0 && (
                    <div className="active-stores-bar">
                      <span className="stores-label">Active stores:</span>
                      {selectedStores.map((s) => (
                        <span key={s.store_id} className="store-chip">
                          {s.name}
                          <button
                            type="button"
                            onClick={() => handleToggleSelectedStore(s)}
                            aria-label={`Remove ${s.name}`}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="prompt-chips">
                    {(isStoreMode ? STORE_PROMPTS : QUICK_PROMPTS).map((q) => (
                      <button
                        key={q}
                        type="button"
                        className="prompt-chip"
                        onClick={() =>
                          isStoreMode
                            ? discoverStores(q, {
                                region: settings.region,
                                apiKey: settings.apiKey,
                                modelId: settings.modelId,
                              })
                            : sendQuery(q, {
                                selectedStores,
                                apiKey: settings.apiKey,
                                modelId: settings.modelId,
                              })
                        }
                        disabled={!connected}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : isStoreMode ? (
                <>
                  <div className="left-scroll">
                    <div className="stores-top-bar">
                      <span className="parallel-meta">
                        {isDiscoveringStores
                          ? "Discovering stores & scraping contact details..."
                          : `${discoveredStores.length} stores found`}
                      </span>
                      <form className="add-url-form" onSubmit={handleAddCustomStore}>
                        <input
                          type="text"
                          value={customUrl}
                          onChange={(e) => setCustomUrl(e.target.value)}
                          placeholder="Add store URL..."
                        />
                        <button type="submit" className="icon-sq sm" title="Add store URL">
                          <Plus size={14} />
                        </button>
                      </form>
                    </div>

                    <div className="discovered-list">
                      {discoveredStores.map((store) => {
                        const isPinned = selectedStores.some((s) => s.store_id === store.store_id);
                        const isFocused = activeDiscoveredStore?.store_id === store.store_id;
                        return (
                          <div
                            key={store.store_id}
                            className={`store-row-card ${isFocused ? "selected" : ""}`}
                            onClick={() => setSelectedStoreInfoId(store.store_id)}
                          >
                            <div className="store-row-main">
                              <div className="store-row-title">{store.name}</div>
                              <div className="store-row-url">{store.base_url}</div>
                              {store.address && (
                                <div className="store-row-meta">{store.address}</div>
                              )}
                            </div>

                            <button
                              type="button"
                              className={`pin-btn ${isPinned ? "pinned" : ""}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSelectedStore(store);
                              }}
                            >
                              {isPinned ? <Check size={13} /> : <Plus size={13} />}
                              <span>{isPinned ? "Selected" : "Select"}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  {renderChatInput()}
                </>
              ) : (
                <>
                  <div className="left-scroll">
                    {turns.map((turn, tIdx) => {
                      const turnStage = turn.stages?.find((s) => s.status === "running");
                      const hasWorkers = Object.keys(turn.workers || {}).length > 0;
                      const isChatOnly = Boolean(turn.reply && !hasWorkers);
                      return (
                        <div key={turn.id || tIdx} className="chat-turn">
                          <div className="turn-user-row">
                            <div className="turn-user-bubble">{turn.query}</div>
                          </div>

                          {!isChatOnly && (
                            <>
                              <div className="stage-pills">
                                {turn.stages.map((s) => (
                                  <span key={s.id} className={`stage-pill ${s.status}`}>
                                    {s.status === "done" ? "✓" : s.status === "running" ? "●" : s.step}{" "}
                                    {s.title}
                                  </span>
                                ))}
                              </div>

                              <ParallelColumns
                                workers={turn.workers}
                                selectedId={selectedWorkerId || selectedOffer?.store_id}
                                onSelectWorker={(w) => setSelectedWorkerId(w.store_id)}
                              />
                            </>
                          )}

                          {showLogs && turn.logs?.length > 0 && (
                            <TerminalLogs logs={turn.logs} />
                          )}

                          <div className="bot-status-row">
                            <div className="bot-status-text">
                              {turn.error ? (
                                <span className="err-text">{turn.error}</span>
                              ) : turn.reply ? (
                                <span>{turn.reply}</span>
                              ) : turn.done && turn.bestDeal && !turn.bestDeal.error ? (
                                <>
                                  Found best deal at <strong>{turn.bestDeal.store}</strong> for{" "}
                                  <strong>
                                    {turn.currency} {turn.bestDeal.total_price}
                                  </strong>
                                  .
                                </>
                              ) : turn.done && turn.bestDeal?.error ? (
                                <span>{turn.bestDeal.error}</span>
                              ) : (
                                <span>{turnStage?.detail || "Working on your request..."}</span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {selectedStores.length > 0 && (
                    <div className="active-stores-bar">
                      <span className="stores-label">Using:</span>
                      {selectedStores.map((s) => (
                        <span key={s.store_id} className="store-chip">
                          {s.name}
                          <button
                            type="button"
                            onClick={() => handleToggleSelectedStore(s)}
                            aria-label={`Remove ${s.name}`}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {renderChatInput()}
                </>
              )}
            </section>

            {/* ── RIGHT COLUMN (DEAL INSPECTOR OR STORE INSPECTOR) ── */}
            {isStoreMode ? (
              <StoreInspector
                store={activeDiscoveredStore}
                isSelected={Boolean(
                  activeDiscoveredStore &&
                    selectedStores.some((s) => s.store_id === activeDiscoveredStore.store_id)
                )}
                onToggleSelect={handleToggleSelectedStore}
              />
            ) : (
              <RightInspector
                selected={selectedOffer}
                isRunning={isRunning}
                workers={currentRun?.workers}
                quantity={currentRun?.quantity || 1}
                currency={currentRun?.currency || settings.currency || "LKR"}
                isSaved={isSaved}
                onSave={handleToggleSave}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
