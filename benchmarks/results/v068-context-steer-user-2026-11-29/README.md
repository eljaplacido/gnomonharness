# E-CONTEXT (Regime B — `steer_role = "user"`) — `#301` `[context] digest = true` vs `false` (v0.6.8, 2026-11-29)

**Headline verdict (pinned `v0.6.8` / `09c96aac4`, `qwen3.6-35b` local on GX10 via `llama-server :18080`, 8 sequential 10-hop tasks × 2 paired waves = 32 live cells, 0 apparatus failures):**
- **Decisive win (`better` on both primary endpoints) once mid-conversation notices reach the model via `steer_role = "user"`:**
  - **Full solves:** `digest` **16/16 (100.0%)** vs `off` **0/16 (0.0%)** — delta **+100.0 pp**, exact McNemar `16 vs 0`, **p < 0.0001** (`3.05e-05`), sign-flip **p = 0.0078** (`better`).
  - **Hidden-test share:** `digest` **100.0%** vs `off` **47.9%** — delta **+52.1 pp**, bootstrap 95% CI `[+50.0, +55.2] pp`, sign-flip **p = 0.0078** (`better`).
  - **Early-hop fact recall (hops 1–3, trimmed out of the window):** `digest` **100.0% (48/48)** vs `off` **4.17% (2/48)**; late-hop recall **100.0%** vs **91.67%**.
  - **Zero overhead penalty:** `digest` used **0 early re-reads** (vs `6` in `off`), slightly fewer tokens (`52,146` in / `1,264` out vs `52,786` in / `1,406` out), fewer tool steps (`13.81` vs `14.69`), and faster wall clock (`30.26 s` vs `32.03 s`).
- **Contrast with Regime A ([`../v068-context-2026-11-29/`](../v068-context-2026-11-29/)):** Under default `steer_role = "system"`, the identical tasks scored **0/24 vs 0/24** (`5.56%` early recall in both arms) because Qwen3's Jinja template on `llama-server` silently drops mid-conversation `role: "system"` messages while still returning HTTP 200. Declaring `[endpoints.local] steer_role = "user"` converts `[gnomon context digest]` notices into `role: "user"` messages via `steerAsUser()`, turning a silent no-op into **16/16 (100%)** full solves.

## Apparatus

- **Harness build:** `gnomon/0.6.8` (`09c96aac4`)
- **Surface hashes (one variable: `[context] digest = true` vs omitted; both arms declare `[endpoints.local] steer_role = "user"`):**
  - `off`: `347559f23a5f8c51e2261af32fe97365370f7161f40d03cf9a6399b4ec1a64fe`
  - `digest`: `824f25d214fb1440a91586edd7badceb5507197ab5bb8360042c8e7f84be19b2`
- **Window:** `[endpoints.local] max_context_tokens = 6200`, `steer_role = "user"`, `[context] reserve_output = 1024`.
- **Tasks:** Identical 8 sequential 10-hop pointer-chain config audits (`ctx-01-deploy` … `ctx-08-telemetry`) as Regime A; working-set trimming fired on **32/32 cells** (`mean_trims = 3.0` in `digest`, `3.25` in `off`).

## Artifacts

- Raw per-cell CSV & JSONL: [`cells.csv`](cells.csv) · [`cells.jsonl`](cells.jsonl)
- Paired statistical analysis: [`analysis.txt`](analysis.txt) · [`analysis.json`](analysis.json)
- GBS-REPORTING v0.2 record: [`result.json`](result.json)
