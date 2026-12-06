"""
SmolDealz — Hugging Face Spaces Entrypoint (also runnable locally)

Run locally:
    .venv\\Scripts\\python.exe app.py
Then open:
    http://127.0.0.1:7860
"""

import os
import subprocess
import sys

import uvicorn


def _ensure_playwright_chromium() -> None:
    """Install Chromium binary on Hugging Face Spaces (no Dockerfile build step)."""
    if not os.getenv("SPACE_ID"):
        return
    print("[SmolDealz] Ensuring Playwright Chromium is installed...", flush=True)
    subprocess.run(
        [sys.executable, "-m", "playwright", "install", "chromium"],
        check=False,
    )


if __name__ == "__main__":
    os.environ.setdefault("HEADLESS", "true")
    _ensure_playwright_chromium()
    port = int(os.getenv("PORT", "7860"))
    uvicorn.run("src.server:app", host="0.0.0.0", port=port)
