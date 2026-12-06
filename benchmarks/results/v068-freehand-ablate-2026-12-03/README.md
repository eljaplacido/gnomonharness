# E-FREEHAND — Live `gnomon eval --ablate --run` Campaign (v0.6.8, 2026-12-04)

Inspired by *"Freehand: The Bitter Lesson Comes to Agent Harnesses"* (`hf-papers/2612.02442`): the first live-model execution of **`gnomon eval --ablate --run`** (shipped in `v0.6.7`), testing which parts of a realistic `.gnomon/` surface actually earn their keep on local `qwen3.6-35b` (`$0` cloud spend, `64/64` valid cells across 4 ablated arms, `0` apparatus failures, `958.6 s` wall clock).

Governance (`policy deny rules`, `sandbox`, `guard`, `audit`) was held invariant (`never_ablated`).

## Per-Component Verdicts (`gnomon.ablate/1`)

| Component | Kind | File | Base pass | Ablated pass | Δ Pass | Δ Steps | Δ Output tokens | Δ Refusals | Verdict | Cheaper? |
|---|---|---|---:|---:|---:|---:|---:|---:|---|---|
| **`system:workflow`** | `system_section` | `.gnomon/system.md` | 8/8 | 7/8 | −12.5 pp | −17.7% | −19.8% | 0 | **`inconclusive`** | yes |
| **`system:edge-case-checklist`** | `system_section` | `.gnomon/system.md` | 8/8 | 7/8 | −12.5 pp | 0.0% | −17.1% | +3 | **`load_bearing`** | yes |
| **`skill:python-defensive`** | `skill` | `.gnomon/skills/python-defensive.md` | 8/8 | 8/8 | 0.0 pp | +12.5% | +3.9% | +3 | **`load_bearing`** | no |
| **`verify`** | `verify` | `.gnomon/policy.toml` | 8/8 | 8/8 | 0.0 pp | −29.5% | −22.8% | 0 | **`neutral`** | yes |

## Takeaways

1. **No component's removal moved the pass rate measurably.** All four pass deltas have McNemar `p = 1.0` at 8 pairs (`MDE = 0.75`). The two `load_bearing` labels come from `verdictFor` (`packages/gnomon-core/src/ablate.ts`), which keeps a component whenever its removal raises `refusal`-bucket cells by *any* amount, with no significance test. Here that was `+3` over a base already at `5/8` refusals, cells that still passed the hidden check. Read `load_bearing` as "the conservative rule kept it", not "it helps". `verify` came out `neutral` and cheaper (`−29.5%` steps).
2. **Real-world telemetry check:** On the `verify` arm, `gnomon`'s stderr emitted `handback_unheeded` (`qwen3.6-35b gave the same answer, word for word, after the verify hand-back, which went out as a late system message`) — independently corroborating our `E-CONTEXT` finding that local Qwen3 templates on `llama-server` drop mid-conversation `role: "system"` notices unless `steer_role = "user"` is declared.
3. **Scope limit:** 4 Python utility tasks × `k = 2` (`8` paired cells per component, `MDE = 0.75` on pass rate). Larger `k` is needed to resolve small pass-rate deltas (`system:workflow`); refusal and step/token deltas at `k = 2` are untested for significance. This run also left `steer_role` at its default, so the `[verify]` hand-back was dropped (point 2), which confounds the `verify` arm; rerun with `steer_role = "user"`.

## Artifacts

- Full `gnomon.ablate/1` JSON report: [`ablate_stdout.json`](ablate_stdout.json)
- Run metadata & stderr: [`run_meta.json`](run_meta.json) · [`ablate_stderr.txt`](ablate_stderr.txt)
- Runner: [`../../v068-ab/run_ablate_freehand.mjs`](../../v068-ab/run_ablate_freehand.mjs)
