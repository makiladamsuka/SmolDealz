import { Eye, EyeOff, Globe, KeyRound, Trash2 } from "lucide-react";
import { useState } from "react";

const MODEL_OPTIONS = [
  { value: "", label: "Server Default (.env)" },
  { value: "groq/qwen/qwen3.8-27b", label: "Groq — Qwen 3.8 27B (Ultra Fast)" },
  { value: "groq/openai/gpt-oss-120b", label: "Groq — GPT-OSS 120B" },
  { value: "groq/openai/gpt-oss-20b", label: "Groq — GPT-OSS 20B" },
  { value: "openrouter/nvidia/nemotron-3.5-lightning:free", label: "OpenRouter — Nemotron 3.5 Lightning (Free)" },
  { value: "openrouter/openai/gpt-4o-mini", label: "OpenRouter — GPT-4o Mini" },
];

export default function SettingsView({
  settings,
  onUpdateSettings,
  onClearHistory,
  onClearSaved,
  connected,
}) {
  const [showKey, setShowKey] = useState(false);
  const [showSerperKey, setShowSerperKey] = useState(false);

  return (
    <div className="full-panel">
      <div className="panel-head">
        <div>
          <h2>Settings</h2>
          <p className="muted">
            Configure your own model key (kept strictly in local browser storage) and search defaults.
          </p>
        </div>
        <span className={`status-chip ${connected ? "online" : "offline"}`}>
          <span className={`conn-dot inline ${connected ? "online" : "offline"}`} />
          <span>{connected ? "Backend Online" : "Backend Offline"}</span>
        </span>
      </div>

      <div className="settings-grid">
        <div className="settings-card">
          <div className="settings-card-head">
            <KeyRound size={16} strokeWidth={1.75} />
            <h3>Model &amp; API Key</h3>
          </div>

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
            API Key (Groq, OpenRouter, or Gemini)
            <div className="password-row">
              <input
                type={showKey ? "text" : "password"}
                className="field-input mono-input"
                value={settings.apiKey}
                onChange={(e) => onUpdateSettings({ apiKey: e.target.value })}
                placeholder="Paste key (never persisted to server)"
              />
              <button
                type="button"
                className="icon-sq"
                onClick={() => setShowKey((v) => !v)}
                title={showKey ? "Hide key" : "Show key"}
                aria-label={showKey ? "Hide API key" : "Show API key"}
              >
                {showKey ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}
              </button>
            </div>
          </label>

          <label className="field-label">
            Serper API Key (Optional — Google Fast Search)
            <div className="password-row">
              <input
                type={showSerperKey ? "text" : "password"}
                className="field-input mono-input"
                value={settings.serperKey || ""}
                onChange={(e) => onUpdateSettings({ serperKey: e.target.value })}
                placeholder="Optional serper.dev key (never saved to server)"
              />
              <button
                type="button"
                className="icon-sq"
                onClick={() => setShowSerperKey((v) => !v)}
                title={showSerperKey ? "Hide Serper key" : "Show Serper key"}
                aria-label={showSerperKey ? "Hide Serper API key" : "Show Serper API key"}
              >
                {showSerperKey ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}
              </button>
            </div>
          </label>
        </div>

        <div className="settings-card">
          <div className="settings-card-head">
            <Globe size={16} strokeWidth={1.75} />
            <h3>Search Defaults</h3>
          </div>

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
              className="field-input mono-input"
              value={settings.currency}
              onChange={(e) => onUpdateSettings({ currency: e.target.value })}
            />
          </label>

          <div className="settings-actions">
            <button type="button" className="btn-secondary" onClick={onClearHistory}>
              <Trash2 size={14} strokeWidth={1.75} />
              <span>Clear History</span>
            </button>
            <button type="button" className="btn-secondary" onClick={onClearSaved}>
              <Trash2 size={14} strokeWidth={1.75} />
              <span>Clear Saved</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
