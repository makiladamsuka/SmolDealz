import { Globe, Home, Settings, ShoppingBag } from "lucide-react";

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
          <Home size={17} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "stores" ? "active" : ""}`}
          onClick={() => onNavigate("stores")}
          title="Store Find"
        >
          <Globe size={17} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "saved" ? "active" : ""}`}
          onClick={() => onNavigate("saved")}
          title="Saved Items"
        >
          <ShoppingBag size={17} strokeWidth={1.75} />
          {savedCount > 0 && <span className="dock-badge">{savedCount}</span>}
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "settings" ? "active" : ""}`}
          onClick={() => onNavigate("settings")}
          title="Settings"
        >
          <Settings size={17} strokeWidth={1.75} />
        </button>
      </nav>

      <div
        className="conn-pill"
        title={connected ? "Backend Connected" : "Backend Disconnected"}
      >
        <span className={`conn-dot ${connected ? "online" : "offline"}`} />
      </div>
    </aside>
  );
}
