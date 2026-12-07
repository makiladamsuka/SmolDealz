import { Bookmark, Moon, Search, SlidersHorizontal, Sun } from "lucide-react";
import BrandMark from "./BrandMark";

export default function Sidebar({ activePage, onNavigate, onNewChat, savedCount, theme, onToggleTheme }) {
  const isDark = theme === "dark";

  return (
    <aside className="sidebar" aria-label="Sidebar">
      <button
        type="button"
        className="sidebar-logo"
        onClick={onNewChat || (() => onNavigate("home"))}
        title="SmolDealz — New Search"
        aria-label="SmolDealz New Search"
      >
        <BrandMark size={24} />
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

      <button
        type="button"
        className="theme-toggle-btn"
        onClick={(e) => onToggleTheme(e)}
        title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
        aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
      >
        {isDark ? <Sun size={17} strokeWidth={1.85} /> : <Moon size={17} strokeWidth={1.85} />}
      </button>
    </aside>
  );
}
