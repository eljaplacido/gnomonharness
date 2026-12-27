"""Zero-dependency Python wrapper around `gnomon guard --from generic`.

Every adapter fails closed: tool calls run only when `gnomon guard` exits 0
with `decision == "allow"` (or when a caller-provided `on_ask` callback
explicitly approves an exit-3 `ask` decision). Malformed JSON, timeouts,
missing binaries, and unexpected exit codes raise `GnomonGuardError`.
"""

from __future__ import annotations

import functools
import json
import subprocess
from dataclasses import dataclass
from typing import Any, Callable, Mapping


class GnomonGuardError(RuntimeError):
    """Raised when gnomon guard cannot produce a valid decision (fail closed)."""


class GnomonGuardDenied(GnomonGuardError):
    """Raised when gnomon guard denies a tool call (exit 2)."""

    def __init__(self, decision: "GnomonGuardDecision") -> None:
        self.decision = decision
        super().__init__(
            f"gnomon guard denied ({decision.rule or 'policy'}): {decision.reason}"
        )


class GnomonGuardAsk(GnomonGuardError):
    """Raised when gnomon guard requires human approval (exit 3)."""

    def __init__(self, decision: "GnomonGuardDecision") -> None:
        self.decision = decision
        super().__init__(
            f"gnomon guard ask ({decision.rule or 'approval'}): {decision.reason}"
        )


@dataclass(frozen=True)
class GnomonGuardDecision:
    decision: str
    rule: str | None
    reason: str
    exit_code: int
    raw: dict[str, Any]

    @property
    def allowed(self) -> bool:
        return self.exit_code == 0 and self.decision == "allow"


OnAsk = str | Callable[[GnomonGuardDecision], bool]


def decide_tool_call(
    tool: str,
    tool_input: Mapping[str, Any] | dict[str, Any],
    *,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
) -> GnomonGuardDecision:
    """Evaluate one tool call via `gnomon guard --from generic`."""
    if not isinstance(tool, str) or not tool.strip():
        raise GnomonGuardError("tool must be a non-empty string")
    if not isinstance(role, str) or not role.strip():
        raise GnomonGuardError("role must be a non-empty string")
    if not isinstance(tool_input, Mapping):
        raise GnomonGuardError("tool_input must be a mapping/dict")

    argv = [gnomon_bin, "guard", "--from", "generic", "--role", role, "--dir", cwd]
    if session:
        argv.extend(["--session", session])
    if base:
        argv.extend(["--base", base])

    payload = json.dumps({"tool": tool, "input": dict(tool_input)})
    try:
        proc = subprocess.run(
            argv,
            input=payload,
            text=True,
            capture_output=True,
            timeout=timeout_s,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise GnomonGuardError(f"gnomon guard timed out after {timeout_s}s") from exc
    except OSError as exc:
        raise GnomonGuardError(f"could not invoke gnomon guard ({gnomon_bin}): {exc}") from exc

    stdout = proc.stdout.strip()
    if not stdout:
        raise GnomonGuardError(
            f"gnomon guard returned empty output (exit {proc.returncode}): {proc.stderr.strip()}"
        )
    try:
        raw = json.loads(stdout)
    except json.JSONDecodeError as exc:
        raise GnomonGuardError(
            f"gnomon guard returned invalid JSON (exit {proc.returncode}): {exc}"
        ) from exc

    if not isinstance(raw, dict) or not isinstance(raw.get("decision"), str):
        raise GnomonGuardError(
            f"gnomon guard returned unexpected payload (exit {proc.returncode})"
        )

    decision = GnomonGuardDecision(
        decision=raw["decision"],
        rule=raw.get("rule") if isinstance(raw.get("rule"), str) else None,
        reason=raw.get("reason") if isinstance(raw.get("reason"), str) else "",
        exit_code=proc.returncode,
        raw=raw,
    )
    return decision


def enforce_tool_call(
    tool: str,
    tool_input: Mapping[str, Any],
    *,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
    on_ask: OnAsk = "raise",
) -> GnomonGuardDecision:
    """Evaluate and enforce a tool call, failing closed on deny/ask/error."""
    decision = decide_tool_call(
        tool,
        tool_input,
        role=role,
        cwd=cwd,
        gnomon_bin=gnomon_bin,
        session=session,
        base=base,
        timeout_s=timeout_s,
    )
    if decision.allowed:
        return decision
    if decision.exit_code == 2 or decision.decision == "deny":
        raise GnomonGuardDenied(decision)
    if decision.exit_code == 3 or decision.decision == "ask":
        if callable(on_ask) and bool(on_ask(decision)):
            return decision
        raise GnomonGuardAsk(decision)
    raise GnomonGuardError(
        f"gnomon guard returned no allow decision (exit {decision.exit_code}, decision={decision.decision!r}): {decision.reason}"
    )


def _normalize_input(args: tuple[Any, ...], kwargs: dict[str, Any]) -> dict[str, Any]:
    if kwargs:
        return dict(kwargs)
    if len(args) == 1 and isinstance(args[0], Mapping):
        return dict(args[0])
    if len(args) == 1 and isinstance(args[0], str):
        return {"command": args[0]}
    return {"args": list(args)}


# ── Orchestrator adapters (duck-typed; zero third-party imports) ───────────


class _GuardedToolProxy:
    """Thin proxy preserving attributes of a LangGraph / CrewAI tool object."""

    def __init__(self, inner: Any, tool_name: str, enforce_kwargs: dict[str, Any]) -> None:
        self._inner = inner
        self._tool_name = tool_name
        self._enforce_kwargs = enforce_kwargs

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def _guard(self, tool_input: Mapping[str, Any]) -> None:
        enforce_tool_call(self._tool_name, tool_input, **self._enforce_kwargs)

    def invoke(self, tool_input: Any, *args: Any, **kwargs: Any) -> Any:
        payload = dict(tool_input) if isinstance(tool_input, Mapping) else {"value": tool_input}
        self._guard(payload)
        if hasattr(self._inner, "invoke"):
            return self._inner.invoke(tool_input, *args, **kwargs)
        return self._inner(tool_input, *args, **kwargs)

    def _run(self, *args: Any, **kwargs: Any) -> Any:
        self._guard(_normalize_input(args, kwargs))
        return self._inner._run(*args, **kwargs)

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        self._guard(_normalize_input(args, kwargs))
        return self._inner(*args, **kwargs)


def wrap_langgraph_tool(
    tool: Any,
    *,
    tool_name: str | None = None,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
    on_ask: OnAsk = "raise",
) -> Any:
    """Wrap a LangGraph / LangChain tool object (`.invoke` / callable) with gnomon guard."""
    name = tool_name or getattr(tool, "name", None) or getattr(tool, "__name__", "tool")
    opts = {
        "role": role,
        "cwd": cwd,
        "gnomon_bin": gnomon_bin,
        "session": session,
        "base": base,
        "timeout_s": timeout_s,
        "on_ask": on_ask,
    }
    if hasattr(tool, "invoke"):
        return _GuardedToolProxy(tool, str(name), opts)
    if callable(tool):
        @functools.wraps(tool)
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            enforce_tool_call(str(name), _normalize_input(args, kwargs), **opts)
            return tool(*args, **kwargs)
        return wrapped
    raise TypeError("wrap_langgraph_tool expects a callable or an object with .invoke()")


def crewai_before_tool_hook(
    *,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
    on_ask: OnAsk = "raise",
) -> Callable[[str, Mapping[str, Any]], GnomonGuardDecision]:
    """Return a pre-tool hook `hook(tool_name, tool_input)` for CrewAI loops."""
    def _hook(tool_name: str, tool_input: Mapping[str, Any]) -> GnomonGuardDecision:
        return enforce_tool_call(
            tool_name,
            tool_input,
            role=role,
            cwd=cwd,
            gnomon_bin=gnomon_bin,
            session=session,
            base=base,
            timeout_s=timeout_s,
            on_ask=on_ask,
        )
    return _hook


def wrap_crewai_tool(
    tool: Any,
    *,
    tool_name: str | None = None,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
    on_ask: OnAsk = "raise",
) -> Any:
    """Wrap a CrewAI BaseTool-like object (`._run` / callable) with gnomon guard."""
    name = tool_name or getattr(tool, "name", None) or getattr(tool, "__name__", "tool")
    opts = {
        "role": role,
        "cwd": cwd,
        "gnomon_bin": gnomon_bin,
        "session": session,
        "base": base,
        "timeout_s": timeout_s,
        "on_ask": on_ask,
    }
    if hasattr(tool, "_run"):
        return _GuardedToolProxy(tool, str(name), opts)
    if callable(tool):
        return wrap_langgraph_tool(tool, tool_name=str(name), **opts)
    raise TypeError("wrap_crewai_tool expects a callable or an object with ._run()")


def openai_agents_tool_guard(
    tool_name: str,
    *,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
    on_ask: OnAsk = "raise",
) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Decorator for OpenAI Agents SDK `@function_tool` functions (apply inside `@function_tool`)."""
    opts = {
        "role": role,
        "cwd": cwd,
        "gnomon_bin": gnomon_bin,
        "session": session,
        "base": base,
        "timeout_s": timeout_s,
        "on_ask": on_ask,
    }

    def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        @functools.wraps(fn)
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            enforce_tool_call(tool_name, _normalize_input(args, kwargs), **opts)
            return fn(*args, **kwargs)
        return wrapped

    return decorator


def openhands_action_guard(
    action: Mapping[str, Any],
    *,
    role: str,
    cwd: str = ".",
    gnomon_bin: str = "gnomon",
    session: str | None = None,
    base: str | None = None,
    timeout_s: float = 30.0,
    on_ask: OnAsk = "raise",
) -> GnomonGuardDecision:
    """Validate an OpenHands-style action dict (`{"action": ..., "args": {...}}`)."""
    if not isinstance(action, Mapping):
        raise GnomonGuardError("OpenHands action must be a mapping/dict")
    tool = action.get("action") or action.get("tool")
    if not isinstance(tool, str) or not tool.strip():
        raise GnomonGuardError("OpenHands action missing string 'action' or 'tool'")
    raw_args = action.get("args") if isinstance(action.get("args"), Mapping) else action.get("input")
    tool_input = dict(raw_args) if isinstance(raw_args, Mapping) else {}
    return enforce_tool_call(
        tool,
        tool_input,
        role=role,
        cwd=cwd,
        gnomon_bin=gnomon_bin,
        session=session,
        base=base,
        timeout_s=timeout_s,
        on_ask=on_ask,
    )
