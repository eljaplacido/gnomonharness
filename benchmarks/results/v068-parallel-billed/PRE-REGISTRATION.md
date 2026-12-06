# Pre-registration: E-PARALLEL billed arms (`L1` / `L3` / `HYB` / `CLD`), Regime B

**Status: REGISTERED 2026-12-06, before any data.** No cell of this run had
been executed when this file was committed. The runner is
[`../../v068-ab/run_parallel_billed.mjs`](../../v068-ab/run_parallel_billed.mjs);
the build under test is the commit that adds this file, and every cell records
the SHA it actually ran (`sha`), gnomon's `surface_hash`, and the runner's own
digest of the four surface files (`surface_digest`).

Parent design: the E-PARALLEL section of
[`../v068-nextgen/PRE-REGISTRATION.md`](../v068-nextgen/PRE-REGISTRATION.md).
Previous lane: Regime B, local only,
[`../v068-parallel-strong-2026-12-03/`](../v068-parallel-strong-2026-12-03/)
(`L3` 8/16 vs `L1` 4/16, McNemar p = 0.22).

**Results at n = 16 pairs per contrast are directional.** This run can only
detect a very large effect (see Power). A null result is "not shown", never
"equal".

## Question

With a strong external `[attempts] check`, can speculative local retries
(`--attempts 3`, $0 cloud) reach the solved rate of local-first cloud rescue
(`[roles.implement.escalate]`) at an acceptable wall-clock cost? And what does
each billed arm cost per solved task?

## Arms

All four run on the same 8 tasks, the same build and the same host, interleaved
in one run. The model endpoints are reached through
`benchmarks/kit/relay-meter.mjs` in every arm: local at `127.0.0.1:4011` →
`http://127.0.0.1:18080/v1` (llama-server, one slot), cloud at `127.0.0.1:4010`
→ `https://opencode.ai/zen/go/v1`.

| Arm | Implement role | Invocation | Differs from `L1` in |
|---|---|---|---|
| `L1` (control) | local `qwen3.6-35b` | `gnomon task --deadline 120` | nothing |
| `L3` | local `qwen3.6-35b` | `gnomon task --attempts 3 --apply --deadline 360` | CLI flags only (3 attempts, `max_parallel = 1`, 120 s per attempt, as in Regime B) |
| `HYB` | local `qwen3.6-35b` + `[roles.implement.escalate]` → `deepseek-v4.1-flash` on OpenCode Go, `on = ["stall", "step_wall", "stuck", "deadline_share"]` (defaults: 4 failures / 12 no-progress steps / 0.5 of the deadline), `carry` default (conversation), one handoff | `gnomon task --deadline 120` | one `escalate` block in `roles.toml` |
| `CLD` | `deepseek-v4.1-flash` on OpenCode Go | `gnomon task --deadline 120` | `model` and `endpoint` lines in `roles.toml` |

Held identical in every arm, and asserted by the runner before it starts
(`assertSurfaceInvariant`, for every task): `config.toml` (both endpoints are
declared in every arm; `steer_role = "user"` on the local endpoint, the known
Qwen template defect from E-CONTEXT), `policy.toml` (the strong external
`[attempts] check`), `tools.toml` (the repository's), and every `roles.toml`
line other than the role-to-model mapping: `temperature = 0.6`, `top_p = 0.95`,
`max_steps = 18`, `max_steps_total = 54`, `max_tokens = 2560`, tools,
`bash_allow` / `bash_deny`, `max_context_tokens = 32768`, `[resilience]`, audit
on. The surfaces for one task and their diff are in
[`surfaces/DIFF.txt`](surfaces/DIFF.txt).

## Tasks, n and order

- The 8 E-PARALLEL tasks (`benchmarks/v068-ab/tasks_parallel.mjs`):
  `dup-handlers`, `whitespace-table`, `state-machine-transitions`,
  `js-event-bus`, `par-cron-matcher`, `par-glob-matcher`, `par-diff-apply`,
  `par-expr-eval`. Each starts unsolved (checked by `--dry-run`).
- 2 waves × 8 tasks × 4 arms = **64 cells**, 16 per arm, 16 pairs per contrast.
- Order: for wave `w` and task `t`, the arm list is rotated by `(t + w) mod 4`
  and reversed in wave 2, so neither position nor adjacency is fixed.
- Serial: one cell at a time, nothing else on `:18080`.

## Validity rule (before data)

Scoring is from real state: the hidden test suite is run on the working tree
after gnomon exits; the agent's own report is not used.

A cell is **`apparatus_failure`** (excluded from the solved endpoint, reported
per arm with its reason, retried by `--resume` up to 3 attempts) when any of:

1. the cloud relay logged, for that cell, a provider 429, 402 or 5xx, or a
   transport error not caused by gnomon hanging up (`cloud_transport_or_allowance`),
   or a 401/403 (`cloud_auth`, halts the run);
2. the local relay logged a 5xx or transport error not caused by gnomon hanging
   up (`local_transport`);
3. no valid record came back: `L1`/`HYB`/`CLD`: bucket `apparatus_failure`,
   exit 10/11/12, or zero model requests; `L3`: not a `gnomon.attempts/1`
   record with at least one executed attempt and tokens > 0 (`no_valid_record`);
4. the runner's own timeout (deadline + 45 s) or the spend watchdog killed it;
5. a local-only arm (`L1`, `L3`) made any cloud request (`local_arm_reached_cloud`).

A cloud failure is never a capability failure. Everything else, including a
stall, a deadline, or an escalation that did not help, is a valid cell.

Per arm the buckets `valid + apparatus_failure + not_run_cap_or_halt` are
asserted to sum to n = 16. The ledger is append-only; analysis takes the last
row per (task, wave, arm). Spend counts every row, including superseded ones.

## Endpoints

**Primary (score):** full solve (every hidden test passes), paired by
(task, wave), exact two-sided McNemar:

- `L3` vs `HYB` (the decision contrast),
- `L3` vs `L1` (replication of Regime B),
- `HYB` vs `CLD`.

Also reported with `benchmarks/kit/analyze_paired.py` (task-clustered bootstrap
and sign-flip, seed 20261206, `--last-wins`), and hidden-test share.

**Mechanism:** `L3` mean attempts run and `chosen_attempt > 1`; `HYB`
escalation rate and trigger counts; `HYB` cells solved after escalation.

**Cost:** list `$`/solved per arm, wire-metered: per cell the cloud relay
records requests, uncached / cached input tokens, output tokens and list cost,
from the usage the server reported, priced from
[`prices_opencode_go_2026-11-20.json`](../../v068-ab/prices_opencode_go_2026-11-20.json)
(`deepseek-v4.1-flash`: $0.15 / $0.003 cached / $0.60 per Mtok, models.dev as
cached by opencode, dated 2026-11-20). OpenCode Go is a flat subscription; these
are list prices, not the amount billed. Local compute is reported as
GPU-seconds per solved, measured as summed request wall time at the local relay
(labelled: request wall, exact only at concurrency 1); it is not priced in this
run. Responses without usage and unpriced calls are counted, so an unmetered arm
shows as unmetered, not as cheap.

**Latency:** mean, median and p90 wall clock per arm.

**Noise floor (computed, not assumed):**

- same arm, wave 1 vs wave 2, identical surface (all four arms): the within-run
  flip rate;
- `L3` and `L1` of this run vs the 2026-12-03 Regime B cells, paired by
  (task, wave): a same-arm self-flip. It is **confounded**, and says so in the
  output: this run adds `steer_role = "user"`, routes the local endpoint through
  the relay, and runs a later build. Read it as an upper bound on noise.

## Decision rule (from the parent pre-registration)

If `L3` reaches **≥ 90 % of `HYB`'s solved rate** at **$0 cloud spend** and
**< 2.5× `HYB`'s mean wall clock**, recommend `--attempts` as the zero-cloud
quality-scaling mode in README and GUIDE. At n = 16 this is a directional
recommendation, stated with its McNemar p and its interval, not a significance
claim. If `HYB`'s solved rate is 0 the ratio is undefined and no recommendation
is made.

## Power

16 pairs, exact McNemar, α = 0.05 two-sided. The smallest split that can reach
significance is **6–0** (p = 0.031), i.e. a 37.5-point difference with no
reverse discordance at all. Simulated power with a 7.5–15 % reverse-flip rate
(the measured self-flip is about 15 %): Δ = 25 points → 16–20 %; Δ = 37.5 →
34–44 %; Δ = 50 → 53–68 %. **The MDE at 80 % power is above 50 points.** The
Regime B effect (+25 points) is far below it, so a non-significant result here
is expected even if the effect is real, and must be read as "not shown".

## Spend caps

- Cumulative list cost **≥ $10 → abort the whole run** (checked before every
  cell, and by a 5-second watchdog during a cell that kills the child).
- An arm reaching **$5 → no further cells of that arm** (`not_run_cap_or_halt`).
- 429 / 402 / 5xx / transport error on the cloud → the cell is
  `apparatus_failure`, exponential back-off (60 s doubling to 900 s); 3 such
  cells in a row halt the run (exit 75) to be resumed later; 401/403 halt at once.
- Estimated spend, not measured: about $1 (16 `CLD` cells and at most 16 `HYB`
  rescues at roughly 150k input tokens each). The caps are a guard, not a budget;
  the measured cost per cell replaces this estimate after the first cloud cells.

## Pre-flight (refuse to start otherwise)

- `OPENCODE_API_KEY` is exported (from `~/.local/share/opencode/auth.json`,
  key `opencode-go`). gnomon never receives it: the cloud relay injects it, and
  the gnomon children hold a placeholder. No file the runner writes may contain
  the key or a key-like string (asserted; traces are redacted).
- `:18080/v1/models` lists `qwen3.6-35b`; llama-server `/props` reports one slot.
- A 1-token completion to `deepseek-v4.1-flash` through the relay, with an
  `x-opencode-session` header, returns 200 with a choice and is priced. A
  `/models` 200 proves nothing; this does.
- The checkout is clean outside `benchmarks/results/`.

## Known deviations from GBS-HYBRID v0.1

8 tasks (not Terminal-Bench 66 × 3), one hardware class (HW-B, GB10), no
GPU-hour price, no energy, no pre-run decode-speed or template-conformance
probe, one deadline (no cap sensitivity). The result is an internal
E-PARALLEL decision input, not a GBS-HYBRID claim.
