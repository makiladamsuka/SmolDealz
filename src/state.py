from typing import Any, Callable, Optional

artifacts = {
    "intent":    {},   # UserIntent
    "stores":    [],   # List[DiscoveredStore]
    "offers":    [],   # List[ProductOffer]
    "best_deal": {},   # BestDeal
}

_emitter: Optional[Callable[[dict[str, Any]], None]] = None


def set_emitter(emit: Optional[Callable[[dict[str, Any]], None]]) -> None:
    """Register an active event emitter for the current pipeline run."""
    global _emitter
    _emitter = emit


def emit_event(event: dict[str, Any]) -> None:
    """Safely send an event to the active emitter, if one is registered."""
    if _emitter is not None:
        _emitter(event)


def reset_artifacts() -> None:
    """Reset the shared blackboard in-place between pipeline runs."""
    artifacts["intent"] = {}
    artifacts["stores"] = []
    artifacts["offers"] = []
    artifacts["best_deal"] = {}
