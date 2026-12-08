"""
SmolDealz — FastAPI WebSocket Server
Run from project root:
    .venv\\Scripts\\python.exe -m uvicorn src.server:app --port 8000
"""

import asyncio
import json
import os
from pathlib import Path
from typing import Any, Callable

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from src.agents.eval_agent import evaluate_offers_fast
from src.agents.intent_agent import parse_intent_step1, set_clarification_mode
from src.agents.model import set_llm_override
from src.run import _serialize, run
from src.schemas import DiscoveredStore, UserIntent
from src.scraper import (
    discover_stores_step2_async,
    discover_stores_with_details_async,
    resolve_single_store_sync,
    run_async,
    scrape_all_stores_async,
    set_reject_terms,
    set_serper_override,
)
from src.state import artifacts, reset_artifacts, set_emitter
from src.stores import get_seed_stores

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


@app.get("/api/stores")
def list_default_stores(region: str = "Sri Lanka"):
    from urllib.parse import urlparse
    stores = get_seed_stores(region)
    return {
        "stores": [
            {
                "store_id": urlparse(s.url).netloc.lower().removeprefix("www.") or s.name.lower(),
                "name": s.name,
                "base_url": s.url,
            }
            for s in stores
        ]
    }


def _format_user_error(exc: Exception) -> tuple[str, str]:
    raw = str(exc)
    low = raw.lower()
    if any(k in low for k in ("429", "rate limit", "quota", "free-models-per-day")):
        return (
            "API quota exceeded (429): Your current LLM provider's free daily limit is reached. "
            "Switch models or add your own API key in Settings.",
            "QUOTA_EXCEEDED",
        )
    if any(k in low for k in ("401", "authentication", "invalid api key", "unauthorized")):
        return (
            "API authentication failed (401): Please check your API key in Settings.",
            "AUTH_ERROR",
        )
    return (f"{type(exc).__name__}: {raw[:240]}", "ERROR")


# Serialize active agent/Playwright jobs so concurrent public visitors
# don't overwrite shared in-memory state or exhaust container RAM.
_JOB_LOCK = asyncio.Semaphore(1)


async def _safe_send(websocket: WebSocket, send_lock: asyncio.Lock, payload: dict[str, Any]) -> bool:
    """Send JSON over WebSocket under a per-connection lock; returns False if socket closed."""
    try:
        async with send_lock:
            await websocket.send_json(payload)
        return True
    except Exception:
        return False


async def _stream_thread_job(
    websocket: WebSocket,
    send_lock: asyncio.Lock,
    loop: asyncio.AbstractEventLoop,
    job_fn: Callable[[Callable[[dict[str, Any]], None]], None],
    run_id: str | None = None,
    use_lock: bool = True,
) -> None:
    """Run a blocking/threaded job and stream its emitted JSON events to the WebSocket."""
    if use_lock and _JOB_LOCK.locked():
        queued_ev: dict[str, Any] = {
            "type": "status",
            "message": "Another search is currently running — your request is queued...",
        }
        if run_id:
            queued_ev["run_id"] = run_id
        await _safe_send(websocket, send_lock, queued_ev)

    async def _execute() -> None:
        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

        def emit(event: dict[str, Any]) -> None:
            if run_id and "run_id" not in event:
                event = {**event, "run_id": run_id}
            loop.call_soon_threadsafe(queue.put_nowait, event)

        def runner() -> None:
            try:
                job_fn(emit)
            except Exception as exc:
                msg, code = _format_user_error(exc)
                emit({"type": "error", "message": msg, "code": code})
            finally:
                # Sentinel telling the sender loop this job is finished
                loop.call_soon_threadsafe(queue.put_nowait, None)

        worker = asyncio.create_task(asyncio.to_thread(runner))

        while True:
            event = await queue.get()
            if event is None:
                break
            if not await _safe_send(websocket, send_lock, event):
                break

        await worker

    if use_lock:
        async with _JOB_LOCK:
            await _execute()
    else:
        await _execute()


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_running_loop()
    send_lock = asyncio.Lock()
    active_tasks: set[asyncio.Task] = set()
    # Per-WebSocket session memory so follow-ups ("whats tronic price") don't re-run Playwright
    session_offers: list[dict[str, Any]] = []

    def spawn_job(job_fn: Callable[[Callable[[dict[str, Any]], None]], None], run_id: str | None, use_lock: bool = True) -> None:
        task = asyncio.create_task(
            _stream_thread_job(websocket, send_lock, loop, job_fn, run_id=run_id, use_lock=use_lock)
        )
        active_tasks.add(task)
        task.add_done_callback(active_tasks.discard)

    async def _heartbeat() -> None:
        """Keep Heroku's 55s idle router timeout from dropping active WebSockets."""
        while True:
            await asyncio.sleep(25)
            if not await _safe_send(websocket, send_lock, {"type": "ping"}):
                break

    heartbeat_task = asyncio.create_task(_heartbeat())

    try:
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            msg_type = msg.get("type")
            query = msg.get("query", "").strip()
            run_id = msg.get("run_id")

            if msg_type == "start":
                if not query:
                    await websocket.send_json({"type": "error", "message": "Query cannot be empty."})
                    continue

                selected_stores = msg.get("selected_stores")
                api_key = msg.get("api_key")
                model_id = msg.get("model_id")
                serper_api_key = msg.get("serper_api_key")
                previous_intent = msg.get("previous_intent")
                current_session_offers = list(session_offers)

                def run_deal_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_clarification_mode(interactive=False)
                    set_serper_override(serper_api_key)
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
                        set_serper_override(None)
                        set_clarification_mode(interactive=True)

                spawn_job(run_deal_job, run_id=run_id, use_lock=True)

            elif msg_type == "step1_intent":
                if not query:
                    await websocket.send_json({"type": "error", "message": "Query cannot be empty."})
                    continue

                api_key = msg.get("api_key")
                model_id = msg.get("model_id")
                serper_api_key = msg.get("serper_api_key")
                previous_intent = msg.get("previous_intent")
                current_session_offers = list(session_offers)

                def run_step1_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_llm_override(api_key=api_key, model_id=model_id)
                    set_serper_override(serper_api_key)
                    try:
                        res = parse_intent_step1(
                            query,
                            previous_intent=previous_intent,
                            session_offers=current_session_offers,
                        )
                        if res.get("action") == "SEARCH_STORE" and res.get("target_store"):
                            region = (res.get("intent") or {}).get("region") or "Sri Lanka"
                            resolved = resolve_single_store_sync(res["target_store"], region=region)
                            if resolved:
                                res["resolved_store"] = resolved
                            else:
                                res = {
                                    "action": "CHAT",
                                    "reply": f"I couldn't find the website for '{res['target_store']}'. Paste its URL (e.g. https://example.lk) and I'll search it right away.",
                                }
                        emit({"type": "step1_result", **res})
                    finally:
                        set_serper_override(None)
                        set_llm_override(None, None)

                spawn_job(run_step1_job, run_id=run_id, use_lock=False)

            elif msg_type == "step2_stores":
                intent_dict = msg.get("intent") or {}
                item_name = (intent_dict.get("item") or query or "").strip()
                region = (intent_dict.get("region") or "Sri Lanka").strip()
                category = (intent_dict.get("category") or "electronics").strip()
                exclude_stores = msg.get("exclude_stores") or []
                api_key = msg.get("api_key")
                model_id = msg.get("model_id")
                serper_api_key = msg.get("serper_api_key")

                def run_step2_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_llm_override(api_key=api_key, model_id=model_id)
                    set_serper_override(serper_api_key)
                    try:
                        stores = run_async(
                            discover_stores_step2_async(
                                item=item_name,
                                region=region,
                                category=category,
                                max_stores=6,
                                exclude_domains=exclude_stores,
                            )
                        )
                        emit({"type": "step2_result", "stores": stores})
                    finally:
                        set_serper_override(None)
                        set_llm_override(None, None)

                spawn_job(run_step2_job, run_id=run_id, use_lock=False)

            elif msg_type == "step3_scrape":
                intent_dict = msg.get("intent") or {}
                selected_stores = msg.get("selected_stores") or []
                must_not_be = msg.get("must_not_be") or []
                append_mode = bool(msg.get("append", False))
                api_key = msg.get("api_key")
                model_id = msg.get("model_id")
                serper_api_key = msg.get("serper_api_key")

                def run_step3_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_emitter(emit)
                    set_llm_override(api_key=api_key, model_id=model_id)
                    set_serper_override(serper_api_key)
                    set_reject_terms(must_not_be)
                    try:
                        if not append_mode:
                            reset_artifacts()
                        intent_obj = UserIntent(**intent_dict)
                        artifacts["intent"] = intent_obj
                        artifacts["stores"] = [
                            DiscoveredStore(
                                name=s.get("name") or s.get("store_id") or "Store",
                                url=s.get("base_url") or s.get("url") or "",
                                reason=s.get("reason") or "Selected by user",
                                search_url_template=s.get("search_url_template"),
                            )
                            for s in selected_stores
                            if (s.get("base_url") or s.get("url"))
                        ]
                        run_async(
                            scrape_all_stores_async(
                                item=intent_obj.item,
                                region=intent_obj.region,
                            )
                        )
                        offers = artifacts.get("offers", [])
                        if not offers:
                            deal = {"error": f"No offers found for '{intent_obj.item}' in '{intent_obj.region}'."}
                            artifacts["best_deal"] = deal
                        else:
                            deal = evaluate_offers_fast()

                        serialized_offers = _serialize(offers)
                        if serialized_offers:
                            session_offers.clear()
                            session_offers.extend(serialized_offers)

                        emit({
                            "type": "complete",
                            "best_deal": _serialize(deal),
                            "offers": serialized_offers,
                            "currency": intent_obj.currency,
                            "quantity": intent_obj.quantity,
                        })
                    finally:
                        set_reject_terms(None)
                        set_serper_override(None)
                        set_llm_override(None, None)
                        set_emitter(None)

                spawn_job(run_step3_job, run_id=run_id, use_lock=True)

            elif msg_type == "discover_stores":
                if not query:
                    await websocket.send_json({"type": "error", "message": "Store query cannot be empty."})
                    continue

                region = (msg.get("region") or "Sri Lanka").strip()
                api_key = msg.get("api_key")
                model_id = msg.get("model_id")
                serper_api_key = msg.get("serper_api_key")

                def run_discovery_job(emit: Callable[[dict[str, Any]], None]) -> None:
                    set_emitter(emit)
                    set_llm_override(api_key=api_key, model_id=model_id)
                    set_serper_override(serper_api_key)
                    try:
                        run_async(discover_stores_with_details_async(query=query, region=region))
                    finally:
                        set_serper_override(None)
                        set_llm_override(None, None)
                        set_emitter(None)

                spawn_job(run_discovery_job, run_id=run_id, use_lock=True)

    except WebSocketDisconnect:
        pass
    finally:
        heartbeat_task.cancel()


# Serve the compiled React frontend (`frontend/dist`) at "/" LAST so API/WS/screenshot routes match first.
_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=_FRONTEND_DIST, html=True), name="frontend")
