# E-CONTEXT (Regime A — Default `steer_role = "system"`) — `#301` `[context] digest = true` vs `false` (v0.6.8, 2026-11-29)

**Headline verdict (pinned `v0.6.8` / `09c96aac4`, `qwen3.6-35b` local on GX10 via `llama-server :18080`, 8 sequential 10-hop tasks × 3 paired waves = 48 live cells, 0 apparatus failures):**
- **Null on default `steer_role = "system"` — and the mechanism explains *why* (a critical live-deployment finding!):**
  - Working-set trimming fired reliably on **48/48 cells** (`mean_trims = 3.0`, `mean_dropped = 18.0`), and `[context] digest = true` generated **9 digested steps per cell** (`0` in `off`).
  - Yet **early-hop fact recall (hops 1–3, trimmed out of the window) was identical to 4 decimal places:** `digest` **5.56% (4/72)** vs `off` **5.56% (4/72)**; full solves **0/24 vs 0/24**; hidden-test share **46.5% vs 47.9%** (delta **−1.4 pp**, `non-inferior`, sign-flip `p = 0.8750`).
  - **Root cause verified directly against `llama-server :18080`:** Qwen3's Jinja chat template (served by `llama-server`) **silently drops every mid-conversation `role: "system"` message** while still returning HTTP 200. Because no HTTP 400 error is returned, gnomon's `steerRoleAdapted` auto-fallback never triggers, leaving `[gnomon context digest]` (and `[gnomon context]` trim ledgers) completely invisible to the model under default `steer_role = "system"`.
  - **Companion Regime B (`steer_role = "user"`):** See [`../v068-context-steer-user-2026-11-29/`](../v068-context-steer-user-2026-11-29/) for the identical experiment with `steer_role = "user"` declared on `[endpoints.local]`, where `steerAsUser()` converts mid-conversation system notices into `role: "user"` messages so the model actually sees the digest.

## Secondary Code Finding Discovered During Analysis

Inspecting `resultFacts()` (`packages/gnomon-core/src/prompt_loop.ts:6040`) also showed that `read` tool lines carry line-number prefixes (`    1\tkey: value` or `1:a3|key: value`), so `kv = /^[A-Za-z_][\w.\-]{0,40}\s*[:=]\s*\S/` misses `key: value` lines on lines 2..N of `read` outputs (only line 1 is captured via `lines[0]`).

## Apparatus

- **Harness build:** `gnomon/0.6.8` (`09c96aac4`)
- **Surface hashes (one variable: `[context] digest = true` vs omitted):**
  - `off`: `29602f295500534bc87f7fdaae2cb50ef846844ceb5a2ba905dc6ec8725da8fe`
  - `digest`: `03a8f7cff49797bc8f5361b309b1a4dd90df62af3d4f7d0ec391cf580682cc25`
- **Window:** `[endpoints.local] max_context_tokens = 6200`, `[context] reserve_output = 1024`.
- **Tasks:** 8 sequential 10-hop pointer-chain config audits (`entry.cfg` → `next_file:` → … → `END`), 3 early facts in hops 1–3 + 3 late facts in hops 8–10. Pointer chaining prevents single-turn parallel batch reads (which `trimWorking()` evicts atomically as one unit).

## Artifacts

- Raw per-cell CSV & JSONL: [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- GBS-REPORTING v0.2 record: [`result.json`](result.json)
