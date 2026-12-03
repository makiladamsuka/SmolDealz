import { Globe, History, Plus, Sparkles } from "lucide-react";

export default function TopTabs({
  activeTab,
  onSelectTab,
  activeTitle,
  historyCount,
  onNewChat,
}) {
  return (
    <div className="top-tabs">
      <button
        type="button"
        className={`tab-btn ${activeTab === "chat" ? "active" : ""}`}
        onClick={() => onSelectTab("chat")}
      >
        <Sparkles size={14} strokeWidth={2} className="tab-spark" />
        <span className="tab-label">{activeTitle || "Deal Finder"}</span>
      </button>

      <button
        type="button"
        className={`tab-btn ${activeTab === "stores" ? "active" : ""}`}
        onClick={() => onSelectTab("stores")}
      >
        <Globe size={14} strokeWidth={1.75} />
        <span>Store Find</span>
      </button>

      <button type="button" className="tab-btn" onClick={onNewChat}>
        <Plus size={14} strokeWidth={1.75} />
        <span>New Chat</span>
      </button>

      <button
        type="button"
        className={`tab-btn ${activeTab === "history" ? "active" : ""}`}
        onClick={() => onSelectTab("history")}
      >
        <History size={14} strokeWidth={1.75} />
        <span>History{historyCount > 0 ? ` (${historyCount})` : ""}</span>
      </button>
    </div>
  );
}
