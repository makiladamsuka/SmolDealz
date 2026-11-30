import { Bell, Home, Search, Settings, ShoppingBag } from "lucide-react";

export default function Sidebar({ activePage, onNavigate, savedCount, connected }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-logo" title="SmolDealz">
        S
      </div>

      <nav className="sidebar-dock" aria-label="Primary">
        <button
          type="button"
          className={`dock-btn ${activePage === "home" ? "active" : ""}`}
          onClick={() => onNavigate("home")}
          title="Deal Finder"
        >
          <Home size={16} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "saved" ? "active" : ""}`}
          onClick={() => onNavigate("saved")}
          title="Saved Items / Cart"
        >
          <ShoppingBag size={16} strokeWidth={1.75} />
          {savedCount > 0 && <span className="dock-badge">{savedCount}</span>}
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "history" ? "active" : ""}`}
          onClick={() => onNavigate("history")}
          title="Search History"
        >
          <Search size={16} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "settings" ? "active" : ""}`}
          onClick={() => onNavigate("settings")}
          title="Preferences"
        >
          <Settings size={16} strokeWidth={1.75} />
        </button>
      </nav>

      <div className="sidebar-dock">
        <div
          className="dock-btn static"
          title={connected ? "WebSocket Connected" : "WebSocket Disconnected"}
        >
          <Bell size={15} strokeWidth={1.75} />
          <span className={`conn-dot ${connected ? "online" : "offline"}`} />
        </div>
        <div className="sidebar-avatar" title="Makil">
          M
        </div>
      </div>
    </aside>
  );
}
