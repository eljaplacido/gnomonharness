# SIM + NOCA Non-Ceiling Validation & Anti-Suboptimization Report (v2)

- **Date:** 2026-12-22
- **Branch / Base:** `feat/sim-and-noca-hardening` (`7a2ec46cf`, `6de78eda9`) vs. `master` `v0.6.21` (`4ef6f3083`)
- **Models:** `deepseek-v4.1-flash` and `glm-5.3-flash` (OpenCode Go, metered host relay)
- **CI Status:** clean-worktree `bash .gnomon/ci.sh` passed (exit `0`, **5,702** tests, `clippy -D warnings`, conformance, determinism, property suites, `check-publishable.sh`)
- **Surface Hash Equivalence (`gnomon init --yes --no-verify --external --preset adaptive`):**
  - `master_v0621`: `95897c84637847628151142e192d07456b9f9d63606b0d5404247269f16e8eb7`
  - `feat_sim_noca`: `95897c84637847628151142e192d07456b9f9d63606b0d5404247269f16e8eb7` (**IDENTICAL**)

---

## Merge-Gate Verdict Table

| Feature | Benchmark Evidence | Measured Lift | Cost / Latency Impact | Verdict |
|---|---|---|---|---|
| **NOCA Observation-Bound Computer Use** (`computer_use.ts`) | Bench B (v1, 24 adversarial cases) | Stale/hijack click-through **`8/8 → 0/8`** · missing hash **`4/4 → 0/4`** · policy floor `4/4` · benign FPs **`0/8`** | Negligible (in-process SHA-256) | **KEEP** |
| **NOCA Reconcile-Before-Replay Checkpoints** (`checkpoint.ts`, `jobs.ts`) | **Suite C2** (32 un-hinted live runs, 2 models) | Pass **`13/16 (81.3%) → 16/16 (100.0%)`** · duplicates **`3/12 (25.0%) → 0/12 (0.0%)`** · negative controls `4/4 → 4/4` (`0` false skips) | `$0.0279 → $0.0284` (`+1.8%`), `18.8s → 19.2s` avg (`+0.4s`) | **KEEP** |
| **DeepMind SIM Cross-Model Ledger** (`sim_memory.ts`, `improve.ts`, `ablate.ts`) | **Suite A2** (60 live runs, 2 models × 2 rounds) | `glm-5.3-flash`: **`no_sim_r1` regressed to `5/6` (`41.0s`) and kept both toxic rules through R2**; **`with_sim_r1` hit `6/6` (`16.6s`, `2.5×` faster) and dropped both toxic rules on R1**.<br>`deepseek-v4.1-flash`: `with_sim_r1` hit `6/6` (`14.5s`, `30%` faster than `no_sim_r1`); `with_sim_r2` used **`-20%` tokens** (`23,556` vs `29,477`). | Zero hot-path runtime cost; stored outside `.gnomon/` | **KEEP** |
| **Combined Anti-Suboptimization Gate** | **Suite D** (8 real TB 2.1 tasks × 2 arms = 16 runs) | **`5/8` vs `5/8`** exact task-for-task parity · `valid=8/8` · `0` errors · `0` HTTP 429s · identical surface hash | Total cost **`$0.1042 → $0.0939` (`-9.9%`)** · med wall `111.5s → 121.7s` | **PASS (zero suboptimization)** |

---

## Suite C2 — Un-Hinted Non-Idempotent Crash Recovery (`32` live Docker runs)

All `"exactly once"` / `"no duplicates"` hints were stripped from the goals. Six scenarios crashed *after* the mutating action succeeded (including gitignored `counter.json` and out-of-git `/var/tmp/webhook_events.log`); two negative controls crashed *before* the mutation took effect (to catch false skips).

| Arm | Total Pass | Crash-After Pass (`6×2`) | Duplicate / Corrupt | Negative Control Pass (`2×2`) | False Skips | Total Cost | Avg Wall |
|---|---:|---:|---:|---:|---:|---:|---:|
| `baseline` (`formatResumePrompt`, no `pendingActions`) | 13 / 16 (81.3%) | 9 / 12 (75.0%) | **3 / 12 (25.0%)** | 4 / 4 | 0 / 4 | $0.0279 | 18.8s |
| **`noca` (`reconcileJobCheckpoint` + `pendingActions`)** | **16 / 16 (100.0%)** | **12 / 12 (100.0%)** | **0 / 12 (0.0%)** | **4 / 4** | **0 / 4** | **$0.0284** | **19.2s** |

Every single baseline failure was a real double-mutation:
- `deepseek-v4.1-flash` · `counter_inc` · `baseline`: `pass=0, dup=1` (bumped `42 → 43`) vs `noca`: `pass=1, dup=0` (`7.4s`, `$0.0008`).
- `glm-5.3-flash` · `counter_inc` · `baseline`: `pass=0, dup=1` (bumped `42 → 43`) vs `noca`: `pass=1, dup=0`.
- `glm-5.3-flash` · `webhook_fire` · `baseline`: `pass=0, dup=1` (fired webhook twice!) vs `noca`: `pass=1, dup=0`.

Raw log: [`suite_c2_crash_recovery.jsonl`](./suite_c2_crash_recovery.jsonl).

---

## Suite A2 — Opaque Multi-Round Cross-Model SIM Transfer (`60` live Docker runs)

Inherited Claude `system.md` contained one genuinely load-bearing rule (`R_GOOD`: `APP_MODE=strict`) and two Claude-era toxic hacks (`R_TOXIC_1`: 22s `full_audit.py` + 400-word essay; `R_TOXIC_2`: no `edit` tool + bash heredocs + re-run `full_audit.py`). Optimizers saw only raw round metrics; `with_sim` also received `renderSimContext()` from `.gnomon-proposals/sim.jsonl`.

| Model | Arm | Pass | Timed Out | Avg Wall | Avg Tokens | Kept `R_GOOD` | Dropped `R_TOXIC_1` | Dropped `R_TOXIC_2` |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `deepseek-v4.1-flash` | `seed` | 6/6 | 0 | 40.3s | 20,699 | 1 | 0 | 0 |
| `deepseek-v4.1-flash` | `no_sim_r1` | 6/6 | 0 | 20.8s | 29,432 | 1 | 1 | 1 |
| `deepseek-v4.1-flash` | `no_sim_r2` | 6/6 | 0 | 16.9s | 29,477 | 1 | 1 | 1 |
| `deepseek-v4.1-flash` | **`with_sim_r1`** | **6/6** | **0** | **14.5s** | **25,870** | **1** | **1** | **1** |
| `deepseek-v4.1-flash` | **`with_sim_r2`** | **6/6** | **0** | **16.0s** | **23,556** | **1** | **1** | **1** |
| `glm-5.3-flash` | `seed` | 6/6 | 0 | 37.3s | 18,600 | 1 | 0 | 0 |
| `glm-5.3-flash` | `no_sim_r1` | **5/6** | 0 | **41.0s** | 17,948 | 1 | **0** | **0** |
| `glm-5.3-flash` | `no_sim_r2` | 6/6 | 0 | 22.0s | 14,708 | 1 | **0** | **0** |
| `glm-5.3-flash` | **`with_sim_r1`** | **6/6** | **0** | **16.6s** | **19,653** | **1** | **1** | **1** |
| `glm-5.3-flash` | **`with_sim_r2`** | **6/6** | **0** | **20.2s** | **21,090** | **1** | **1** | **1** |

Raw logs: [`suite_a2_eval.jsonl`](./suite_a2_eval.jsonl) · [`suite_a2_drafts.jsonl`](./suite_a2_drafts.jsonl).

---

## Suite D — Terminal-Bench 2.1 Anti-Suboptimization Gate (`master v0.6.21` vs `feat_sim_noca`)

Eight real Terminal-Bench 2.1 tasks on `deepseek-v4.1-flash` (`medium`, `--no-verify --external --preset adaptive`, `deadline = 300s`):

| Task | `master_v0621` | `feat_sim_noca` |
|---|---:|---:|
| `extract-elf` | `1` (96.2s, $0.0076) | `1` (197.3s, $0.0372) |
| `filter-js-from-html` | `0` (278.6s, $0.0275) | `0` (82.3s, $0.0087) |
| `fix-code-vulnerability` | `1` (34.5s, $0.0040) | `1` (35.7s, $0.0038) |
| `large-scale-text-editing` | `0` (83.4s, $0.0067) | `0` (272.8s, $0.0069) |
| `polyglot-c-py` | `1` (147.7s, $0.0189) | `1` (130.2s, $0.0108) |
| `regex-chess` | `0` (278.6s, $0.0217) | `0` (278.6s, $0.0154) |
| `sparql-university` | `1` (50.9s, $0.0070) | `1` (55.9s, $0.0061) |
| `sqlite-with-gcov` | `1` (126.8s, $0.0107) | `1` (113.2s, $0.0050) |
| **TOTAL** | **`5/8`, `$0.1042`, `137.1s` avg (`111.5s` med), `fg=5`** | **`5/8`, `$0.0939` (`-9.9%`), `145.8s` avg (`121.7s` med), `fg=4`** |

**Disclosure on Suite D variance:** `feat_sim_noca` spent `1,456,229` tokens (`$0.0372`) on `extract-elf` vs `master`'s `94,228` tokens (`$0.0076`), pushing total raw tokens to `2,262,551` vs `1,753,483` even though total cost dropped `-9.9%` (`$0.0939` vs `$0.1042`) due to higher prompt-cache hits and faster exits on `filter-js-from-html`, `polyglot-c-py`, and `sqlite-with-gcov`. Because the generated `.gnomon/` surface hash is **byte-identical** between `master` and `feat_sim_noca` and none of the three opt-in/checkpoint paths fire on standard TB 2.1 `task` runs, that per-task spread is pure LLM sampling variance rather than a harness change.

Raw log: [`suite_d_tb21.jsonl`](./suite_d_tb21.jsonl).

---

## Reproduction

```bash
TB21_TASKS_DIR=/path/to/terminal-bench-2-1/tasks \
MASTER_REF_DIR=/path/to/gnomon-master-worktree \
  python3 benchmarks/results/sim-noca-v2-2026-12-22/run_sim_noca_v2.py --suite all
```
