# Design: Gnomon Mobile Mesh Extension

*2026-12-21. Extends the installable Mobile PWA (`site/mobile.html`) from a single-link handoff into a first-class multi-node & multi-endpoint Gnomon extension, without weakening any of the Six Rules.*

## Goals

1. **Scan & test on-phone:** Detect WebGPU/WASM capabilities, load an in-browser local model with zero server, and run a **~10s speed check** (tokens/sec + TTFT) matching `gnomon setup`.
2. **Simple actionable use cases:** 3-tap configurator (*Quick Code Q&A*, *Diff/Log Explainer*, *Security Patrol*, *24h Job Watchdog*, *Team Triage Node*) activating immediately on phone/cloud targets, or producing a reviewable `.gnomon/recipes/*.toml` for paired nodes.
3. **Persistent `/remote-control` mesh inside one shell:** Pair multiple `gnomon remote` computers (RTX 5090, GX10, laptop) via one-use `#k=` QR links **without redirecting away** from the PWA; inspect live Agent Network, remote terminal output, steering input, and one-tap pending approvals.
4. **Unified cloud/local endpoints:** Persistent multi-endpoint registry supporting **both** OpenAI `/v1/responses` (native SSE `response.output_text.delta` / `response.completed`) and `/v1/chat/completions`.

## Security Model: Opt-In Exact-Origin CORS

Cross-origin Mobile PWAs (e.g. `https://gnomonharness.com` talking to `https://<box>.ts.net`) cannot rely on third-party cookies on iOS Safari. Rather than weakening the dashboard's strict default, cross-origin access is **explicitly opt-in**:

- Flag: `gnomon remote --allow-mobile-origin <origin>` (repeatable).
- Validation (`normalizeAllowedMobileOrigin` in `packages/gnomon-cli/src/dashboard_server.ts`):
  - Accepts **only** exact `https://<host>[:port]` (or loopback `http://127.0.0.1[:port]` / `http://localhost[:port]` for local development and tests).
  - Rejects wildcards (`*`), paths, query strings, fragments, and embedded credentials.
- Default behavior (when `--allow-mobile-origin` is omitted) is **100% unchanged**: no CORS headers, `OPTIONS` returns `405 no preflight`, cross-origin requests return `403`.
- When matched, the server emits exact `Access-Control-Allow-Origin: <origin>` + `Vary: Origin`, answers `OPTIONS` preflight with `204`, and still enforces:
  1. Strict `Host` allowlist (DNS rebinding guard)
  2. One-use 192-bit `#k=` bootstrap exchange on `POST /auth`
  3. `Authorization: Bearer <token>` on every `/api/*` route
  4. Loopback-only binding (`127.0.0.1`) behind the operator's encrypted tunnel

## Verification

- Unit tests in `packages/gnomon-cli/src/remote.test.ts` verify wildcard/path/http rejection, `204` preflight, exact `ACAO` + `Vary: Origin`, cross-site `/auth` + Bearer `/api/meta`, and `401`/`403` enforcement for missing tokens or unlisted origins.
- Core invariance: `packages/gnomon-core/` and `.gnomon/` are untouched by this extension.
