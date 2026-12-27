# Gnomon Integrations (Zero-Dependency Adapters & SIEM Quickstart)

These standalone adapters live outside `packages/` so Gnomon's core harness remains zero-dependency while giving Python, TypeScript, and observability pipelines one-line integration hooks.

## What Is Here

| Path | Purpose | Runtime Dependencies |
|---|---|---|
| [`python/gnomon_guard.py`](python/gnomon_guard.py) | Thin pre-execution policy wrapper calling `gnomon guard --from generic` with duck-typed helpers for **LangGraph / LangChain**, **CrewAI**, **OpenAI Agents SDK**, and **OpenHands** | Python stdlib only |
| [`ts/gnomon-guard.mjs`](ts/gnomon-guard.mjs) + [`.d.ts`](ts/gnomon-guard.d.ts) | Thin ESM Node wrapper (`decideToolCall`, `guardToolExecutor`) for **Vercel AI SDK**, **OpenAI Agents JS**, and custom MCP/agent loops | Node stdlib only |
| [`siem/`](siem/README.md) | Starter OpenTelemetry Collector config & cursor-safe incremental export script for `gnomon audit export --format otlp` (PR `#416`) → **Jaeger**, **Grafana Tempo**, **Datadog**, **Splunk**, **Microsoft Sentinel** | `bash`, `curl`, `python3` or `jq` |

## Fail-Closed Contract

Both the Python and TypeScript wrappers call:

```bash
gnomon guard --from generic --role <role> --dir <cwd>
```

and send `{"tool": "<tool>", "input": <object>}` on stdin.

| Exit code | Meaning | Default wrapper behavior |
|---|---|---|
| `0` | `allow` | Proceeds to execute the tool |
| `2` | `deny` | Raises `GnomonGuardDenied` (never runs the tool) |
| `3` | `ask` | Raises `GnomonGuardAsk` (or calls custom `on_ask` handler; proceeds only if it returns `True`) |
| `10` / other / timeout / invalid JSON | No decision / error | Fails closed by raising `GnomonGuardError` |

## Quick Tests

```bash
python3 -m unittest discover -s integrations/python -v
node --test integrations/ts/gnomon-guard.test.mjs
bash -n integrations/siem/export-to-otel.sh
```
