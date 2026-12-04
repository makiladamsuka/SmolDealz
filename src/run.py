"""
SmolDealz — Pipeline Entrypoint
Run from project root:  uv run -m src.run  (or python -m src.run)
"""
import contextlib
import io
import re
import sys
from typing import Any, Callable, Optional

from dotenv import load_dotenv
load_dotenv()

from src.state import artifacts, reset_artifacts, set_emitter
from src.schemas import BestDeal, DiscoveredStore, UserIntent
from src.agents.model import set_llm_override
from src.agents.intent_agent import parse_intent_fast
from src.agents.eval_agent import evaluate_offers_fast
from src.scraper import inspect_single_url_async, run_async, scrape_all_stores_async

EmitFn = Callable[[dict[str, Any]], None]
_ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


class _StreamTee(io.TextIOBase):
    """Mirrors stdout to the terminal while forwarding complete lines to `emit`."""

    def __init__(self, original: io.TextIOBase, emit: EmitFn):
        self._original = original
        self._emit = emit
        self._buffer = ""
        self._emitting = False

    def write(self, text: str) -> int:
        self._original.write(text)
        if self._emitting:
            return len(text)
        self._buffer += text
        while "\n" in self._buffer:
            line, self._buffer = self._buffer.split("\n", 1)
            clean = _ANSI_RE.sub("", line).rstrip()
            if clean:
                self._emitting = True
                try:
                    self._emit({"type": "log", "text": clean})
                finally:
                    self._emitting = False
        return len(text)

    def flush(self) -> None:
        self._original.flush()
        if not self._emitting and self._buffer.strip():
            clean = _ANSI_RE.sub("", self._buffer).rstrip()
            if clean:
                self._emitting = True
                try:
                    self._emit({"type": "log", "text": clean})
                finally:
                    self._emitting = False
            self._buffer = ""


def _serialize(obj: Any) -> Any:
    """Convert Pydantic models (or lists of them) into JSON-safe dicts."""
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if isinstance(obj, list):
        return [_serialize(item) for item in obj]
    return obj


def _emit(emit: Optional[EmitFn], event: dict[str, Any]) -> None:
    if emit is not None:
        emit(event)


def run(
    user_input: str,
    emit: Optional[EmitFn] = None,
    selected_stores: Optional[list[dict[str, Any]]] = None,
    api_key: Optional[str] = None,
    model_id: Optional[str] = None,
    previous_intent: Optional[dict[str, Any]] = None,
    session_offers: Optional[list[dict[str, Any]]] = None,
):
    reset_artifacts()
    set_emitter(emit)
    set_llm_override(api_key=api_key, model_id=model_id)

    if selected_stores:
        artifacts["stores"] = [
            DiscoveredStore(
                name=s.get("name") or s.get("store_id") or "Store",
                url=s.get("base_url") or s.get("url") or "",
                reason="Selected by user",
            )
            for s in selected_stores
            if (s.get("base_url") or s.get("url"))
        ]

    tee = _StreamTee(sys.stdout, emit) if emit is not None else None
    cm = contextlib.redirect_stdout(tee) if tee is not None else contextlib.nullcontext()

    try:
        with cm:
            return _run_pipeline(
                user_input,
                emit,
                previous_intent=previous_intent,
                session_offers=session_offers,
            )
    finally:
        set_llm_override(None, None)
        set_emitter(None)


def _run_pipeline(
    user_input: str,
    emit: Optional[EmitFn],
    previous_intent: Optional[dict[str, Any]] = None,
    session_offers: Optional[list[dict[str, Any]]] = None,
):
    print("\n" + "=" * 55)
    print("🤖  SmolDealz Pipeline")
    print("=" * 55)

    # ── 1. Parse intent ───────────────────────────────────────
    _emit(emit, {
        "type": "stage",
        "step": 1,
        "id": "intent",
        "status": "running",
        "detail": f"Understanding request: '{user_input}'",
    })
    print(f"\n[1/3] IntentFinder ← '{user_input}'")
    intent, chat_reply = parse_intent_fast(
        user_input,
        previous_intent=previous_intent,
        session_offers=session_offers,
    )

    if intent is None:
        print(f"      💬 chat_reply = {chat_reply}")
        _emit(emit, {
            "type": "stage",
            "step": 1,
            "id": "intent",
            "status": "done",
            "detail": chat_reply,
        })
        _emit(emit, {
            "type": "complete",
            "best_deal": None,
            "offers": [],
            "reply": chat_reply,
            "currency": "LKR",
            "quantity": 1,
        })
        return artifacts

    print(f"      ✅ intent = {intent}")

    item = intent.item
    region = intent.region
    qty = intent.quantity
    max_budget = intent.max_budget
    currency = intent.currency

    _emit(emit, {
        "type": "stage",
        "step": 1,
        "id": "intent",
        "status": "done",
        "detail": f"Parsed: {qty}x {item} in {region}",
        "data": {
            "item": item,
            "quantity": qty,
            "region": region,
            "max_budget": max_budget,
            "currency": currency,
        },
    })

    # ── 2. Find items ─────────────────────────────────────────
    _emit(emit, {
        "type": "stage",
        "step": 2,
        "id": "search",
        "status": "running",
        "detail": f"Discovering stores & searching for '{item}' in {region}...",
    })
    print(f"\n[2/3] ParallelScraper ← item='{item}', region='{region}'")
    run_async(scrape_all_stores_async(item=item, region=region))

    store_names = [s.name for s in artifacts.get("stores", [])]
    offers_list = artifacts.get("offers", [])
    print(f"      ✅ stores = {store_names}")
    print(f"      ✅ offers count = {len(offers_list)}")

    _emit(emit, {
        "type": "stage",
        "step": 2,
        "id": "search",
        "status": "done",
        "detail": f"Checked {len(store_names)} stores, found {len(offers_list)} offers",
        "data": {
            "stores": store_names,
            "offers_count": len(offers_list),
        },
    })

    # ── 3. Evaluate ───────────────────────────────────────────
    offers = artifacts.get("offers", [])
    if not offers:
        artifacts["best_deal"] = {"error": f"No offers found for '{item}' in '{region}'."}
        _emit(emit, {
            "type": "stage",
            "step": 3,
            "id": "evaluate",
            "status": "done",
            "detail": f"No offers found for '{item}' in '{region}'.",
        })
    else:
        budget_note = f" within a max total budget of {max_budget} {currency}" if max_budget is not None else ""
        _emit(emit, {
            "type": "stage",
            "step": 3,
            "id": "evaluate",
            "status": "running",
            "detail": f"Comparing {len(offers)} offers (need qty={qty}{budget_note})...",
        })
        print(f"\n[3/3] Evaluation ← {len(offers)} offers, need qty={qty}{budget_note}")
        evaluate_offers_fast()
        best = artifacts.get("best_deal")
        if isinstance(best, BestDeal) and not best.screenshot_path and best.url:
            proof = run_async(inspect_single_url_async(product_url=best.url, store_name=best.store))
            if isinstance(proof, dict) and proof.get("screenshot_path"):
                best.screenshot_path = proof["screenshot_path"]
        _emit(emit, {
            "type": "stage",
            "step": 3,
            "id": "evaluate",
            "status": "done",
            "detail": "Evaluation complete",
        })
    print(f"      ✅ best_deal = {artifacts['best_deal']}")

    # ── Result ────────────────────────────────────────────────
    print("\n" + "=" * 55)
    print("🎯  RESULT")
    print("=" * 55)
    deal = artifacts["best_deal"]
    if isinstance(deal, BestDeal):
        print(f"🏆  Best deal for {qty}x {deal.matched_item}:")
        print(f"    Store : {deal.store}")
        print(f"    Price : {currency} {deal.unit_price} each")
        print(f"    Total : {currency} {deal.total_price}")
        print(f"    Stock : {deal.stock}")
        print(f"    Link  : {deal.url}")
        if deal.reasoning:
            print(f"    Why   : {deal.reasoning}")
    elif isinstance(deal, dict) and "error" in deal:
        print(f"❌  {deal['error']}")
    elif isinstance(deal, dict) and deal:
        print(f"🏆  Best deal for {qty}x {item}:")
        print(f"    Store : {deal.get('store')}")
        print(f"    Price : {currency} {deal.get('unit_price')} each")
        print(f"    Total : {currency} {deal.get('total_price')}")
        print(f"    Stock : {deal.get('stock')}")
        print(f"    Link  : {deal.get('url')}")
    else:
        print("❌  No deal selected.")

    _emit(emit, {
        "type": "complete",
        "best_deal": _serialize(deal),
        "offers": _serialize(offers),
        "currency": currency,
        "quantity": qty,
    })

    return artifacts


if __name__ == "__main__":
    stream_mode = "--stream" in sys.argv
    user_input = input("What are you looking for? ").strip()
    if not user_input:
        user_input = "I need 3 mg90 servo motors in Sri Lanka under Rs. 3500"

    if stream_mode:
        run(user_input, emit=lambda ev: print(f"📡 EVENT -> {ev['type']}: {ev}"))
    else:
        run(user_input)
