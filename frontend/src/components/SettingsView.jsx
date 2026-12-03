import { Eye, EyeOff, Trash2 } from "lucide-react";
import { useState } from "react";

const MODEL_OPTIONS = [
  { value: "", label: "Server Default (.env)" },
  { value: "gemini/gemini-2.0-flash", label: "Google Gemini 2.0 Flash (BYOK)" },
  { value: "gemini/gemini-2.5-flash", label: "Google Gemini 2.5 Flash (BYOK)" },
  { value: "openrouter/openai/gpt-4o-mini", label: "OpenRouter — GPT-4o Mini" },
  { value: "openrouter/openrouter/free", label: "OpenRouter — Free Router" },
];

export default function SettingsView({
  settings,
  onUpdateSettings,
  onClearHistory,
  onClearSaved,
  connected,
}) {
  const [showKey, setShowKey] = useState(false);

  return (
    <div className="full-panel">
      <div className="panel-head">
        <div>
          <h2>Settings</h2>
          <p className="muted">
            Bring your own API key (stored only in your browser) and configure defaults.
          </p>
        </div>
        <span className={`status-chip ${connected ? "online" : "offline"}`}>
          {connected ? "Backend Connected" : "Backend Offline"}
        </span>
      </div>

      <div className="settings-grid">
        <div className="settings-card">
          <h3>AI Model & API Key (BYOK)</h3>

          <label className="field-label">
            Model
            <select
              className="field-input"
              value={settings.modelId}
              onChange={(e) => onUpdateSettings({ modelId: e.target.value })}
            >
              {MODEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field-label">
            API Key (Gemini or OpenRouter)
            <div className="password-row">
              <input
                type={showKey ? "text" : "password"}
                className="field-input"
                value={settings.apiKey}
                onChange={(e) => onUpdateSettings({ apiKey: e.target.value })}
                placeholder="Paste your key (never saved to server)"
              />
              <button
                type="button"
                className="icon-sq"
                onClick={() => setShowKey((v) => !v)}
                title={showKey ? "Hide key" : "Show key"}
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>
        </div>

        <div className="settings-card">
          <h3>Search Defaults</h3>

          <label className="field-label">
            Default Region
            <input
              type="text"
              className="field-input"
              value={settings.region}
              onChange={(e) => onUpdateSettings({ region: e.target.value })}
            />
          </label>

          <label className="field-label">
            Default Currency
            <input
              type="text"
              className="field-input"
              value={settings.currency}
              onChange={(e) => onUpdateSettings({ currency: e.target.value })}
            />
          </label>

          <div className="settings-actions">
            <button type="button" className="btn-secondary" onClick={onClearHistory}>
              <Trash2 size={14} />
              <span>Clear History</span>
            </button>
            <button type="button" className="btn-secondary" onClick={onClearSaved}>
              <Trash2 size={14} />
              <span>Clear Saved Items</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
