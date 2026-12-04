import { Bookmark, Search, SlidersHorizontal } from "lucide-react";
import BrandMark from "./BrandMark";

export default function Sidebar({ activePage, onNavigate, savedCount, connected }) {
  return (
    <aside className="sidebar" aria-label="Sidebar">
      <button
        type="button"
        className="sidebar-logo"
        onClick={() => onNavigate("home")}
        title="SmolDealz"
        aria-label="SmolDealz Home"
      >
        <BrandMark size={18} />
      </button>

      <nav className="sidebar-dock" aria-label="Primary navigation">
        <button
          type="button"
          className={`dock-btn ${activePage === "home" ? "active" : ""}`}
          onClick={() => onNavigate("home")}
          title="Price Finder"
          aria-label="Price Finder"
          aria-current={activePage === "home" ? "page" : undefined}
        >
          <Search size={17} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "saved" ? "active" : ""}`}
          onClick={() => onNavigate("saved")}
          title="Saved Deals"
          aria-label={`Saved Deals${savedCount > 0 ? ` (${savedCount})` : ""}`}
          aria-current={activePage === "saved" ? "page" : undefined}
        >
          <Bookmark size={17} strokeWidth={1.75} />
          {savedCount > 0 && <span className="dock-badge">{savedCount}</span>}
        </button>

        <button
          type="button"
          className={`dock-btn ${activePage === "settings" ? "active" : ""}`}
          onClick={() => onNavigate("settings")}
          title="Settings"
          aria-label="Settings"
          aria-current={activePage === "settings" ? "page" : undefined}
        >
          <SlidersHorizontal size={17} strokeWidth={1.75} />
        </button>
      </nav>

      <div
        className="conn-pill"
        title={connected ? "Live Scraper Online" : "Backend Offline"}
        aria-label={connected ? "Live Scraper Online" : "Backend Offline"}
      >
        <span className={`conn-dot ${connected ? "online" : "offline"}`} />
      </div>
    </aside>
  );
}
