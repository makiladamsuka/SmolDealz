"""
SmolDealz — Session Memory ("Notebook") Learning Example

Run from project root:
    .venv\\Scripts\\python.exe test/learn_session_memory.py

What this teaches:
1. How `session_offers` acts like a notebook for the current chat session.
2. Turn 1 ("sg90 motor"): Notebook is empty -> runs scraper -> saves offers into notebook.
3. Turn 2 ("whats tronic price"): AI reads the notebook and answers WITHOUT scraping again!
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.agents.intent_agent import parse_intent_fast


def fake_playwright_scrape(item: str) -> list[dict]:
    """Pretend we scraped 2 stores and returned their offers."""
    print(f"   🚀 [Playwright Ran] Scraping stores for '{item}'...")
    return [
        {
            "store": "tronic.lk",
            "title": "TowerPro SG90 Micro Servo Motor 9g",
            "price": 390.0,
            "currency": "LKR",
            "in_stock": True,
            "url": "https://tronic.lk/product/sg90-servo",
        },
        {
            "store": "duino.lk",
            "title": "SG90 9g Micro Servo",
            "price": 450.0,
            "currency": "LKR",
            "in_stock": True,
            "url": "https://duino.lk/product/sg90",
        },
    ]


if __name__ == "__main__":
    # The "Notebook" for this session (lives in server.py per WebSocket tab)
    session_offers: list[dict] = []
    previous_intent: dict | None = None

    messages = [
        "sg90 motor",
        "whats tronic price",
        "which store is cheaper?",
        "hi",
    ]

    for msg in messages:
        print(f"\nUser: {msg!r}  (notebook has {len(session_offers)} offers)")

        intent, reply = parse_intent_fast(
            msg,
            previous_intent=previous_intent,
            session_offers=session_offers,
        )

        if intent is None:
            # Either Guardrail (CHAT) or Answered from Notebook (ANSWER_FROM_MEMORY)
            print(f"   💬 [No Playwright!] Reply: {reply}")
        else:
            # NEW_SEARCH -> scrape and save into the notebook
            previous_intent = intent.model_dump()
            session_offers = fake_playwright_scrape(intent.item)
            print(f"   📝 [Saved to Notebook] {len(session_offers)} offers stored.")
