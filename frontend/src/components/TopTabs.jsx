import { Clock, Plus, Search } from "lucide-react";

export default function TopTabs({
  activeTab,
  onSelectTab,
  activeTitle,
  historyCount,
  showNewSearch,
  splitMode,
  onNewChat,
}) {
  return (
    <header className={`top-tabs ${splitMode ? "split-mode" : ""}`}>
      <button
        type="button"
        className="top-brand-title"
        onClick={onNewChat}
        title="SmolDealz — New Search"
        aria-label="SmolDealz New Search"
      >
        SmolDealz
      </button>

      <div className="top-tabs-group" role="tablist" aria-label="Workspace views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "chat"}
          className={`tab-btn ${activeTab === "chat" ? "active" : ""}`}
          onClick={() => onSelectTab("chat")}
        >
          <Search size={14} strokeWidth={1.85} className="tab-icon" />
          <span className="tab-label">{activeTitle || "Price Finder"}</span>
        </button>

        {showNewSearch && (
          <button type="button" className="tab-btn" onClick={onNewChat}>
            <Plus size={14} strokeWidth={1.85} />
            <span>New Search</span>
          </button>
        )}

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "history"}
          className={`tab-btn ${activeTab === "history" ? "active" : ""}`}
          onClick={() => onSelectTab("history")}
        >
          <Clock size={14} strokeWidth={1.85} />
          <span>History</span>
          {historyCount > 0 && <span className="tab-count">{historyCount}</span>}
        </button>
      </div>
    </header>
  );
}
