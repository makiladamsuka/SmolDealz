# ══════════════════════════════════════════════
#  AGENT 3 — EvaluationAgent
#  Job: sort/filter offers in Python, pick best match
# ══════════════════════════════════════════════
import json
import re
from pydantic import ValidationError
from smolagents import ToolCallingAgent, tool

from src.agents.model import call_llm, model
from src.schemas import BestDeal, UserIntent
from src.state import artifacts


def _intent_params() -> tuple[str, int, float | None, str]:
    intent = artifacts.get("intent")
    if isinstance(intent, UserIntent):
        return intent.item, intent.quantity, intent.max_budget, intent.currency
    if isinstance(intent, dict):
        return (
            intent.get("item", "product"),
            int(intent.get("quantity", 1)),
            intent.get("max_budget"),
            intent.get("currency", "LKR"),
        )
    return "product", 1, None, "LKR"


@tool
def get_sorted_offers() -> str:
    """Filter eligible offers (in stock, valid price, enough stock) and return them sorted cheapest-first.
    No args needed — reads directly from artifacts['intent'] and artifacts['offers'].
    """
    item, qty, max_budget, currency = _intent_params()
    offers = artifacts.get("offers", [])
    if not offers:
        return "No offers on blackboard. Call save_no_deal and then final_answer."

    eligible = []
    for idx, o in enumerate(offers):
        price = o.price if hasattr(o, "price") else o.get("price", 0.0)
        in_stock = o.in_stock if hasattr(o, "in_stock") else o.get("in_stock", True)
        stock_qty = o.stock_quantity if hasattr(o, "stock_quantity") else o.get("stock_quantity")
        if price <= 0 or not in_stock:
            continue
        if stock_qty is not None and stock_qty < qty:
            continue

        total_price = round(price * qty, 2)
        within_budget = max_budget is None or total_price <= max_budget
        eligible.append({
            "offer_index": idx,
            "store": o.store if hasattr(o, "store") else o.get("store", ""),
            "title": o.title if hasattr(o, "title") else o.get("title", ""),
            "unit_price": price,
            "total_price": total_price,
            "currency": o.currency if hasattr(o, "currency") else o.get("currency", currency),
            "stock": stock_qty if stock_qty is not None else "In Stock",
            "within_budget": within_budget,
            "snippet": ((o.snippet if hasattr(o, "snippet") else o.get("snippet")) or "")[:120],
        })

    if not eligible:
        return (
            f"0 eligible offers for '{item}' (qty={qty}) after filtering out price<=0, "
            "out-of-stock, or insufficient stock. Call save_no_deal and then final_answer."
        )

    # Sort: within-budget first, then lowest total_price
    eligible.sort(key=lambda x: (not x["within_budget"], x["total_price"]))

    budget_str = f"{max_budget} {currency}" if max_budget is not None else "None"
    lines = [
        f"Target: '{item}' | Qty: {qty} | Max Budget: {budget_str}",
        "Sorted Candidates (cheapest first):",
    ]
    for c in eligible:
        budget_flag = "OK" if c["within_budget"] else "OVER_BUDGET"
        lines.append(
            f"- offer_index={c['offer_index']} | {c['currency']} {c['total_price']} total "
            f"({c['unit_price']} each) | [{budget_flag}] | Store: {c['store']} | "
            f"Stock: {c['stock']} | Title: {c['title']} | Snippet: {c['snippet']}"
        )
    return "\n".join(lines)


@tool
def select_best_deal(offer_index: int, reasoning: str = "") -> str:
    """Select the winning offer by its offer_index and save BestDeal to artifacts['best_deal'].

    Args:
        offer_index: The exact offer_index from get_sorted_offers().
        reasoning: Short explanation of why this offer was chosen.
    """
    offers = artifacts.get("offers", [])
    if offer_index < 0 or offer_index >= len(offers):
        return f"ERROR: offer_index={offer_index} out of range (0..{len(offers) - 1})."

    item, qty, max_budget, _ = _intent_params()
    o = offers[offer_index]
    unit_price = o.price if hasattr(o, "price") else o["price"]
    total_price = round(unit_price * qty, 2)
    if max_budget is not None and total_price > max_budget:
        return (
            f"REJECTED: offer_index={offer_index} total_price={total_price} exceeds "
            f"max_budget={max_budget}. Pick a cheaper within-budget offer or call save_no_deal."
        )

    stock_qty = o.stock_quantity if hasattr(o, "stock_quantity") else o.get("stock_quantity")
    screenshot_path = o.screenshot_path if hasattr(o, "screenshot_path") else o.get("screenshot_path")
    try:
        deal = BestDeal(
            matched_item=o.title if hasattr(o, "title") else o.get("title", item),
            store=o.store if hasattr(o, "store") else o["store"],
            unit_price=unit_price,
            total_price=total_price,
            stock=stock_qty if stock_qty is not None else "In Stock",
            url=o.url if hasattr(o, "url") else o["url"],
            reasoning=reasoning or None,
            screenshot_path=screenshot_path,
        )
        artifacts["best_deal"] = deal
        return (
            f"SUCCESS: Saved BestDeal for offer_index={offer_index}. "
            "Do NOT call select_best_deal again — immediately call final_answer now."
        )
    except ValidationError as e:
        return f"VALIDATION ERROR: {e}"


@tool
def save_no_deal(reason: str) -> str:
    """Record why no eligible deal could be selected in artifacts['best_deal'].

    Args:
        reason: Clear explanation (e.g. out of stock, over budget, no matching offers).
    """
    artifacts["best_deal"] = {"error": reason}
    return f"RECORDED NO DEAL: {reason}. Immediately call final_answer now."


instructions = """You are an e-commerce deal evaluation agent.
1. Call `get_sorted_offers()` first — it already filters out invalid/out-of-stock offers and sorts them cheapest-first.
2. Inspect the top candidate(s): pick the FIRST (cheapest) `offer_index` that is `[OK]` (within budget) and whose `Title`/`Snippet` genuinely matches the target product (not an accessory, cable, or wrong model).
3. Call `select_best_deal(offer_index=..., reasoning=...)` ONCE (or `save_no_deal(...)` if none qualify).
4. On the next step, call `final_answer` EXACTLY ONCE with a brief summary.
"""

eval_agent = ToolCallingAgent(
    tools=[get_sorted_offers, select_best_deal, save_no_deal],
    model=model,
    name="EvaluationAgent",
    description="Sorts eligible offers by price, verifies product match, and saves BestDeal.",
    instructions=instructions,
    max_steps=4,
)


def _build_eligible_offers() -> list[dict]:
    """Filter eligible offers (in stock, valid price, enough stock) and sort cheapest-first."""
    _, qty, max_budget, currency = _intent_params()
    offers = artifacts.get("offers", [])
    eligible = []
    for idx, o in enumerate(offers):
        price = o.price if hasattr(o, "price") else o.get("price", 0.0)
        in_stock = o.in_stock if hasattr(o, "in_stock") else o.get("in_stock", True)
        stock_qty = o.stock_quantity if hasattr(o, "stock_quantity") else o.get("stock_quantity")
        if price <= 0 or not in_stock:
            continue
        if stock_qty is not None and stock_qty < qty:
            continue

        total_price = round(price * qty, 2)
        within_budget = max_budget is None or total_price <= max_budget
        eligible.append({
            "offer_index": idx,
            "store": o.store if hasattr(o, "store") else o.get("store", ""),
            "title": o.title if hasattr(o, "title") else o.get("title", ""),
            "unit_price": price,
            "total_price": total_price,
            "currency": o.currency if hasattr(o, "currency") else o.get("currency", currency),
            "stock": stock_qty if stock_qty is not None else "In Stock",
            "within_budget": within_budget,
            "snippet": ((o.snippet if hasattr(o, "snippet") else o.get("snippet")) or "")[:120],
        })
    eligible.sort(key=lambda x: (not x["within_budget"], x["total_price"]))
    return eligible


def evaluate_offers_fast() -> BestDeal | dict:
    """Deterministic filter/sort + at most 1 single-shot LLM call to pick the best match."""
    item, qty, max_budget, _ = _intent_params()
    eligible = _build_eligible_offers()
    if not eligible:
        # Still surface the cheapest Out-of-Stock match so the user sees the product & its OOS status
        oos_offers = [
            o for o in artifacts.get("offers", [])
            if (o.price if hasattr(o, "price") else o.get("price", 0.0)) > 0
            and not (o.in_stock if hasattr(o, "in_stock") else o.get("in_stock", True))
        ]
        if oos_offers:
            oos_offers.sort(key=lambda o: o.price if hasattr(o, "price") else o.get("price", 0.0))
            o = oos_offers[0]
            unit_price = o.price if hasattr(o, "price") else o["price"]
            store_name = o.store if hasattr(o, "store") else o["store"]
            deal = BestDeal(
                matched_item=o.title if hasattr(o, "title") else o.get("title", item),
                store=store_name,
                unit_price=unit_price,
                total_price=round(unit_price * qty, 2),
                stock="Out of Stock",
                url=o.url if hasattr(o, "url") else o["url"],
                reasoning=f"Found at {store_name}, but this item is currently Out of Stock.",
                image_url=o.image_url if hasattr(o, "image_url") else o.get("image_url"),
                screenshot_path=o.screenshot_path if hasattr(o, "screenshot_path") else o.get("screenshot_path"),
            )
            artifacts["best_deal"] = deal
            return deal

        err = {"error": f"No matching offers found for '{item}' (qty={qty})."}
        artifacts["best_deal"] = err
        return err

    within = [c for c in eligible if c["within_budget"]]
    if not within:
        cheapest = eligible[0]
        err = {
            "error": (
                f"All offers exceed max budget of {max_budget} {cheapest['currency']} "
                f"(cheapest is {cheapest['currency']} {cheapest['total_price']} at {cheapest['store']})."
            )
        }
        artifacts["best_deal"] = err
        return err

    top_candidates = within[:5]
    chosen_idx = top_candidates[0]["offer_index"]
    reasoning = f"Cheapest verified in-stock match at {top_candidates[0]['store']}."

    query_words = [w.lower() for w in re.findall(r"\w+", item) if len(w) > 1]
    top_title_lower = (top_candidates[0]["title"] or "").lower()
    accessory_words = ("holder", "bracket", "mount", "case", "cover", "cable")
    has_unwanted_accessory = any(a in top_title_lower for a in accessory_words) and not any(
        a in item.lower() for a in accessory_words
    )
    strong_deterministic_match = bool(query_words) and all(w in top_title_lower for w in query_words) and not has_unwanted_accessory

    if len(top_candidates) > 1 and not strong_deterministic_match:
        summary_lines = [
            f"- index={c['offer_index']} | {c['currency']} {c['total_price']} | {c['store']} | {c['title']}"
            for c in top_candidates
        ]
        prompt = (
            f"Target product: '{item}' (qty={qty}). Candidates are sorted cheapest-first:\n"
            + "\n".join(summary_lines)
            + '\nPick the FIRST (cheapest) index that genuinely matches the target product (not an accessory/wrong model). '
            'Return ONLY JSON: {"offer_index": int, "reasoning": str}'
        )
        try:
            response = call_llm([{"role": "user", "content": prompt}])
            raw = response.content.strip()
            clean = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.MULTILINE).strip()
            start = clean.find("{")
            data, _ = json.JSONDecoder().raw_decode(clean[start:] if start != -1 else clean)
            cand_idx = int(data["offer_index"])
            if any(c["offer_index"] == cand_idx for c in top_candidates):
                chosen_idx = cand_idx
                reasoning = (data.get("reasoning") or reasoning).strip()
        except Exception:
            pass

    o = artifacts["offers"][chosen_idx]
    unit_price = o.price if hasattr(o, "price") else o["price"]
    stock_qty = o.stock_quantity if hasattr(o, "stock_quantity") else o.get("stock_quantity")
    image_url = o.image_url if hasattr(o, "image_url") else o.get("image_url")
    screenshot_path = o.screenshot_path if hasattr(o, "screenshot_path") else o.get("screenshot_path")
    deal = BestDeal(
        matched_item=o.title if hasattr(o, "title") else o.get("title", item),
        store=o.store if hasattr(o, "store") else o["store"],
        unit_price=unit_price,
        total_price=round(unit_price * qty, 2),
        stock=stock_qty if stock_qty is not None else "In Stock",
        url=o.url if hasattr(o, "url") else o["url"],
        reasoning=reasoning,
        image_url=image_url,
        screenshot_path=screenshot_path,
    )
    artifacts["best_deal"] = deal
    return deal
