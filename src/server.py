"""
SmolDealz — FastAPI WebSocket Server
Run from project root:
    .venv\\Scripts\\python.exe -m uvicorn src.server:app --port 8000
"""

import asyncio
import json
import os
from typing import Any, Callable

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from src.agents.intent_agent import set_clarification_mode
from src.agents.model import set_llm_override
from src.run import run
from src.scraper import discover_stores_with_details_async, run_async
from src.state import set_emitter

app = FastAPI(title="SmolDealz API")

# Serve Playwright proof & store screenshots over HTTP at /screenshots/<filename>.png
os.makedirs("data/screenshots", exist_ok=True)
app.mount("/screenshots", StaticFiles(directory="data/screenshots"), name="screenshots")

# Allow React dev server (localhost:5173) to connect
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok"}


async def _stream_thread_job(
    websocket: WebSocket,
    loop: asyncio.AbstractEventLoop,
    job_fn: Callable[[Callable[[dict[str, Any]], None]], None],
) -> None:
    """Run a blocking/threaded job and stream its emitted JSON events to the WebSocket."""
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

    def emit(event: dict[str, Any]) -> None:
        loop.call_soon_threadsafe(queue.put_nowait, event)

    def runner() -> None:
        try:
            job_fn(emit)
        except Exception as exc:
            emit({"type": "error", "message": str(exc)})
        finally:
            # Sentinel telling the sender loop this job is finished
            loop.call_soon_threadsafe(queue.put_nowait, None)

    worker = asyncio.create_task(asyncio.to_thread(runner))

    while True:
        event = await queue.get()
        if event is None:
            break
        await websocket.send_json(event)

    await worker


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_running_loop()
    # Per-WebSocket session memory so follow-ups ("whats tronic price") don't re-run Playwright
    session_offers: list[dict[str, Any]] = []

    try:
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            msg_type = msg.get("type")
            query = msg.get("query", "").strip()

            if msg_type == "start":
                if not query:
                    await websocket.send_json({"type": "error", "message": "Query cannot be empty."})
                    continue

                selected_stores = msg.get("selected_stores")
                api_key = msg.get("api_key")
                model_id = msg.get("model_id")
                previous_intent = msg.get("previous_intent")
                current_session_offers = list(session_offers)

                def run_deal_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_clarification_mode(interactive=False)
                    def capture_and_emit(event: dict[str, Any]) -> None:
                        if event.get("type") == "complete" and event.get("offers"):
                            session_offers.clear()
                            session_offers.extend(event["offers"])
                        emit(event)

                    try:
                        run(
                            query,
                            emit=capture_and_emit,
                            selected_stores=selected_stores,
                            api_key=api_key,
                            model_id=model_id,
                            previous_intent=previous_intent,
                            session_offers=current_session_offers,
                        )
                    finally:
                        set_clarification_mode(interactive=True)

                await _stream_thread_job(websocket, loop, run_deal_job)

            elif msg_type == "discover_stores":
                if not query:
                    await websocket.send_json({"type": "error", "message": "Store query cannot be empty."})
                    continue

                region = (msg.get("region") or "Sri Lanka").strip()
                api_key = msg.get("api_key")
                model_id = msg.get("model_id")

                def run_discovery_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_emitter(emit)
                    set_llm_override(api_key=api_key, model_id=model_id)
                    try:
                        run_async(discover_stores_with_details_async(query=query, region=region))
                    finally:
                        set_llm_override(None, None)
                        set_emitter(None)

                await _stream_thread_job(websocket, loop, run_discovery_job)

    except WebSocketDisconnect:
        pass
