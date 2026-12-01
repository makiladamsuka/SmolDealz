"""
SmolDealz — FastAPI WebSocket Server
Run from project root:
    .venv\\Scripts\\python.exe -m uvicorn src.server:app --port 8000
"""

import asyncio
import json
import os
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from src.agents.intent_agent import set_clarification_mode
from src.run import run

app = FastAPI(title="SmolDealz API")

# Serve Playwright proof screenshots over HTTP at /screenshots/<filename>.png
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


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_running_loop()

    try:
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)

            if msg.get("type") != "start":
                continue

            query = msg.get("query", "").strip()
            if not query:
                await websocket.send_json({"type": "error", "message": "Query cannot be empty."})
                continue

            selected_stores = msg.get("selected_stores")
            api_key = msg.get("api_key")
            model_id = msg.get("model_id")

            # Per-run queue bridging the sync pipeline thread -> async WebSocket
            queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

            def emit(event: dict[str, Any]) -> None:
                loop.call_soon_threadsafe(queue.put_nowait, event)

            def run_pipeline_sync() -> None:
                set_clarification_mode(interactive=False)
                try:
                    run(
                        query,
                        emit=emit,
                        selected_stores=selected_stores,
                        api_key=api_key,
                        model_id=model_id,
                    )
                except Exception as exc:
                    emit({"type": "error", "message": str(exc)})
                finally:
                    set_clarification_mode(interactive=True)
                    # Sentinel telling the sender loop this run is finished
                    loop.call_soon_threadsafe(queue.put_nowait, None)

            # Start blocking smolagents pipeline in a worker thread
            worker = asyncio.create_task(asyncio.to_thread(run_pipeline_sync))

            # Stream queued events to React as they arrive
            while True:
                event = await queue.get()
                if event is None:
                    break
                await websocket.send_json(event)

            await worker

    except WebSocketDisconnect:
        pass
