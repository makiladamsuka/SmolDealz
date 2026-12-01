import os
from typing import Any, Optional
from dotenv import load_dotenv

load_dotenv()

# Must be set BEFORE importing smolagents / litellm
os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"

import litellm
from smolagents import LiteLLMModel

litellm.suppress_debug_info = True
litellm.set_verbose = False

_DEFAULT_MODEL_ID = os.getenv("OPENROUTER_MODEL", "openrouter/openrouter/free")
_DEFAULT_API_KEY = os.getenv("OPENROUTER_API_KEY")

model = LiteLLMModel(
    model_id=_DEFAULT_MODEL_ID,
    api_key=_DEFAULT_API_KEY,
)

_override_model: Optional[LiteLLMModel] = None


def set_llm_override(api_key: Optional[str] = None, model_id: Optional[str] = None) -> None:
    """Temporarily override the active LLM for a WebSocket run (in memory only)."""
    global _override_model
    clean_key = (api_key or "").strip() or None
    clean_model = (model_id or "").strip() or None

    if not clean_key and not clean_model:
        _override_model = None
        return

    _override_model = LiteLLMModel(
        model_id=clean_model or _DEFAULT_MODEL_ID,
        api_key=clean_key or _DEFAULT_API_KEY,
    )


def call_llm(messages: list[dict[str, Any]]):
    """Call the per-run override model if set, otherwise fall back to the default `.env` model."""
    active = _override_model or model
    return active(messages)
