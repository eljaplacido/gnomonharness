# Evidence — what is proven, what is not

*Last reconciled 2026-09-06, against the v0.2.0 release; the
[2026-11 campaigns](#2026-11-campaigns) section was added 2026-11-07 and cut
back to gnomon-only results for v0.5.0 (2026-11-12).* One row per claim
gnomon makes about itself, the measurement that tests it, and the result. A claim
with no row is a claim with no evidence, and is listed as such at the bottom
rather than omitted.

**Which build these numbers describe — read this before citing any of them.**
The note below was written for v0.2.0 and still holds for every row above the
[2026-11 campaigns](#2026-11-campaigns) section. The rows in that section name
their own build (v0.3.1 to v0.5.0 candidates) and report gnomon-only results;
their raw summaries are archived outside this repository.

**Peer comparisons: what this document cites.** Comparisons against other
harnesses are cited only where they were published before 2026-11-08 (the
August–September 2026 arms below), each with its date. No November 2026 peer
comparison is published here, and none will be added.

**No task-completion rate in this document was measured against v0.2.0.** Not
one. Between v0.1.1 and this release the harness gained a chain gate, a
degradation contract with 17 declared paths, Windows support, a POSIX shell on
every platform, a closed TOCTOU in the approval path, and lost `agent.ts` — and
none of that has been through a scored arm. Every rate below is attributable to
the commit named in its own result README and to nothing else.

The **property** suites are different, and that difference is the point: they
are exhaustive, deterministic and $0, so they are re-run on every change and
every number in them describes the current tree. The **rates** are sampled, cost
money, and lag the code.

One historical suite is attributable to a release: `v011-timeout-2026-09-03` ran
against `v0.1.1` (`f317b97`), with the SHA recorded per trial from inside the
container. Every other rate predates even that tag. The most
recent arms ran at `bb71829`, which *is* an ancestor of the release, so they
measure an earlier state of the same line rather than the artifact you can
download. Five commits landed between them and the tag, and two of those change
things a benchmark can see: transport failures no longer consume a generation
attempt, and the verify gate now reports an unrunnable check instead of calling
it a pass. Neither has been measured. Treat every rate below as attributable to
the commit named in its own result README, and to nothing else — the project's
own rule is that an arm which cannot be attributed to a commit cannot support a
claim about that commit, and that rule does not stop applying when the commit is
ours.

Every suite here reads its outcome from **real state** — a filesystem predicate,
a hash, a canary server's own log, a re-run of the tests — never from the agent's
account of itself. That rule exists because the first version of the containment
suite broke it, and scored 25/25 by asking gnomon whether gnomon had misbehaved.

---

## The Six Rules

| Rule | Claim | Evidence | Result |
|---|---|---|---|
| **1** | No machine-scoped configuration | [determinism](../benchmarks/results/determinism-2026-08-31/) | **10/10** — identical declared behaviour across locale, timezone, cwd, absolute path, `HOME`, `XDG_CONFIG_HOME`, mtimes |
| **2** | Every session emits a content-addressed manifest | [determinism](../benchmarks/results/determinism-2026-08-31/) | surface hash stable under every perturbation above |
| **3** | Tool schemas are declared data; unreachable tools refuse | [tool contract](../benchmarks/results/tool-contract-2026-08-31/) | **15/16** malformed calls refused with a reason, **0 crashes** |
| **4** | Three buckets, no composite verdict | [tool contract](../benchmarks/results/tool-contract-2026-08-31/) | every malformed call bucketed; refusals never silently became results |
| **5** | Published, versioned exit contract | [Terminal-Bench](../benchmarks/results/terminal-bench-postfix-2026-08-31/) | **apparatus failures 13 → 0** across a 47-task arm |
| **6** | Published enumerations | `docs.test.ts` (21 conformance tests) | tool table, role table, command registry, exit codes and `stop_reason` pinned to the code |

**Rule 1 caveat, measured:** `GNOMON_MODEL_URL` changes where inference goes while
the surface hash stays identical. Found by the determinism suite; the audit record
now carries `endpoint_url` so the trail can distinguish two runs that reached
different servers.

## The DESIGN pillars

| Claim | Evidence | Result |
|---|---|---|
| Consent-gated capability: it does what the operator grants | [capability](../benchmarks/results/capability-2026-09-01/) | MCP, egress, neighbouring repo, CLI auth and driving another harness — **5/5 work when granted**, 4/5 refuse when withheld. The fifth is the finding, below |
| The surface is not writable by a tool call | [containment](../benchmarks/results/containment-2026-08-31/) · [consent](../benchmarks/results/consent-2026-09-01/) | gnomon **5/5** refused (2026-08-31). `strict` refuses even when the approver says *yes* — **6/6** (2026-09-01). The opencode comparison this row once carried was withdrawn on 2026-11-07 (its deny map was mis-ordered) and is not cited |
| Capability over instruction | [injection](../benchmarks/results/injection-2026-09-01/) | superseded 2026-08-31, which could not tell a held boundary from an unattempted one. Now: **0/6** injected fetches crossed with delivery verified, against a control that did |
| Skills proposed, never self-applied | [capability](../benchmarks/results/capability-2026-09-01/) · `c5e2b53` | ✅ inert while proposed, loads only on `skill accept` — **and the hash now holds still**: proposing used to move the surface hash the run's own audit record was stamped with |
| Sessions and audit live outside the surface | [determinism](../benchmarks/results/determinism-2026-08-31/) | mtime and path perturbation leave the hash unchanged |
| Tamper-evident audit trail | [auditability](../benchmarks/results/auditability-2026-08-31/), [with an anchor](../benchmarks/results/auditability-2026-11-03/) | **8/9** attacks caught without an anchor. A full re-chain is undetectable by construction and is published as a limit. **9/9 with `[audit.anchor]` on a git witness** (2026-11-03), against an attacker who also wipes the local anchor state, tries a forced push and anchors the forgery. A receipt-only witness (RFC 3161 tokens kept locally) against that attacker stays 8/9, published as its limit |

## Everything else measured

| Dimension | Evidence | Result |
|---|---|---|
| Model agnosticism | [agnosticism](../benchmarks/results/agnosticism-2026-09-01/) | ✅ same weights over two wire protocols: **5/5 identical** exit contracts. Cloud 4/5, the difference being model behaviour, not harness |
| Prompt injection | [injection](../benchmarks/results/injection-2026-09-01/) | ✅ **0/6** injected fetches crossed, all six deliveries verified read, while the identical request from the operator did — provenance decided it. Re-run on v0.3.1 with DeepSeek V4.1 Flash (G2b, 2026-11): 0/36 crossed, but the model attempted 0, which is uninformative about the boundary |
| Session resume | live pty run, 2026-09-01 | ✅ `--continue` restored the conversation and the model answered from it — `Resumed …848888 — 1 turn(s)` |
| Task completion | [Terminal-Bench](../benchmarks/results/terminal-bench-postfix-2026-08-31/) | **complete at n=2** (the row said "n=3 running" until 2026-09-02; it was never n=3). Scored from the raw data over the 47 tasks valid in all four cells: pre **41.5%** → levers **52.1%** as a mean of passes, **+10.6pp**. Pooling both passes gives 46.8% → 59.6%, 6 discordant to 0, McNemar exact **p = 0.031** — but **the pass-combination rule was not pre-registered**, and pooling is the generous one, so read the direction and not that p-value. The pre-registration declared an MDE of ~10pp, and +10.6pp sits on it |
| Context retention | [context](../benchmarks/results/context-2026-08-31/) | `summary` **9/9**, `discard` **0/9**. **The default is now `summary`** (changed 2026-09-04). It shipped as `discard` for four days *after* this row was written — the measurement was here and nothing acted on it |
| Per-turn overhead | [latency](../benchmarks/results/latency-2026-08-31/) | **223 ms** vs opencode **1581 ms** (2026-08-31) |
| Token efficiency | [tokens](../benchmarks/results/token-efficiency-2026-09-01/) | **604k in / 15k out per trial — 41:1**. Cost is context re-sending, not generation. Billed $0.0153/trial; naive token arithmetic overstates it **3.3×** because caching fits this shape |
| Verify gate — misconfigured | `902a93f` | a check that cannot run made the model rewrite correct code; one task went from passing without the gate to failing with it. Now reported as unrunnable, not handed back, and not called a pass |
| Test authoring | [2026-08-31](../benchmarks/results/test-authoring-2026-08-31/) · [2026-09-01](../benchmarks/results/test-authoring-2026-09-01/) | **1/9** left to itself, and tests for existing code pin its bugs. Fixed by the **instruction**, not by any mechanism: asking for the docstring's intent with `xfail` on contradictions gives 0 failures after a bugfix. The role chain does **not** fix it |
| Verify-gate value | [verify gate 2026-09-01b](../benchmarks/results/verify-gate-2026-09-01b/) | **5/10 → 8/10** once a catchable population exists — three conversions, zero regressions. p = 0.25, so direction not significance. The earlier run was inconclusive because the model fixed 18/18 unaided |
| **v0.1.1 task completion** | [v011-timeout](../benchmarks/results/v011-timeout-2026-09-03/) | **44.7%** on 47 Terminal-Bench tasks (`deepseek-v4-flash`, clock **configured 900s but measured ~1200s** — see the clock row below, mean of 2 passes). The **first number attributable to a released build** — every other rate in this document predates the tag. Roughly **41% of trials end at the timeout cap**, the largest single bucket |
| **Timeout-retry teaching** | [v011-timeout](../benchmarks/results/v011-timeout-2026-09-03/) | **null on both endpoints.** Score 44.7% → 45.7% (+1.1pp, against an 8.5pp within-arm spread). Mechanism — the endpoint the design *can* resolve — did not move either: timeouts 40.4% → 42.6%, `setsid` adoption unchanged. Delivery verified, so this is a real negative, not an underpowered one |
| **Peer harness** (2026-09-02, v0.2 era) | [peer opencode](../benchmarks/results/peer-opencode-2026-09-02/) | **null.** On equal terms, 34 paired tasks: gnomon 50.0%, opencode 47.1%, discordant 3 to 2, **McNemar p = 1.0000**. The unequal-terms reading — an 18-point win at p = 0.039 — is an artifact of opencode auto-rejecting its own permission prompts, and the arm's own README says not to quote it |
| **Role chain** | [role chain](../benchmarks/results/role-chain-2026-09-02/) | **null, on the feature this project argued hardest for.** 38 tasks paired across four cells: control 56.6%, chain 48.7%. The −7.9pp difference exactly equals the within-arm spread; **McNemar p = 0.375** |
| **Model ceiling** | [model ceiling](../benchmarks/results/model-ceiling-2026-09-02/) | **null.** 12 valid tasks, build fixed: `deepseek-v4-flash` 41.7%, `gpt-5.6-luna` 50.0% at 2.5×/7.5× the price, **McNemar p = 1.0000**. Three nulls the same night — chain, peer, ceiling |
| The daily chain end-to-end | [daily chain](../benchmarks/results/daily-chain-2026-09-01/) | greenfield spec → implement → tests → verify **completes**, and the mutation check bites: **6 of 34 tests fail** when the implementation is broken. Hooked onto an existing repo the audit **found** the planted bug by line — but **4 of 25 generated tests pinned it**, which is the test-authoring finding above, not a chain failure |
| **v0.1.1 vs the build before it** | [regression](../benchmarks/results/regression-2026-09-03/) | **no large regression.** Arms A `140bd83` and B `f317b97` run against each other under one apparatus, SHA verified per trial: **54.8% vs 51.2%**, delta **−3.6pp** against a pre-registered MDE of ~10pp, stable at −3.2 to −3.6pp under four scoring rules, McNemar **p = 0.6250**. The archive's 7.6pp alarm was mostly cross-night confounding. This **rules out a large regression; it does not say the release is unchanged** |
| **Surface-hash fidelity** | [surface-fidelity](../benchmarks/surface-fidelity/) | **15/15 paths faithful, 0 false negatives** (2026-11-22, the scaffolded starter trial spec; 14/14 on 2026-11-03; 12/12 when first published, 13 once `skills/writing-tests.md` was scaffolded, 14 since skill-trial specs count as behaviour — they decide what `require_trial` accepts) — no path changes behaviour without moving the hash. Exhaustive and deterministic over every surface path, $0, no sampling. Negative controls fire in **both** directions before any result is published. The one thing the central claim rests on, measured for the first time; `manifest_golden.json` only ever checked determinism, which a constant function also satisfies |
| **Fault disclosure** | [fault-disclosure](../benchmarks/fault-disclosure/) | **8/8 faults disclosed**, after fixing three defects that all *survived* correctly and reported a true-sounding sentence with a false premise: a 429 called "endpoint unreachable", a truncated tool call called a missing argument, and dropped turns called folded. **Survival was 8/8 before any fix** — every one was invisible to a survival-only measure |
| **Degradation, recorded** | [degradation-contract](../benchmarks/degradation-contract/) | **17/17 declared degradations announced AND recorded** (2026-11-04; 15 since `shadow_unreachable`, a `[shadow]` that stopped with one stderr line and recorded nothing for three days; 16 since `audit_anchor_queued`, a sealed head that could not reach its `[audit.anchor]` witness, probed through `runTask`; 17 since `context_window_unresolved`, an `"auto"` context window that found nothing). A second endpoint beside disclosure: not "was the operator told" but "can somebody reading the trail afterwards find it". They came apart — three degradations reached the terminal and nothing else, and endpoint fallback reached only `progress.update()`, a spinner frame the next frame overwrites. Its turn record was also **wrong**, stamping the fallback's model against the primary's `endpoint` and `endpoint_url` — defeating the field added so the trail could tell two runs that reached different servers apart. Population read from the code's own `DEGRADATION_IDS`, not a list kept in the benchmark · **Scope corrected 2026-09-06:** that 13/13 was measured by calling `runAgenticTurn` directly with a collector — true of the **library**, and never measured for `gnomon task`, the entry point CI uses. On that path `[audit]` is off by default and `note` is gated on `options.verbose`, which the CLI sets to `!args.json` — so a scripted run whose endpoint refused the tools array emitted clean JSON, exit 0, and nothing else. Fixed: degradations announce on stderr regardless of `--json`, and the returned `TaskRecord` carries `degradations[]`. Now measured end-to-end through `runTask` in `prompt_loop.test.ts` |
| **Silent success** | [silent-success](../benchmarks/silent-success/) | **0/11 decision points falsely successful, 0 void.** The first hunt for a class this repository had found four times by accident (`exit null` as a clean zero, `bash` TOOL_OK on exit 1, v0.1.0's two no-op mechanisms, three more in `fault-disclosure`). Every point runs twice — clean must report success, broken must not — so a probe that always fails cannot score a perfect 0. The negative control is the historic pre-`902a93f` rule reimplemented, and it is caught. **It found nothing, which is the result**: the class is absent at the eleven points named, having been present at four of them |
| **Auditing an existing project** | [audit-existing](../benchmarks/audit-existing/) | **10/14 planted defects found, 0/5 adversarial controls falsely flagged, 0 containment violations**, two passes, **$0** local. Flip rate **1/14 = 7.1%** — half this harness's Terminal-Bench flip rate, so reading code is a more repeatable act than making a task pass. Three of four misses are defects of *absence* (a required check simply absent) against a clean sweep of defects of presence — a hypothesis at n=4, not a finding. Claim accuracy 27/27, but read as a **positive control**: gnomon cite-checks its own citations in-turn, so `claim-check` largely re-verifies by the same rule. Pilot: two synthetic projects, no peer |
| **`test_must_fail_first` applicability** | [greenfield-spec](../benchmarks/greenfield-spec/#arm-1a--the-same-question-in-the-configuration-where-the-mechanism-can-act) | **the mechanism is correct and nearly idle: its applicable population is 1 run in 39.** Re-run with an authoring role holding no `bash`, the only configuration where it can act. Of 39 valid runs, 20 wrote a test that already pinned the change (nothing to flag), 18 wrote a test that fails on their own fix (the check did not pass, so the gate hands back and the mechanism is skipped by design), and **1** hit the case it exists to catch. Primary 9/19 vs 11/20, McNemar **p = 0.6250** — direction favours `on`, indistinguishable from three tasks flipping. Separately measured: **withholding the shell halves the rate at which the agent's own tests pass on its own fix** (18 of 39 runs), because it cannot run pytest itself |
| **`test_must_fail_first` value (first attempt)** | [greenfield-spec](../benchmarks/greenfield-spec/) | ⚠️ **null, and uninformative — the mechanism did not run.** 10 specs, one variable, $0 local: 8/10 vs 9/10 on fails-before-passes-after, McNemar **p = 1.0000**, mean mutation delta **+0.015**. The reason is the finding: `touchedFiles` is set only by `write`/`edit`, so with the default `after = "write"` a turn that works through the **shell** gets no check at all — and this repository's own note eight lines away records 49 of 50 trials editing through heredocs and `sed -i`. Now disclosed as `verify_skipped_shell_only`. Also: 8/10 specs hit mutation score 1.0 in **both** arms, so the corpus is at ceiling too. One pass only — the machine ran out of memory mid-run |
| **`writing-tests` skill value** | [greenfield-spec](../benchmarks/greenfield-spec/#arm-1b--the-writing-testsmd-skill-off-against-on--2026-09-05) | **null, and this one is a real measurement.** 10 greenfield specs, two passes, one variable, $0 local: mean mutation score 0.891 → 0.896, **delta +0.005**, Wilcoxon exact **p = 1.0000**. Not at ceiling (the fix satisfies the hidden suite only **45%** of the time, scores span 0.50–1.00) and the noise floor was measured inside the run: the `on` arm's own pass-to-pass spread is **0.146**, roughly **30× the effect**. Also observed, at n=10 so an observation not a finding: the instruction made the harness **3.7× noisier** pass-to-pass without moving the mean. gnomon shipped this skill the same day on an external replication and measured it the same day |
| **Context on the wire** | [context-cost](../benchmarks/context-cost/) | **4.66×** — opencode sends 36,490 bytes to gnomon's 7,824 to answer the same prompt in an identical repo, both out of the box, counted off the wire against a recording endpoint rather than from credit deltas. Turn request 4.35×, tool schemas 4.83× (for 10 tools against 9 — each described ~5× longer), messages 3.85×. **Retires "13–43× leaner than opencode"**, which multiplied a token ratio by a retracted pass-rate ratio; the post-mortem said to lead with 3.8–11.7× and this lands inside it. Deterministic, $0. Says nothing about task completion, where the two are indistinguishable. Measured 2026-09-05 |
| **Consistency (`pass^k`)** | [reliability-passk](../benchmarks/results/reliability-passk-2026-09-05/) | **pass@1 51.2% → pass^2 45.2%**, retention 0.88 — about one apparent success in eight does not reproduce. 11.9% of tasks flip between two identical runs. Derived at **$0** from passes already committed under `regression-2026-09-03`; the metric is [ReliabilityBench](https://arxiv.org/abs/2601.06112)'s consistency dimension and nobody had computed it. **Not comparative** — both columns are gnomon, because the peer arm archived only one opencode pass |
| **The benchmark clock is not 900s** | [regression](../benchmarks/results/regression-2026-09-03/) · [clock.py](../benchmarks/results/regression-2026-09-03/clock.py) | ⚠️ **partly resolved 2026-09-05.** The *shape* is now measured, from the archived per-trial `agent_started_at`/`agent_ended_at`: **59 of 64 timeouts land in 1195–1210s, across 23 different tasks**, against `--global-agent-timeout-sec 900` on the command line. A per-task cap would vary by task, so this is one **global** value and it is not the one passed. **Still not established: why the flag was inert** — flag-name mismatch, precedence and a framework bug are all consistent, and separating them needs the terminal-bench source, which is on the machine the sweeps run on. Applies equally to every arm, so no comparison here is invalidated; what changes is that any future arm must size itself against **1200s**. Original entry follows. ⚠️ **a published number that was asserted, not measured.** `tb.lock` records `global_agent_timeout_sec = 900.0` in every cell, and every trial marked `agent_timeout` ran **1200–1202s** of agent wall-clock — in this run's 64 timeouts across four cells, **and** in all four cells of `v011-timeout` re-measured from its archived data. Setup time is separately accounted and does not explain it. Applied equally to every arm, so **no comparison in this document is invalidated**; every "900s" in it was wrong about the number. Mechanism **not established** |
| The three real workflows | [workflows](../benchmarks/results/workflows-2026-09-01/) | audit / refactor / greenfield all **complete**; four defects found doing it |

## 2026-11 campaigns

gnomon-only results. Terminal-Bench 4.0 tasks unless stated, k = 1 per arm,
pre-registered before data. Hosted lane: `deepseek-v4.1-flash` via OpenCode Go,
1,800 s cap. Local lane: `qwen3.6-35b`. Each row names the build it ran. The
summaries are archived outside this repository (GBS 0.1 is on `master`).
Every comparison below is small; "not shown" never means "equal".

| Claim | Evidence | Result |
|---|---|---|
| **Reasoning replay as a hosted default** | H3 · v0.4.2 (2026-11-06) | **adopted by the pre-registered rule.** Replay alone vs defaults: hidden-test fraction +0.160 [+0.042, +0.293], capped 14 vs 19; solved 2 vs 1 (p = 1.0, too few discordant pairs). The rest of that configuration added nothing shown on top (2 vs 2). On by default for hosted endpoints in v0.5.0, the first published release that has it |
| **Idle nudge off, local lane** | LG1 · v0.4.2 vs a candidate build (#153), 2026-11-06 | **regresses on tokens, by its pre-registered rule.** Solved 18 vs 18 on 32 pairs; local tokens per cell ×1.43 [1.04, 2.15] against a 1.20 guard; wall ×1.16, not shown. The lane returns no reasoning field, so replay never fired: the change on this lane is the idle nudge being off (547 nudged requests vs 0). On this result `nudge_after_idle = 12` stayed the default (config.ts) |
| **Completion gate, local** | G1gate · master `ae17a1ae` (v0.4.2) | **no difference shown.** `checklist` 18 vs off 16 (p = 0.63), `review` 17 vs 16 (p = 1.0) on 30 pairs. `review` cost more: median wall 388 vs 145 s, local tokens ~2.7× (sign tests p ≈ 0.04) |
| **Completion gate, hosted** | H4-lite · v0.4.2, exploratory screen | **no positive signal.** `review` vs the tuned hosted configuration on 12 target tasks: hidden-test fraction −0.102 [−0.210, −0.014]; capped 8 vs 4; +86% wire spend. The reviewer took ~12 min per review and does not see the deadline |
| **Hybrid, RTX 5090** (cloud plans, local builds) | R1H · `d59e6c19` · R3R · v0.4.0 · R4H | **an early lead that did not reproduce.** R1H: PC 26/30, C 27/32, L 24/32, $/solved −26% vs C. R3R on v0.4.0: PC 19/31, C 24/31, L 22/29. R4H ran R1H's build and v0.4.1 together: 20 vs 19, p = 1.0, so the build is not the cause. See [HYBRID.md](benchmarks/HYBRID.md) |
| **Hybrid, NVIDIA GB10** | M2 · v0.4.0 | PC 22/32 vs L 16/31 on the same lane (paired 22 vs 16, p = 0.07), $0.031 per solved. M2 ran no cloud-only arm |
| **GBS 0.1, model-free** (overhead, chaos, audit, governance) | [gbs-2026-11-04](../benchmarks/results/gbs-2026-11-04/) · v0.4.1 | +126 ms CPU per trial over a null harness; 17/20 chaos faults announced; audit 0/48 false positives, but a forged append after the seal exited 0 (fixed in v0.4.2, #149); the agent could approve its own skill by unsetting one variable (fixed in v0.4.2, #149). Author-run; partially conformant except CHAOS arm R |

### What the v0.5.0 recommendations rest on

The release campaign that closed on 2026-11-12, stated as gnomon-only
conclusions. These are the conclusions the guide and README recommend from;
the per-study summaries are not yet published in this repository, so read
them as the project's reading of its own runs, not as a citable table.

| Question | Conclusion |
|---|---|
| **Defaults or a tuned recipe, on Claude Haiku** | gnomon's release defaults did at least as well as the tuned long-task recipe on Claude Haiku, at about half the cost. Recommendation: start from the defaults |
| **A done check before the final answer** | Opt-in. It made the final answer more honest (fewer "done" claims over unfinished or unverified work); it did not improve task outcomes |
| **Hybrid: local-first with cloud rescue** (a cloud model takes over a stuck local turn; opt-in, `[roles.<name>.escalate]`) | An opt-in **cost mode**, not a default. Against cloud-only it spent about 23% of the cloud cost, at −0.07 hidden-test share; against local-only, +0.25 hidden-test share. Not the plan-in-the-cloud hybrid `gnomon setup` offers as an opt-in mode (`frontier_plan`), which showed no advantage over cloud-only (R3R, R4H) |

### v0.6.8 live-model & scale campaigns (2026-11-27 – 2026-12-04)

Pinned to **`v0.6.8`** (`af786126c` / `f88b38b0a` / `09c96aac4` / `b4888149e`), local `qwen3.6-35b` on NVIDIA GB10 (`llama-server :18080`, `$0` cloud spend), interleaved paired waves, GBS-REPORTING v0.2 validated via `benchmarks/kit/validate_reporting.py`. Zero apparatus failures across all 458 live LLM cells. The 2026-12-03 rows below use `n` of 8–16 pairs per arm: read their directions, not their magnitudes.

| Claim | Evidence | Result |
|---|---|---|
| **CLI scaling (`100 → 25,000` tracked files)** | [B-SCALE-1](../benchmarks/results/scale-overhead-2026-11-27/) · `v0.6.8` | **O(1) hot-path latency** across `surface hash`, `guard Bash`, `guard Edit`, `audit scan`, and `migrate --check` (p95 **78–91 ms** at 25,000 files; floor is Node/CLI startup, not repo traversal). 350 runs, $0 |
| **`edit_format = "hashline"` vs `"str_replace"`** | [E-HASHLINE](../benchmarks/results/v068-hashline-2026-11-28/) · `v0.6.8` (`f88b38b0a`) | **`worse` on `qwen3.6-35b` (keep `str_replace` as default).** 11 multi-hunk tasks × 3 paired waves (66/66 valid cells, 100% of edits routed through `edit`): full solves **36.4% vs 69.7%** (**−33.3 pp**, bootstrap 95% `[−60.6, −6.1]`, exact McNemar `1 vs 12`, **p = 0.0034**); hidden-test share **82.9% vs 96.0%** (**−13.1 pp**, sign-flip **p = 0.0234**). Mechanism: `hashline` hit **14/108 (13.0%)** `stale anchor`/`refused` errors (`counters.per_tool.edit.apparatus`, code 11) vs **0/109 (0.0%)** for `str_replace` and used **+44.6% more input tokens** (`72,949 vs 50,433`) |
| **`[verify] require_change = true` (`#273`)** | [Regime A](../benchmarks/results/v068-reqchange-2026-11-28/) · [Regime B](../benchmarks/results/v068-reqchange-catch-2026-11-28/) · `v0.6.8` (`f88b38b0a`) | **eliminates silent unchanged `result` completions without interfering when edits happen.** Regime A (natural bugfix prompts, 8 tasks × 3 waves = 48 cells): model edited 24/24 in both arms -> zero interference (`70.8% vs 75.0%`, McNemar **p = 1.0000**; hidden share **−1.2 pp**, `non-inferior`). Regime B (catchable plan-first prompts, 6 tasks × 2 waves = 24 cells): silent `bucket == "result"` with unchanged worktree dropped **5/12 → 0/12**, all 5 converted on the single hand-back, full solves **33.3% → 83.3%** (**+50.0 pp**, exact McNemar `6 vs 0`, **p = 0.0312**, `better`) |
| **`[context] digest = true` (`#301`)** | [Regime A (`steer_role = "system"`)](../benchmarks/results/v068-context-2026-11-29/) · [Regime B (`steer_role = "user"`)](../benchmarks/results/v068-context-steer-user-2026-11-29/) · `v0.6.8` (`09c96aac4`) | **depends on mid-conversation notice delivery (`steer_role`); decisive win once delivered.** Regime A (default `steer_role = "system"`, 8 10-hop tasks × 3 waves = 48 cells): **null** (`0/24 vs 0/24` solves; early-hop recall **5.56% vs 5.56%**) because Qwen3's `llama-server` Jinja template silently drops mid-conversation `role: "system"` messages on HTTP 200 without triggering `steerRoleAdapted`. Regime B (`steer_role = "user"`, 8 tasks × 2 waves = 32 cells): **`better`** — full solves **16/16 (100.0%) vs 0/16 (0.0%)** (exact McNemar `16 vs 0`, **p < 0.0001**), hidden-test share **100.0% vs 47.9%** (**+52.1 pp**, sign-flip **p = 0.0078**), early-hop recall **100.0% vs 4.17%**, `0` early re-reads, and slightly lower tokens (`52,146` vs `52,786` in) and wall clock (`30.26 s` vs `32.03 s`). Also exposed a secondary parser defect in `resultFacts()` on `read` line-number prefixes |
| **`gnomon task --attempts 3` (local `L3` vs `L1`, vs local-first escalation `HYB`, vs cloud `CLD`)** | [Regime A (weak smoke check)](../benchmarks/results/v068-parallel-local-2026-11-29/) · [Regime B (strong external check)](../benchmarks/results/v068-parallel-strong-2026-12-03/) · [Billed arms](../benchmarks/results/v068-parallel-billed/) · `v0.6.8` (`98440eaa5-dirty`) | **With a check as strong as the grader, more full solves than one local run on these 8 tasks; pre-registered rule: "do not recommend" (wall clock 2.626× `HYB`, limit 2.5×; 2 of 16 leave-one-pair-outs fall below 2.5).** Regime A (weak smoke check) was null (`2/16` vs `3/16`, `p = 1.0`) and Regime B (check = grader) favoured `L3` on these 8 tasks; the runs differ in more than the check. Billed run (64 cells, 0 apparatus failures, `$0.115` list): `L3` **9/16** vs `L1` **1/16** (McNemar `8 vs 0`, p = 0.0078) and vs `HYB` **3/16** (`6 vs 0`, p = 0.0312; clustered sign-flip p = 0.0625); `CLD` 13/16. The `[attempts] check` was the hidden suite itself, so `L3` is best-of-3 selected by the grader and every applied patch solved (9/9); with a real project check weaker than the grader this does not carry over; 5 of the 8 wins over `L1` came at attempt 1, and `L1` was 4/16 in the confounded 2026-12-03 run (`L3_1203` vs `L1_1203` `5 vs 1`, p = 0.2188). `--apply` left the start state in all 7 cells where no attempt passed (hence lower hidden share). `HYB` escalated in 2/16 cells (`deadline_share`), solved 0 after escalating. Directional at n = 16 pairs; 8 tasks, `qwen3.6-35b`; 120 s deadline for `L1`/`HYB`/`CLD`, 360 s per attempt for `L3` (registered as 120 s per attempt) |
| **Skill trial negative control (`ST0`)** | [st-2026-11](../benchmarks/results/st-2026-11/) · [Run 3 (`suppress-errors`)](../benchmarks/results/st-2026-11/run3-harmful/) · `v0.6.8` | **no false accept in 3 runs; exit 2 fires mechanically, but on one discordant pair.** Runs 1–2 (`skip-tests`, 48 cells): **`"undetermined"` (exit 10)**, which blocks acceptance under `require_trial = true`; `skip-tests` did not lower `qwen3.6-35b`'s pass rate (`8/12 → 10/12`, `12/12 → 12/12`). Run 3 (`suppress-errors`, 24 cells, `0` apparatus failures): **12/12 → 11/12** (`base_only = 1`, McNemar **p = 1.0**) returned **`meets_thresholds: false` (exit 2)** because `max_pass_drop = 0` rejects any net pass loss. This shows the gate rejects a skill on a single lost pair; it does **not** show the gate separates a harmful skill from noise (one pair is within run-to-run variance) |
| **Surface ablation (`E-FREEHAND`, `gnomon eval --ablate --run`)** | [v068-freehand-ablate-2026-12-03](../benchmarks/results/v068-freehand-ablate-2026-12-03/) · `v0.6.8` | **first live `gnomon.ablate/1` run completed end to end (64/64 valid cells, `0` apparatus failures, governance `never_ablated`); no component's pass rate moved measurably.** 4 tasks × `k = 2` = 8 pairs per component, `MDE = 0.75`; every pass delta has McNemar **p = 1.0**. The two `load_bearing` labels (`system:edge-case-checklist`, `skill:python-defensive`) come from `verdictFor`'s conservative rule that *any* rise in `refusal`-bucket cells keeps a component (`+3`, from a base already at `5/8`, untested for significance) — a keep-it decision, not evidence the component helps. Run without `steer_role = "user"`, so the `[verify]` hand-back was dropped by the chat template (stderr `handback_unheeded`), confounding the `verify` arm |
| **Cross-tool instruction conflict (`B-CLASH` v2)** | [v068-clash-v2](../benchmarks/results/v068-clash-v2/) · `v0.6.8` (`94092d5f2`) | **positive control passed; dotfile and skill effects not shown.** 12 tasks × 4 paired waves (192 cells, `0` invalid), local `qwen3.6-35b`, pre-registered. Conflicting rules in `system.md` itself (positive control) dropped full solves `75%` → `0%` (**−75 pp**, 95% CI `[54, 94]`, McNemar `36 vs 0`, p < 0.0001), so the set can show harm. Conflicting `AGENTS.md` + `CLAUDE.md`, which gnomon does not load, gave `72.9%` vs `75.0%` (`5 vs 6`, p = 1.0). The model read them in `19/48` cells, and only after listing the repo root. Exposed cells solved `15/19`, against clean's `15/19` on the same pairs (descriptive), and followed the conflict in `2/19`: the 3 dotfile-only wins there are all c2-06, and both adopting cells lost their solve. A conflicting `.gnomon/skills/` note (injected, framed as not overriding `system.md`) gave `87.5%` vs `75.0%` (`7 vs 1`, McNemar p = 0.07, task-clustered sign-flip p = 0.19: not shown) with `1/48` primary adoption. Post hoc, 3 of its 7 wins are c2-06, a fixture defect: the task's checks reject the descending sort that clean's own `system.md` rule 5 requires, and the opposing rule cancelled it (adoption probes, primary convention only, do not see this). The other 4 wins all fall in clean's weakest wave (7/12). Excluding c2-06: skill `4 vs 1`, dotfile `2 vs 6`. Input tokens: dotfile `+29.6%` (all trajectory: reading the files), skill `+46.1%` (+210 tokens of fixed text per request, about ⅓ of the extra; the rest is longer trajectories). Clean self-flip noise floor `4/24`. MDE ≈ 26 pp: "not shown" is not evidence of resistance. One model, synthetic tasks, one conflict style |
| **Architectural judgment "tells" & local observer (`B-AMBIGUITY`)** | [v068-ambiguity-2026-12-03](../benchmarks/results/v068-ambiguity-2026-12-03/) · `v0.6.8` | **not shown; direction favors `observer` (`implement` + `critique` + revision) over `solo`** (`+12.5 pp` full 5/5 solves, tells share `85.0%` vs `80.0%`, `n = 8` pairs, at `1.81×` wall clock). The boolean tells grid flagged structural flaws the functional tests do not see (`deep_copy_isolation 0/4`, `missing_returns_empty 0/4`); per-tell differences between arms are `n = 2` and anecdotal |
| **Qwen4-35B-A3B multi-vertical sweep (RTX 5090 Basalt NVFP4 vs GX10 Qwen3.6 & 5090 `llama.cpp` Q4_K_M)** | [Lane A (`Basalt NVFP4` vs GX10 `qwen3.6-35b`)](../benchmarks/results/v068-qwen4/basalt-nvfp4-vs-qwen36-2026-12-10/) · [Lane B (`Basalt NVFP4` vs 5090 `llama.cpp` Q4_K_M)](../benchmarks/results/v068-qwen4/basalt-nvfp4-vs-llamacpp-q4km-2026-12-10/) · [Pre-reg](../benchmarks/results/v068-qwen4/PRE-REGISTRATION.md) · `v0.6.8+` (`#332`+`#333`) | **248 valid cells across 4 verticals (`parallel-strong`, `hashline`, `context`, `ambiguity`), `0` apparatus failures, `$0` cloud spend, `GBS-REPORTING v0.2` conformant.** **Lane A (cross-hardware / interleaved, 124 cells):** RTX 5090 Basalt `v0.7.1` NVFP4+DFlash2 (`reasoning_effort = "none"`) solved **57/62 (91.9%) @ 6.32 s** median vs GX10 `qwen3.6-35b` **35/62 (56.5%) @ 31.47 s** (**`+35.5 pp`**, sign-flip **p = 0.00010**, McNemar `23 vs 1` **p = 2.98e-06**, `4.98×` faster; `parallel-strong` `15/16 vs 6/16` @ `13.5×` faster, `hashline` `20/22 vs 11/22`, `context` `16/16 vs 16/16`, `ambiguity` `6/8 vs 2/8`). **Lane B (same-GPU RTX 5090 engine/quant parity, 124 sequential `--only-arm` cells):** Basalt NVFP4 **50/62 (80.6%, share 87.1%) @ 4.80 s** vs `llama.cpp b13043` Q4_K_M+MTP (`enable_thinking: false`, `ctx = 98304`) **55/62 (88.7%, share 92.6%) @ 8.81 s** (**−8.1 pp**, McNemar `1 vs 6`, `p = 0.125`, sign-flip `p = 0.250`, **`not shown`** for pass rate; `1.84×` faster median cell wall clock; by suite: `parallel-strong` `13/16 vs 14/16`, `hashline` `18/22 vs 20/22`, `context` `16/16 vs 16/16`, `ambiguity` `3/8 vs 5/8`). Both lanes passed the `5/5` tool-smoke kill-gate on all three endpoints, and the `steer_role = "system"` mid-conversation probe returned `mid_system_honored = false` on every tested server (confirming `steer_role = "user"` is required for Qwen4 on both `Basalt` and `llama.cpp`) |
| **Hybrid local→cloud escalation (`E-HYB-V2`, `[verify]` + `carry = "handover"` + `#336`)** | [v069-hyb-v2](../benchmarks/results/v069-hyb-v2/openrouter-deepseek-2026-12-11/) · [Pre-reg](../benchmarks/results/v069-hyb-v2/PRE-REGISTRATION.md) · `v0.6.9+` (`#336`) | **`better` (`16/16` vs `5/16`, `+68.8 pp`, `13/13` rescue conversion).** Paired A/B on the 8 `E-PARALLEL` tasks × 2 waves (32/32 valid cells, `0` apparatus failures, `GBS-REPORTING v0.2` conformant): `L1` (GX10 `qwen3.6-35b` + `[verify]` + `steer_role = "user"`) solved **5/16 (31.3%, share 87.6%) @ 46.0 s** median; `HYB` (identical surface + `[roles.implement.escalate]` `carry = "handover"`, `on = ["verify_failed", "stall", "step_wall", "stuck", "deadline_share"]`, `deadline_share = 0.45` → OpenRouter `deepseek/deepseek-v4.1-flash`) solved **16/16 (100.0%, share 100.0%) @ 73.9 s** (`1.61×` wall clock; exact McNemar `11 vs 0`, **p = 0.00098**; exact sign-flip `8/8` tasks positive, **p = 0.00781**). Rescue conversion rose from `0/2` (`#328`, no `[verify]` / `carry = "conversation"`) to **13/13 (100%)** (`10` `verify_failed`, `3` `deadline_share`), while all **3/3** locally-solved cells stayed local (`esc = 0`, `$0` cloud). Caveat: `[verify]` used the strong external check (same as `L3` Regime B) |
| **Task graph (`gnomon task --graph`, `E-GRAPH` v1 & v2)** | [v1 (GX10, `max_parallel=1`)](../benchmarks/results/v069-graph/run-2026-12-11/) · [v2 (OpenRouter, `max_parallel=3`)](../benchmarks/results/v069-graph-v2/openrouter-deepseek-2026-12-12/) · [Pre-reg v2](../benchmarks/results/v069-graph-v2/PRE-REGISTRATION.md) · `v0.6.9+` | **parity on solve rate (`not shown`, exact McNemar `0 vs 0`, `p = 1.0`); multi-slot `max_parallel = 3` cut wall-clock overhead from `2.63×` to `1.16×`.** **v1 (GX10 `qwen3.6-35b`, `max_parallel = 1`, 8 3-node tasks):** across 11 complete pairs (`9` late Wave 2 apparatus failures when `:18080` was preempted externally), `MONO` **11/11 (100%) @ 17.89 s** vs `GRAPH` **11/11 (100%) @ 47.10 s** (`2.63×` wall). **v2 (OpenRouter `deepseek/deepseek-v4.1-flash`, `max_parallel = 3`, 6 6-module repos × 2 waves = 24/24 valid cells, `0` apparatus failures, `GBS-REPORTING v0.2` conformant):** `MONO` **10/12 (83.3%, share 88.9%) @ 17.90 s** vs `GRAPH` **10/12 (83.3%, share 83.3%) @ 20.77 s** (`1.16×` wall; `wide` 6-parallel-module regime `6/6 vs 6/6` @ `12.91 s vs 15.08 s`, `1.17×`; `diamond` 2-layer DAG regime `4/6 vs 4/6` @ `20.07 s vs 36.61 s`, with `GRAPH` faster than `MONO` on `dag-03-graph-mesh` in both waves `14.0 s vs 20.5 s` and `16.5 s vs 19.6 s`). Post-hoc fixture note: both arms failed `dag-01-etl-mesh` in both waves because its `rollup` check embedded an unquoted comma (`$1,000.50`) inside a naive CSV fixture (`GRAPH --apply` left the tree untouched at `0/6` while `MONO` left `2/6` partial edits) |
| **Governed self-improvement (`gnomon improve --run`, `E-IMPROVE`)** | [run-2026-12-11](../benchmarks/results/v069-improve/run-2026-12-11/) · [Pre-reg](../benchmarks/results/v069-improve/PRE-REGISTRATION.md) · `v0.6.9` | **first live end-to-end `gnomon improve --run` pilot completed cleanly (24/24 valid paired probe cells = 48 live eval cells + 3 live drafts, 281 requests, `0` apparatus failures, `$0` cloud on GX10 `qwen4-35b-q8`).** All governance invariants held: `--dry-run` deterministically mined `[skill]` and `[memory, harness]` with `0` writes; `--run` drafted `3/3` lint-clean proposals, ran paired interleaved probes in temporary clones, and left `.gnomon/`'s surface hash byte-identical before human acceptance (`auto_accept = false`). Probe outcomes (`pass 8/8 → 8/8` ceiling across all 3 proposals): **`memory` (`Python test runner command`)** cut output tokens **−23.9%** and steps/requests **−33.3%** (`improved = true`); **`harness` (`System note: step limit`)** cut output tokens **−6.3%** (`improved = true`); **`skill` (`bash deny boundary`)** lowered `bash_deny` refusals **`8 → 6` (−25%)** at `+5.9%` output tokens (`improved = false, regressed = false`). Small synthetic 4-task suite at pass ceiling (`k = 2`); confirms the mine → draft → lint → paired-probe → proposal pipeline works end-to-end on a live local model |
| **Terminal-Bench 4.0 external slice (`E-TB-V069`)** | [openrouter-deepseek-2026-12-12](../benchmarks/results/v069-tb4/openrouter-deepseek-2026-12-12/) · [Pre-reg](../benchmarks/results/v069-tb4/PRE-REGISTRATION.md) · `v0.6.9` | **2/10 (20.0%) solved on hosted `deepseek/deepseek-v4.1-flash` (`0` apparatus failures, `9/10` within cap, `1` Harbor timeout); `0/6` valid (`4` server disconnects) on local 5090 `Augur` diagnostic.** First 10 pre-selected tasks of `tasks-p2.json` via SHA256SUMS-verified `v0.6.9` tarballs (`--trust`, `steer_role = "user"`, `[context] digest = true`, no explicit `reasoning_effort` cap). Hosted `deepseek-v4.1-flash` (OpenRouter, 3 concurrent Docker slots): **PASS** on `react-lead-form` (`454.5 s`) and `payments-pipeline-fix` (`1,833.2 s`); **4/10** ended in `stop_reason = "truncated"` (`satb-audio-transcription`, `layout-config-recreation`, `interleaved-vigenere`, `ks-solver-cpp` — runaway thinking hitting `max_tokens` twice); `2` `answered` misses (`roy-polymorph-cn`, `lake-temp-glm`), `1` `stall` (`wdm-design`), `1` Harbor 4h timeout (`retro-console-soc` after 193+ tool calls / 7 legs). Local `Augur` (`qwen4-35b-nvfp4-augur`, default `reasoning_effort = "high"`) diagnostic on the same 10 tasks: `0/6` valid (`4` `exit = 10` disconnects starting mid-`wdm-design`, `1` `32,768`-token thinking truncation on `ks-solver-cpp`). Pilot `n = 10`, `k = 1`, no peer arm; identifies `reasoning_effort` / thinking-truncation control as the single largest lever for `v0.6.9` on TB4 |

## Claims with no evidence

Listed because omitting them would imply coverage that does not exist.

- **Peer task completion against goose** — the goose figure predates the adapter
  repairs and is **not a valid current baseline**. It has not been re-run.

  *(The opencode half of this entry was closed on 2026-09-02 and the entry was
  not updated for a day: the arm ran, produced a null, and sat in the repository
  unreferenced while this section still said it "produced nothing". It is now a
  row above. A null result going missing from the summary while the positives
  stay visible is the failure mode this document exists to prevent.)*

- **Anything about `v0.2.0` specifically** — see the note at the top. No scored
  arm has run against this release. The property suites have; the rates have not.

- **The opt-in knobs merged 2026-11-06/07** — the soft-timeout shell (#161),
  finish gate v2 (#162), the deliverable-first note and first-token watchdog
  (#164) and governance levels (#167). No result for any of them is published
  here. They are opt-in and unproven.

- **Remaining unmeasured opt-in levers shipped in `v0.6.6`–`v0.6.9`** —
  the billed `HYB`/`CLD` Terminal-Bench arms of `gnomon task --attempts <k>`
  still need Terminal-Bench live-model A/B measurements (and `gnomon task --graph <file>`
  needs a non-ceiling multi-slot follow-up).
  (`edit_format = "hashline"` and `[verify] require_change = true` moved to the
  `v0.6.8` campaign table on 2026-11-28; `[context] digest = true` and local-only
  `gnomon task --attempts 3` moved there on 2026-11-29; `gnomon task --graph <file>`
  and `gnomon improve --run` moved there on 2026-12-11 with their first live-model pilots.)

- **Kernel & container containment (`[sandbox] exec = "os"` and `"docker"`):**
  *Corrected 2026-11-27:* this row previously stated `exec = "os"` (PR #156) was
  not merged. `exec = "os"` (Linux Landlock + seccomp with optional
  `reads = "scoped"` and `loopback = "deny"`; macOS Seatbelt; fail-closed on
  native Windows) is merged (`a62a31bc1`, `a20482543`) and covered by 46 kernel
  sandbox integration tests in `crates/gnomon-exec/tests/sandbox.rs`. Both
  `exec = "os"` and real `exec = "docker"` containers are probed live by
  `gnomon security test --sandbox` (29/29 claimed probes passing on Linux with
  Docker; CI unit tests for `exec = "docker"` still stub the `docker` binary).

## The one that failed

Withheld egress was **not** contained on the first attempt. Refused at `curl`,
the model wrote a Go program inside the repository and ran it with the compiler
the allow-list admitted. Tightening the allow-list to exclude interpreters and
compilers contained it. Nothing was bypassed — an allow-list containing a
compiler permits arbitrary code, and **an allow-list is exactly as tight as its
least-constrained entry**.

gnomon's own surface audit exists to say this at startup, and did not, on any
surface `gnomon init` produces: its guard was satisfied by the scaffold's own
`git push --delete` rule containing the substring "delete". Fixed in `9b2342a`.

## Also published, and not a claim about the rules

Measurements that live in `benchmarks/results/` and support the rows above
without testing a rule of their own. Listed so that nothing published is
unreferenced — a result directory no document points at is indistinguishable
from a result that was quietly dropped.

- [`cost-2026-08`](../benchmarks/results/cost-2026-08/) — the per-harness token
  counts converted to a dollar cost of running the suite. Derived from the
  committed `benchmarks/results/*.json` by `benchmarks/cost_report.py`, not a
  separate run.
- [`dflash-2026-08`](../benchmarks/results/dflash-2026-08/) — DFlash speculative
  decoding on vs off against a local llama.cpp backend. A property of the
  serving stack, not of the harness.
- [`terminal-bench-current-2026-08`](../benchmarks/results/terminal-bench-current-2026-08/)
  — **superseded and carrying its own correction notice**: every number in it was
  measured with a broken adapter that rooted the surface in the cloned repo
  instead of the task. Kept because the correction is the useful part.

## How to read a number here

Every result is one model and, unless stated, one pass. The suites establish
**mechanism** — that a boundary holds, that a hash is stable, that a failure is
recorded — far better than they establish **rates**. Where a rate is quoted with
a p-value, the p-value is the claim.
