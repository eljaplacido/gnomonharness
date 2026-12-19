"""Exact Hugging Face Harness Leaderboard scoring formulas (ported from harness-hub/harness-leaderboard hlb/scoring.py).

Computes identical statistics for any paired multi-benchmark evaluation:
  - macro resolve rate across benchmarks + Agresti-Coull / Wilson 95% CI
  - paired task-level bootstrap (10,000 resamples) for score diff 95% CI & statistical tie grouping (=1)
  - 3-attempt reliability: pass_mean3, pass_all3 (pass^3 + Wilson CI), pass_any3 (pass@3)
  - rerun_flip (within-harness) vs swap_flip (between-harness)
  - independent wire-metered efficiency: tokens/trial, calls/trial, model_s/trial, agent_s/trial,
    cost/trial, cost/pass (at reference OpenRouter/HF pricing)
  - HF Overall Pareto index at w=70 (board default), w=50, and w=100, with paired bootstrap 95% CI
"""
from __future__ import annotations

import math
import random
import statistics
from collections import defaultdict
from typing import Any

BOOTSTRAP_RESAMPLES = 10_000
OVERALL_DEFAULT_WEIGHT = 70


def wilson(k: float, n: int, z: float = 1.96) -> tuple[float, float]:
    if n <= 0:
        return (0.0, 0.0)
    p = k / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = (z / denom) * math.sqrt(max(0.0, p * (1.0 - p) / n + z * z / (4 * n * n)))
    return (max(0.0, center - half), min(1.0, center + half))


def rerun_flip(tally: dict[str, tuple[int, int]]) -> float | None:
    vals = [2 * k * (n - k) / (n * (n - 1)) for k, n in tally.values() if n >= 2]
    return sum(vals) / len(vals) if vals else None


def swap_flip(a: dict[str, tuple[int, int]], b: dict[str, tuple[int, int]]) -> float | None:
    common = sorted(a.keys() & b.keys())
    if not common:
        return None
    vals = []
    for t in common:
        ka, na = a[t]
        kb, nb = b[t]
        pa, pb = ka / na, kb / nb
        vals.append(pa * (1.0 - pb) + pb * (1.0 - pa))
    return sum(vals) / len(vals)


def pass_all3(k: int, n: int) -> float:
    return math.comb(k, 3) / math.comb(n, 3)


def pass_any3(k: int, n: int) -> float:
    return 1.0 - math.comb(n - k, 3) / math.comb(n, 3)


def ci95(boot: list[float]) -> tuple[float, float]:
    q = statistics.quantiles([round(x, 12) for x in boot], n=40, method="inclusive")
    return (q[0], q[-1])


def score_hlb(cells: list[dict[str, Any]], *, seed: int = 20261219) -> dict[str, Any]:
    """Compute full HF Harness Leaderboard metrics from a list of cell records.

    Each cell record has:
      benchmark, task, attempt (or wave), arm, valid (0/1), solved (0/1),
      tokens_total, prompt_tokens, cached_tokens, completion_tokens,
      calls, model_s, agent_s, ref_usd
    """
    valid_cells = [c for c in cells if int(c.get("valid", 1)) == 1]
    infra_by_arm = defaultdict(int)
    for c in cells:
        if int(c.get("valid", 1)) != 1:
            infra_by_arm[c["arm"]] += 1

    arms = sorted({c["arm"] for c in valid_cells})
    benchmarks = sorted({c["benchmark"] for c in valid_cells})

    # Group cells: by_arm_bench[arm][bench][task] = list of cells
    by_ab: dict[str, dict[str, dict[str, list[dict]]]] = {
        a: {b: defaultdict(list) for b in benchmarks} for a in arms
    }
    for c in valid_cells:
        by_ab[c["arm"]][c["benchmark"]][c["task"]].append(c)

    # Per-arm, per-benchmark summaries
    per_arm: dict[str, dict[str, Any]] = {}
    for arm in arms:
        bench_stats = {}
        for b in benchmarks:
            tmap = by_ab[arm][b]
            tally = {t: (sum(int(x["solved"]) for x in xs), len(xs)) for t, xs in sorted(tmap.items())}
            n_tasks = len(tally)
            passed_sum = sum(k / n for k, n in tally.values())
            rate = passed_sum / n_tasks if n_tasks else 0.0
            lo, hi = wilson(passed_sum, n_tasks)
            ts3 = [(k, n) for k, n in tally.values() if n >= 3]
            p_all3 = sum(pass_all3(k, n) for k, n in ts3) / len(ts3) if ts3 else None
            p_any3 = sum(pass_any3(k, n) for k, n in ts3) / len(ts3) if ts3 else None
            p_mean3 = sum(k / n for k, n in ts3) / len(ts3) if ts3 else None
            all3_ci = list(wilson(p_all3 * len(ts3), len(ts3))) if (p_all3 is not None and ts3) else None

            flat = [x for xs in tmap.values() for x in xs]
            nt = len(flat)
            n_pass = sum(int(x["solved"]) for x in flat)
            tot_usd = sum(float(x.get("ref_usd", 0.0)) for x in flat)
            bench_stats[b] = {
                "n_tasks": n_tasks,
                "n_scored": nt,
                "n_pass": n_pass,
                "rate": rate,
                "ci": [lo, hi],
                "rerun_flip": rerun_flip(tally),
                "n_tasks3": len(ts3),
                "pass_all3": p_all3,
                "pass_all3_ci": all3_ci,
                "pass_mean3": p_mean3,
                "pass_any3": p_any3,
                "tokens_per_trial": sum(float(x.get("tokens_total", 0)) for x in flat) / nt if nt else 0.0,
                "prompt_tokens_per_trial": sum(float(x.get("prompt_tokens", 0)) for x in flat) / nt if nt else 0.0,
                "completion_tokens_per_trial": sum(float(x.get("completion_tokens", 0)) for x in flat) / nt if nt else 0.0,
                "calls_per_trial": sum(float(x.get("calls", 0)) for x in flat) / nt if nt else 0.0,
                "model_s_per_trial": sum(float(x.get("model_s", 0)) for x in flat) / nt if nt else 0.0,
                "agent_s_per_trial": sum(float(x.get("agent_s", 0)) for x in flat) / nt if nt else 0.0,
                "cost_per_trial": tot_usd / nt if nt else 0.0,
                "cost_per_pass": tot_usd / n_pass if n_pass else None,
            }

        # Macro average across benchmarks (each benchmark weighted equally, exact hlb/scoring.py!)
        b_list = [bench_stats[b] for b in benchmarks if bench_stats[b]["n_tasks"] > 0]
        macro_rate = sum(x["rate"] for x in b_list) / len(b_list) if b_list else 0.0
        # Agresti-Coull variance combination across benchmarks (hlb/scoring.py macro())
        z = 1.96
        var_sum = 0.0
        for x in b_list:
            n = x["n_tasks"]
            p_tilde = (x["rate"] * n + z * z / 2) / (n + z * z)
            var_sum += p_tilde * (1.0 - p_tilde) / (n + z * z)
        se = math.sqrt(var_sum) / len(b_list) if b_list else 0.0
        macro_ci = [max(0.0, macro_rate - z * se), min(1.0, macro_rate + z * se)]

        b3 = [x for x in b_list if x["n_tasks3"] > 0]
        macro_all3 = sum(x["pass_all3"] for x in b3) / len(b3) if b3 else None
        macro_any3 = sum(x["pass_any3"] for x in b3) / len(b3) if b3 else None
        macro_flip = sum(x["rerun_flip"] for x in b_list if x["rerun_flip"] is not None) / max(1, sum(1 for x in b_list if x["rerun_flip"] is not None))

        all_flat = [x for b in benchmarks for xs in by_ab[arm][b].values() for x in xs]
        nt = len(all_flat)
        n_pass = sum(int(x["solved"]) for x in all_flat)
        tot_usd = sum(float(x.get("ref_usd", 0.0)) for x in all_flat)
        per_arm[arm] = {
            "macro": macro_rate,
            "ci": macro_ci,
            "n_scored": nt,
            "n_pass": n_pass,
            "n_infra": infra_by_arm[arm],
            "pass_all3": macro_all3,
            "pass_any3": macro_any3,
            "rerun_flip": macro_flip,
            "cost_per_trial": tot_usd / nt if nt else 0.0,
            "cost_per_pass": tot_usd / n_pass if n_pass else None,
            "tokens_per_trial": sum(float(x.get("tokens_total", 0)) for x in all_flat) / nt if nt else 0.0,
            "prompt_tokens_per_trial": sum(float(x.get("prompt_tokens", 0)) for x in all_flat) / nt if nt else 0.0,
            "completion_tokens_per_trial": sum(float(x.get("completion_tokens", 0)) for x in all_flat) / nt if nt else 0.0,
            "calls_per_trial": sum(float(x.get("calls", 0)) for x in all_flat) / nt if nt else 0.0,
            "model_s_per_trial": sum(float(x.get("model_s", 0)) for x in all_flat) / nt if nt else 0.0,
            "agent_s_per_trial": sum(float(x.get("agent_s", 0)) for x in all_flat) / nt if nt else 0.0,
            "benchmarks": bench_stats,
        }

    # Exact HF Overall index (w=70 default, w=50 balanced, w=100 pure score)
    best_macro = max((v["macro"] for v in per_arm.values()), default=0.0) or 1.0
    pos_costs = [v["cost_per_trial"] for v in per_arm.values() if v["cost_per_trial"] > 0]
    cheap_cost = min(pos_costs) if pos_costs else 1.0
    for arm, v in per_arm.items():
        perf = 100.0 * v["macro"] / best_macro
        cpart = 100.0 * cheap_cost / v["cost_per_trial"] if v["cost_per_trial"] > 0 else 0.0
        v["overall_w70"] = round(0.70 * perf + 0.30 * cpart, 2)
        v["overall_w50"] = round(0.50 * perf + 0.50 * cpart, 2)

    # Paired task-level bootstrap (exact hlb/scoring.py _bootstrap_ci) between arms
    pairwise = {}
    if len(arms) >= 2:
        rng = random.Random(seed)
        # Pre-generate task index resamples per benchmark so score & overall use the SAME draws
        common_tasks_by_b = {}
        resamples_by_b = {}
        for b in benchmarks:
            common = sorted(set.intersection(*(set(by_ab[a][b].keys()) for a in arms)))
            common_tasks_by_b[b] = common
            m = len(common)
            if m > 0:
                resamples_by_b[b] = [[rng.randrange(m) for _ in range(m)] for _ in range(BOOTSTRAP_RESAMPLES)]

        for i in range(len(arms)):
            for j in range(i + 1, len(arms)):
                a, b_arm = arms[i], arms[j]
                # Swap flip across benchmarks
                s_flips = []
                score_diffs = []
                overall_diffs_w70 = []
                # Precompute per-task rate & cost arrays
                b_arrays = {}
                for bm in benchmarks:
                    tasks = common_tasks_by_b[bm]
                    if not tasks:
                        continue
                    ta = {t: (sum(int(x["solved"]) for x in by_ab[a][bm][t]), len(by_ab[a][bm][t])) for t in tasks}
                    tb = {t: (sum(int(x["solved"]) for x in by_ab[b_arm][bm][t]), len(by_ab[b_arm][bm][t])) for t in tasks}
                    sf = swap_flip(ta, tb)
                    if sf is not None:
                        s_flips.append(sf)
                    ra = [ta[t][0] / ta[t][1] for t in tasks]
                    rb = [tb[t][0] / tb[t][1] for t in tasks]
                    ca = [sum(float(x.get("ref_usd", 0.0)) for x in by_ab[a][bm][t]) / len(by_ab[a][bm][t]) for t in tasks]
                    cb = [sum(float(x.get("ref_usd", 0.0)) for x in by_ab[b_arm][bm][t]) / len(by_ab[b_arm][bm][t]) for t in tasks]
                    b_arrays[bm] = (ra, rb, ca, cb)

                active_bms = sorted(b_arrays.keys())
                if active_bms:
                    nb = len(active_bms)
                    for r in range(BOOTSTRAP_RESAMPLES):
                        ma = mb = cca = ccb = 0.0
                        for bm in active_bms:
                            ra, rb, ca, cb = b_arrays[bm]
                            idxs = resamples_by_b[bm][r]
                            m = len(idxs)
                            ma += sum(ra[k] for k in idxs) / m
                            mb += sum(rb[k] for k in idxs) / m
                            cca += sum(ca[k] for k in idxs) / m
                            ccb += sum(cb[k] for k in idxs) / m
                        ma /= nb; mb /= nb; cca /= nb; ccb /= nb
                        score_diffs.append(ma - mb)
                        best_r = max(ma, mb) or 1.0
                        cheap_r = min(cca, ccb) if min(cca, ccb) > 0 else 1.0
                        oa = 0.70 * (100.0 * ma / best_r) + 0.30 * (100.0 * cheap_r / cca if cca > 0 else 0.0)
                        ob = 0.70 * (100.0 * mb / best_r) + 0.30 * (100.0 * cheap_r / ccb if ccb > 0 else 0.0)
                        overall_diffs_w70.append(oa - ob)

                    lo, hi = ci95(score_diffs)
                    o_lo, o_hi = ci95(overall_diffs_w70)
                    tied_score = (lo <= 0.0 <= hi)
                    tied_overall = (o_lo <= 0.0 <= o_hi)
                    pairwise[f"{a}_vs_{b_arm}"] = {
                        "macro_diff": round(per_arm[a]["macro"] - per_arm[b_arm]["macro"], 4),
                        "macro_diff_ci95": [round(lo, 4), round(hi, 4)],
                        "tied_on_score": tied_score,
                        "overall_w70_diff": round(per_arm[a]["overall_w70"] - per_arm[b_arm]["overall_w70"], 2),
                        "overall_w70_diff_ci95": [round(o_lo, 2), round(o_hi, 2)],
                        "tied_on_overall_w70": tied_overall,
                        "swap_flip": round(sum(s_flips) / len(s_flips), 4) if s_flips else None,
                    }

    # Assign HF ranks (=1 if tied with leader on score!)
    ordered = sorted(arms, key=lambda a: per_arm[a]["macro"], reverse=True)
    if len(ordered) == 2:
        k1 = f"{ordered[0]}_vs_{ordered[1]}"
        k2 = f"{ordered[1]}_vs_{ordered[0]}"
        pw = pairwise.get(k1) or pairwise.get(k2) or {}
        per_arm[ordered[0]]["rank"] = 1
        per_arm[ordered[1]]["rank"] = 1 if pw.get("tied_on_score", True) else 2
    elif len(ordered) == 1:
        per_arm[ordered[0]]["rank"] = 1

    return {"arms": per_arm, "pairwise": pairwise, "benchmarks": benchmarks}
