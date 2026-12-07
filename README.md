# SmolDealz

SmolDealz is a multi-agent price and stock finder built with Hugging Face [`smolagents`](https://github.com/huggingface/smolagents), Playwright, FastAPI, and React. You tell it what you want to buy in plain English — like *"3x Ultrasonic Sensor HC-SR04 under Rs. 1500 in Sri Lanka"* — and it parses your constraints, discovers local stores, opens headless browsers in parallel to check live pages, and hands back the cheapest verified in-stock deal with a red-boxed screenshot as proof.

![SmolDealz home page](docs/screenshots/landing-dark.png)

---

## Why I built this

If you buy electronics components or hardware locally, comparing prices is annoying:

- Search engine snippets are constantly stale — a store shows up cheap on Google, then you click through and it's either out of stock or double the price.
- Store search bars return lookalikes. Search for an `HC-SR04` and half the results are waterproof `JSN-SR04T` modules or `HC-SR501` PIR sensors.
- Opening 5–6 tabs, checking unit prices, multiplying by quantity, and verifying stock takes way too long when you're putting together a parts list.

SmolDealz automates that loop while keeping you in control of the product spec and which stores get scraped.

---

## How it works

### 1. Ask in plain English
Start by typing what you need, including quantity, budget, or region. Casual messages stay conversational and don't accidentally kick off a scrape.

![Entering a natural-language search query](docs/screenshots/landing-light.png)

### 2. Confirm the parsed product
`IntentFinderAgent` strips out filler words, extracts quantity, region, category, and max budget, and generates a list of lookalike parts to exclude so scrapers don't pick the wrong item. You can edit the product name or adjust the quantity right in the card before moving on.

![Confirming product name, quantity, budget, and lookalike exclusions](docs/screenshots/step1-confirm.png)

### 3. Pick the stores to search
SmolDealz combines curated regional seed stores (e.g., `Tronic.lk`, `Duino.lk`, `Daraz.lk`, `Scion Electronics` for Sri Lanka) with live web discovery via Serper / DuckDuckGo. Toggle which stores you want checked, or paste any custom store URL directly.

![Selecting discovered stores or adding a custom URL](docs/screenshots/step2-stores.png)

### 4. Compare live results side by side
Once you hit **Start Search**, Playwright spins up concurrent headless Chromium sessions across the selected stores. Each worker runs a **Reflective Search** loop — if a store's search returns zero matches or irrelevant results, it rewrites the query and retries up to 3 times — and streams verified prices and stock back over WebSockets.

![Split-screen live comparison results and product inspector](docs/screenshots/hero-results.jpg)

### 5. Verify with visual proof
Before closing each browser context, Playwright injects red highlight boxes around the matched price and stock badge on the live page and captures a screenshot. Flip to the **Proof** tab in the inspector to verify the listing yourself, check the total for your quantity, save the deal, or jump straight to the store.

<p align="center">
  <img src="docs/screenshots/proof-inspector.jpg" alt="Annotated Playwright proof screenshot highlighting stock and price" width="520" />
</p>

---

## Keeping track of parts & keys

When you're sourcing multiple components across sessions, everything stays local in your browser:

- **Bookmarking deals:** Save verified winners to your shortlist with a running estimated total so you can compare a whole parts list before ordering.

![Saved Deals shortlist](docs/screenshots/saved-deals.png)

- **Reopening past runs:** Every search is cached in History — click any run to inspect the previous results immediately, or hit the refresh button to trigger a live re-scrape.

![Search History with cached results and one-click re-run](docs/screenshots/search-history.png)

- **Bring your own keys:** Configure your own Gemini, OpenRouter, or optional Serper API key along with your default region and currency in Settings. Keys stay strictly in browser `localStorage` and are forwarded per request — never persisted on the server.

![Settings for BYOK API keys and search defaults](docs/screenshots/settings-byok.png)

---

## The `smolagents` architecture

Under the hood, SmolDealz runs a modular multi-agent pipeline built on `smolagents.ToolCallingAgent`, coordinated through a shared in-memory blackboard (`src/state.py`):

```text
User Prompt ("3x Ultrasonic Sensor HC-SR04 under Rs. 1500 in Sri Lanka")
       │
       ▼
┌──────────────────────────────────────────────────────────┐
│  OrchestratorAgent (src/agents/orchestrator_agent.py)    │
│  Handles multi-turn chat, reuses discovered stores for   │
│  follow-up queries, or resets state on new regions       │
└──────────────────────────┬───────────────────────────────┘
                           │
         ┌─────────────────┼─────────────────┐
         ▼                 ▼                 ▼
┌─────────────────┐ ┌─────────────┐ ┌────────────────────┐
│ IntentFinder    │ │ ItemFinder  │ │ EvaluationAgent    │
│ Agent           │ │ Agent       │ │                    │
│                 │ │             │ │ • Filters OOS &    │
│ • Normalizes    │ │ • Discovers │ │   invalid prices   │
│   part numbers  │ │   stores    │ │ • Checks quantity  │
│ • Extracts qty, │ │ • Parallel  │ │   totals & budget  │
│   region, max   │ │   Playwright│ │ • Ranks cheapest   │
│ • Flags         │ │   workers   │ │   verified match   │
│   lookalikes    │ │ • Captures  │ │   → BestDeal       │
│   → UserIntent  │ │   proof PNG │ └────────────────────┘
└────────┬────────┘ └──────┬──────┘            ▲
         │                 │                   │
         └────────► Shared Blackboard ◄────────┘
                    (src/state.py: intent, stores, offers, best_deal)
```

### Scraping pipeline (`src/scraper.py`)
Sending raw HTML to an LLM for every page is slow and expensive, so extraction uses a tiered approach per worker:
1. **Structured data first** — parses `application/ld+json` (Schema.org `Product`) and OpenGraph metadata when present.
2. **Storefront heuristics** — handles common WooCommerce, Shopify, OpenCart, and SPA patterns directly via DOM selectors.
3. **LLM fallback** — for unusual layouts or JS-rendered pages, strips the page down to compact text/accessibility context and extracts structured `ProductOffer` fields.
4. **Annotated proof** — highlights the matched price and stock elements on the live page with CSS borders and saves a `.png` to `data/screenshots/`.

---

## Get started

### Prerequisites
- **Python 3.11+**
- **Node.js 20+**
- At least one LLM API key (**Gemini**, **OpenRouter**, or **Groq**)
- *(Optional)* A [Serper.dev](https://serper.dev) API key for faster Google store discovery

### 1. Clone & install backend
```bash
git clone https://github.com/makiladamsuka/SmolDealz.git
cd SmolDealz

python -m venv .venv

# Windows (PowerShell)
.venv\Scripts\Activate.ps1

# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
playwright install chromium
```

### 2. Configure environment variables
Copy `.env.example` to `.env` and fill in at least one LLM key (or leave it blank and enter your key later in **Settings**):

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY=your_gemini_api_key_here
# or OPENROUTER_API_KEY / GROQ_API_KEY
SERPER_API_KEY=your_serper_api_key_here   # optional
```

### 3. Run in development mode
Start the FastAPI backend on port `8000` and the Vite dev server on port `5173`:

```bash
# Terminal 1 — Backend
uvicorn src.server:app --host 0.0.0.0 --port 8000

# Terminal 2 — Frontend
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

### 4. Run as a single production server
Build the React app once and let FastAPI serve both the API and static UI on port `7860`:

```bash
cd frontend && npm install && npm run build && cd ..
uvicorn src.server:app --host 0.0.0.0 --port 7860
```

Open `http://127.0.0.1:7860`.

### 5. Run with Docker
```bash
docker build -t smoldealz .
docker run -p 7860:7860 --env-file .env smoldealz
```

---

## Tech stack
- **Agents:** Hugging Face `smolagents` (`ToolCallingAgent` + `@tool` definitions), Pydantic v2
- **Scraping:** Playwright (async Chromium + `playwright-stealth`), BeautifulSoup4, Serper / DuckDuckGo
- **Backend:** FastAPI, Uvicorn, WebSockets
- **Frontend:** React 19, Vite, Lucide icons
- **Deployment:** Multi-stage Docker
