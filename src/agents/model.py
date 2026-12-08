import os
import threading
from typing import Any, Optional
from dotenv import load_dotenv

load_dotenv()

# Must be set BEFORE importing smolagents / litellm
os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"

import litellm
from smolagents import LiteLLMModel

litellm.suppress_debug_info = True
litellm.set_verbose = False
litellm.num_retries = 0

def _resolve_default_api_key(model_id: str) -> Optional[str]:
    low = (model_id or "").lower()
    if low.startswith("groq/"):
        return os.getenv("GROQ_API_KEY") or os.getenv("OPENROUTER_API_KEY")
    if low.startswith("gemini/"):
        return os.getenv("GEMINI_API_KEY") or os.getenv("OPENROUTER_API_KEY")
    return os.getenv("OPENROUTER_API_KEY") or os.getenv("GROQ_API_KEY")


_DEFAULT_MODEL_ID = (
    os.getenv("LLM_MODEL")
    or os.getenv("OPENROUTER_MODEL")
    or ("groq/qwen/qwen3.8-27b" if os.getenv("GROQ_API_KEY") else "openrouter/nvidia/nemotron-3.5-lightning:free")
)
_DEFAULT_API_KEY = _resolve_default_api_key(_DEFAULT_MODEL_ID)

model = LiteLLMModel(
    model_id=_DEFAULT_MODEL_ID,
    api_key=_DEFAULT_API_KEY,
    timeout=20,
    num_retries=0,
)

# Thread-local overrides so concurrent step1_intent / step2_stores threads
# never collide with an in-flight step3_scrape thread's BYOK key or model.
_thread_local = threading.local()


def set_llm_override(api_key: Optional[str] = None, model_id: Optional[str] = None) -> None:
    """Temporarily override the active LLM for the current worker thread (in memory only)."""
    clean_key = (api_key or "").strip() or None
    clean_model = (model_id or "").strip() or None
    _thread_local.api_key = clean_key
    _thread_local.model_id = clean_model

    if not clean_key and not clean_model:
        _thread_local.model = None
        return

    resolved_model = clean_model or _DEFAULT_MODEL_ID
    _thread_local.model = LiteLLMModel(
        model_id=resolved_model,
        api_key=clean_key or _resolve_default_api_key(resolved_model),
        timeout=20,
        num_retries=0,
    )


class _LLMResponse:
    def __init__(self, content: str):
        self.content = content


def call_llm(messages: list[dict[str, Any]]):
    """Direct fail-fast LiteLLM call (no 60s smolagents 429 backoff), honoring per-thread BYOK overrides."""
    model_id = getattr(_thread_local, "model_id", None) or _DEFAULT_MODEL_ID
    api_key = getattr(_thread_local, "api_key", None) or _resolve_default_api_key(model_id)
    resp = litellm.completion(
        model=model_id,
        api_key=api_key,
        messages=messages,
        timeout=20,
        num_retries=0,
    )
    text = resp.choices[0].message.content or ""
    return _LLMResponse(text)
