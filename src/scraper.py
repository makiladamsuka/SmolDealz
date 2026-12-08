"""
SmolDealz — Async Parallel Store Scraper, Hybrid LLM Price Extractor & Visual Proof Engine
==========================================================================================
Replaces the sequential LLM tool loop and brittle global CSS wildcards with:
1. True parallel async store workers (playwright.async_api + playwright-stealth).
2. 2-Tier Hybrid Extraction:
   - Tier 1 (Fast Path, 0 tokens): Structured JSON-LD Product/Offer & OpenGraph/meta price tags.
   - Tier 2 (LLM Cleaned-Page Path, 1 call): Strips nav/header/footer/sidebar/related products,
     formats tables cleanly, and extracts {title, price, currency, in_stock, stock_quantity, snippet}
     via a single structured LLM call (plus optional Vision LLM fallback on the screenshot).
3. Annotated Visual Proof Screenshots saved to data/screenshots/ with red bounding boxes around
   the extracted price & stock elements.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
from pathlib import Path
import re
import threading
import time
from urllib.parse import quote_plus, urljoin, urlparse
import warnings

from bs4 import BeautifulSoup
try:
    from ddgs import DDGS
except ImportError:
    warnings.filterwarnings("ignore", message=".*duckduckgo_search.*")
    from duckduckgo_search import DDGS
import httpx
from playwright.async_api import Browser, BrowserContext, Page, async_playwright
from playwright_stealth import Stealth

from src.agents.model import call_llm
from src.schemas import DiscoveredStore, ProductOffer
from src.state import artifacts, emit_event
from src.stores import get_seed_stores, save_discovered_store

_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
_SCREENSHOT_DIR = Path("data/screenshots")
_STORE_CACHE_PATH = Path("data/stores_cache.json")
_STORE_CACHE_TTL_SECONDS = 24 * 3600
_STEALTH = Stealth()

# Concurrency controls
MAX_CONCURRENT_STORES = max(1, int(os.getenv("MAX_CONCURRENT_STORES", "4")))
MAX_PRODUCTS_PER_STORE = 1
STORE_WORKER_TIMEOUT_SECONDS = 45.0

# Non-product URL path fragments to exclude from candidate product links
_NON_PRODUCT_URL_PATTERNS = (
    "/product-category/",
    "/category/",
    "/categories/",
    "/product-tag/",
    "/tag/",
    "/cart",
    "/checkout",
    "/my-account",
    "/account",
    "/wishlist",
    "/login",
    "/register",
    "/contact",
    "/about",
    "/privacy",
    "/terms",
    "/blog",
    "?add-to-cart=",
    "/page/",
)

# Known JS-heavy SPA domains that require a real browser instead of httpx
_SPA_STORE_DOMAINS = ("daraz.", "tronic.lk")


def _is_spa_store(url: str) -> bool:
    """Return True if the store requires JS rendering (e.g. React/SPA storefronts)."""
    lower = (url or "").lower()
    return any(dom in lower for dom in _SPA_STORE_DOMAINS)


# =====================================================================
# 1. NUMERIC & CURRENCY HELPERS
# =====================================================================

def clean_numeric_price(price_raw: str | int | float | None) -> float:
    """Extract a clean float price from strings like 'Rs. 1,250.00' or 280."""
    if price_raw is None:
        return 0.0
    if isinstance(price_raw, (int, float)):
        return float(price_raw) if price_raw > 0 else 0.0
    clean = str(price_raw).replace(" ", "").replace(",", "")
    match = re.search(r"(\d+(?:\.\d+)?)", clean)
    if match:
        try:
            val = float(match.group(1))
            return val if val > 0 else 0.0
        except ValueError:
            pass
    return 0.0


def default_currency() -> str:
    """Return currency from artifacts['intent'] if set, otherwise 'LKR'."""
    intent = artifacts.get("intent")
    if hasattr(intent, "currency") and intent.currency:
        return intent.currency
    if isinstance(intent, dict) and intent.get("currency"):
        return intent["currency"]
    return "LKR"


def infer_currency(price_raw: str | None) -> str:
    """Infer ISO currency code from a scraped price string, falling back to intent currency."""
    text = (price_raw or "").upper()
    if "LKR" in text or "RS" in text or "රු" in text:
        return "LKR"
    if "USD" in text or "$" in text:
        return "USD"
    if "EUR" in text or "€" in text:
        return "EUR"
    if "GBP" in text or "£" in text:
        return "GBP"
    if "INR" in text or "₹" in text:
        return "INR"
    return default_currency()


def _slugify(text: str, max_len: int = 36) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", (text or "").lower()).strip("_")
    return (slug[:max_len] or "item").rstrip("_")


def _is_valid_product_url(url: str, base_domain: str = "") -> bool:
    """Return True if URL looks like a real product page rather than a category/cart/nav link."""
    if not url or not url.startswith(("http://", "https://")):
        return False
    lower = url.lower()
    if any(pat in lower for pat in _NON_PRODUCT_URL_PATTERNS):
        return False
    parsed = urlparse(lower)
    if base_domain and base_domain not in parsed.netloc:
        return False
    path = parsed.path.rstrip("/")
    if not path or path == "":
        return False
    return True


# =====================================================================
# 2. STORE DISCOVERY (Seed Registry + LLM / DDG Fallback)
# =====================================================================

def _discover_stores_via_llm(
    item: str,
    region: str = "Sri Lanka",
    count: int = 4,
    exclude_domains: Optional[list[str]] = None,
) -> list[dict]:
    exclude_note = ""
    if exclude_domains:
        exclude_note = (
            f"4. DO NOT include any of these already-checked store domains: {', '.join(exclude_domains)}. "
            "Return DIFFERENT, alternative stores in '{region}'.\n"
        )
    prompt = f"""You are an expert global e-commerce and hardware/retail procurement scout.
Identify {count} real, authentic online consumer e-commerce stores operating in '{region}' that specialize in selling '{item}' or its exact product category.

Rules:
1. Prioritize SPECIALIZED category retailers (e.g., for sensors, microcontrollers, servos, or DIY hardware: dedicated electronics/robotics component stores in '{region}').
2. Only return genuine online stores with an active product catalog/search in '{region}'.
3. Return ONLY a valid JSON list of objects with keys: "name", "url", "search_url_template", "reason".
{exclude_note}"""
    try:
        response = call_llm([{"role": "user", "content": prompt}])
        content = response.content.strip()
        clean = re.sub(r"^```(?:json)?\s*", "", content, flags=re.MULTILINE)
        clean = re.sub(r"\s*```$", "", clean, flags=re.MULTILINE).strip()
        pos_bracket = clean.find("[")
        if pos_bracket != -1:
            data, _ = json.JSONDecoder().raw_decode(clean[pos_bracket:])
            if isinstance(data, list):
                return data
        return json.loads(clean)
    except Exception as e:
        print(f"⚠️  LLM Store Discovery failed: {e}")
        return []


def _region_to_gl(region: str = "Sri Lanka") -> str:
    r = (region or "").strip().lower()
    mapping = {
        "sri lanka": "lk",
        "india": "in",
        "united kingdom": "gb",
        "uk": "gb",
        "united states": "us",
        "usa": "us",
        "australia": "au",
        "canada": "ca",
        "singapore": "sg",
    }
    return mapping.get(r, "lk" if "lanka" in r else "us")


_serper_local = threading.local()


def set_serper_override(api_key: Optional[str] = None) -> None:
    """Temporarily override SERPER_API_KEY for the current worker thread (in memory only)."""
    _serper_local.api_key = (api_key or "").strip() or None


def _get_serper_api_key() -> str:
    return getattr(_serper_local, "api_key", None) or os.getenv("SERPER_API_KEY", "").strip()


def resolve_single_store_sync(store_query: str, region: str = "Sri Lanka") -> Optional[dict]:
    """Resolve a user-requested store name or domain (e.g. 'luxuryx' or 'tronic.lk') into a store dict."""
    raw = (store_query or "").strip()
    if not raw:
        return None

    # 1. Direct URL or domain (e.g. "luxuryx.lk", "https://tronic.lk")
    if re.match(r"^https?://", raw, re.I) or (
        "." in raw and " " not in raw and not raw.startswith(".")
    ):
        url = raw if re.match(r"^https?://", raw, re.I) else f"https://{raw}"
        parsed = urlparse(url)
        domain = parsed.netloc.lower().removeprefix("www.")
        if domain:
            name = domain.split(".")[0].capitalize()
            return {
                "store_id": domain,
                "name": name,
                "base_url": f"{parsed.scheme or 'https'}://{parsed.netloc}",
                "reason": "Requested directly by user",
                "search_url_template": None,
            }

    # 2. Match regional seed stores by name or domain
    low = raw.lower()
    for s in get_seed_stores(region):
        dom = urlparse(s.url).netloc.lower().removeprefix("www.")
        if low in s.name.lower() or low in dom:
            return {
                "store_id": dom or s.name.lower(),
                "name": s.name,
                "base_url": s.url,
                "reason": s.reason,
                "search_url_template": s.search_url_template,
            }

    # 3. Fast web lookup (Serper ~300ms -> DDGS fallback)
    search_q = f"{raw} {region} online store"
    results = _serper_search_sync(search_q, num=6, gl=_region_to_gl(region))
    if not results:
        try:
            with DDGS() as ddgs:
                results = list(ddgs.text(search_q, max_results=6))
        except Exception:
            results = []

    skip_domains = (
        "facebook.com", "instagram.com", "youtube.com", "tiktok.com",
        "linkedin.com", "twitter.com", "x.com", "wikipedia.org",
        "reddit.com", "pinterest.com", "tripadvisor.com", "yelp.com",
    )
    compact_q = re.sub(r"[^a-z0-9]", "", low)
    best_fallback = None
    for r in results:
        href = (r.get("href") or "").strip()
        if not href.startswith("http"):
            continue
        parsed = urlparse(href)
        domain = parsed.netloc.lower().removeprefix("www.")
        if not domain or any(sd in domain for sd in skip_domains):
            continue
        candidate = {
            "store_id": domain,
            "name": raw.strip().title() if len(raw) <= 24 else domain.split(".")[0].capitalize(),
            "base_url": f"{parsed.scheme}://{parsed.netloc}",
            "reason": "Resolved from user store request",
            "search_url_template": None,
        }
        if compact_q and compact_q in re.sub(r"[^a-z0-9]", "", domain):
            return candidate
        if best_fallback is None:
            best_fallback = candidate

    return best_fallback


def _serper_search_sync(query: str, num: int = 12, gl: str = "lk") -> list[dict]:
    """Fast Google Search via Serper.dev API (~300ms). Returns DDGS-compatible dicts or [] if unset/failed."""
    api_key = _get_serper_api_key()
    if not api_key:
        return []
    try:
        resp = httpx.post(
            "https://google.serper.dev/search",
            headers={"X-API-KEY": api_key, "Content-Type": "application/json"},
            json={"q": query, "num": num, "gl": gl},
            timeout=6.0,
        )
        if resp.status_code != 200:
            return []
        organic = resp.json().get("organic") or []
        return [
            {
                "title": (r.get("title") or "").strip(),
                "href": (r.get("link") or "").strip(),
                "body": (r.get("snippet") or "").strip(),
            }
            for r in organic
            if r.get("link")
        ]
    except Exception as e:
        print(f"⚠️  Serper Google Search failed: {e}")
        return []


async def _search_serper_site_async(
    client: httpx.AsyncClient,
    store: DiscoveredStore,
    search_query: str,
    gl: str = "lk",
) -> list[dict]:
    """Tier 0 Google Fast Path: site:<domain> search via Serper.dev (~300ms, zero browser launch)."""
    api_key = _get_serper_api_key()
    if not api_key:
        return []
    domain = urlparse(store.url).netloc.lower().removeprefix("www.")
    if not domain:
        return []
    try:
        resp = await client.post(
            "https://google.serper.dev/search",
            headers={"X-API-KEY": api_key, "Content-Type": "application/json"},
            json={"q": f"site:{domain} {search_query}", "num": 10, "gl": gl},
            timeout=6.0,
        )
        if resp.status_code != 200:
            return []
        organic = resp.json().get("organic") or []
        matched: list[dict] = []
        seen: set[str] = set()
        for r in organic:
            href = (r.get("link") or "").strip()
            title = (r.get("title") or "").strip()
            if not href or href in seen or not _is_valid_product_url(href, domain):
                continue
            seen.add(href)
            matched.append({"title": title or href, "url": href})
        return matched[:10]
    except Exception:
        return []


def _discover_stores_via_search(item: str, region: str = "Sri Lanka", count: int = 6) -> list[dict]:
    # Natural Google query (NO strict quotes) so Google finds real local retailers for ANY product
    clean_item = re.sub(r"[,\(\)]+", " ", item).strip()
    query = f"{clean_item} price {region} buy"
    excluded = {
        "youtube.com", "facebook.com", "reddit.com", "wikipedia.org", "google.com",
        "github.com", "medium.com", "linkedin.com", "quora.com", "instagram.com",
        "pinterest.com", "twitter.com", "x.com", "tiktok.com",
        "dictionary.cambridge.org", "merriam-webster.com", "wiktionary.org", "britannica.com",
        "gsmarena.com", "notebookcheck.net", "techradar.com", "theverge.com",
        "cnet.com", "rtings.com", "tomsguide.com", "pcmag.com", "engadget.com",
        "apple.com", "samsung.com", "sony.com", "lg.com", "arduino.cc", "raspberrypi.com",
        "amazon.com", "ebay.com", "walmart.com", "bestbuy.com", "aliexpress.com",
    }
    bad_prefixes = ("ads.", "forum.", "support.", "answers.", "docs.", "news.", "blog.", "m.")
    discovered = []
    seen_domains = set()
    try:
        keywords = [w.lower() for w in re.findall(r"\w+", clean_item) if len(w) > 2]
        results = _serper_search_sync(query, num=15, gl=_region_to_gl(region))
        if not results:
            results = DDGS(timeout=6).text(query, max_results=12)
        for r in results:
            href = r.get("href", "")
            title = r.get("title", "")
            body = r.get("body", "")
            text_blob = f"{title} {body}".lower()
            if keywords and not any(k in text_blob for k in keywords):
                continue
            parsed = urlparse(href)
            domain = parsed.netloc.lower().removeprefix("www.")
            if not domain or any(domain.startswith(p) for p in bad_prefixes):
                continue
            # Also exclude subdomains of excluded roots (e.g. ads.twitter.com, support.apple.com)
            if any(domain == ex or domain.endswith(f".{ex}") for ex in excluded):
                continue
            if domain not in seen_domains:
                seen_domains.add(domain)
                base_url = f"{parsed.scheme or 'https'}://{parsed.netloc}"
                brand = domain.split(".")[0].capitalize()
                discovered.append({
                    "name": brand,
                    "url": base_url,
                    "reason": f"Found on Google: '{title[:60]}'",
                    "search_url_template": f"{base_url}/?s={{query}}&post_type=product",
                })
                if len(discovered) >= count:
                    break
    except Exception as e:
        print(f"⚠️  Search Discovery failed: {e}")
    return discovered


def _is_store_reachable(url: str) -> bool:
    try:
        with httpx.Client(
            timeout=5.0,
            follow_redirects=True,
            headers={"User-Agent": _USER_AGENT},
        ) as client:
            resp = client.head(url)
            if resp.status_code in (405, 403):
                resp = client.get(url)
            return resp.status_code < 500
    except Exception:
        return False


def _load_cached_stores(region: str) -> list[DiscoveredStore]:
    """Load cached stores for `region` if fresh (< 24h)."""
    if not _STORE_CACHE_PATH.exists():
        return []
    try:
        cache = json.loads(_STORE_CACHE_PATH.read_text(encoding="utf-8"))
        entry = cache.get(region.strip().lower())
        if not entry or (time.time() - entry.get("ts", 0)) > _STORE_CACHE_TTL_SECONDS:
            return []
        return [DiscoveredStore(**s) for s in entry.get("stores", [])]
    except Exception:
        return []


def _save_cached_stores(region: str, stores: list[DiscoveredStore]) -> None:
    """Persist discovered stores for `region` to avoid repeated discovery calls."""
    if not stores:
        return
    try:
        _STORE_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        cache = {}
        if _STORE_CACHE_PATH.exists():
            cache = json.loads(_STORE_CACHE_PATH.read_text(encoding="utf-8"))
        cache[region.strip().lower()] = {
            "ts": time.time(),
            "stores": [s.model_dump() for s in stores],
        }
        _STORE_CACHE_PATH.write_text(json.dumps(cache, indent=2), encoding="utf-8")
    except Exception:
        pass


def ensure_discovered_stores(item: str, region: str = "Sri Lanka", force_refresh: bool = False) -> list[DiscoveredStore]:
    """Ensure artifacts['stores'] is populated with verified regional stores."""
    existing_stores = artifacts.get("stores") or []
    if existing_stores and not force_refresh:
        return existing_stores

    if not force_refresh:
        cached = _load_cached_stores(region)
        if cached:
            artifacts["stores"] = cached
            for s in cached:
                save_discovered_store(s)
            return cached

    seed_stores = get_seed_stores(region)
    discovered_models: list[DiscoveredStore] = []
    seen_domains = set()

    for s in seed_stores:
        domain = urlparse(s.url).netloc.lower().removeprefix("www.")
        if domain and domain not in seen_domains:
            seen_domains.add(domain)
            discovered_models.append(s)
            save_discovered_store(s)

    if len(discovered_models) < 3:
        llm_stores = _discover_stores_via_llm(item, region, count=4)
        search_stores = _discover_stores_via_search(item, region, count=4)
        for s in llm_stores + search_stores:
            url = (s.get("url") or "").strip()
            if not url:
                continue
            domain = urlparse(url).netloc.lower().removeprefix("www.")
            if domain and domain not in seen_domains:
                seen_domains.add(domain)
                if not _is_store_reachable(url):
                    continue
                store_obj = DiscoveredStore(
                    name=s.get("name", "Store"),
                    url=url,
                    reason=s.get("reason"),
                    search_url_template=s.get("search_url_template"),
                )
                discovered_models.append(store_obj)
                save_discovered_store(store_obj)
            if len(discovered_models) >= 4:
                break

    artifacts["stores"] = discovered_models
    _save_cached_stores(region, discovered_models)
    return discovered_models


# =====================================================================
# 3. CANDIDATE FILTERING & TIERED SEARCH (ASYNC)
# =====================================================================

_STOP_WORDS = {"for", "the", "and", "with", "in", "of", "to", "a", "an", "my", "me", "need", "find", "buy", "get"}

# "5v", "3.3v", "16mhz", "8l", "0.96", "128x64", "i2c", "spi"... are SPECS/ATTRIBUTES, not model numbers
_SPEC_TOKEN_RE = re.compile(
    r"^\d+(?:\.\d+)?(?:v|mv|a|ma|mah|w|kw|hz|khz|mhz|ghz|kb|mb|gb|tb|g|kg|mg|mm|cm|m|l|ml|k|ohm|pin|inch|in|x|rpm|wd|ch)$"
    r"|^\d{1,3}x\d{1,3}$"
    r"|^\d+\.\d+$"
    r"|^\d{1,2}$"
    r"|^(?:i2c|iic|spi|uart|pwm|ttl|2wd|4wd|3d|4g|5g|2g|3g|ac|dc|inch|inches|volt|volts|watt|watts|liter|liters|litre|litres)$",
    re.IGNORECASE,
)


def _is_spec_token(token: str) -> bool:
    return bool(_SPEC_TOKEN_RE.match(token.strip().lower()))


def _core_search_query(query: str) -> str:
    """Strip spec tokens (5V, 16MHz, 1.8L...) so the STORE search stays broad; specs are used later for ranking."""
    kept = [t for t in query.split() if not _is_spec_token(re.sub(r"[^\w.]", "", t))]
    core = " ".join(kept).strip()
    return core or query


def _short_fallback_query(query: str) -> str | None:
    """Compact 1-3 token fallback for picky store search engines when the full query returns 0 hits."""
    words = [w for w in re.findall(r"[A-Za-z0-9\-]+", query) if len(w) > 1]
    model_tokens = [w for w in words if any(ch.isdigit() for ch in w) and not _is_spec_token(w)]
    alpha_words = [w for w in words if w.isalpha() and w.lower() not in _STOP_WORDS]

    if model_tokens:
        # Prefer the longest/most specific part number (e.g. VL53L0X, GP2Y0A21, MG90)
        best_model = max(model_tokens, key=len)
        short = best_model if len(best_model) >= 5 else f"{best_model} {alpha_words[0]}" if alpha_words else best_model
    elif len(alpha_words) > 3:
        short = " ".join(alpha_words[:3])
    else:
        return None

    return short if short.lower() != _core_search_query(query).lower() else None


def _stem_word(w: str) -> str:
    """Lightweight plural stemmer: motors -> motor, sensors -> sensor, batteries -> battery."""
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and w.endswith("es") and w[-3] in "sxz":
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def _term_in_title(term: str, title_lower: str) -> bool:
    """Whole-word match (so 'mega' does NOT match inside 'ATmega328P')."""
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", title_lower))


_ACCESSORY_KEYWORDS = (
    "holder", "bracket", "mount", "case", "cover", "cable",
    "tester", "controller", "driver", "drive board", "control module",
    "shield", "adapter", "breakout", "expansion", "breadboard",
)


def _score_and_rank_candidates(
    valid_items: list[dict],
    query: str,
    reject_terms: list[str] | None = None,
) -> tuple[list[dict], list[str]]:
    """Rank candidates by IDENTITY match (model numbers + name words), treating specs as soft bonuses only."""
    query_words = [w.lower() for w in re.findall(r"\w+", query) if len(w) > 1]
    query_lower = query.lower()

    spec_tokens = [w for w in query_words if _is_spec_token(w)]
    model_tokens = [w for w in query_words if any(ch.isdigit() for ch in w) and not _is_spec_token(w)]
    alpha_words = [w for w in query_words if w.isalpha() and w not in _STOP_WORDS]

    active_rejects = _ACTIVE_REJECT_TERMS if reject_terms is None else reject_terms
    dynamic_rejects = [
        r.strip().lower()
        for r in active_rejects
        if r and len(r.strip()) >= 3 and not _term_in_title(r.strip().lower(), query_lower)
    ]

    scored_items: list[tuple[int, dict]] = []
    for item in valid_items:
        title_lower = item["title"].lower()
        url_lower = item["url"].lower()
        title_tokens = re.findall(r"[a-z0-9]+", title_lower)
        url_tokens = set(re.findall(r"[a-z0-9]+", url_lower))
        combined = f"{title_lower} {url_lower}"

        # 1. Reject confusable lookalikes (whole-word match only)
        if any(_term_in_title(rej, title_lower) for rej in dynamic_rejects):
            continue

        # 2. Model numbers (esp32, sg90, atmega328p, vl53l0x...) must appear; specs (5v, 16mhz) never act as model numbers
        matched_models = [m for m in model_tokens if m in combined]
        model_hits = len(matched_models)
        if model_tokens and model_hits == 0:
            continue

        # 3. Name words (arduino, pro, mini...) — plural-safe & relaxed when a specific part code already matched
        stemmed_title = [_stem_word(t) for t in title_tokens]
        stemmed_url = {_stem_word(t) for t in url_tokens}

        def _alpha_hit(w: str) -> bool:
            sw = _stem_word(w)
            return (
                sw in stemmed_url
                or sw in stemmed_title
                or any(t.startswith(sw) for t in stemmed_title if len(sw) >= 3)
            )

        alpha_hits = sum(1 for w in alpha_words if _alpha_hit(w))
        has_specific_model = any(len(m) >= 5 for m in matched_models)
        if alpha_words:
            if has_specific_model:
                needed = 0  # Exact part code (e.g. vl53l0x, gp2y0a21, atmega328p) is unambiguous
            elif model_hits > 0:
                needed = 1  # Short model code (e.g. mg90, esp32) + at least 1 descriptive word
            elif len(alpha_words) <= 3:
                needed = len(alpha_words)  # short plain-name query: ALL words must match
            else:
                needed = max(1, -(-len(alpha_words) * 6 // 10))  # ceil(60%)
            if alpha_hits < needed:
                continue
        elif not model_tokens and not any(w in combined for w in query_words):
            continue

        spec_hits = sum(1 for s in spec_tokens if s in combined)

        penalty = 0
        if any(k in title_lower for k in ("lexus", "bumper", "parktronic", "car reverse")) and "car" not in query_lower:
            penalty += 15
        for acc in _ACCESSORY_KEYWORDS:
            if acc in title_lower and acc not in query_lower:
                penalty += 12
        # Penalize "for <part>" (e.g. "Servo Tester for SG90")
        for pt in model_tokens:
            if re.search(rf"\bfor\s+{re.escape(pt)}\b", title_lower):
                penalty += 15

        score = alpha_hits * 10 + model_hits * 15 + spec_hits * 4 - penalty
        scored_items.append((score, item))

    scored_items.sort(key=lambda x: x[0], reverse=True)
    return [item for _, item in scored_items[:6]], query_words


async def _verify_and_filter_candidates_async(
    page: Page,
    query: str,
    store_domain: str = "",
    raw: bool = False,
) -> tuple[str, list[dict], str]:
    """Evaluate page signals and return (status, filtered_product_items, feedback)."""
    current_url = page.url
    if ("/product/" in current_url or "/shop/product/" in current_url) and _is_valid_product_url(current_url):
        has_buy = await page.locator(
            "button:has-text('Add to Cart'), .single_add_to_cart_button, button[type='submit'], table"
        ).count() > 0
        if has_buy:
            title = await page.title()
            return (
                "SUCCESS",
                [{"title": title, "url": current_url}],
                "Direct single-product page detected.",
            )

    negative_patterns = (
        "no products found",
        "no results found",
        "0 results",
        "nothing found",
        "did not match any products",
        "sorry, but nothing matched",
        "no products were found",
    )
    try:
        body_text = (await page.inner_text("body")).lower()
        for phrase in negative_patterns:
            if phrase in body_text:
                return ("ZERO_RESULTS", [], f"Page explicitly stated: '{phrase}'.")
    except Exception:
        pass

    raw_items = await page.locator(
        "a[href*='/product/'], a[href*='/products/'], .product a, .product-card a, "
        ".woocommerce-loop-product__link, a[href*='/shop/']"
    ).evaluate_all(
        """elements => {
            const results = [];
            const seen = new Set();
            for (const el of elements) {
                const text = (el.innerText || el.getAttribute('title') || '').trim().replace(/\\s+/g, ' ');
                const href = el.href;
                if (text.length > 3 && href && !seen.has(href)) {
                    seen.add(href);
                    results.push({ title: text, url: href });
                }
            }
            return results;
        }"""
    )

    # Filter out category, tag, cart, and non-product pages
    valid_items = [
        item for item in raw_items
        if _is_valid_product_url(item["url"], store_domain)
    ]

    if not valid_items:
        return ("ZERO_RESULTS", [], "No valid product links found on the page.")

    if raw:
        return ("SUCCESS", valid_items[:14], f"Found {len(valid_items)} raw product links.")

    ranked, query_words = _score_and_rank_candidates(valid_items, query)
    if ranked:
        return (
            "SUCCESS",
            ranked,
            f"Found {len(ranked)} relevant products matching {query_words}.",
        )

    return (
        "IRRELEVANT_CANDIDATES",
        [],
        f"Page returned {len(valid_items)} product links, but none matched keywords {query_words}.",
    )


async def _search_tier1_async(
    context: BrowserContext,
    store: DiscoveredStore,
    search_query: str,
    raw: bool = False,
) -> list[dict]:
    """Tier 1: Fast direct search URL."""
    page = await context.new_page()
    await _STEALTH.apply_stealth_async(page)
    domain = urlparse(store.url).netloc.lower().removeprefix("www.")
    try:
        if store.search_url_template and "{query}" in store.search_url_template:
            target_url = store.search_url_template.replace("{query}", quote_plus(search_query))
        else:
            target_url = f"{store.url.rstrip('/')}/?s={quote_plus(search_query)}&post_type=product"

        await page.goto(target_url, timeout=22000, wait_until="domcontentloaded")
        # Universally wait for AJAX / SPA search grids to finish rendering on ANY storefront
        try:
            await page.wait_for_load_state("networkidle", timeout=5000)
        except Exception:
            pass

        status, items, _ = await _verify_and_filter_candidates_async(page, search_query, domain, raw=raw)
        # If only static sidebar/featured links were present on first check, give JS-rendered grids a brief retry
        if status == "IRRELEVANT_CANDIDATES" or (raw and len(items) <= 4):
            await page.wait_for_timeout(1500)
            status, items, _ = await _verify_and_filter_candidates_async(page, search_query, domain, raw=raw)

        return items if status == "SUCCESS" else []
    except Exception:
        return []
    finally:
        await page.close()


async def _search_tier2_async(
    context: BrowserContext,
    store: DiscoveredStore,
    search_query: str,
    raw: bool = False,
) -> list[dict]:
    """Tier 2: Universal site-agnostic on-site Search Bar interaction (works for any SPA or SSR store)."""
    page = await context.new_page()
    await _STEALTH.apply_stealth_async(page)
    domain = urlparse(store.url).netloc.lower().removeprefix("www.")
    try:
        await page.goto(store.url, timeout=22000, wait_until="domcontentloaded")
        try:
            await page.wait_for_load_state("networkidle", timeout=4500)
        except Exception:
            pass

        search_selectors = (
            "input[type='search']",
            "input[name='query']",
            "input[name='s']",
            "input[name='q']",
            "input[placeholder*='search' i]",
            "input[aria-label*='search' i]",
            "input[name*='search' i]",
            "#search",
        )

        async def _find_visible_search_input():
            for sel in search_selectors:
                loc = page.locator(sel).first
                if await loc.count() > 0 and await loc.is_visible():
                    return loc
            return None

        input_element = await _find_visible_search_input()
        # Some modern storefronts hide the search bar behind a search icon/toggle button
        if not input_element:
            for toggle_sel in (
                "button[aria-label*='search' i]",
                "a[aria-label*='search' i]",
                ".search-toggle",
                ".header-search-icon",
            ):
                btn = page.locator(toggle_sel).first
                if await btn.count() > 0 and await btn.is_visible():
                    try:
                        await btn.click(timeout=2000)
                        await page.wait_for_timeout(400)
                        input_element = await _find_visible_search_input()
                        if input_element:
                            break
                    except Exception:
                        pass

        if not input_element:
            return []

        before_url = page.url
        await input_element.click()
        await input_element.fill(search_query)
        await input_element.press("Enter")
        try:
            await page.wait_for_load_state("networkidle", timeout=6000)
        except Exception:
            pass
        await page.wait_for_timeout(1200)

        status, items, _ = await _verify_and_filter_candidates_async(page, search_query, domain, raw=raw)
        # If Enter didn't submit (e.g. JS click-only search bar), try clicking the search submit button
        if status != "SUCCESS" and page.url == before_url:
            for submit_sel in (
                "form button[type='submit']",
                "button[aria-label*='search' i]",
                "button.search-submit",
                ".search-button",
            ):
                btn = page.locator(submit_sel).first
                if await btn.count() > 0 and await btn.is_visible():
                    try:
                        await btn.click(timeout=2000)
                        try:
                            await page.wait_for_load_state("networkidle", timeout=5000)
                        except Exception:
                            pass
                        await page.wait_for_timeout(1200)
                        status, items, _ = await _verify_and_filter_candidates_async(page, search_query, domain, raw=raw)
                        if status == "SUCCESS":
                            break
                    except Exception:
                        pass

        return items if status == "SUCCESS" else []
    except Exception:
        return []
    finally:
        await page.close()


async def _search_tier3_ddg_async(store: DiscoveredStore, search_query: str, raw: bool = False) -> list[dict]:
    """Tier 3: External DuckDuckGo search scoped to the store domain."""
    domain = urlparse(store.url).netloc.lower().removeprefix("www.")
    query_words = [w.lower() for w in re.findall(r"\w+", search_query) if len(w) > 1]

    def _run_ddg() -> list[dict]:
        matched = []
        seen = set()
        try:
            results = DDGS(timeout=6).text(f"site:{domain} {search_query}", max_results=10)
            for r in results:
                href = r.get("href", "")
                title = (r.get("title") or "").strip()
                if not _is_valid_product_url(href, domain):
                    continue
                if href in seen:
                    continue
                blob = f"{title} {href}".lower()
                if not raw and query_words and not any(w in blob for w in query_words):
                    continue
                seen.add(href)
                matched.append({"title": title or href, "url": href})
        except Exception:
            pass
        if raw:
            return matched[:10]
        ranked, _ = _score_and_rank_candidates(matched, search_query)
        return ranked[:4]

    try:
        return await asyncio.wait_for(asyncio.to_thread(_run_ddg), timeout=8.0)
    except Exception:
        return []


async def _search_httpx_async(
    client: httpx.AsyncClient,
    store: DiscoveredStore,
    search_query: str,
    raw: bool = False,
) -> list[dict]:
    """Tier 0 Fast Path: Search static/WooCommerce stores over HTTP without launching a browser."""
    if _is_spa_store(store.url):
        return []
    domain = urlparse(store.url).netloc.lower().removeprefix("www.")
    if store.search_url_template and "{query}" in store.search_url_template:
        target_url = store.search_url_template.replace("{query}", quote_plus(search_query))
    else:
        target_url = f"{store.url.rstrip('/')}/?s={quote_plus(search_query)}&post_type=product"

    try:
        resp = await client.get(target_url, timeout=8.0)
        if resp.status_code >= 400:
            return []
        soup = BeautifulSoup(resp.text, "html.parser")
        body_lower = soup.get_text(" ", strip=True).lower()
        for phrase in (
            "no products found",
            "no results found",
            "0 results",
            "nothing found",
            "did not match any products",
            "sorry, but nothing matched",
            "no products were found",
        ):
            if phrase in body_lower:
                return []

        raw_items: list[dict] = []
        seen: set[str] = set()
        for a in soup.select(
            "a[href*='/product/'], a[href*='/products/'], .product a, .product-card a, "
            ".woocommerce-loop-product__link, a[href*='/shop/']"
        ):
            href = urljoin(str(resp.url), (a.get("href") or "").strip())
            text = " ".join((a.get_text() or a.get("title") or "").split())
            if len(text) > 3 and href and href not in seen and _is_valid_product_url(href, domain):
                seen.add(href)
                raw_items.append({"title": text, "url": href})

        if not raw_items:
            return []
        if raw:
            return raw_items[:14]
        ranked, _ = _score_and_rank_candidates(raw_items, search_query)
        return ranked
    except Exception:
        return []


async def search_store_tiered_async(
    context: BrowserContext,
    store: DiscoveredStore,
    search_query: str,
    raw: bool = False,
    use_ddg: bool = True,
) -> tuple[str, list[dict]]:
    """Run Tier 1 -> Tier 2 -> Tier 3 with immediate early-exit for a single store."""
    items = await _search_tier1_async(context, store, search_query, raw=raw)
    if items:
        return "Tier 1 (Direct URL)", items

    items = await _search_tier2_async(context, store, search_query, raw=raw)
    if items:
        return "Tier 2 (Search Bar)", items

    if use_ddg:
        items = await _search_tier3_ddg_async(store, search_query, raw=raw)
        if items:
            return "Tier 3 (Web Search)", items

    return "NONE", []


def _evaluate_search_candidates_llm(
    target_item: str,
    current_query: str,
    tried_queries: list[str],
    candidates: list[dict],
    must_not_be: list[str] | None = None,
) -> dict:
    """Tiny Reflective Search Evaluator (~120 tokens, titles only): pick exact match or rewrite query."""
    titles_block = (
        "\n".join(f"{i}: {c['title'][:120]}" for i, c in enumerate(candidates[:14]))
        if candidates
        else "(0 results returned by store)"
    )
    exclude_line = f"Must NOT be: {', '.join(must_not_be)}\n" if must_not_be else ""

    prompt = (
        f"Target product: {target_item}\n"
        f"{exclude_line}"
        f"Query just tried: {current_query}\n"
        f"Already tried: {tried_queries}\n"
        f"Store results:\n{titles_block}\n\n"
        "Rules:\n"
        "1. Pick the BEST index (0..N) that IS the actual target product itself.\n"
        "   REJECT starter kits, sensor kits, fans, radiators, heatsinks, cases, enclosures, cables, "
        "shields, power supplies, wrong models (e.g. Raspberry Pi 400 != Raspberry Pi 4B), "
        "and items that only say 'For <target>' or 'Compatible for <target>' (unless the user asked for an accessory/kit).\n"
        "2. If multiple real matches exist, prefer the one matching the user's exact specs (RAM, voltage, interface, size).\n"
        "3. If NONE match, set match_index=-1 and suggest a simpler, shorter, or alternative store search query in next_query "
        "(e.g. 'raspberry pi 4' instead of 'raspberry pi 4b 4gb ram', 'mega 2560' instead of 'arduino mega', "
        "'OLED display' instead of '0.96 inch OLED display I2C'). Never repeat a query in 'Already tried'. "
        "Note: some stores display unrelated 'Featured' sidebar products when a query has 0 hits — DO NOT give up on attempt 1; "
        "always try a broader 2-word query first!\n"
        "4. Only set next_query to null if you have ALREADY tried a very broad 1-2 word query and still found nothing.\n"
        'Return ONLY JSON: {"match_index": int, "next_query": str|null, "reason": str}'
    )

    try:
        resp = call_llm([{"role": "user", "content": prompt}])
        raw_text = (resp.content or "").strip()
        clean = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.MULTILINE).strip()
        start = clean.find("{")
        data, _ = json.JSONDecoder().raw_decode(clean[start:] if start != -1 else clean)
        raw_idx = data.get("match_index", -1)
        idx = int(raw_idx) if raw_idx is not None else -1
        next_q = (data.get("next_query") or "").strip() or None
        return {
            "match_index": idx,
            "next_query": next_q,
            "reason": str(data.get("reason") or ""),
            "llm_ok": True,
        }
    except Exception as e:
        print(f"⚠️  Reflective search evaluator fallback ({target_item}): {e}")
        return {"match_index": -1, "next_query": None, "reason": "", "llm_ok": False}


async def _reflective_search_store_async(
    ensure_context,
    http_client: httpx.AsyncClient,
    store: DiscoveredStore,
    target_item: str,
    must_not_be: list[str] | None = None,
    max_attempts: int = 3,
) -> tuple[str, list[dict]]:
    """Step 3A Reflective Search Loop: Search -> Evaluate titles with LLM -> Rewrite query -> Retry (max 3x)."""
    tried: list[str] = []
    current_query = _core_search_query(target_item)
    last_raw: list[dict] = []
    last_tier = "NONE"

    for attempt in range(max_attempts):
        tried.append(current_query)
        is_last = attempt == max_attempts - 1

        # Tier 0A: Google Search via Serper.dev (~300ms, zero browser launch) -> Tier 0B HTTP -> Tier 1/2 Playwright -> Tier 3 DDG
        raw_candidates = await _search_serper_site_async(http_client, store, current_query)
        tier_used = "Tier 0 (Google Fast)" if raw_candidates else "NONE"
        if not raw_candidates:
            raw_candidates = await _search_httpx_async(http_client, store, current_query, raw=True)
            tier_used = "Tier 0 (HTTP Fast)" if raw_candidates else "NONE"
        if not raw_candidates:
            ctx = await ensure_context()
            tier_used, raw_candidates = await search_store_tiered_async(
                ctx, store, current_query, raw=True, use_ddg=is_last
            )

        if raw_candidates:
            last_raw = raw_candidates
            last_tier = tier_used

        print(
            f"[ReflectiveSearch] [{store.name}] Attempt {attempt + 1}/{max_attempts} | "
            f"query={current_query!r} | {tier_used} -> {len(raw_candidates)} links",
            flush=True,
        )

        decision = await asyncio.to_thread(
            _evaluate_search_candidates_llm,
            target_item,
            current_query,
            tried,
            raw_candidates,
            must_not_be,
        )

        if not decision["llm_ok"]:
            print(f"[ReflectiveSearch] [{store.name}]   ↳ LLM unavailable, using deterministic fallback", flush=True)
            # Graceful fallback to deterministic ranker if LLM is unavailable/rate-limited
            if raw_candidates:
                ranked, _ = _score_and_rank_candidates(raw_candidates, target_item, reject_terms=must_not_be)
                if ranked:
                    return f"{tier_used} (Fallback)", ranked
            short_q = _short_fallback_query(target_item)
            if short_q and short_q.lower() not in {q.lower() for q in tried}:
                current_query = short_q
                continue
            break

        idx = decision["match_index"]
        if 0 <= idx < len(raw_candidates):
            # Verified match! Put the chosen candidate first, followed by any backup matches
            chosen = raw_candidates[idx]
            print(
                f"[ReflectiveSearch] [{store.name}]   ↳ MATCHED [{idx}]: {chosen['title'][:80]!r} "
                f"({decision['reason']})",
                flush=True,
            )
            return f"{tier_used} (Reflective #{attempt + 1})", [chosen]

        next_q = decision["next_query"]
        if not next_q or next_q.lower() in {q.lower() for q in tried}:
            print(
                f"[ReflectiveSearch] [{store.name}]   ↳ NO MATCH ({decision['reason']}) — trying web fallback",
                flush=True,
            )
            # On non-final attempt, if on-site search gave 0/irrelevant and agent stopped, try Tier 3 DDG once
            if not is_last:
                ddg_items = await _search_tier3_ddg_async(store, current_query, raw=True)
                if ddg_items:
                    ddg_dec = await asyncio.to_thread(
                        _evaluate_search_candidates_llm,
                        target_item,
                        f"site-search:{current_query}",
                        tried,
                        ddg_items,
                        must_not_be,
                    )
                    if ddg_dec["llm_ok"] and 0 <= ddg_dec["match_index"] < len(ddg_items):
                        chosen = ddg_items[ddg_dec["match_index"]]
                        print(
                            f"[ReflectiveSearch] [{store.name}]   ↳ DDG MATCHED [{ddg_dec['match_index']}]: "
                            f"{chosen['title'][:80]!r}",
                            flush=True,
                        )
                        return "Tier 3 (Web Search Reflective)", [chosen]
            print(f"[ReflectiveSearch] [{store.name}]   ↳ STOPPED (no match found)", flush=True)
            break

        print(
            f"[ReflectiveSearch] [{store.name}]   ↳ RETRY -> next_query={next_q!r} ({decision['reason']})",
            flush=True,
        )
        current_query = next_q

    # Final deterministic fallback only if LLM failed on all attempts
    if not last_raw:
        return "NONE", []
    return last_tier, []


# =====================================================================
# 4. 2-TIER HYBRID EXTRACTION (JSON-LD -> LLM CLEANED-PAGE / VISION)
# =====================================================================

def _parse_jsonld_scripts(scripts: list[str]) -> tuple[float, str | None, bool | None, str | None]:
    """Extract (price, currency, in_stock, raw_price_str) from JSON-LD script blocks."""
    for raw in scripts:
        try:
            data = json.loads(raw)
        except Exception:
            continue
        nodes = data if isinstance(data, list) else [data]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            if "@graph" in node and isinstance(node["@graph"], list):
                nodes.extend(node["@graph"])
                continue
            offers = node.get("offers")
            if not offers:
                continue
            offer_list = offers if isinstance(offers, list) else [offers]
            for off in offer_list:
                if not isinstance(off, dict):
                    continue
                raw_val = off.get("price") or off.get("lowPrice")
                if raw_val is not None:
                    val = clean_numeric_price(raw_val)
                    if val > 0:
                        curr = off.get("priceCurrency")
                        avail = str(off.get("availability") or "").lower()
                        in_stock = None
                        if "outofstock" in avail or "soldout" in avail:
                            in_stock = False
                        elif "instock" in avail:
                            in_stock = True
                        return val, (str(curr).upper() if curr else None), in_stock, str(raw_val)
    return 0.0, None, None, None


async def _extract_structured_price_async(page: Page) -> tuple[float, str | None, bool | None, str | None]:
    """Tier 1 Fast Path: Extract (price, currency, in_stock, raw_price_str) from JSON-LD or meta tags."""
    try:
        scripts = await page.locator("script[type='application/ld+json']").all_inner_texts()
        val, curr, in_stock, raw_val = _parse_jsonld_scripts(scripts)
        if val > 0:
            return val, curr, in_stock, raw_val
    except Exception:
        pass

    for meta_sel in (
        "meta[property='product:price:amount']",
        "meta[property='og:price:amount']",
        "meta[itemprop='price']",
    ):
        try:
            loc = page.locator(meta_sel).first
            if await loc.count() > 0:
                content_val = await loc.get_attribute("content") or ""
                val = clean_numeric_price(content_val)
                if val > 0:
                    curr_loc = page.locator(
                        "meta[property='product:price:currency'], "
                        "meta[property='og:price:currency'], "
                        "meta[itemprop='priceCurrency']"
                    ).first
                    curr = await curr_loc.get_attribute("content") if await curr_loc.count() > 0 else None
                    return val, (str(curr).upper() if curr else None), None, content_val
        except Exception:
            pass

    return 0.0, None, None, None


async def _extract_clean_product_context_async(page: Page) -> dict:
    """Strip header/footer/nav/sidebar/related-product clutter in JS and extract compact product text."""
    return await page.evaluate(
        """() => {
            const title = document.title || '';
            const h1El = document.querySelector('h1, .product_title, .pdp-mod-product-badge-title, [class*="product-title"]');
            const heading = h1El ? h1El.innerText.trim() : title;

            // Extract any explicit key-value table rows (like Tronic.lk Price / In Stock table)
            const tablePairs = [];
            document.querySelectorAll('table tr').forEach(tr => {
                if (tr.closest('.related, .upsells, footer, header, nav, aside')) return;
                const cells = Array.from(tr.querySelectorAll('th, td')).map(c => c.innerText.trim().replace(/\\s+/g, ' '));
                if (cells.length >= 2 && cells[0].length < 40 && cells[1].length < 160) {
                    tablePairs.push(`${cells[0]}: ${cells[1]}`);
                }
            });

            // Clone body and remove non-product clutter
            const clone = document.body.cloneNode(true);
            const clutterSelectors = [
                'script', 'style', 'noscript', 'svg', 'iframe',
                'header', 'footer', 'nav', 'aside',
                '.related', '.upsells', '.cross-sells',
                '[class*="related"]', '[class*="recommend"]', '[class*="upsell"]',
                '[class*="sidebar"]', '[class*="footer"]', '[class*="header"]',
                '[class*="navbar"]', '[class*="menu"]', '[class*="cookie"]',
                '[class*="newsletter"]', '[class*="review"]'
            ];
            clutterSelectors.forEach(sel => {
                try {
                    clone.querySelectorAll(sel).forEach(el => el.remove());
                } catch (e) {}
            });

            // Prefer main product container if available
            const mainRoot = clone.querySelector(
                '.product, .entry-summary, .summary, #product, main, [class*="pdp-block"], [class*="product-detail"]'
            ) || clone;

            const cleanText = (mainRoot.innerText || clone.innerText || '')
                .replace(/\\s+/g, ' ')
                .trim()
                .slice(0, 2400);

            return {
                title: title,
                heading: heading,
                tableText: tablePairs.slice(0, 20).join(' | '),
                mainText: cleanText
            };
        }"""
    )


def _extract_via_llm_text(url: str, page_ctx: dict, fallback_currency: str) -> dict:
    """Tier 2: Single structured LLM call on cleaned product page text."""
    prompt = f"""Extract the exact main product details from this e-commerce product page text.
Ignore any related products, shipping banners, or accessories.

URL: {url}
Page Title: {page_ctx.get('title', '')}
Main Heading: {page_ctx.get('heading', '')}
Product Table Rows: {page_ctx.get('tableText', 'None')}
Main Product Text:
{page_ctx.get('mainText', '')}

Return ONLY a valid JSON object (no markdown fences) with these exact keys:
{{
  "title": "Exact product name",
  "price": <unit price as a float number, or 0.0 if not found>,
  "price_text": "<exact price string as shown on the page, e.g. 'Rs.280.00' or 'Rs. 595'>",
  "currency": "{fallback_currency}",
  "in_stock": <true or false>,
  "stock_quantity": <integer stock count if explicitly stated, otherwise null>,
  "snippet": "<1-2 sentence product summary or specs>"
}}"""
    try:
        response = call_llm([{"role": "user", "content": prompt}])
        content = (response.content or "").strip()
        clean = re.sub(r"^```(?:json)?\s*", "", content, flags=re.MULTILINE)
        clean = re.sub(r"\s*```$", "", clean, flags=re.MULTILINE).strip()
        pos_brace = clean.find("{")
        if pos_brace != -1:
            data, _ = json.JSONDecoder().raw_decode(clean[pos_brace:])
            if isinstance(data, dict):
                return data
        return json.loads(clean)
    except Exception as e:
        print(f"⚠️  LLM text extraction error on {url}: {e}")
        return {}


def _extract_via_llm_vision(url: str, screenshot_bytes: bytes, fallback_currency: str) -> dict:
    """Optional Tier 2b: Extract product price & stock directly from the page screenshot using a Vision LLM."""
    b64_img = base64.b64encode(screenshot_bytes).decode("utf-8")
    prompt = (
        f"Read the main product title, unit price, currency (default {fallback_currency}), and stock status "
        f"from this product page screenshot ({url}). Ignore related products. "
        'Return ONLY JSON: {"title": str, "price": float, "price_text": str, "currency": str, "in_stock": bool, "stock_quantity": int|null, "snippet": str}'
    )
    try:
        response = call_llm([
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_img}"}},
                ],
            }
        ])
        content = (response.content or "").strip()
        pos_brace = content.find("{")
        if pos_brace != -1:
            data, _ = json.JSONDecoder().raw_decode(content[pos_brace:])
            if isinstance(data, dict):
                return data
    except Exception as e:
        print(f"⚠️  Vision fallback error on {url}: {e}")
    return {}


async def _extract_scoped_dom_fallback_async(page: Page, page_ctx: dict) -> tuple[float, str, bool]:
    """Deterministic scoped fallback (table rows & main PDP price) if LLM is rate-limited."""
    table_text = page_ctx.get("tableText") or ""
    price_val = 0.0
    price_raw = ""
    in_stock = True

    # 1. Check explicit table pairs ("Price: Rs.280.00", "In Stock: Yes/No")
    price_row_match = re.search(r"(?:^|\|\s*)Price\s*:\s*([^|]+)", table_text, re.IGNORECASE)
    if price_row_match:
        price_raw = price_row_match.group(1).strip()
        price_val = clean_numeric_price(price_raw)

    stock_row_match = re.search(r"(?:^|\|\s*)(?:In\s*Stock|Availability|Stock)\s*:\s*([^|]+)", table_text, re.IGNORECASE)
    if stock_row_match:
        st_val = stock_row_match.group(1).strip().lower()
        if any(w in st_val for w in ("no", "out of stock", "sold out", "0")):
            in_stock = False
        elif any(w in st_val for w in ("yes", "in stock", "available")):
            in_stock = True

    # 2. Scoped main-product selectors (strictly excluding .related / .upsells / sidebar)
    if price_val <= 0:
        for sel in (
            ".pdp-mod-product-price .pdp-price_type_normal",
            ".pdp-product-price .pdp-price",
            ".pdp-price",
            ".summary p.price ins .woocommerce-Price-amount",
            ".summary p.price .woocommerce-Price-amount",
            ".entry-summary p.price .woocommerce-Price-amount",
            ".product-info-price .price",
            ".product__price",
        ):
            loc = page.locator(sel).first
            if await loc.count() > 0:
                txt = (await loc.inner_text()).strip()
                cand = clean_numeric_price(txt)
                if cand > 0:
                    price_val = cand
                    price_raw = txt
                    break

    # 3. Clean mainText regex fallback (only on clutter-stripped product text)
    if price_val <= 0:
        main_text = page_ctx.get("mainText") or ""
        m = re.search(
            r"(?:Rs\.?|LKR|රු\.?)\s*[\d,]+(?:\.\d+)?|(?:\$|USD|EUR|€|GBP|£)\s*[\d,]+(?:\.\d+)?",
            main_text,
            re.IGNORECASE,
        )
        if m:
            price_raw = m.group(0)
            price_val = clean_numeric_price(price_raw)

    main_lower = (page_ctx.get("mainText") or "").lower()
    if "out of stock" in main_lower or "sold out" in main_lower:
        if not stock_row_match:
            in_stock = False

    return price_val, price_raw, in_stock


# =====================================================================
# 5. VISUAL PROOF SCREENSHOTS (WITH RED BOUNDING BOXES)
# =====================================================================

async def _capture_annotated_screenshot_async(
    page: Page,
    store_name: str,
    product_title: str,
    numeric_price: float,
    currency: str,
    in_stock: bool,
    price_text_hint: str = "",
) -> str | None:
    """Highlight the extracted price & stock elements in red and save a timestamped PNG screenshot."""
    try:
        _SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
        formatted_int = f"{int(numeric_price):,}" if numeric_price >= 1 else f"{numeric_price:.2f}"
        raw_int = str(int(numeric_price)) if numeric_price >= 1 else f"{numeric_price:.2f}"

        await page.evaluate(
            """({ priceHint, formattedInt, rawInt, inStock }) => {
                // Remove obstructive cookie popups before screenshot
                document.querySelectorAll('[class*="cookie"], [id*="cookie"]').forEach(el => {
                    if (el.innerText && el.innerText.toLowerCase().includes('cookie')) {
                        el.style.display = 'none';
                    }
                });

                const styleHighlight = (el) => {
                    if (!el) return;
                    el.style.setProperty('outline', '3px solid #ef4444', 'important');
                    el.style.setProperty('outline-offset', '3px', 'important');
                    el.style.setProperty('background-color', 'rgba(239, 68, 68, 0.14)', 'important');
                    el.style.setProperty('border-radius', '4px', 'important');
                    el.style.setProperty('box-shadow', '0 0 12px rgba(239, 68, 68, 0.45)', 'important');
                };

                // 1. Find the DOM node displaying the main price
                let targetEl = null;
                const candidates = Array.from(document.querySelectorAll(
                    '.pdp-price, .summary .price, .entry-summary .price, table tr, .product__price, span, td, p, div'
                ));

                for (const el of candidates) {
                    if (el.closest('.related, .upsells, footer, header, nav, aside')) continue;
                    const txt = (el.innerText || '').trim();
                    if (!txt || txt.length > 90) continue;
                    if (
                        (priceHint && txt.includes(priceHint)) ||
                        (formattedInt && txt.includes(formattedInt) && /(rs|lkr|\\$|usd|price)/i.test(txt)) ||
                        (rawInt && txt.includes(rawInt) && /(rs|lkr|\\$|usd)/i.test(txt))
                    ) {
                        targetEl = el;
                        break;
                    }
                }

                if (targetEl) {
                    styleHighlight(targetEl);
                    try {
                        targetEl.scrollIntoView({ behavior: 'instant', block: 'center' });
                    } catch (e) {}
                }

                // 2. Also highlight stock row/badge if visible
                for (const el of candidates) {
                    if (el.closest('.related, .upsells, footer, header, nav, aside')) continue;
                    const txt = (el.innerText || '').trim();
                    if (txt.length > 0 && txt.length < 50 && /^(in stock|out of stock|yes|no|\\d+\\s+in stock)$/i.test(txt)) {
                        styleHighlight(el.closest('tr') || el);
                        break;
                    }
                }
            }""",
            {
                "priceHint": (price_text_hint or "").strip(),
                "formattedInt": formatted_int,
                "rawInt": raw_int,
                "inStock": in_stock,
            },
        )
        await page.wait_for_timeout(250)

        ts = int(time.time() * 1000) % 1000000
        filename = f"{_slugify(store_name, 18)}_{_slugify(product_title, 28)}_{ts}.png"
        filepath = _SCREENSHOT_DIR / filename
        try:
            doc_height = await page.evaluate(
                "() => Math.min(Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0, 860), 2600)"
            )
            await page.screenshot(
                path=str(filepath),
                full_page=True,
                clip={"x": 0, "y": 0, "width": 1280, "height": int(doc_height)},
            )
        except Exception:
            await page.screenshot(path=str(filepath), full_page=False)
        return filepath.as_posix()
    except Exception as e:
        print(f"⚠️  Failed to capture screenshot for {product_title}: {e}")
        return None


# =====================================================================
# 6. SINGLE PRODUCT INSPECTION & PARALLEL STORE WORKER POOL
# =====================================================================

async def _apply_fast_routing(context: BrowserContext) -> None:
    """Abort heavy non-essential assets (images, fonts, media) when screenshots are not needed."""
    async def _route_handler(route):
        if route.request.resource_type in ("image", "media", "font"):
            await route.abort()
        else:
            await route.continue_()

    await context.route("**/*", _route_handler)


async def _inspect_product_httpx_async(
    client: httpx.AsyncClient,
    product_url: str,
    store_name: str = "",
    matched_item: str | None = None,
) -> dict | None:
    """Fast 0-token HTTP product page extractor using JSON-LD, meta tags, tables, and scoped CSS."""
    if _is_spa_store(product_url):
        return None
    fallback_curr = default_currency()
    domain = store_name or urlparse(product_url).netloc.lower().removeprefix("www.")
    try:
        resp = await client.get(product_url, timeout=8.0)
        if resp.status_code >= 400:
            return None
        soup = BeautifulSoup(resp.text, "html.parser")
    except Exception:
        return None

    h1 = soup.select_one("h1, .product_title, [class*='product-title']")
    title = " ".join(h1.get_text().split()) if h1 else (soup.title.get_text(strip=True) if soup.title else "Product")

    # 1. JSON-LD
    ld_scripts = [s.string or s.get_text() for s in soup.select("script[type='application/ld+json']")]
    numeric_price, struct_curr, struct_stock, price_raw = _parse_jsonld_scripts(ld_scripts)
    price_source = "json-ld" if numeric_price > 0 else None
    currency = struct_curr or fallback_curr
    in_stock = True if struct_stock is None else struct_stock

    # 2. OpenGraph / meta price
    if numeric_price <= 0:
        for meta_sel in (
            "meta[property='product:price:amount']",
            "meta[property='og:price:amount']",
            "meta[itemprop='price']",
        ):
            m_tag = soup.select_one(meta_sel)
            if m_tag and m_tag.get("content"):
                val = clean_numeric_price(m_tag["content"])
                if val > 0:
                    numeric_price = val
                    price_raw = m_tag["content"]
                    price_source = "json-ld"
                    c_tag = soup.select_one(
                        "meta[property='product:price:currency'], meta[property='og:price:currency'], meta[itemprop='priceCurrency']"
                    )
                    if c_tag and c_tag.get("content"):
                        currency = str(c_tag["content"]).upper()
                    break

    # 3. Strip clutter for table / scoped DOM / text extraction
    for clutter in soup.select(
        "script, style, noscript, svg, iframe, header, footer, nav, aside, "
        ".related, .upsells, .cross-sells, [class*='related'], [class*='recommend'], "
        "[class*='upsell'], [class*='sidebar'], [class*='footer'], [class*='header'], "
        "[class*='navbar'], [class*='menu'], [class*='cookie'], [class*='newsletter'], [class*='review']"
    ):
        clutter.decompose()

    table_pairs: list[str] = []
    for tr in soup.select("table tr"):
        cells = [" ".join(c.get_text().split()) for c in tr.select("th, td")]
        if len(cells) >= 2 and len(cells[0]) < 40 and len(cells[1]) < 160:
            table_pairs.append(f"{cells[0]}: {cells[1]}")
    table_text = " | ".join(table_pairs[:20])

    main_root = soup.select_one(
        ".product, .entry-summary, .summary, #product, main, [class*='pdp-block'], [class*='product-detail']"
    ) or soup.body or soup
    main_text = " ".join(main_root.get_text(" ").split())[:2400]

    # Check table stock & price
    stock_row_match = re.search(r"(?:^|\|\s*)(?:In\s*Stock|Availability|Stock)\s*:\s*([^|]+)", table_text, re.IGNORECASE)
    if stock_row_match and struct_stock is None:
        st_val = stock_row_match.group(1).strip().lower()
        if any(w in st_val for w in ("no", "out of stock", "sold out", "0")):
            in_stock = False
        elif any(w in st_val for w in ("yes", "in stock", "available")):
            in_stock = True

    if numeric_price <= 0:
        price_row_match = re.search(r"(?:^|\|\s*)Price\s*:\s*([^|]+)", table_text, re.IGNORECASE)
        if price_row_match:
            price_raw = price_row_match.group(1).strip()
            numeric_price = clean_numeric_price(price_raw)
            if numeric_price > 0:
                price_source = "scoped-dom"
                currency = infer_currency(price_raw)

    if numeric_price <= 0:
        for sel in (
            ".summary p.price ins .woocommerce-Price-amount",
            ".summary p.price .woocommerce-Price-amount",
            ".entry-summary p.price .woocommerce-Price-amount",
            ".product-info-price .price",
            ".product__price",
        ):
            el = soup.select_one(sel)
            if el:
                txt = el.get_text(strip=True)
                cand = clean_numeric_price(txt)
                if cand > 0:
                    numeric_price = cand
                    price_raw = txt
                    price_source = "scoped-dom"
                    currency = infer_currency(txt)
                    break

    if numeric_price <= 0:
        m = re.search(
            r"(?:Rs\.?|LKR|රු\.?)\s*[\d,]+(?:\.\d+)?|(?:\$|USD|EUR|€|GBP|£)\s*[\d,]+(?:\.\d+)?",
            main_text,
            re.IGNORECASE,
        )
        if m:
            price_raw = m.group(0)
            numeric_price = clean_numeric_price(price_raw)
            if numeric_price > 0:
                price_source = "scoped-dom"
                currency = infer_currency(price_raw)

    if struct_stock is None and not stock_row_match:
        main_lower = main_text.lower()
        if "out of stock" in main_lower or "sold out" in main_lower:
            in_stock = False

    if numeric_price <= 0:
        return None

    meta_desc = soup.select_one("meta[name='description']")
    snippet = " ".join((meta_desc.get("content") or "").split())[:250] if meta_desc and meta_desc.get("content") else main_text[:220]

    return {
        "store": domain,
        "title": title,
        "price": numeric_price,
        "currency": currency,
        "in_stock": in_stock,
        "stock_quantity": None,
        "snippet": snippet,
        "url": product_url,
        "matched_item": matched_item,
        "screenshot_path": None,
        "price_source": price_source or "scoped-dom",
    }


async def inspect_product_page_async(
    context: BrowserContext,
    product_url: str,
    store_name: str = "",
    matched_item: str | None = None,
    capture_screenshot: bool = True,
) -> dict:
    """Navigate to a product page, run 2-Tier Hybrid Extraction, and capture an annotated proof screenshot."""
    page = await context.new_page()
    await _STEALTH.apply_stealth_async(page)
    fallback_curr = default_currency()
    domain = store_name or urlparse(product_url).netloc.lower().removeprefix("www.")

    try:
        await page.goto(product_url, timeout=25000, wait_until="domcontentloaded")
        try:
            await page.wait_for_selector(
                ".pdp-price, .woocommerce-Price-amount, table, .product, .entry-summary, main",
                timeout=7000,
            )
        except Exception:
            pass
        # Allow SPA dynamic price hydration (Daraz / React storefronts)
        if "daraz." in product_url.lower():
            try:
                await page.wait_for_selector(".pdp-price, [class*='pdp-price']", timeout=5000)
            except Exception:
                pass
            await page.wait_for_timeout(400)

        page_ctx = await _extract_clean_product_context_async(page)
        title = page_ctx.get("heading") or page_ctx.get("title") or await page.title()

        # ── Tier 1: Structured JSON-LD / Meta Tags (0 LLM tokens) ──
        numeric_price, struct_curr, struct_stock, price_raw = await _extract_structured_price_async(page)
        price_source = "json-ld" if numeric_price > 0 else None

        in_stock = True if struct_stock is None else struct_stock
        stock_quantity: int | None = None
        snippet: str | None = None
        currency = struct_curr or fallback_curr

        # ── Tier 1b: Deterministic Scoped DOM / Table / Regex (0 LLM tokens) ──
        if numeric_price <= 0:
            dom_price, dom_raw, dom_stock = await _extract_scoped_dom_fallback_async(page, page_ctx)
            if dom_price > 0:
                numeric_price = dom_price
                price_raw = dom_raw
                in_stock = dom_stock
                price_source = "scoped-dom"
                currency = infer_currency(dom_raw)

        # ── Tier 2 (Last Resort): Cleaned Page Text -> 1 Structured LLM Call ──
        if numeric_price <= 0:
            llm_data = await asyncio.to_thread(_extract_via_llm_text, product_url, page_ctx, fallback_curr)
            llm_price = clean_numeric_price(llm_data.get("price") or llm_data.get("price_text"))
            if llm_price > 0:
                numeric_price = llm_price
                price_raw = str(llm_data.get("price_text") or llm_price)
                price_source = "llm-text"
                if llm_data.get("title"):
                    title = str(llm_data["title"]).strip()
                if llm_data.get("currency"):
                    currency = infer_currency(str(llm_data["currency"]))
                if isinstance(llm_data.get("in_stock"), bool):
                    in_stock = llm_data["in_stock"]
                if isinstance(llm_data.get("stock_quantity"), int) and llm_data["stock_quantity"] > 0:
                    stock_quantity = llm_data["stock_quantity"]
                if llm_data.get("snippet"):
                    snippet = str(llm_data["snippet"]).strip()[:250]

        # ── Tier 2b (Optional): Vision LLM Fallback on Screenshot ──
        if numeric_price <= 0 and os.getenv("ENABLE_VISION_FALLBACK", "").lower() in ("1", "true", "yes"):
            raw_png = await page.screenshot(full_page=False)
            vis_data = await asyncio.to_thread(_extract_via_llm_vision, product_url, raw_png, fallback_curr)
            vis_price = clean_numeric_price(vis_data.get("price") or vis_data.get("price_text"))
            if vis_price > 0:
                numeric_price = vis_price
                price_raw = str(vis_data.get("price_text") or vis_price)
                price_source = "llm-vision"
                if vis_data.get("title"):
                    title = str(vis_data["title"]).strip()
                if isinstance(vis_data.get("in_stock"), bool):
                    in_stock = vis_data["in_stock"]
                if vis_data.get("snippet"):
                    snippet = str(vis_data["snippet"]).strip()[:250]

        # Refine stock status from explicit table or main product text when JSON-LD didn't specify
        if struct_stock is None and price_source in ("json-ld", "scoped-dom"):
            _, _, dom_stock = await _extract_scoped_dom_fallback_async(page, page_ctx)
            in_stock = dom_stock

        # Extract snippet if not populated by LLM
        if not snippet:
            meta_desc = page.locator("meta[name='description']").first
            if await meta_desc.count() > 0:
                c_attr = (await meta_desc.get_attribute("content") or "").strip()
                if c_attr:
                    snippet = re.sub(r"\s+", " ", c_attr)[:250]
            if not snippet and page_ctx.get("mainText"):
                snippet = page_ctx["mainText"][:220]

        screenshot_path = None
        if capture_screenshot and numeric_price > 0:
            screenshot_path = await _capture_annotated_screenshot_async(
                page=page,
                store_name=domain,
                product_title=title,
                numeric_price=numeric_price,
                currency=currency,
                in_stock=in_stock,
                price_text_hint=str(price_raw or ""),
            )

        # Extract clean product photo URL (og:image / main product gallery img)
        image_url = None
        try:
            image_url = await page.evaluate("""() => {
                const og = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.getAttribute('content');
                if (og && /^https?:/i.test(og)) return og;
                const selectors = [
                    '.woocommerce-product-gallery__image img',
                    '.product-gallery img',
                    '.pdp-mod-common-image img',
                    '[class*="product"] img',
                    'main img',
                ];
                for (const sel of selectors) {
                    for (const img of document.querySelectorAll(sel)) {
                        const src = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src');
                        if (!src || src.startsWith('data:')) continue;
                        const rect = img.getBoundingClientRect();
                        if (rect.width >= 100 && rect.height >= 100) return src;
                    }
                }
                return og || null;
            }""")
            if image_url and not image_url.startswith("http"):
                from urllib.parse import urljoin
                image_url = urljoin(product_url, image_url)
        except Exception:
            image_url = None

        return {
            "store": domain,
            "title": title,
            "price": numeric_price,
            "currency": currency,
            "in_stock": in_stock,
            "stock_quantity": stock_quantity,
            "snippet": snippet,
            "url": product_url,
            "matched_item": matched_item,
            "image_url": image_url,
            "screenshot_path": screenshot_path,
            "price_source": price_source or "unmatched",
        }
    except Exception as e:
        return {
            "store": domain,
            "url": product_url,
            "price": 0.0,
            "error": f"Failed to inspect page: {type(e).__name__}: {e}",
        }
    finally:
        await page.close()


def upsert_offer_to_blackboard(offer_data: dict) -> ProductOffer | None:
    """Validate and save a scraped offer with price > 0 to artifacts['offers']."""
    price = clean_numeric_price(offer_data.get("price"))
    if price <= 0:
        return None

    in_stock = bool(offer_data.get("in_stock", True))
    stock_qty = offer_data.get("stock_quantity")
    normalized_stock_qty = None if (in_stock and stock_qty == 0) else stock_qty

    offer = ProductOffer(
        store=offer_data.get("store") or urlparse(offer_data.get("url", "")).netloc,
        title=offer_data.get("title") or "Product",
        price=price,
        currency=offer_data.get("currency") or default_currency(),
        in_stock=in_stock,
        stock_quantity=normalized_stock_qty,
        url=offer_data["url"],
        snippet=offer_data.get("snippet"),
        matched_item=offer_data.get("matched_item"),
        image_url=offer_data.get("image_url"),
        screenshot_path=offer_data.get("screenshot_path"),
        price_source=offer_data.get("price_source"),
    )

    norm_key = (offer.store.strip().lower(), offer.url.strip().rstrip("/"))
    for i, existing in enumerate(artifacts["offers"]):
        existing_key = (existing.store.strip().lower(), existing.url.strip().rstrip("/"))
        if existing_key == norm_key:
            artifacts["offers"][i] = offer
            return offer

    artifacts["offers"].append(offer)
    return offer


def _to_screenshot_url(screenshot_path: str | None) -> str | None:
    """Convert a local `data/screenshots/file.png` path into `/screenshots/file.png`."""
    if not screenshot_path:
        return None
    filename = os.path.basename(screenshot_path.replace("\\", "/"))
    return f"/screenshots/{filename}" if filename else None


async def _scrape_single_store_worker_async(
    get_browser,
    http_client: httpx.AsyncClient,
    semaphore: asyncio.Semaphore,
    store: DiscoveredStore,
    search_query: str,
    max_products: int = MAX_PRODUCTS_PER_STORE,
    capture_screenshots: bool = True,
) -> dict:
    """Isolated async worker for one store: HTTP fast-path first, lazy Playwright fallback for SPAs."""
    async with semaphore:
        context: BrowserContext | None = None
        store_domain = urlparse(store.url).netloc.lower().removeprefix("www.")
        store_id = store_domain or store.name.lower()
        inspected_offers = []
        in_stock_count = 0

        async def _ensure_context() -> BrowserContext:
            nonlocal context
            if context is None:
                browser = await get_browser()
                context = await browser.new_context(
                    user_agent=_USER_AGENT,
                    viewport={"width": 1280, "height": 860},
                )
                if not capture_screenshots:
                    await _apply_fast_routing(context)
            return context

        emit_event({
            "type": "worker_update",
            "store_id": store_id,
            "name": store.name,
            "base_url": store.url,
            "status": "searching",
        })

        try:
            # Step 3A: Reflective Search Loop (bounded timeout so 1 slow store never stalls the batch)
            tier_used, candidates = await asyncio.wait_for(
                _reflective_search_store_async(
                    ensure_context=_ensure_context,
                    http_client=http_client,
                    store=store,
                    target_item=search_query,
                    must_not_be=_ACTIVE_REJECT_TERMS or None,
                    max_attempts=3,
                ),
                timeout=STORE_WORKER_TIMEOUT_SECONDS,
            )

            if not candidates:
                emit_event({
                    "type": "worker_update",
                    "store_id": store_id,
                    "status": "failed",
                    "success": False,
                    "error": "No matching products found",
                })
            else:
                emit_event({
                    "type": "worker_update",
                    "store_id": store_id,
                    "status": "extracting",
                    "product_url": candidates[0]["url"],
                    "title": candidates[0].get("title") or "",
                })

            for cand in candidates[: max(max_products * 2, 4)]:
                details = None
                if not capture_screenshots:
                    details = await _inspect_product_httpx_async(
                        client=http_client,
                        product_url=cand["url"],
                        store_name=store_domain,
                        matched_item=search_query,
                    )
                if details is None:
                    ctx = await _ensure_context()
                    details = await inspect_product_page_async(
                        context=ctx,
                        product_url=cand["url"],
                        store_name=store_domain,
                        matched_item=search_query,
                        capture_screenshot=capture_screenshots,
                    )
                saved = upsert_offer_to_blackboard(details)
                if saved is not None:
                    inspected_offers.append(saved.model_dump())
                    emit_event({
                        "type": "worker_update",
                        "store_id": store_id,
                        "status": "done",
                        "success": True,
                        "in_stock": bool(saved.in_stock),
                        "title": saved.title,
                        "snippet": saved.snippet or "",
                        "price": saved.price,
                        "currency": saved.currency,
                        "stock": "In Stock" if saved.in_stock else "Out of Stock",
                        "stock_quantity": saved.stock_quantity,
                        "product_url": saved.url,
                        "image_url": saved.image_url,
                        "screenshot_url": _to_screenshot_url(saved.screenshot_path),
                    })
                    if saved.in_stock:
                        in_stock_count += 1
                    if in_stock_count >= max_products:
                        break

            if candidates and not inspected_offers:
                emit_event({
                    "type": "worker_update",
                    "store_id": store_id,
                    "status": "failed",
                    "success": False,
                    "error": "No valid priced offers found",
                })

            return {
                "store": store.name,
                "domain": store_domain,
                "tier_used": tier_used,
                "candidates_found": len(candidates),
                "valid_offers_saved": len(inspected_offers),
                "offers": inspected_offers,
            }
        except Exception as e:
            emit_event({
                "type": "worker_update",
                "store_id": store_id,
                "status": "failed",
                "success": False,
                "error": f"{type(e).__name__}: {e}",
            })
            return {
                "store": store.name,
                "domain": store_domain,
                "tier_used": "ERROR",
                "candidates_found": 0,
                "valid_offers_saved": 0,
                "error": f"{type(e).__name__}: {e}",
            }
        finally:
            if context is not None:
                await context.close()


async def scrape_all_stores_async(
    item: str,
    region: str = "Sri Lanka",
    force_refresh_stores: bool = False,
    max_products_per_store: int = MAX_PRODUCTS_PER_STORE,
    capture_screenshots: bool = True,
) -> dict:
    """Discover/reuse stores and scrape them concurrently using HTTP fast-path + lazy async Playwright pool."""
    t0 = time.perf_counter()
    stores = await asyncio.to_thread(ensure_discovered_stores, item, region, force_refresh_stores)

    emit_event({
        "type": "stores_discovered",
        "stores": [
            {
                "store_id": urlparse(s.url).netloc.lower().removeprefix("www.") or s.name.lower(),
                "name": s.name,
                "base_url": s.url,
            }
            for s in stores
        ],
    })

    semaphore = asyncio.Semaphore(MAX_CONCURRENT_STORES)
    browser_lock = asyncio.Lock()
    pw_ctx = None
    browser_inst: Browser | None = None

    _CHROMIUM_ARGS = [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-software-rasterizer",
    ]

    async def _get_browser() -> Browser:
        nonlocal pw_ctx, browser_inst
        async with browser_lock:
            if browser_inst is None:
                pw_ctx = await async_playwright().start()
                browser_inst = await pw_ctx.chromium.launch(headless=True, args=_CHROMIUM_ARGS)
            return browser_inst

    try:
        async with httpx.AsyncClient(
            headers={"User-Agent": _USER_AGENT},
            follow_redirects=True,
        ) as http_client:
            tasks = [
                _scrape_single_store_worker_async(
                    get_browser=_get_browser,
                    http_client=http_client,
                    semaphore=semaphore,
                    store=store,
                    search_query=item,
                    max_products=max_products_per_store,
                    capture_screenshots=capture_screenshots,
                )
                for store in stores
            ]
            store_reports = await asyncio.gather(*tasks)
    finally:
        if browser_inst is not None:
            await browser_inst.close()
        if pw_ctx is not None:
            await pw_ctx.stop()

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "item": item,
        "region": region,
        "elapsed_seconds": elapsed,
        "stores_searched": len(stores),
        "total_valid_offers": len(artifacts.get("offers", [])),
        "store_reports": store_reports,
    }


async def inspect_single_url_async(product_url: str, store_name: str = "") -> dict:
    """Helper to inspect a single product URL standalone (with stealth + screenshot)."""
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        )
        context = await browser.new_context(
            user_agent=_USER_AGENT,
            viewport={"width": 1280, "height": 860},
        )
        try:
            return await inspect_product_page_async(
                context=context,
                product_url=product_url,
                store_name=store_name,
                capture_screenshot=True,
            )
        finally:
            await context.close()
            await browser.close()


async def _extract_store_contact_info_async(
    browser: Browser,
    semaphore: asyncio.Semaphore,
    store: dict,
) -> dict:
    """Visit a store homepage (+ contact link if present) to extract address, phone, email, and screenshot."""
    name = store.get("name") or "Store"
    base_url = (store.get("url") or store.get("base_url") or "").strip()
    domain = urlparse(base_url).netloc.lower().removeprefix("www.")
    store_id = domain or _slugify(name)

    async with semaphore:
        context = await browser.new_context(
            user_agent=_USER_AGENT,
            viewport={"width": 1280, "height": 860},
        )
        page = await context.new_page()
        await _STEALTH.apply_stealth_async(page)
        try:
            await page.goto(base_url, wait_until="domcontentloaded", timeout=15000)
            await page.wait_for_timeout(800)

            _SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
            shot_path = _SCREENSHOT_DIR / f"store_{_slugify(store_id)}.png"
            await page.screenshot(path=str(shot_path))
            screenshot_url = _to_screenshot_url(str(shot_path))

            info = await page.evaluate("""() => {
                const tels = [...document.querySelectorAll('a[href^="tel:"]')].map(a => a.getAttribute('href').replace('tel:', '').trim());
                const mails = [...document.querySelectorAll('a[href^="mailto:"]')].map(a => a.getAttribute('href').replace('mailto:', '').split('?')[0].trim());
                const contactLink = [...document.querySelectorAll('a[href]')].find(a => /contact/i.test(a.textContent || '') || /contact/i.test(a.getAttribute('href') || ''));
                const footerText = (document.querySelector('footer')?.innerText || '').slice(0, 1200);
                const bodyText = (document.body?.innerText || '').slice(0, 1200);
                return {
                    tels: [...new Set(tels)].filter(Boolean),
                    mails: [...new Set(mails)].filter(Boolean),
                    contactHref: contactLink ? contactLink.href : null,
                    text: (footerText + "\\n" + bodyText).slice(0, 2000),
                };
            }""")

            contact_text = info.get("text") or ""
            tels = info.get("tels") or []
            mails = info.get("mails") or []

            # Visit /contact page briefly if phone or email wasn't on the homepage
            if (not tels or not mails) and info.get("contactHref"):
                try:
                    await page.goto(info["contactHref"], wait_until="domcontentloaded", timeout=10000)
                    await page.wait_for_timeout(500)
                    c_info = await page.evaluate("""() => {
                        const tels = [...document.querySelectorAll('a[href^="tel:"]')].map(a => a.getAttribute('href').replace('tel:', '').trim());
                        const mails = [...document.querySelectorAll('a[href^="mailto:"]')].map(a => a.getAttribute('href').replace('mailto:', '').split('?')[0].trim());
                        return {
                            tels: [...new Set(tels)].filter(Boolean),
                            mails: [...new Set(mails)].filter(Boolean),
                            text: (document.body?.innerText || '').slice(0, 1800),
                        };
                    }""")
                    tels = list(dict.fromkeys(tels + (c_info.get("tels") or [])))
                    mails = list(dict.fromkeys(mails + (c_info.get("mails") or [])))
                    contact_text = (c_info.get("text") or "") + "\n" + contact_text
                except Exception:
                    pass

            address = None
            phone = tels[0] if tels else None
            email = mails[0] if mails else None
            summary = store.get("reason") or ""

            # 1 compact LLM call to extract clean physical address/phone/email/summary
            try:
                prompt = (
                    f"Extract store contact details for '{name}' ({base_url}) from this text.\n"
                    'Return ONLY JSON: {"address": str|null, "phone": str|null, "email": str|null, "summary": str}\n'
                    f"Known phones: {tels[:3]} | Known emails: {mails[:3]}\n"
                    f"Text:\n{contact_text[:1800]}"
                )
                resp = call_llm([{"role": "user", "content": prompt}])
                raw = resp.content.strip()
                clean = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.MULTILINE).strip()
                start = clean.find("{")
                parsed, _ = json.JSONDecoder().raw_decode(clean[start:] if start != -1 else clean)
                address = parsed.get("address") or address
                phone = parsed.get("phone") or phone
                email = parsed.get("email") or email
                summary = parsed.get("summary") or summary
            except Exception:
                pass

            payload = {
                "type": "store_details",
                "store_id": store_id,
                "name": name,
                "base_url": base_url,
                "reason": store.get("reason") or "",
                "address": address,
                "phone": phone,
                "email": email,
                "summary": summary,
                "screenshot_url": screenshot_url,
                "reachable": True,
                "status": "done",
            }
            emit_event(payload)
            return payload
        except Exception as exc:
            payload = {
                "type": "store_details",
                "store_id": store_id,
                "name": name,
                "base_url": base_url,
                "reason": store.get("reason") or "",
                "address": None,
                "phone": None,
                "email": None,
                "summary": f"Could not reach site ({type(exc).__name__})",
                "screenshot_url": None,
                "reachable": False,
                "status": "failed",
            }
            emit_event(payload)
            return payload
        finally:
            await context.close()


async def discover_stores_with_details_async(
    query: str,
    region: str = "Sri Lanka",
    max_stores: int = 6,
) -> list[dict]:
    """Discover top stores for a query and scrape their contact info + homepage screenshots in parallel."""
    llm_stores, search_stores = await asyncio.gather(
        asyncio.to_thread(_discover_stores_via_llm, query, region, max_stores),
        asyncio.to_thread(_discover_stores_via_search, query, region, max_stores),
    )

    deduped = []
    seen = set()
    for s in llm_stores + search_stores:
        url = (s.get("url") or "").strip()
        if not url:
            continue
        domain = urlparse(url).netloc.lower().removeprefix("www.")
        if domain and domain not in seen:
            seen.add(domain)
            deduped.append({
                "store_id": domain,
                "name": s.get("name") or domain,
                "url": url,
                "reason": s.get("reason") or "",
            })
        if len(deduped) >= max_stores:
            break

    emit_event({
        "type": "stores_discovery_list",
        "stores": [
            {
                "store_id": s["store_id"],
                "name": s["name"],
                "base_url": s["url"],
                "reason": s["reason"],
                "status": "scanning",
            }
            for s in deduped
        ],
    })

    if not deduped:
        emit_event({"type": "store_discovery_complete", "stores": []})
        return []

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        )
        semaphore = asyncio.Semaphore(MAX_CONCURRENT_STORES)
        try:
            results = await asyncio.gather(
                *[_extract_store_contact_info_async(browser, semaphore, s) for s in deduped]
            )
        finally:
            await browser.close()

    emit_event({"type": "store_discovery_complete", "stores": results})
    return results


_ACTIVE_REJECT_TERMS: list[str] = []


def set_reject_terms(terms: list[str] | None) -> None:
    global _ACTIVE_REJECT_TERMS
    _ACTIVE_REJECT_TERMS = [t.strip().lower() for t in (terms or []) if t and t.strip()]


async def discover_stores_step2_async(
    item: str,
    region: str = "Sri Lanka",
    category: str = "electronics",
    max_stores: int = 6,
    exclude_domains: Optional[list[str]] = None,
) -> list[dict]:
    """Guided Step 2: Dynamically discover top candidate stores via Google Search + LLM for ANY product."""
    deduped: list[dict] = []
    excluded = {
        d.strip().lower().removeprefix("www.")
        for d in (exclude_domains or [])
        if d and d.strip()
    }
    seen: set[str] = set(excluded)

    # Keep known search templates for verified stores if Google/LLM discovers them
    seed_by_domain = {
        urlparse(s.url).netloc.lower().removeprefix("www."): s
        for s in get_seed_stores(region)
    }

    async def _safe_call(fn, *args, timeout_sec: float = 10.0) -> list[dict]:
        try:
            return await asyncio.wait_for(asyncio.to_thread(fn, *args), timeout=timeout_sec)
        except Exception as e:
            print(f"⚠️  Store discovery helper timed out/failed ({fn.__name__}): {e}")
            return []

    # Run fast Google Search (Serper ~300ms) first; fetch extra candidates when excluding already-checked stores
    fetch_limit = max_stores + len(excluded)
    search_stores = await _safe_call(_discover_stores_via_search, item, region, fetch_limit, timeout_sec=7.0)
    new_from_search = [
        s for s in search_stores
        if urlparse((s.get("url") or "").strip()).netloc.lower().removeprefix("www.") not in excluded
    ]
    llm_stores: list[dict] = []
    if len(new_from_search) < 4:
        llm_stores = await _safe_call(
            _discover_stores_via_llm, item, region, max_stores, list(excluded) or None, timeout_sec=10.0
        )

    for s in search_stores + llm_stores:
        url = (s.get("url") or "").strip()
        if not url:
            continue
        domain = urlparse(url).netloc.lower().removeprefix("www.")
        if domain and domain not in seen:
            seen.add(domain)
            seed = seed_by_domain.get(domain)
            deduped.append({
                "store_id": domain,
                "name": seed.name if seed else (s.get("name") or domain),
                "base_url": seed.url if seed else url,
                "reason": s.get("reason") or "",
                "search_url_template": (seed.search_url_template if seed else None) or s.get("search_url_template"),
            })
        if len(deduped) >= max_stores:
            break

    # Only fall back to hobbyist component seeds if Google+LLM found < 2 stores AND query is clearly DIY components
    diy_terms = ("arduino", "esp32", "esp8266", "raspberry", "servo", "sensor", "stm32", "atmega", "oled", "motor driver")
    is_diy = (category or "").lower() in ("robotics", "microcontroller", "components") or any(
        t in (item or "").lower() for t in diy_terms
    )
    if len(deduped) < 2 and is_diy:
        for s in get_seed_stores(region):
            domain = urlparse(s.url).netloc.lower().removeprefix("www.")
            if domain and domain not in seen:
                seen.add(domain)
                deduped.append({
                    "store_id": domain,
                    "name": s.name,
                    "base_url": s.url,
                    "reason": s.reason or "",
                    "search_url_template": s.search_url_template,
                })
            if len(deduped) >= max_stores:
                break

    return deduped


def run_async(coro):
    """Run an async coroutine safely from synchronous code (even if an event loop exists)."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop and loop.is_running():
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(asyncio.run, coro).result()
    return asyncio.run(coro)
