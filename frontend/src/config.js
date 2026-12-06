// Shared backend/WebSocket URLs:
// - In Vite dev (`npm run dev`), connect to the local FastAPI server on port 8000.
// - In production (built into `frontend/dist` and served by FastAPI), use the same origin
//   with `wss:` on HTTPS and `ws:` on HTTP.

const isDev = import.meta.env.DEV;

export const BACKEND_URL = isDev ? "http://localhost:8000" : "";

export function getWsUrl() {
  if (isDev) return "ws://localhost:8000/ws";
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}
