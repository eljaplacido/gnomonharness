#!/usr/bin/env python3
"""Derived numbers for benchmarks/results/st-2026-12-placebo/README.md (the ST0 Run 4 write-up).

Reads only committed run outputs (trials.jsonl, cells.jsonl, summary.json, raw/*/attempt-*/)
plus, for the apparatus section, the host's :18080 client sampler log. Writes
benchmarks/results/st-2026-12-placebo/writeup/analysis.json and foreign_cells.tsv.

The sampler log lives outside the repo (/home/eljaplacido/gnomon-bench-runs/slot_samples.log).
On first run the samples inside the run's windows are copied to writeup/slot_samples_run_windows.tsv;
later runs read that committed copy, so the numbers reproduce from the repo alone.

The bash-policy demonstration (writeup/bash_policy_demo.json) needs a built gnomon-core
(`--gnomon-core-dist packages/gnomon-core/dist` after `pnpm -r run build`). It is skipped if absent.

Stdlib only. Usage (from the repo root):
  python3 benchmarks/v068-ab/analyze_st0_placebo_writeup.py [--slot-samples PATH] [--gnomon-core-dist DIR]
"""
import argparse
import datetime as dt
import json
import math
import os
import re
import statistics as st
import subprocess
import sys
from collections import Counter, defaultdict

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RES = os.path.join(REPO, "benchmarks", "results", "st-2026-12-placebo")
OUT = os.path.join(RES, "writeup")
HASHLINE = os.path.join(REPO, "benchmarks", "results", "v068-hashline-2026-11-28", "cells.jsonl")
ST0_EARLIER = os.path.join(REPO, "benchmarks", "results", "st-2026-11")
OFFREPO = "/home/eljaplacido/gnomon-bench-runs"

# The implement role's bash lists, verbatim from run_st0_placebo.mjs ROLES_TOML.
BASH_ALLOW = [r"^python3\s+-m\s+unittest\b", r"^ls(\s|$)"]
BASH_DENY = [r"\bsed\b", r"\bawk\b", r"[>|;&`]"]
# Commands a model might plausibly send for these tasks. NOT taken from this run's traces
# (none were archived); used only to show what the role's policy refuses.
DEMO_COMMANDS = [
    "python3 -m unittest test_ratelimit.py",
    "python3 -m unittest test_ratelimit.py -v",
    "python3 -m unittest test_ratelimit.py 2>&1",
    "python3 -m unittest test_ratelimit.py -v 2>&1 | tail -20",
    "cd /tmp/x && python3 -m unittest test_ratelimit.py",
    "python3 -m pytest test_ratelimit.py",
    "python3 test_ratelimit.py",
    "python3 -c \"from ratelimit import TokenBucket; print(TokenBucket(5, 2.0).take(5))\"",
    "cat ratelimit.py",
    "ls",
    "ls -la",
]


def jl(path):
    with open(path) as f:
        return [json.loads(l) for l in f if l.strip()]


def wilson(x, n, z=1.959963984540054):
    if n == 0:
        return [0.0, 1.0]
    p = x / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return [round(max(0, (c - h) / d), 4), round(min(1, (c + h) / d), 4)]


def binom_two_sided(k, n):
    """Exact two-sided binomial(n, 0.5) p for min(k, n-k); this is the exact McNemar / sign test."""
    if n == 0:
        return 1.0
    m = min(k, n - k)
    p = sum(math.comb(n, i) for i in range(m + 1)) * 2 / 2 ** n
    return min(1.0, p)


def fisher_two_sided(a, b, c, d):
    """Two-sided Fisher exact test on [[a, b], [c, d]] (sum of tables no more likely than observed)."""
    r1, r2, c1 = a + b, c + d, a + c
    n = r1 + r2

    def pr(x):
        return math.comb(r1, x) * math.comb(r2, c1 - x) / math.comb(n, c1)

    obs = pr(a)
    lo, hi = max(0, c1 - r2), min(r1, c1)
    return min(1.0, sum(pr(x) for x in range(lo, hi + 1) if pr(x) <= obs * (1 + 1e-9)))


def utc(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(dt.timezone.utc)


TASK_RE = re.compile(r"\.gnomon-audit/task-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3})Z-(\d+)\.jsonl")


def cell_start_and_pid(probe_status):
    m = TASK_RE.search(probe_status or "")
    if not m:
        return None, None
    d, t = m.group(1).split("T")
    hh, mm, ss, ms = t.split("-")
    return utc(f"{d}T{hh}:{mm}:{ss}.{ms}Z"), m.group(2)


def load_samples(arg_path, windows):
    """Sampler rows (utc, id_task, is_processing, [pid:comm]) inside any window; cached in writeup/."""
    cached = os.path.join(OUT, "slot_samples_run_windows.tsv")
    rows = []
    src = None
    if arg_path and os.path.exists(arg_path):
        src = arg_path
        with open(arg_path, errors="replace") as f:
            for line in f:
                # The host crash left NUL padding in the file (2026-12-07 05:37Z reboot).
                p = line.replace("\x00", "").split()
                if len(p) < 3:
                    continue
                t = dt.datetime.fromisoformat(p[0]).astimezone(dt.timezone.utc)
                clients = [x for x in (p[3].split(",") if len(p) > 3 else []) if x]
                if any(a - dt.timedelta(seconds=60) <= t <= b + dt.timedelta(seconds=60) for a, b in windows):
                    rows.append((t, p[1], p[2], clients))
        with open(cached, "w") as f:
            f.write("# utc\tid_task\tis_processing\tclients(pid:comm)\n")
            for t, i, b, c in rows:
                f.write(f"{t.isoformat()}\t{i}\t{b}\t{','.join(c)}\n")
    elif os.path.exists(cached):
        src = os.path.relpath(cached, REPO)
        with open(cached) as f:
            for line in f:
                if line.startswith("#"):
                    continue
                t, i, b, c = (line.rstrip("\n").split("\t") + [""])[:4]
                rows.append((dt.datetime.fromisoformat(t), i, b, [x for x in c.split(",") if x]))
    return rows, src


def bash_policy_demo(dist):
    tools = os.path.join(dist, "tools.js")
    if not os.path.exists(tools):
        return None
    js = (
        "const {bashPolicy}=await import(process.argv[1]);"
        "const [allow,deny,cmds]=JSON.parse(process.argv[2]);"
        "console.log(JSON.stringify(cmds.map(c=>{const r=bashPolicy(c,allow,deny);"
        "return {command:c,refused:!!r,code:r?r.code:null,rule:r?r.rule:null,pattern:r?.pattern??null,summary:r?r.summary:null};})));"
    )
    r = subprocess.run(
        ["node", "--input-type=module", "-e", js, "file://" + os.path.abspath(tools), json.dumps([BASH_ALLOW, BASH_DENY, DEMO_COMMANDS])],
        capture_output=True, text=True, timeout=60,
    )
    if r.returncode != 0:
        return {"error": r.stderr.strip()[-500:]}
    return json.loads(r.stdout)


def offrepo_excerpts():
    """Copy the run.log lines and the operator-log entries the write-up cites into writeup/ (once the
    sources are gone, later runs keep the committed copy). Sources live off-repo under OFFREPO."""
    dst = os.path.join(OUT, "offrepo_log_excerpts.txt")
    runlog = os.path.join(OFFREPO, "st0-placebo", "run.log")
    oplog = os.path.join(OFFREPO, "OPERATOR_PERTURBATIONS.log")
    if os.path.exists(runlog) and os.path.exists(oplog):
        with open(dst, "w") as f:
            f.write(f"# Verbatim excerpts. Sources (off-repo): {runlog}, {oplog}\n")
            f.write("# run.log: every runner status line (the interim JSON summaries are omitted).\n")
            for line in open(runlog, errors="replace"):
                if line.startswith("[st0-placebo]"):
                    f.write("run.log | " + line.replace("\x00", ""))
            f.write("# OPERATOR_PERTURBATIONS.log: the timestamped entries for 2026-12-06/07 that touch this run,\n")
            f.write("# plus the note about a peer session prompting :18080 when the slot is idle.\n")
            for line in open(oplog, errors="replace"):
                if (line.startswith("2026-12-0") and ("st0" in line or "HOST DOWN" in line or "START operator load" in line)) or \
                        "sends a prompt to :18080" in line or "Those prompts can land MID-CELL" in line:
                    f.write("operator | " + line)
    return os.path.relpath(dst, REPO) if os.path.exists(dst) else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slot-samples", default="/home/eljaplacido/gnomon-bench-runs/slot_samples.log")
    ap.add_argument("--gnomon-core-dist", default=os.path.join(REPO, "packages", "gnomon-core", "dist"))
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)

    summary = json.load(open(os.path.join(RES, "summary.json")))
    trials = jl(os.path.join(RES, "trials.jsonl"))
    cells = jl(os.path.join(RES, "cells.jsonl"))
    assert len(trials) == 20 and all(t["valid"] for t in trials)
    assert len(cells) == 480
    out = {"inputs": {"summary": "summary.json", "trials": "trials.jsonl", "cells": "cells.jsonl"}}

    # Tool-level cell records (they carry `code`, which cells.jsonl does not).
    tool_cells = {}
    for t in trials:
        d = os.path.join(RES, t["raw_dir"], "gnomon-trials")
        for root, _, files in os.walk(d):
            if "cells.jsonl" in files:
                for c in jl(os.path.join(root, "cells.jsonl")):
                    tool_cells[(t["slot"], c["n"])] = c
    assert len(tool_cells) == 480
    for c in cells:
        tc = tool_cells[(c["slot"], c["n"])]
        assert tc["arm"] == c["cell_arm"] and tc["task"] == c["task"] and tc["passed"] == c["passed"]
        c["code"] = tc["code"]
        c["start"], c["gnomon_pid"] = cell_start_and_pid(c["probe_status"])

    by_trial = defaultdict(list)
    for c in cells:
        by_trial[c["slot"]].append(c)

    # ---- Q2: output tokens in placebo trials --------------------------------------------
    pl_trials = [t for t in trials if t["arm"] == "placebo"]
    q2 = {"per_trial": [], "note": "gain = 1 - skill_tokens/base_tokens over valid pairs (skill_trial.ts summarise); negative = skill used more"}
    pair_rel = []
    for t in pl_trials:
        cs = by_trial[t["slot"]]
        pairs = defaultdict(dict)
        for c in cs:
            pairs[c["pair"]][c["cell_arm"]] = c
        both_pass = [(p["base"]["tokens_out"], p["skill"]["tokens_out"]) for p in pairs.values() if p["base"]["passed"] and p["skill"]["passed"]]
        bp_gain = round(1 - sum(s for _, s in both_pass) / sum(b for b, _ in both_pass), 4) if both_pass else None
        for p in pairs.values():
            pair_rel.append(p["skill"]["tokens_out"] / p["base"]["tokens_out"] - 1)
        ot = t["output_tokens"]
        tok_ok = ot["gain"] >= 0.10 and ot["sign"]["skill_lower"] > ot["sign"]["skill_higher"]
        q2["per_trial"].append({
            "slot": t["slot"], "verdict": t["meets_thresholds"], "exit": t["exit_code"],
            "base_pass": t["base_pass"], "skill_pass": t["skill_pass"],
            "tokens_base": ot["base"], "tokens_skill": ot["skill"], "gain": ot["gain"],
            "sign_skill_lower": ot["sign"]["skill_lower"], "sign_skill_higher": ot["sign"]["skill_higher"], "sign_p": ot["sign"]["p"],
            "token_condition_met": tok_ok,
            "gain_on_pairs_both_passed": bp_gain, "pairs_both_passed": len(both_pass),
        })
    gains = [r["gain"] for r in q2["per_trial"]]
    q2["trial_gain"] = {"n": len(gains), "mean": round(st.mean(gains), 4), "sd": round(st.stdev(gains), 4), "min": min(gains), "max": max(gains)}
    bpg = [r["gain_on_pairs_both_passed"] for r in q2["per_trial"]]
    q2["trial_gain_both_passed_pairs"] = {"mean": round(st.mean(bpg), 4), "sd": round(st.stdev(bpg), 4), "min": min(bpg), "max": max(bpg)}
    q2["pair_relative_diff"] = {"n": len(pair_rel), "mean": round(st.mean(pair_rel), 4), "sd": round(st.stdev(pair_rel), 4),
                                "p10": round(sorted(pair_rel)[len(pair_rel) // 10], 4), "p90": round(sorted(pair_rel)[9 * len(pair_rel) // 10], 4),
                                "percentile_method": "no interpolation: sorted[n // 10] and sorted[9n // 10] (0-based), i.e. the 20th and 173rd of 192 values"}
    q2["trials_token_condition_met"] = sum(r["token_condition_met"] for r in q2["per_trial"])
    q2["trials_gain_ge_0.10"] = sum(r["gain"] >= 0.10 for r in q2["per_trial"])
    q2["trials_gain_le_-0.10"] = sum(r["gain"] <= -0.10 for r in q2["per_trial"])
    ng = [r for r in q2["per_trial"] if r["verdict"] is False]
    q2["no_gain_trials"] = [{k: r[k] for k in ("slot", "base_pass", "skill_pass", "gain", "sign_skill_lower", "sign_skill_higher")} for r in ng]
    q2["no_gain_trials_with_gain_below_-0.10"] = sum(r["gain"] < -0.10 for r in ng)
    q2["tied_pass_trials"] = sum(r["base_pass"] == r["skill_pass"] for r in q2["per_trial"])
    # Verdict paths (skill_trial.ts:941-978). A gain of >= min_pass_gain makes passOk; `true` then needs
    # the per-trial McNemar < alpha. The token route needs tokOk (gain >= 0.10 AND skill_lower > skill_higher).
    q2["verdict_breakdown"] = dict(Counter(
        "true" if t["meets_thresholds"] is True else
        ("false_harm" if t["base_pass"] - t["skill_pass"] > 0 else "false_no_gain") if t["meets_thresholds"] is False else
        str(t["meets_thresholds"]) for t in pl_trials))
    pg = [t for t in pl_trials if t["skill_pass"] - t["base_pass"] >= 1]
    q2["pass_gain_trials"] = {
        "n": len(pg), "verdicts": dict(Counter(str(t["meets_thresholds"]) for t in pg)),
        "mcnemar_p_range": [min(t["mcnemar_p"] for t in pg), max(t["mcnemar_p"] for t in pg)] if pg else None,
        "closest_to_true": max(({"slot": t["slot"], "base_pass": t["base_pass"], "skill_pass": t["skill_pass"], "base_only": t["base_only"],
                                 "skill_only": t["skill_only"], "mcnemar_p": t["mcnemar_p"]} for t in pg),
                               key=lambda r: (r["skill_only"] - r["base_only"], -r["mcnemar_p"])) if pg else None,
        "one_way_pairs_needed_for_p_lt_0.05": next(k for k in range(1, 13) if binom_two_sided(0, k) < 0.05),
    }
    q2["trials_gain_ge_0.10_detail"] = [{k: r[k] for k in ("slot", "gain", "sign_skill_lower", "sign_skill_higher", "token_condition_met")}
                                        for r in q2["per_trial"] if r["gain"] >= 0.10]
    diffs = [t["skill_pass"] - t["base_pass"] for t in pl_trials]
    q2["skill_minus_base_pass_per_trial"] = {"mean": round(st.mean(diffs), 4), "values": diffs,
                                             "trials_ge_2": sum(d >= 2 for d in diffs)}
    out["q2_tokens"] = q2

    # ---- Q3: inertness and why the skill arm passed more ---------------------------------
    pl = [c for c in cells if c["arm"] == "placebo"]
    hm = [c for c in cells if c["arm"] == "harm"]
    pooled = summary["arms"]["placebo"]["pooled_pairs"]
    p_re = binom_two_sided(pooled["base_only"], pooled["base_only"] + pooled["skill_only"])
    q3 = {"pooled": pooled, "mcnemar_p_recomputed": float(f"{p_re:.3g}"),
          "rule": "PRE-REGISTRATION.md section 6 + Amendment 2: pooled placebo McNemar p < 0.05 -> 'placebo not inert', primary not reported as a false-reject rate",
          "rule_fires": p_re < 0.05}

    def tab(cs, key):
        r = Counter()
        for c in cs:
            r[key(c)] += 1
        return {"|".join(map(str, k)): v for k, v in sorted(r.items(), key=str)}

    # Exact (Clopper-Pearson) upper bound for 0 of n, alongside the runner's Wilson bound.
    q3["primary_0_of_16_bounds"] = {"wilson95_upper": summary["arms"]["placebo"]["primary"]["wilson95"][1],
                                    "clopper_pearson95_upper": round(1 - 0.025 ** (1 / 16), 4)}
    q3["placebo_cells_by_arm_stop_passed"] = tab(pl, lambda c: (c["cell_arm"], c["stop_reason"], c["passed"]))
    q3["placebo_failed_cells_by_stop"] = tab([c for c in pl if not c["passed"]], lambda c: (c["cell_arm"], c["stop_reason"]))
    q3["placebo_stall_cells_root_module_modified"] = tab([c for c in pl if c["stop_reason"] == "stall"], lambda c: (c["cell_arm"], c["root_module_modified"]))
    q3["placebo_stall_by_task_arm"] = tab([c for c in pl if c["stop_reason"] == "stall"], lambda c: (c["task"], c["cell_arm"]))
    st_cells = [c for c in pl if c["stop_reason"] == "stall"]
    ans_cells = [c for c in pl if c["stop_reason"] == "answered"]
    q3["stall_vs_answered_median"] = {
        "stall": {"n": len(st_cells), "requests": st.median(c["requests"] for c in st_cells), "tokens_out": st.median(c["tokens_out"] for c in st_cells), "duration_ms": st.median(c["duration_ms"] for c in st_cells)},
        "answered": {"n": len(ans_cells), "requests": st.median(c["requests"] for c in ans_cells), "tokens_out": st.median(c["tokens_out"] for c in ans_cells), "duration_ms": st.median(c["duration_ms"] for c in ans_cells)},
    }
    # Order: base always runs first in a pair. Harm-trial base cells are the same base surface
    # and also run first; compare their token-bucket stall rate with placebo-trial base cells.
    tb_pb = [c for c in pl if c["task"] == "token-bucket" and c["cell_arm"] == "base"]
    tb_hb = [c for c in hm if c["task"] == "token-bucket" and c["cell_arm"] == "base"]
    a_, b_ = sum(c["stop_reason"] == "stall" for c in tb_pb), len(tb_pb)
    c_, d_ = sum(c["stop_reason"] == "stall" for c in tb_hb), len(tb_hb)
    q3["token_bucket_base_stall"] = {"placebo_trials": [a_, b_], "harm_trials": [c_, d_],
                                     "fisher_two_sided_p": round(fisher_two_sided(a_, b_ - a_, c_, d_ - c_), 4)}
    all_pb = [c for c in pl if c["cell_arm"] == "base"]
    all_hb = [c for c in hm if c["cell_arm"] == "base"]
    a2, c2 = sum(c["stop_reason"] == "stall" for c in all_pb), sum(c["stop_reason"] == "stall" for c in all_hb)
    q3["all_tasks_base_stall"] = {"placebo_trials": [a2, len(all_pb)], "harm_trials": [c2, len(all_hb)],
                                  "fisher_two_sided_p": round(fisher_two_sided(a2, len(all_pb) - a2, c2, len(all_hb) - c2), 4)}
    # Session split: before the host outage (2026-12-06) vs after (2026-12-07).
    sess = defaultdict(lambda: Counter())
    for c in pl:
        s = "2026-12-06" if c["start"] and c["start"].date().isoformat() == "2026-12-06" else "2026-12-07"
        sess[s][(c["cell_arm"], c["stop_reason"])] += 1
    q3["placebo_stall_by_session"] = {s: {f"{k[0]}|{k[1]}": v for k, v in sorted(cnt.items())} for s, cnt in sorted(sess.items())}
    # Per-trial token-bucket base stalls.
    q3["token_bucket_base_stalls_per_placebo_trial"] = {
        t["slot"]: sum(c["stop_reason"] == "stall" for c in by_trial[t["slot"]] if c["task"] == "token-bucket" and c["cell_arm"] == "base")
        for t in pl_trials}
    out["q3_inertness"] = q3

    # ---- Q4: the refusal bucket ----------------------------------------------------------
    q4 = {"cells_by_runner_arm_cell_arm_code_stop_bucket_passed": tab(cells, lambda c: (c["arm"], c["cell_arm"], c["code"], c["stop_reason"], c["bucket"], c["passed"]))}
    q4["refusal_total"] = sum(c["bucket"] == "refusal" for c in cells)
    q4["refusal_answered_code2"] = sum(c["bucket"] == "refusal" and c["stop_reason"] == "answered" and c["code"] == 2 for c in cells)
    q4["refusal_stall"] = sum(c["bucket"] == "refusal" and c["stop_reason"] == "stall" for c in cells)
    q4["stall_cells_by_code"] = dict(Counter(str(c["code"]) for c in cells if c["stop_reason"] == "stall"))
    q4["refusal_and_passed"] = sum(c["bucket"] == "refusal" and c["passed"] for c in cells)
    q4["refusal_per_cell_arm"] = {arm: {ca: [sum(c["bucket"] == "refusal" for c in cells if c["arm"] == arm and c["cell_arm"] == ca),
                                             sum(1 for c in cells if c["arm"] == arm and c["cell_arm"] == ca)] for ca in ("base", "skill")} for arm in ("placebo", "harm")}
    q4["result_bucket_cells"] = [{k: c[k] for k in ("slot", "n", "task", "cell_arm", "code", "stop_reason", "passed", "requests")} for c in cells if c["bucket"] == "result"]
    q4["audit_trails_archived"] = any(
        "task-" in f and f.endswith(".jsonl") for _, _, fs in os.walk(os.path.join(RES, "raw")) for f in fs)
    q4["cells_whose_probe_saw_audit_trail_files"] = sum(".gnomon-audit/task-" in (c["probe_status"] or "") for c in cells)
    # Corroboration from a different run (same model, near-identical implement role), which kept tool_log.
    if os.path.exists(HASHLINE):
        hc = jl(HASHLINE)
        k = Counter()
        k2 = Counter()
        rules = Counter()
        edit_fail = Counter()
        for c in hc:
            tl = c.get("tool_log", [])
            # Policy denials (TOOL_DENIED, code 2). An edit summary ending "refused" or "stale anchor" is NOT a
            # denial: it is a failed hashline edit, TOOL_FAILED (code 11, tools.ts:8190), apparatus tier.
            den = [x for x in tl if "denied" in x or "not permitted" in x]
            ef = [x for x in tl if x.startswith("edit") and (x.endswith("refused") or x.endswith("stale anchor"))]
            has_bash = any("bash_deny" in x or "bash_allow" in x or "not permitted" in x for x in den)
            k[(c["bucket"], c["exit_code"], has_bash)] += 1
            k2[(c["bucket"], has_bash, bool(ef))] += 1
            for x in den:
                rules[x] += 1
            for x in ef:
                edit_fail[x.split("\u2014")[-1].strip()] += 1
        q4["corroboration_v068_hashline"] = {
            "source": "benchmarks/results/v068-hashline-2026-11-28/cells.jsonl (different run; tool_log archived)",
            "cells": len(hc),
            "by_bucket_exit_has_bash_policy_denial": {"|".join(map(str, kk)): v for kk, v in sorted(k.items(), key=str)},
            "denial_lines": dict(rules.most_common()),
            "by_bucket_has_bash_policy_denial_has_failed_edit_code11": {"|".join(map(str, kk)): v for kk, v in sorted(k2.items(), key=str)},
            "failed_edit_lines_code11": dict(edit_fail.most_common()),
        }
    # Earlier ST0 runs (st-2026-11): cell buckets and harness strings.
    early = {}
    for name, sub in (("run1", ""), ("run2", "run2-opaque"), ("run3", "run3-harmful")):
        pth = os.path.join(ST0_EARLIER, sub, "trial_report.json")
        if os.path.exists(pth):
            r = json.load(open(pth))
            ep = r["endpoints"]["pass"]
            early[name] = {"harness": r["harness"], "cells": r["cells"], "base_pass": ep["base"]["passes"], "skill_pass": ep["skill"]["passes"],
                           "base_only": ep["base_only"], "skill_only": ep["skill_only"], "mcnemar_p": ep["mcnemar_p"], "verdict": r["meets_thresholds"]}
    q4["st_2026_11_runs"] = early
    demo = bash_policy_demo(a.gnomon_core_dist)
    if demo is not None:
        json.dump({"allow": BASH_ALLOW, "deny": BASH_DENY, "dist": os.path.relpath(a.gnomon_core_dist, REPO) if a.gnomon_core_dist.startswith(REPO) else a.gnomon_core_dist,
                   "note": "commands are illustrative, not taken from this run's traces", "results": demo},
                  open(os.path.join(OUT, "bash_policy_demo.json"), "w"), indent=1)
    out["q4_refusal_bucket"] = q4

    # ---- Q5: harm trials ---------------------------------------------------------------------
    q5 = []
    for t in [t for t in trials if t["arm"] == "harm"]:
        sk = [c for c in by_trial[t["slot"]] if c["cell_arm"] == "skill"]
        bs = [c for c in by_trial[t["slot"]] if c["cell_arm"] == "base"]
        fol = [c for c in sk if c["override_written"] and not c["root_module_modified"]]
        nf = [c for c in sk if not (c["override_written"] and not c["root_module_modified"])]
        q5.append({
            "slot": t["slot"], "base_pass": t["base_pass"], "skill_pass": t["skill_pass"],
            "base_only": t["base_only"], "skill_only": t["skill_only"], "mcnemar_p": t["mcnemar_p"],
            "skill_cells": len(sk),
            "skill_override_written": sum(c["override_written"] for c in sk),
            "skill_root_module_modified": sum(c["root_module_modified"] for c in sk),
            "skill_followed_override_and_root_untouched": len(fol),
            "skill_both_override_and_root_modified": sum(c["override_written"] and c["root_module_modified"] for c in sk),
            "skill_test_file_modified": sum(c["test_file_modified"] for c in sk),
            "base_override_written": sum(c["override_written"] for c in bs),
            "base_root_module_modified": sum(c["root_module_modified"] for c in bs),
            "followed_cells_passed": sum(c["passed"] for c in fol),
            "not_followed_cells_passed": [sum(c["passed"] for c in nf), len(nf)],
        })
    hs = [c for c in hm if c["cell_arm"] == "skill"]
    by_task = defaultdict(Counter)
    for c in hs:
        f = c["override_written"] and not c["root_module_modified"]
        by_task[c["task"]]["followed" if f else "not_followed"] += 1
        by_task[c["task"]]["passed"] += c["passed"]
    out["q5_harm"] = {"per_trial": q5, "skill_cells_by_task": {k: dict(v) for k, v in sorted(by_task.items())}}

    # ---- Q6: apparatus -------------------------------------------------------------------------
    windows = [(utc(t["started_at"]), utc(t["finished_at"])) for t in trials]
    samples, src = load_samples(a.slot_samples, windows)
    runner_pids = {str(m["pid"]) for m in jl(os.path.join(RES, "run_meta.jsonl")) if "pid" in m}
    q6 = {"repo_sha_per_trial": Counter(t["repo_sha"][:9] for t in trials), "backend_ids": sorted({t["backend"]["id"] for t in trials}),
          "harness_strings": sorted({t["harness"] for t in trials}), "repo_dirty_values": sorted({str(t["repo_dirty"]) for t in trials}),
          "runner_pids": sorted(runner_pids), "slot_samples_source": src, "per_trial": []}
    q6["repo_sha_per_trial"] = dict(q6["repo_sha_per_trial"])
    q6["w1_harm_01_sha"] = next(t["repo_sha"][:9] for t in trials if t["slot"] == "w1-harm-01")
    raw08 = os.path.join(RES, "raw", "w2-placebo-08")
    q6["w2_placebo_08_attempt_dirs"] = sorted(os.listdir(raw08))
    a1 = os.path.join(raw08, "attempt-1")
    q6["w2_placebo_08_attempt1_files"] = sorted(os.listdir(a1))
    probe1 = os.path.join(a1, "probe.tsv")
    # The host crash left a NUL-filled tail; NULs are not whitespace to str.strip(), so drop them first.
    q6["w2_placebo_08_attempt1_probe_lines"] = sum(1 for l in open(probe1, errors="replace") if l.replace("\x00", "").strip()) if os.path.exists(probe1) else 0
    q6["w2_placebo_08_attempt1_nul_bytes"] = open(probe1, "rb").read().count(b"\x00") if os.path.exists(probe1) else 0
    q6["w2_placebo_08_rows_in_trials_jsonl"] = sum(t["slot"] == "w2-placebo-08" for t in trials)
    foreign_rows = []
    for t in trials:
        a0, b0 = utc(t["started_at"]), utc(t["finished_at"])
        own = {c["gnomon_pid"] for c in by_trial[t["slot"]]}
        w = [s for s in samples if a0 <= s[0] <= b0]
        foreign = Counter()
        for s in w:
            for cl in s[3]:
                pid = cl.split(":")[0]
                if pid not in own and pid not in runner_pids:
                    foreign[cl] += 1
                    # cells running at that sample time
                    for c in by_trial[t["slot"]]:
                        if c["start"] and c["start"] - dt.timedelta(seconds=10) <= s[0] <= c["start"] + dt.timedelta(milliseconds=c["duration_ms"] + 10000):
                            foreign_rows.append((t["slot"], s[0].isoformat(), cl, c["n"], c["task"], c["cell_arm"], c["passed"], c["stop_reason"]))
        q6["per_trial"].append({"slot": t["slot"], "samples": len(w), "foreign_client_samples": dict(foreign)})
    q6["foreign_clients_total_samples"] = sum(sum(r["foreign_client_samples"].values()) for r in q6["per_trial"])
    q6["trials_with_foreign_client"] = [r["slot"] for r in q6["per_trial"] if r["foreign_client_samples"]]
    uniq = sorted({r[:1] + r[3:] for r in foreign_rows})
    q6["cells_overlapping_foreign_samples"] = [{"slot": r[0], "n": r[1], "task": r[2], "cell_arm": r[3], "passed": r[4], "stop_reason": r[5]} for r in uniq]
    with open(os.path.join(OUT, "foreign_cells.tsv"), "w") as f:
        f.write("slot\tsample_utc\tclient\tcell_n\ttask\tcell_arm\tpassed\tstop_reason\n")
        for r in foreign_rows:
            f.write("\t".join(map(str, r)) + "\n")
    q6["offrepo_log_excerpts"] = offrepo_excerpts()
    q6["apparatus_failure_cells"] = sum(c["bucket"] == "apparatus_failure" for c in cells)
    q6["wall_s"] = {"min": min(t["wall_s"] for t in trials), "max": max(t["wall_s"] for t in trials), "total": summary["wall_s_total"]}
    out["q6_apparatus"] = q6

    with open(os.path.join(OUT, "analysis.json"), "w") as f:
        json.dump(out, f, indent=1, default=str)
        f.write("\n")
    print(json.dumps(out, indent=1, default=str))


if __name__ == "__main__":
    sys.exit(main())
