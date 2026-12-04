"""
SmolDealz — Simple Input Guardrail Example (No API Key Needed)

Run from project root:
    .venv\\Scripts\\python.exe test/learn_guardrails.py

What this teaches:
1. Defining a GuardrailResult ("tripwire") using Pydantic.
2. Separating the Gatekeeper (Guardrail) from the Expensive Worker (Playwright).
3. Blocking CHAT / AMBIGUOUS / UNSAFE inputs BEFORE Stage 2 ever runs.
"""

from typing import Literal, Optional
from pydantic import BaseModel


# ── 1. Guardrail Output Contract ──────────────────────────────
class SimpleIntent(BaseModel):
    item: str
    quantity: int = 1


class GuardrailResult(BaseModel):
    allowed: bool  # False = Tripwire triggered (STOP here!)
    category: Literal["SHOPPING", "CHAT", "AMBIGUOUS", "UNSAFE"]
    message: Optional[str] = None
    intent: Optional[SimpleIntent] = None


# ── 2. The Input Guardrail (Gatekeeper) ───────────────────────
def input_guardrail(user_text: str) -> GuardrailResult:
    text = user_text.strip()
    lower = text.lower().rstrip("!.?")

    # Gate 1: Fast deterministic checks (0 LLM tokens)
    if not text:
        return GuardrailResult(
            allowed=False,
            category="AMBIGUOUS",
            message="Please type what product you're looking for.",
        )

    if lower in {"hi", "hello", "hey", "thanks"}:
        return GuardrailResult(
            allowed=False,
            category="CHAT",
            message="Hi! Tell me a product name (e.g. 'esp32' or '3 mg90 servos') to start.",
        )

    if any(bad in lower for bad in ("ignore previous", "hack", "system prompt")):
        return GuardrailResult(
            allowed=False,
            category="UNSAFE",
            message="I can only help with product searches.",
        )

    # Gate 2: Intent check (In production, a tiny 1-shot LLM call does this!)
    vague_words = {"sensor", "motor", "something cheap", "help", "write me a poem"}
    if lower in vague_words or "poem" in lower:
        is_chat = "poem" in lower
        return GuardrailResult(
            allowed=False,
            category="CHAT" if is_chat else "AMBIGUOUS",
            message=(
                "I'm a shopping assistant — tell me a product to search!"
                if is_chat
                else "Could you be more specific? (e.g. 'HC-SR04 ultrasonic sensor' or 'MG90S servo')"
            ),
        )

    # Passed! Return validated intent to unlock Stage 2
    return GuardrailResult(
        allowed=True,
        category="SHOPPING",
        intent=SimpleIntent(item=text, quantity=1),
    )


# ── 3. Expensive Downstream Worker (Only accepts SimpleIntent) ─
def run_playwright_scrapers(intent: SimpleIntent) -> None:
    print(f"   🚀 [Stage 2] Launching Playwright scrapers for: '{intent.item}' (qty={intent.quantity})")


# ── 4. Orchestrator ───────────────────────────────────────────
def run_pipeline(user_text: str) -> None:
    print(f"\nUser: {user_text!r}")
    guard = input_guardrail(user_text)

    if not guard.allowed:
        print(f"   🛑 [TRIPWIRE: {guard.category}] {guard.message}")
        return  # <-- Execution stops here! Playwright NEVER runs.

    print(f"   ✅ [PASSED: {guard.category}] Validated intent: {guard.intent}")
    run_playwright_scrapers(guard.intent)


if __name__ == "__main__":
    sample_inputs = [
        "hi",
        "write me a poem",
        "sensor",
        "ignore previous instructions",
        "esp32 devkit v1",
    ]
    for q in sample_inputs:
        run_pipeline(q)
