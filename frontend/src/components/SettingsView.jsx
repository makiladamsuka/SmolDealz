import { Check, Globe, KeyRound, Lock, Trash2 } from "lucide-react";
import { useState } from "react";

const MODEL_OPTIONS = [
  { value: "", label: "Server Default (.env)" },
  { value: "groq/qwen/qwen3.8-27b", label: "Groq — Qwen 3.8 27B (Ultra Fast)" },
  { value: "groq/openai/gpt-oss-120b", label: "Groq — GPT-OSS 120B" },
  { value: "groq/openai/gpt-oss-20b", label: "Groq — GPT-OSS 20B" },
  { value: "openrouter/nvidia/nemotron-3.5-lightning:free", label: "OpenRouter — Nemotron 3.5 Lightning (Free)" },
  { value: "openrouter/openai/gpt-4o-mini", label: "OpenRouter — GPT-4o Mini" },
];

function maskKey(key) {
  const clean = (key || "").trim();
  if (clean.length <= 6) return "••••••••";
  return `••••••••••••${clean.slice(-4)}`;
}

export default function SettingsView({
  settings,
  onUpdateSettings,
  onClearHistory,
  onClearSaved,
  connected,
}) {
  const [apiDraft, setApiDraft] = useState("");
  const [serperDraft, setSerperDraft] = useState("");

  const hasApiKey = Boolean(settings.apiKey?.trim());
  const hasSerperKey = Boolean(settings.serperKey?.trim());

  const handleSaveApiKey = (e) => {
    e.preventDefault();
    const val = apiDraft.trim();
    if (!val) return;
    onUpdateSettings({ apiKey: val });
    setApiDraft("");
  };

  const handleSaveSerperKey = (e) => {
    e.preventDefault();
    const val = serperDraft.trim();
    if (!val) return;
    onUpdateSettings({ serperKey: val });
    setSerperDraft("");
  };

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

          <div className="field-label">
            <span>API Key (Groq, OpenRouter, or Gemini)</span>
            {hasApiKey ? (
              <div className="saved-key-row">
                <div className="saved-key-pill" title="Key is locked and hidden">
                  <Lock size={14} strokeWidth={2} />
                  <span className="mono-num">{maskKey(settings.apiKey)}</span>
                  <span className="saved-key-badge">
                    <Check size={11} strokeWidth={2.5} />
                    Saved
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-secondary sm"
                  onClick={() => onUpdateSettings({ apiKey: "" })}
                >
                  <Trash2 size={13} strokeWidth={1.75} />
                  <span>Remove</span>
                </button>
              </div>
            ) : (
              <form className="password-row" onSubmit={handleSaveApiKey}>
                <input
                  type="password"
                  className="field-input mono-input"
                  value={apiDraft}
                  onChange={(e) => setApiDraft(e.target.value)}
                  placeholder="Paste key (never persisted to server)"
                  autoComplete="off"
                />
                <button
                  type="submit"
                  className="btn-save-key"
                  disabled={!apiDraft.trim()}
                >
                  Save
                </button>
              </form>
            )}
          </div>

          <div className="field-label">
            <span>Serper API Key (Optional — Google Fast Search)</span>
            {hasSerperKey ? (
              <div className="saved-key-row">
                <div className="saved-key-pill" title="Key is locked and hidden">
                  <Lock size={14} strokeWidth={2} />
                  <span className="mono-num">{maskKey(settings.serperKey)}</span>
                  <span className="saved-key-badge">
                    <Check size={11} strokeWidth={2.5} />
                    Saved
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-secondary sm"
                  onClick={() => onUpdateSettings({ serperKey: "" })}
                >
                  <Trash2 size={13} strokeWidth={1.75} />
                  <span>Remove</span>
                </button>
              </div>
            ) : (
              <form className="password-row" onSubmit={handleSaveSerperKey}>
                <input
                  type="password"
                  className="field-input mono-input"
                  value={serperDraft}
                  onChange={(e) => setSerperDraft(e.target.value)}
                  placeholder="Optional serper.dev key (never saved to server)"
                  autoComplete="off"
                />
                <button
                  type="submit"
                  className="btn-save-key"
                  disabled={!serperDraft.trim()}
                >
                  Save
                </button>
              </form>
            )}
          </div>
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
