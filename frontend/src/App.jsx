import { useState } from "react";
import { useAgentSocket } from "./hooks/useAgentSocket";
import StageTracker from "./components/StageTracker";
import ParallelColumns from "./components/ParallelColumns";
import TerminalLogs from "./components/TerminalLogs";
import DealResult from "./components/DealResult";
import "./App.css";

export default function App() {
  const { connected, isRunning, messages, sendQuery } = useAgentSocket();
  const [input, setInput] = useState("");

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!input.trim() || isRunning) return;
    sendQuery(input);
    setInput("");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>SmolDealz</h1>
          <p className="subtitle">Live AI Deal Finder</p>
        </div>
        <span className={`status-pill ${connected ? "online" : "offline"}`}>
          {connected ? "Connected" : "Disconnected"}
        </span>
      </header>

      <main className="chat-feed">
        {messages.length === 0 ? (
          <div className="welcome">
            <h2>What are you looking to buy?</h2>
            <p>
              Try: <code>I need 3 mg90 servo motors in Sri Lanka under Rs. 3500</code>
            </p>
          </div>
        ) : (
          messages.map((msg, idx) =>
            msg.role === "user" ? (
              <div key={idx} className="user-bubble">
                {msg.text}
              </div>
            ) : (
              <div key={idx} className="agent-card">
                <StageTracker stages={msg.stages} />
                <ParallelColumns workers={msg.workers} />
                <TerminalLogs logs={msg.logs} />
                {msg.error && <div className="deal-error">{msg.error}</div>}
                <DealResult
                  bestDeal={msg.bestDeal}
                  currency={msg.currency}
                  quantity={msg.quantity}
                />
              </div>
            )
          )
        )}
      </main>

      <form className="chat-bar" onSubmit={handleSubmit}>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            isRunning
              ? "Agent is working..."
              : "Ask SmolDealz to find a product (e.g. ESP32 in Sri Lanka)..."
          }
          disabled={!connected || isRunning}
        />
        <button type="submit" disabled={!connected || isRunning || !input.trim()}>
          {isRunning ? "Running..." : "Submit"}
        </button>
      </form>
    </div>
  );
}
