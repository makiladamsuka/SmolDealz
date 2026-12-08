import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { AlertCircle, ArrowRight, ArrowUp, Check, Minus, Plus, SlidersHorizontal, X } from "lucide-react";
import { useAgentSocket } from "./hooks/useAgentSocket";
import { BACKEND_URL } from "./config";
import Sidebar from "./components/Sidebar";
import TopTabs from "./components/TopTabs";
import ParallelColumns from "./components/ParallelColumns";
import RightInspector from "./components/RightInspector";
import SavedView from "./components/SavedView";
import HistoryView from "./components/HistoryView";
import SettingsView from "./components/SettingsView";
import TypewriterText from "./components/TypewriterText";
import "./App.css";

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
  const [selectedWorkerId, setSelectedWorkerId] = useState(null);
  const [input, setInput] = useState("");
  const [customUrl, setCustomUrl] = useState("");

  const [savedItems, setSavedItems] = useState(() => loadLS("smoldealz_saved", []));
  const [history, setHistory] = useState(() => loadLS("smoldealz_history", []));
  const [theme, setTheme] = useState(() => loadLS("smoldealz_theme", "light"));
  const [settings, setSettings] = useState(() =>
    loadLS("smoldealz_settings", {
      apiKey: "",
      serperKey: "",
      modelId: "",
      region: "Sri Lanka",
      currency: "LKR",
    })
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("smoldealz_theme", JSON.stringify(theme));
  }, [theme]);

  const handleToggleTheme = (e) => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (!document.startViewTransition || prefersReduced) {
      document.documentElement.setAttribute("data-theme", nextTheme);
      setTheme(nextTheme);
      return;
    }

    const rect = e?.currentTarget?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : 30;
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight - 30;
    const maxW = Math.max(window.innerWidth, document.documentElement.clientWidth);
    const maxH = Math.max(window.innerHeight, document.documentElement.clientHeight);
    const endRadius =
      Math.hypot(Math.max(x, maxW - x), Math.max(y, maxH - y)) * 1.15;

    const transition = document.startViewTransition(() => {
      document.documentElement.classList.add("theme-switching");
      document.documentElement.setAttribute("data-theme", nextTheme);
      flushSync(() => setTheme(nextTheme));
    });

    transition.finished.finally(() => {
      document.documentElement.classList.remove("theme-switching");
    });

    transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 420,
          easing: "cubic-bezier(0.4, 0, 0.2, 1)",
          fill: "forwards",
          pseudoElement: "::view-transition-new(root)",
        }
      );
    });
  };

  useEffect(() => {
    localStorage.setItem("smoldealz_saved", JSON.stringify(savedItems));
  }, [savedItems]);

  useEffect(() => {
    localStorage.setItem("smoldealz_history", JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    localStorage.setItem("smoldealz_settings", JSON.stringify(settings));
  }, [settings]);

  const {
    connected,
    isRunning,
    turns,
    currentRun,
    runStep1,
    runStep2,
    runStep3,
    updateLatestTurn,
    resetRun,
    loadSavedRun,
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

  const selectedUrl = selectedOffer?.url || selectedOffer?.product_url;
  const isSaved = Boolean(selectedUrl && savedItems.some((i) => i.url === selectedUrl));

  const handleToggleSave = (offer) => {
    const url = offer?.url || offer?.product_url;
    if (!url) return;
    setSavedItems((prev) => {
      if (prev.some((i) => i.url === url)) {
        return prev.filter((i) => i.url !== url);
      }
      const rawProof = offer.screenshot_url || offer.screenshot_path || "";
      let proofUrl = "";
      if (rawProof) {
        if (rawProof.startsWith("http")) proofUrl = rawProof;
        else if (rawProof.startsWith("/screenshots/")) proofUrl = `${BACKEND_URL}${rawProof}`;
        else {
          const fname = rawProof.replace(/\\/g, "/").split("/").pop();
          if (fname) proofUrl = `${BACKEND_URL}/screenshots/${fname}`;
        }
      }
      return [
        {
          url,
          shortTitle: currentRun?.intentData?.item || currentRun?.query || "",
          title: offer.matched_item || offer.title,
          store: offer.store || offer.name,
          price: offer.unit_price ?? offer.price,
          currency: offer.currency || currentRun?.currency || settings.currency || "LKR",
          imageUrl: offer.image_url || "",
          proofUrl,
          stock: offer.stock != null ? String(offer.stock) : "",
        },
        ...prev,
      ];
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || isRunning) return;
    setSelectedWorkerId(null);
    runStep1(text, {
      apiKey: settings.apiKey,
      modelId: settings.modelId,
      serperKey: settings.serperKey,
    });
    setInput("");
  };

  const handlePickClarification = (turn, opt) => {
    const isAny = opt.toLowerCase() === "any";
    const originalBase = turn.baseItem || turn.intentData?.item || turn.query;
    let refinedItem = originalBase;
    if (!isAny) {
      const baseLower = originalBase.toLowerCase();
      const optLower = opt.toLowerCase();
      if (optLower.includes(baseLower)) {
        // Chip already includes the full product name (e.g. "Arduino Mega 2560")
        refinedItem = opt;
      } else if (baseLower.includes(optLower)) {
        refinedItem = originalBase;
      } else {
        refinedItem = `${originalBase} ${opt}`;
      }
    }
    const updatedIntent = { ...turn.intentData, item: refinedItem };
    updateLatestTurn((t) => ({
      ...t,
      baseItem: originalBase,
      intentData: updatedIntent,
      selectedClarification: opt,
    }));
  };

  const handleToggleStoreTick = (storeId) => {
    updateLatestTurn((t) => {
      const has = t.tickedStoreIds.includes(storeId);
      return {
        ...t,
        tickedStoreIds: has
          ? t.tickedStoreIds.filter((id) => id !== storeId)
          : [...t.tickedStoreIds, storeId],
      };
    });
  };

  const handleAddCustomStoreToTurn = (e) => {
    e.preventDefault();
    let url = customUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      const host = new URL(url).hostname.replace(/^www\./, "");
      const newStore = { store_id: host, name: host, base_url: url, reason: "Added manually" };
      updateLatestTurn((t) => ({
        ...t,
        candidateStores: t.candidateStores.some((s) => s.store_id === host)
          ? t.candidateStores
          : [...t.candidateStores, newStore],
        tickedStoreIds: t.tickedStoreIds.includes(host)
          ? t.tickedStoreIds
          : [...t.tickedStoreIds, host],
      }));
      setCustomUrl("");
    } catch {
      // ignore invalid URL
    }
  };

  const isEmptyCenter = turns.length === 0;
  const showInspector = useMemo(() => {
    if (selectedOffer) return true;
    return turns.some((t) => t.step === "scraping" || t.step === "done");
  }, [turns, selectedOffer]);

  const renderChatInput = () => (
    <form className="floating-input" onSubmit={handleSubmit}>
      <input
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder=""
        aria-label="Search product"
        disabled={!connected || isRunning}
      />
      <button
        type="submit"
        className="send-circle"
        disabled={!connected || isRunning || !input.trim()}
        aria-label="Run search"
      >
        <ArrowUp size={16} strokeWidth={2.1} />
      </button>
    </form>
  );

  const handleNewChat = () => {
    resetRun();
    setSelectedWorkerId(null);
    setActivePage("home");
    setActiveTab("chat");
  };

  return (
    <div className="bento-root">
      <Sidebar
        activePage={activePage}
        onNavigate={(page) => {
          setActivePage(page);
          setActiveTab(page === "history" ? "history" : "chat");
        }}
        onNewChat={handleNewChat}
        savedCount={savedItems.length}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <div className="workspace">
        <TopTabs
          activeTab={activePage === "saved" || activePage === "settings" ? "" : activeTab}
          onSelectTab={(tab) => {
            setActiveTab(tab);
            setActivePage(tab === "history" ? "history" : "home");
          }}
          activeTitle={currentRun?.intentData?.item || currentRun?.query}
          historyCount={history.length}
          showNewSearch={!isEmptyCenter}
          splitMode={activePage === "home" && activeTab !== "history" && showInspector}
          onNewChat={handleNewChat}
        />

        {activePage === "saved" ? (
          <SavedView
            items={savedItems}
            onRemove={(url) => setSavedItems((prev) => prev.filter((i) => i.url !== url))}
          />
        ) : activePage === "settings" ? (
          <SettingsView
            settings={settings}
            onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onClearHistory={() => setHistory([])}
            onClearSaved={() => setSavedItems([])}
            connected={connected}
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
              runStep1(q, {
                apiKey: settings.apiKey,
                modelId: settings.modelId,
                serperKey: settings.serperKey,
              });
            }}
            onClear={() => setHistory([])}
          />
        ) : (
          <div className={`two-cols ${showInspector ? "split-mode" : ""}`}>
            {/* ── LEFT COLUMN: GUIDED STEP-BY-STEP CHAT ── */}
            <section className={`left-col ${isEmptyCenter ? "centered-mode" : ""}`}>
              {!isEmptyCenter && (
                <div className="mini-toolbar">
                  <div className="toolbar-group" />
                  <div className="toolbar-group">
                    <button
                      type="button"
                      className="icon-sq"
                      onClick={resetRun}
                      disabled={isRunning}
                      title="Clear Chat"
                    >
                      <X size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              )}

              {isEmptyCenter ? (
                <div className="center-hero">
                  <div className="hero-kicker">
                    <span className="kicker-dot" />
                    <span>01 SPECIFY · 02 PICK STORES · 03 BEST DEAL</span>
                  </div>
                  <h1>
                    Compare live prices across local stores.
                  </h1>

                  <div className="center-input-wrap">{renderChatInput()}</div>
                  <p className="hero-caption">Search electronics, ESP32/Arduino modules, mobiles, or accessories.</p>
                </div>
              ) : (
                <>
                  <div className="left-scroll">
                    {turns.map((turn, tIdx) => {
                      const isLatest = tIdx === turns.length - 1;
                      const untickedStores = (turn.candidateStores || []).filter(
                        (s) => !(turn.scrapedStoreIds || []).includes(s.store_id)
                      );

                      return (
                        <div key={turn.id || tIdx} className="chat-turn">
                          <div className="turn-user-row">
                            <div className="turn-user-bubble">{turn.query}</div>
                          </div>

                          {/* Analyzing */}
                          {turn.step === "analyzing" && (
                            <div className="wizard-card" aria-busy="true">
                              <div className="yt-skel yt-skel-line" style={{ width: 150 }} />
                              <div className="yt-skel-row">
                                <div className="yt-skel yt-skel-line xl" style={{ flex: 1, minWidth: 180, height: 38 }} />
                                <div className="yt-skel yt-skel-pill" style={{ width: 76, height: 28 }} />
                                <div className="yt-skel yt-skel-pill" style={{ width: 84, height: 28 }} />
                              </div>
                              <div className="yt-skel-row">
                                <div className="yt-skel yt-skel-pill" style={{ width: 92, height: 26 }} />
                                <div className="yt-skel yt-skel-pill" style={{ width: 88, height: 26 }} />
                                <div className="yt-skel yt-skel-pill" style={{ width: 64, height: 26 }} />
                              </div>
                            </div>
                          )}

                          {/* Error Banner (e.g. 429 Quota / Auth Error) */}
                          {turn.step === "error" && (
                            <div className="error-banner-card" role="alert">
                              <div className="error-banner-head">
                                <AlertCircle size={18} strokeWidth={2} />
                                <span>
                                  {turn.errorCode === "QUOTA_EXCEEDED"
                                    ? "API Quota Exceeded"
                                    : turn.errorCode === "AUTH_ERROR"
                                    ? "API Key Error"
                                    : "Request Failed"}
                                </span>
                              </div>
                              <p className="error-banner-msg">{turn.error}</p>
                              {(turn.errorCode === "QUOTA_EXCEEDED" || turn.errorCode === "AUTH_ERROR") && (
                                <div className="error-banner-actions">
                                  <button
                                    type="button"
                                    className="btn-wizard-next"
                                    onClick={() => setActivePage("settings")}
                                  >
                                    <SlidersHorizontal size={14} strokeWidth={2} />
                                    <span>Open Settings</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Chat / Guardrail / Session Memory Reply */}
                          {turn.step === "chat" && (
                            <div className="bot-status-text">
                              <TypewriterText text={turn.reply || ""} animate={isLatest} />
                            </div>
                          )}

                          {/* STEP 1: Confirm Product & Clarification */}
                          {turn.step === "confirm_intent" && turn.intentData && (
                            <div className="wizard-card">
                              <div className="wizard-step-label">
                                <span className="step-num">01</span>
                                <span>Confirm Product</span>
                              </div>

                              <div className="intent-summary-row">
                                <input
                                  type="text"
                                  className="intent-edit-input"
                                  aria-label="Product name"
                                  value={turn.intentData.item}
                                  onChange={(e) =>
                                    updateLatestTurn((t) => ({
                                      ...t,
                                      intentData: { ...t.intentData, item: e.target.value },
                                    }))
                                  }
                                />
                                <div className="qty-stepper">
                                  <span className="qty-label">Qty</span>
                                  <button
                                    type="button"
                                    className="qty-btn"
                                    onClick={() =>
                                      updateLatestTurn((t) => {
                                        const nextQty = Math.max(1, (t.intentData.quantity || 1) - 1);
                                        return {
                                          ...t,
                                          quantity: nextQty,
                                          intentData: { ...t.intentData, quantity: nextQty },
                                        };
                                      })
                                    }
                                    aria-label="Decrease quantity"
                                  >
                                    <Minus size={12} strokeWidth={2.2} />
                                  </button>
                                  <input
                                    type="number"
                                    min="1"
                                    aria-label="Quantity"
                                    className="qty-input"
                                    value={turn.intentData.quantity}
                                    onChange={(e) => {
                                      const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                                      updateLatestTurn((t) => ({
                                        ...t,
                                        quantity: val,
                                        intentData: { ...t.intentData, quantity: val },
                                      }));
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="qty-btn"
                                    onClick={() =>
                                      updateLatestTurn((t) => {
                                        const nextQty = (t.intentData.quantity || 1) + 1;
                                        return {
                                          ...t,
                                          quantity: nextQty,
                                          intentData: { ...t.intentData, quantity: nextQty },
                                        };
                                      })
                                    }
                                    aria-label="Increase quantity"
                                  >
                                    <Plus size={12} strokeWidth={2.2} />
                                  </button>
                                </div>
                                <span className="meta-tag">{turn.intentData.region}</span>
                                <span className="meta-tag">{turn.intentData.category}</span>
                                {turn.intentData.max_budget != null && (
                                  <span className="meta-tag">
                                    Max: {turn.intentData.currency} {turn.intentData.max_budget}
                                  </span>
                                )}
                              </div>

                              {turn.clarificationQuestion && turn.clarificationOptions?.length > 0 && (
                                <div className="clarify-box">
                                  <div className="clarify-q">{turn.clarificationQuestion}</div>
                                  <div className="clarify-options">
                                    {turn.clarificationOptions.map((opt) => (
                                      <button
                                        key={opt}
                                        type="button"
                                        className={`store-toggle-chip ${
                                          turn.selectedClarification === opt ? "active" : ""
                                        }`}
                                        onClick={() => handlePickClarification(turn, opt)}
                                      >
                                        {opt}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {turn.mustNotBe?.length > 0 && (
                                <div className="exclude-note">
                                  Excluding lookalikes: {turn.mustNotBe.join(", ")}
                                </div>
                              )}

                              {isLatest && (
                                <div className="wizard-actions">
                                  <button
                                    type="button"
                                    className="btn-wizard-next"
                                    disabled={isRunning || !turn.intentData.item.trim()}
                                    onClick={() =>
                                      runStep2(turn.intentData, {
                                        apiKey: settings.apiKey,
                                        modelId: settings.modelId,
                                        serperKey: settings.serperKey,
                                      })
                                    }
                                  >
                                    <span>Next: Find Stores</span>
                                    <ArrowRight size={15} />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Finding Stores */}
                          {turn.step === "finding_stores" && (
                            <div className="wizard-card" aria-busy="true">
                              <div className="yt-skel yt-skel-line" style={{ width: 190 }} />
                              <div className="store-pick-grid">
                                {[0, 1, 2, 3].map((i) => (
                                  <div key={i} className="yt-skel yt-skel-store-card" />
                                ))}
                              </div>
                              <div className="wizard-actions">
                                <div className="yt-skel yt-skel-btn pill" />
                              </div>
                            </div>
                          )}

                          {/* STEP 2: Tick Stores to Search */}
                          {turn.step === "select_stores" && (
                            <div className="wizard-card">
                              <div className="wizard-head-row">
                                <span className="wizard-step-label">
                                  <span className="step-num">02</span>
                                  <span>Select Stores ({turn.tickedStoreIds.length} selected)</span>
                                </span>
                                <form className="add-url-form" onSubmit={handleAddCustomStoreToTurn}>
                                  <input
                                    type="text"
                                    value={customUrl}
                                    onChange={(e) => setCustomUrl(e.target.value)}
                                    placeholder="Add custom URL..."
                                  />
                                  <button type="submit" className="icon-sq sm" title="Add URL">
                                    <Plus size={14} />
                                  </button>
                                </form>
                              </div>

                              <div className="store-pick-grid">
                                {turn.candidateStores.map((s) => {
                                  const ticked = turn.tickedStoreIds.includes(s.store_id);
                                  return (
                                    <button
                                      key={s.store_id}
                                      type="button"
                                      className={`store-pick-card ${ticked ? "ticked" : ""}`}
                                      onClick={() => handleToggleStoreTick(s.store_id)}
                                    >
                                      <div className="store-pick-top">
                                        <span className="store-pick-name">{s.name}</span>
                                        <span className={`tick-box ${ticked ? "checked" : ""}`}>
                                          {ticked && <Check size={11} strokeWidth={3} />}
                                        </span>
                                      </div>
                                      <span className="store-pick-url">{s.store_id}</span>
                                    </button>
                                  );
                                })}
                              </div>

                              {isLatest && (
                                <div className="wizard-actions">
                                  <button
                                    type="button"
                                    className="btn-wizard-next"
                                    disabled={isRunning || turn.tickedStoreIds.length === 0}
                                    onClick={() => {
                                      const chosen = turn.candidateStores.filter((s) =>
                                        turn.tickedStoreIds.includes(s.store_id)
                                      );
                                      runStep3(turn.intentData, chosen, turn.mustNotBe, {
                                        apiKey: settings.apiKey,
                                        modelId: settings.modelId,
                                        serperKey: settings.serperKey,
                                        append: false,
                                      });
                                    }}
                                  >
                                    <span>
                                      Start Search ({turn.tickedStoreIds.length} stores)
                                    </span>
                                    <ArrowRight size={15} />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {/* STEP 3: Live Parallel Scraping & Results */}
                          {(turn.step === "scraping" || turn.step === "done") && (
                            <>
                              {Object.keys(turn.workers || {}).length > 0 ? (
                                <ParallelColumns
                                  workers={turn.workers}
                                  selectedId={selectedWorkerId || selectedOffer?.store_id}
                                  onSelectWorker={(w) => setSelectedWorkerId(w.store_id)}
                                />
                              ) : (
                                <div className="yt-skel-grid-3" aria-busy="true">
                                  {[0, 1, 2].map((i) => (
                                    <div key={i} className="min-card skeleton-card">
                                      <div className="min-card-pic yt-skel" />
                                      <div className="min-card-top">
                                        <div className="yt-skel yt-skel-line" style={{ width: "48%" }} />
                                        <span className="yt-skel yt-skel-pill" />
                                      </div>
                                      <div className="yt-skel-stack">
                                        <div className="yt-skel yt-skel-line" style={{ width: "92%" }} />
                                        <div className="yt-skel yt-skel-line" style={{ width: "68%" }} />
                                      </div>
                                      <div className="min-card-price-row">
                                        <div className="yt-skel yt-skel-price" />
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {(turn.error || turn.done) && (
                                <div className="bot-status-row">
                                  <div className="bot-status-text">
                                    {turn.error ? (
                                      <span className="err-text">{turn.error}</span>
                                    ) : turn.bestDeal && !turn.bestDeal.error ? (
                                      String(turn.bestDeal.stock || "").toLowerCase().includes("out") ? (
                                        <>
                                          Found at <strong>{turn.bestDeal.store}</strong>{" "}
                                          <span className="stock-pill out">Out of Stock</span>{" "}
                                          <span className="mono-num">
                                            {turn.currency}{" "}
                                            {Number(turn.bestDeal.total_price).toLocaleString("en-US", {
                                              maximumFractionDigits: 2,
                                            })}
                                          </span>
                                        </>
                                      ) : (
                                        <>
                                          Best verified deal at <strong>{turn.bestDeal.store}</strong>{" "}
                                          <span className="mono-num best-inline-price">
                                            {turn.currency}{" "}
                                            {Number(turn.bestDeal.total_price).toLocaleString("en-US", {
                                              maximumFractionDigits: 2,
                                            })}
                                          </span>
                                        </>
                                      )
                                    ) : turn.bestDeal?.error ? (
                                      <span>{turn.bestDeal.error}</span>
                                    ) : null}
                                  </div>
                                </div>
                              )}

                              {/* STEP 4: Search Remaining Unticked Stores in Same Chat */}
                              {isLatest && turn.done && untickedStores.length > 0 && (
                                <div className="remaining-stores-row">
                                  <button
                                    type="button"
                                    className="btn-secondary sm"
                                    disabled={isRunning}
                                    onClick={() =>
                                      runStep3(turn.intentData, untickedStores, turn.mustNotBe, {
                                        apiKey: settings.apiKey,
                                        modelId: settings.modelId,
                                        serperKey: settings.serperKey,
                                        append: true,
                                      })
                                    }
                                  >
                                    <Plus size={14} />
                                    <span>
                                      Search {untickedStores.length} more store
                                      {untickedStores.length > 1 ? "s" : ""} (
                                      {untickedStores.map((s) => s.name).join(", ")})
                                    </span>
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {renderChatInput()}
                </>
              )}
            </section>

            {/* ── RIGHT COLUMN: PRODUCT INSPECTOR (SHOWN AT SEARCH STAGE) ── */}
            {showInspector && (
              <RightInspector
                selected={selectedOffer}
                isRunning={isRunning && currentRun?.step === "scraping"}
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
