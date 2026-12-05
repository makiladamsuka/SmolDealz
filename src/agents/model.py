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
litellm.num_retries = 0

_DEFAULT_MODEL_ID = os.getenv("OPENROUTER_MODEL", "openrouter/openrouter/free")
_DEFAULT_API_KEY = os.getenv("OPENROUTER_API_KEY")

model = LiteLLMModel(
    model_id=_DEFAULT_MODEL_ID,
    api_key=_DEFAULT_API_KEY,
    timeout=20,
    num_retries=0,
)

_override_model: Optional[LiteLLMModel] = None


_override_api_key: Optional[str] = None
_override_model_id: Optional[str] = None


def set_llm_override(api_key: Optional[str] = None, model_id: Optional[str] = None) -> None:
    """Temporarily override the active LLM for a WebSocket run (in memory only)."""
    global _override_model, _override_api_key, _override_model_id
    clean_key = (api_key or "").strip() or None
    clean_model = (model_id or "").strip() or None
    _override_api_key = clean_key
    _override_model_id = clean_model

    if not clean_key and not clean_model:
        _override_model = None
        return

    _override_model = LiteLLMModel(
        model_id=clean_model or _DEFAULT_MODEL_ID,
        api_key=clean_key or _DEFAULT_API_KEY,
        timeout=20,
        num_retries=0,
    )


class _LLMResponse:
    def __init__(self, content: str):
        self.content = content


def call_llm(messages: list[dict[str, Any]]):
    """Direct fail-fast LiteLLM call (no 60s smolagents 429 backoff), honoring per-run BYOK overrides."""
    model_id = _override_model_id or _DEFAULT_MODEL_ID
    api_key = _override_api_key or _DEFAULT_API_KEY
    resp = litellm.completion(
        model=model_id,
        api_key=api_key,
        messages=messages,
        timeout=20,
        num_retries=0,
    )
    text = resp.choices[0].message.content or ""
    return _LLMResponse(text)
