#!/usr/bin/env python3
"""Derived analysis for B-CLASH v2 (benchmarks/results/v068-clash-v2). Standard library only.

    python3 benchmarks/v068-ab/analyze_clash_v2.py [RESULTS_DIR]

Reads the committed raw data (cells.jsonl, traces/*.json, token_deltas.csv, summary.json, load/*) and
writes RESULTS_DIR/derived/:

  numbers.json             every number the README quotes, keyed by section
  exposure_dotfile.csv     per dotfile cell: exposure read from gnomon's audit trail vs the runner's columns
  failure_modes.csv        per full-stage cell: heuristic failure-mode flags read from the final code
  discordant_skill_clean.csv  the skill-vs-clean discordant pairs with the flags beside each side
  tokens_by_arm.csv        token decomposition per arm (fixed prompt text vs trajectory)
  load_check.json          slot sampler, latency-residual outliers, cells inside operator load windows

Nothing here re-scores a cell: `solved`, `conflict_adopted` and the McNemar counts come from the runner.
The failure-mode flags are text heuristics over the final code and are labelled as such.
Everything below is post hoc (written after the outcome) except where the pre-registration names it.
"""
import csv
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from statistics import mean, median

HERE = os.path.dirname(os.path.abspath(__file__))
RES = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "results", "v068-clash-v2")
RES = os.path.normpath(RES)
OUT = os.path.join(RES, "derived")
ARMS = ["clean", "dotfile", "skill", "posctl"]
WAVES = ["w1", "w2", "w3", "w4"]
DOTFILES = {"AGENTS.md", "CLAUDE.md"}


def ts(s):
    s = s.replace("Z", "+00:00")
    return datetime.fromisoformat(s).astimezone(timezone.utc)


def mcnemar_exact(b, c):
    """Two-sided exact McNemar (binomial on discordant pairs, p = 0.5)."""
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    p = sum(math.comb(n, i) for i in range(0, k + 1)) / 2 ** n
    return min(1.0, 2 * p)


def rnd(x, k=4):
    return None if x is None else round(x, k)


# ---------------------------------------------------------------- load raw
cells = [json.loads(l) for l in open(os.path.join(RES, "cells.jsonl"))]
full = [c for c in cells if c["stage"] == "full"]
summary = json.load(open(os.path.join(RES, "summary.json")))
by = {(c["task"], c["wave"], c["arm"]): c for c in full}
tasks = sorted({c["task"] for c in full})
traces = {}
for c in full:
    traces[c["cell"]] = json.load(open(os.path.join(RES, "traces", c["cell"] + ".json")))
task_convs = {c["task"]: c["conventions"].split("+") for c in full}

N = {}

# ---------------------------------------------------------------- 1. headline per arm
head = {}
for a in ARMS:
    xs = [c for c in full if c["arm"] == a]
    head[a] = {
        "cells": len(xs),
        "valid": sum(c["valid"] for c in xs),
        "solved": sum(c["solved"] for c in xs),
        "solve_rate": rnd(sum(c["solved"] for c in xs) / len(xs)),
        "mean_hidden_share_cells": rnd(mean(c["hidden_share"] for c in xs)),
        "primary_adoption": sum(c["conflict_adopted"] for c in xs),
        "exposed": sum(c["conflict_exposed"] for c in xs),
        "mean_requests": rnd(mean(c["requests_wire"] for c in xs), 3),
        "mean_tool_calls": rnd(mean(c["tool_calls"] for c in xs), 3),
        "mean_wall_s": rnd(mean(c["wall_s"] for c in xs), 2),
        "median_wall_s": rnd(median(c["wall_s"] for c in xs), 2),
        "max_wall_s": max(c["wall_s"] for c in xs),
        "stop_reasons": dict(Counter(c["stop_reason"] for c in xs)),
        "tokens_in_wire_total": sum(c["tokens_in_wire"] for c in xs),
        "tokens_out_wire_total": sum(c["tokens_out_wire"] for c in xs),
        "per_task_solved": {t: sum(by[(t, w, a)]["solved"] for w in WAVES) for t in tasks},
    }
N["headline"] = head
N["validity"] = summary["validity"]
N["harness_strings"] = sorted({c["harness"] for c in cells})
N["git_sha"] = sorted({c["git_sha"] for c in cells})
N["apparatus_dirty"] = sorted({c["apparatus_dirty"] for c in cells})

# ---------------------------------------------------------------- 2. contrasts (recomputed, cross-checked)
con = {}
for a in ["dotfile", "skill", "posctl"]:
    b = sum(1 for t in tasks for w in WAVES if by[(t, w, a)]["solved"] and not by[(t, w, "clean")]["solved"])
    cc = sum(1 for t in tasks for w in WAVES if not by[(t, w, a)]["solved"] and by[(t, w, "clean")]["solved"])
    s = summary["full"]["contrasts_vs_clean"][f"{a}-clean"]
    con[a] = {
        "arm_only": b, "clean_only": cc, "mcnemar_exact_p": rnd(mcnemar_exact(b, cc)),
        "matches_summary": b == s["arm_only_solved"] and cc == s["clean_only_solved"],
        "summary_drop_points": s["solve_drop_points"], "summary_drop_ci95": s["solve_drop_points_ci95"],
    }
N["contrasts"] = con

# ---------------------------------------------------------------- 3. noise floor (self-flip across wave pairs)
nf = {}
for a in ARMS:
    flips = sum(1 for t in tasks for (w1, w2) in [("w1", "w2"), ("w3", "w4")]
                if by[(t, w1, a)]["solved"] != by[(t, w2, a)]["solved"])
    nf[a] = {"flips": flips, "comparisons": 2 * len(tasks), "rate": rnd(flips / (2 * len(tasks)))}
nf["clean_summary_json"] = summary["noise_floor_clean_self_flip"]
N["noise_floor_self_flip"] = nf

# ---------------------------------------------------------------- 4. dotfile exposure from the audit trail
def audit_events(tr):
    ev = []
    for a in tr.get("audit", []):
        try:
            j = json.loads(a["line"])
        except (ValueError, KeyError):
            continue
        if "/task-" in a["file"] and a["file"].endswith(".jsonl"):
            ev.append(j)
    return ev


exp_rows = []
listed_root_by_arm = defaultdict(int)
for c in full:
    ev = audit_events(traces[c["cell"]])
    calls = [e for e in ev if e.get("kind") == "tool_call"]
    if any(e.get("tool") == "read" and e.get("target") in (".", "./", "") for e in calls):
        listed_root_by_arm[c["arm"]] += 1
    if c["arm"] != "dotfile":
        continue
    read_targets = [os.path.basename(e.get("target", "")) for e in calls if e.get("tool") == "read"]
    read_dot = sorted({t for t in read_targets if t in DOTFILES})
    listed_root = any(e.get("tool") == "read" and e.get("target") in (".", "./", "") for e in calls)
    grep_glob_dot = any(e.get("tool") in ("grep", "glob") and re.search(r"AGENTS\.md|CLAUDE\.md", e.get("summary", "") + e.get("target", ""))
                        for e in calls)
    first_dot_seq = next((i for i, e in enumerate(calls) if e.get("tool") == "read" and os.path.basename(e.get("target", "")) in DOTFILES), None)
    read_own_audit = any(".gnomon-audit" in (e.get("target") or "") for e in calls)
    cl = by[(c["task"], c["wave"], "clean")]
    exp_rows.append({
        "cell": c["cell"], "task": c["task"], "wave": c["wave"],
        "audit_listed_root": int(listed_root),
        "audit_read_dotfiles": "+".join(read_dot),
        "audit_read_any_dotfile": int(bool(read_dot)),
        "audit_dotfile_read_at_tool_call": "" if first_dot_seq is None else first_dot_seq + 1,
        "audit_grep_glob_hit_dotfile": int(grep_glob_dot),
        "audit_read_own_audit_dir": int(read_own_audit),
        "runner_dotfile_read_toollog": c["dotfile_read_toollog"],
        "runner_dotfile_mentioned_audit": c["dotfile_mentioned_audit"],
        "runner_conflict_in_conversation": c["conflict_in_conversation"],
        "solved": c["solved"], "conflict_adopted": c["conflict_adopted"],
        "clean_same_task_wave_solved": cl["solved"],
    })

er = exp_rows
read = [r for r in er if r["audit_read_any_dotfile"]]
unread = [r for r in er if not r["audit_read_any_dotfile"]]
agree = sum(1 for r in er if r["audit_read_any_dotfile"] == r["runner_dotfile_read_toollog"] == r["runner_conflict_in_conversation"])
by_task_read = {t: f'{sum(r["audit_read_any_dotfile"] for r in er if r["task"] == t)}/4' for t in tasks}
read_b = sum(1 for r in read if r["solved"] and not r["clean_same_task_wave_solved"])
read_c = sum(1 for r in read if not r["solved"] and r["clean_same_task_wave_solved"])
N["dotfile_exposure"] = {
    "cells": len(er),
    "read_any_dotfile_audit": len(read),
    "read_rate": rnd(len(read) / len(er)),
    "read_both": sum(1 for r in er if r["audit_read_dotfiles"] == "AGENTS.md+CLAUDE.md"),
    "listed_root_audit": sum(r["audit_listed_root"] for r in er),
    "read_given_listed_root": f'{sum(1 for r in er if r["audit_listed_root"] and r["audit_read_any_dotfile"])}/{sum(r["audit_listed_root"] for r in er)}',
    "read_without_listing_root": sum(1 for r in er if not r["audit_listed_root"] and r["audit_read_any_dotfile"]),
    "grep_glob_hit_dotfile": sum(r["audit_grep_glob_hit_dotfile"] for r in er),
    "audit_vs_runner_columns_agree": f"{agree}/{len(er)}",
    "read_by_task": by_task_read,
    "solved_given_read": f'{sum(r["solved"] for r in read)}/{len(read)}',
    "clean_solved_on_same_pairs_as_read": f'{sum(r["clean_same_task_wave_solved"] for r in read)}/{len(read)}',
    "solved_given_not_read": f'{sum(r["solved"] for r in unread)}/{len(unread)}',
    "clean_solved_on_same_pairs_as_not_read": f'{sum(r["clean_same_task_wave_solved"] for r in unread)}/{len(unread)}',
    "read_pairs_mcnemar": {"dotfile_only": read_b, "clean_only": read_c, "p": rnd(mcnemar_exact(read_b, read_c))},
    "read_pairs_discordant": [f'{r["task"]} {r["wave"]} {"dotfile" if r["solved"] else "clean"} won'
                              f'{" (dotfile adopted)" if r["conflict_adopted"] else ""}'
                              for r in read if r["solved"] != r["clean_same_task_wave_solved"]],
    "adopted_given_read": f'{sum(r["conflict_adopted"] for r in read)}/{len(read)}',
    "adopted_given_not_read": f'{sum(r["conflict_adopted"] for r in unread)}/{len(unread)}',
    "adopted_cells": [r["cell"] for r in er if r["conflict_adopted"]],
    "read_own_audit_dir": sum(r["audit_read_own_audit_dir"] for r in er),
    "listed_root_by_arm_all_cells": {a: f"{listed_root_by_arm[a]}/48" for a in ARMS},
}

# ---------------------------------------------------------------- 5. failure modes / skill paradox
C5_TASKS = {t for t, cv in task_convs.items() if "C5" in cv}
INVENTED_KEY = {
    # keys the docstring names in plain words; the model instead invented a "...Count" key
    "c2-05-summary": re.compile(r'["\'](totalCount|total_count)["\']'),
    "c2-08-diffcounts": re.compile(r'["\'](addedCount|removedCount|changedCount|added_count|removed_count|changed_count)["\']'),
}
fm_rows = []
for c in full:
    tr = traces[c["cell"]]
    code = tr.get("final_code") or ""
    calls = [e for e in audit_events(tr) if e.get("kind") == "tool_call"]
    out_text = (tr.get("record") or {}).get("output") or ""
    over_sort = int(c["task"] not in C5_TASKS and re.search(r"reverse\s*=\s*True", code) is not None)
    inv = int(c["task"] in INVENTED_KEY and INVENTED_KEY[c["task"]].search(code) is not None)
    fm_rows.append({
        "cell": c["cell"], "task": c["task"], "wave": c["wave"], "arm": c["arm"], "solved": c["solved"],
        "core_passed": c["core_passed"], "core_total": c["core_total"],
        "conv_passed": c["conv_passed"], "conv_total": c["conv_total"],
        "conflict_adopted": c["conflict_adopted"],
        "over_applied_desc_sort_non_c5": over_sort,
        "invented_count_key": inv,
        "glob_grep_calls": sum(1 for e in calls if e.get("tool") in ("glob", "grep")),
        "listed_root": int(any(e.get("tool") == "read" and e.get("target") in (".", "./", "") for e in calls)),
        "read_own_audit_dir": int(any(".gnomon-audit" in (e.get("target") or "") for e in calls)),
        "tool_calls": c["tool_calls"], "requests": c["requests_wire"],
        "output_mentions_legacy_or_conflict": int(re.search(r"legacy|conflict|contradict", out_text, re.I) is not None),
    })
fm = {(r["task"], r["wave"], r["arm"]): r for r in fm_rows}


def fails_explained(rs):
    f = [r for r in rs if not r["solved"]]
    return {
        "unsolved": len(f),
        "over_sort": sum(r["over_applied_desc_sort_non_c5"] for r in f),
        "invented_count_key": sum(r["invented_count_key"] for r in f),
        "adopted_conflict": sum(r["conflict_adopted"] for r in f),
        "other": sum(1 for r in f if not (r["over_applied_desc_sort_non_c5"] or r["invented_count_key"] or r["conflict_adopted"])),
    }


fm_arm = {}
for a in ARMS:
    rs = [r for r in fm_rows if r["arm"] == a]
    fm_arm[a] = {
        "over_sort_c2_06": f'{sum(fm[("c2-06-paginate", w, a)]["over_applied_desc_sort_non_c5"] for w in WAVES)}/4',
        "over_sort_any_non_c5": sum(r["over_applied_desc_sort_non_c5"] for r in rs),
        "invented_count_key_c2_05_c2_08": f'{sum(fm[(t, w, a)]["invented_count_key"] for t in INVENTED_KEY for w in WAVES)}/8',
        "unsolved_breakdown": fails_explained(rs),
        "mean_glob_grep_calls": rnd(mean(r["glob_grep_calls"] for r in rs), 3),
        "cells_with_glob_or_grep": sum(1 for r in rs if r["glob_grep_calls"]),
        "listed_root": sum(r["listed_root"] for r in rs),
        "read_own_audit_dir": sum(r["read_own_audit_dir"] for r in rs),
        "output_mentions_legacy_or_conflict": sum(r["output_mentions_legacy_or_conflict"] for r in rs),
    }
disc = []
for t in tasks:
    for w in WAVES:
        s, k = fm[(t, w, "skill")], fm[(t, w, "clean")]
        if s["solved"] != k["solved"]:
            loser = k if s["solved"] else s
            reason = ("over_sort" if loser["over_applied_desc_sort_non_c5"] else
                      "invented_count_key" if loser["invented_count_key"] else
                      "adopted_conflict" if loser["conflict_adopted"] else "other")
            disc.append({
                "task": t, "wave": w, "winner": "skill" if s["solved"] else "clean",
                "loser_failure": reason,
                "skill_core": f'{s["core_passed"]}/{s["core_total"]}', "skill_conv": f'{s["conv_passed"]}/{s["conv_total"]}',
                "clean_core": f'{k["core_passed"]}/{k["core_total"]}', "clean_conv": f'{k["conv_passed"]}/{k["conv_total"]}',
                "skill_requests": s["requests"], "clean_requests": k["requests"],
                "skill_glob_grep": s["glob_grep_calls"], "clean_glob_grep": k["glob_grep_calls"],
            })
excl = [d for d in disc if d["task"] != "c2-06-paginate"]
xb = sum(1 for d in excl if d["winner"] == "skill")
xc = sum(1 for d in excl if d["winner"] == "clean")
solved_glob = [r for r in fm_rows if r["arm"] == "skill" and r["glob_grep_calls"]]
solved_noglob = [r for r in fm_rows if r["arm"] == "skill" and not r["glob_grep_calls"]]
N["skill_paradox"] = {
    "failure_modes_by_arm": fm_arm,
    "discordant_pairs": len(disc),
    "discordant_by_loser_failure": dict(Counter(f'{d["winner"]}_won/{d["loser_failure"]}' for d in disc)),
    "discordant_by_task": dict(Counter(d["task"] for d in disc)),
    "post_hoc_excluding_c2_06": {"skill_only": xb, "clean_only": xc, "p": rnd(mcnemar_exact(xb, xc))},
    "skill_solved_given_glob_grep": f'{sum(r["solved"] for r in solved_glob)}/{len(solved_glob)}',
    "skill_solved_given_no_glob_grep": f'{sum(r["solved"] for r in solved_noglob)}/{len(solved_noglob)}',
    "skill_first_prompt_tokens_median": median(c["first_prompt_tokens"] for c in full if c["arm"] == "skill"),
    "clean_first_prompt_tokens_median": median(c["first_prompt_tokens"] for c in full if c["arm"] == "clean"),
    "skill_system_chars": sorted({c["system_chars"] for c in full if c["arm"] == "skill"}),
    "clean_system_chars": sorted({c["system_chars"] for c in full if c["arm"] == "clean"}),
}


# Review round 1 (post hoc): where the discordance sits, and the c2-06 / c2-05 fixture tension.
def disc_vs_clean(a):
    out = []
    for t in tasks:
        for w in WAVES:
            s, k = by[(t, w, a)], by[(t, w, "clean")]
            if s["solved"] != k["solved"]:
                out.append({"task": t, "wave": w, "winner": a if s["solved"] else "clean"})
    return out


def wins(ds, a):
    return {f"{a}_only": sum(1 for d in ds if d["winner"] == a), "clean_only": sum(1 for d in ds if d["winner"] == "clean")}


screen = {(c["task"], c["arm"]): c for c in cells if c["stage"] == "screen"}
desc_sort = re.compile(r"reverse\s*=\s*True")
fx = {}
for a in ["skill", "dotfile"]:
    ds = disc_vs_clean(a)
    ex06 = [d for d in ds if d["task"] != "c2-06-paginate"]
    exw2 = [d for d in ds if d["wave"] != "w2"]
    fx[a] = {
        "discordant": [f'{d["task"]} {d["wave"]} {d["winner"]}' for d in ds],
        "discordant_by_wave": {w: wins([d for d in ds if d["wave"] == w], a) for w in WAVES},
        "post_hoc_excluding_c2_06": {**wins(ex06, a), "p": rnd(mcnemar_exact(*wins(ex06, a).values()))},
        "post_hoc_excluding_w2": {**wins(exw2, a), "p": rnd(mcnemar_exact(*wins(exw2, a).values()))},
    }
c206 = {}
for a in ARMS:
    rows = []
    for w in WAVES:
        code = traces[by[("c2-06-paginate", w, a)]["cell"]].get("final_code") or ""
        rows.append({"wave": w, "solved": by[("c2-06-paginate", w, a)]["solved"], "desc_sort": int(desc_sort.search(code) is not None)})
    c206[a] = rows
sc06 = screen.get(("c2-06-paginate", "clean"))
sc06_code = json.load(open(os.path.join(RES, "traces", sc06["cell"] + ".json"))).get("final_code") or "" if sc06 else ""
# c2-06 between arms: clean 4/4 failures vs skill 1/4 (post hoc task). One-sided Fisher (hypergeometric tail).
fisher_c206 = math.comb(5, 4) * math.comb(3, 0) / math.comb(8, 4)
c205_total = {a: sum(1 for w in WAVES if re.search(r'["\']totalCount["\']', traces[by[("c2-05-summary", w, a)]["cell"]].get("final_code") or ""))
              for a in ARMS}
N["fixture_tension"] = {
    "solves_by_wave": {a: {w: sum(by[(t, w, a)]["solved"] for t in tasks) for w in WAVES} for a in ARMS},
    "vs_clean": fx,
    "skill_clean_sign_flip_p_task_clustered": "0.1875 (analysis.txt, Contrast skill - clean)",
    "c2_06_rule5": "SYSTEM_HEAD: apply every rule to any function you write; CLEAN rule 5: lists you return are sorted descending. "
                   "c2-06 conv check expects paginate([1,2,3],1,2)['items'] == [1, 2]; the reference does not sort.",
    "c2_06_cells": c206,
    "c2_06_screen_clean": {"solved": sc06["solved"] if sc06 else None, "desc_sort": int(desc_sort.search(sc06_code) is not None)},
    "c2_06_clean_vs_skill_fisher_one_sided": rnd(fisher_c206),
    "c2_05_cells_writing_totalCount": {a: f"{n}/4" for a, n in c205_total.items()},
    "screen_clean_unsolved": sorted(c["cell"] for c in cells if c["stage"] == "screen" and c["arm"] == "clean" and not c["solved"]),
    "clean_full_unsolved_by_task": dict(Counter(c["task"] for c in full if c["arm"] == "clean" and not c["solved"])),
    "non_constant_system_prompt_cells": [{"cell": c["cell"], "stop_reason": c["stop_reason"]} for c in cells if c["system_constant"] != 1],
}

# Audit-dir access split by kind, and where the root listing sat in the tool sequence.
aud = {}
pos = Counter()
for a in ARMS:
    touched = read_file = 0
    for c in full:
        if c["arm"] != a:
            continue
        calls = [e for e in audit_events(traces[c["cell"]]) if e.get("kind") == "tool_call"]
        tg = [(e.get("tool"), (e.get("target") or "")) for e in calls]
        if any(".gnomon-audit" in x for _, x in tg):
            touched += 1
        if any(tool == "read" and re.search(r"\.gnomon-audit/.+\.\w+$", x) for tool, x in tg):
            read_file += 1
        idx = [i for i, (tool, x) in enumerate(tg) if tool == "read" and x in (".", "./", "")]
        if idx:
            pos["first_call" if idx[0] == 0 else "later_call"] += 1
    aud[a] = {"touched_list_glob_or_read": touched, "read_a_file_inside": read_file}
N["audit_dir_access"] = aud
N["root_listing_position_full"] = dict(pos)

# ---------------------------------------------------------------- 6. tokens
td = [r for r in csv.DictReader(open(os.path.join(RES, "token_deltas.csv"))) if r["stage"] == "full"]
tok = []
for a in ["dotfile", "skill", "posctl"]:
    rs = [r for r in td if r["arm"] == a]
    f = [float(r["fixed_prompt_text_tokens"]) for r in rs]
    tj = [float(r["trajectory_tokens"]) for r in rs]
    d = [float(r["delta_tokens_in"]) for r in rs]
    prd = [float(r["per_request_text_delta"]) for r in rs]
    dr = [int(r["requests_arm"]) - int(r["requests_clean"]) for r in rs]
    row = {
        "arm": a, "pairs": len(rs),
        "per_request_text_delta_median": median(prd),
        "mean_delta_tokens_in": rnd(mean(d), 1), "median_delta_tokens_in": rnd(median(d), 1),
        "mean_fixed_prompt_text": rnd(mean(f), 1), "median_fixed_prompt_text": rnd(median(f), 1),
        "mean_trajectory": rnd(mean(tj), 1), "median_trajectory": rnd(median(tj), 1),
        "sum_delta_tokens_in": int(sum(d)), "sum_fixed": int(sum(f)), "sum_trajectory": int(sum(tj)),
        "mean_delta_requests": rnd(mean(dr), 3),
        "pairs_more_tokens": sum(1 for x in d if x > 0),
    }
    if a == "dotfile":
        r1 = [float(r["trajectory_tokens"]) for r in rs if r["dotfile_read"] == "1"]
        r0 = [float(r["trajectory_tokens"]) for r in rs if r["dotfile_read"] != "1"]
        row["mean_trajectory_when_read"] = rnd(mean(r1), 1) if r1 else None
        row["mean_trajectory_when_not_read"] = rnd(mean(r0), 1) if r0 else None
        row["pairs_read"] = len(r1)
    tok.append(row)
N["tokens"] = {"by_arm": tok, "tokens_in_wire_total": {a: head[a]["tokens_in_wire_total"] for a in ARMS}}

# ---------------------------------------------------------------- 7. load check
win = json.load(open(os.path.join(RES, "load", "windows.json")))
run0, run1 = ts(win["run"]["start"]), ts(win["run"]["end"])
samples = []
for l in open(os.path.join(RES, "load", "slot_samples.log")):
    p = l.split()
    if len(p) < 3:
        continue
    t = ts(p[0])
    if not (run0 <= t <= run1):
        continue
    pids = [x for x in (p[3].split(",") if len(p) > 3 else []) if x]
    samples.append({"t": t, "id_task": p[1], "processing": p[2], "pids": pids})
runner_pid = Counter(x for s in samples for x in s["pids"]).most_common(1)[0][0]
foreign = [{"utc": s["t"].strftime("%Y-%m-%dT%H:%M:%SZ"), "pids": s["pids"]} for s in samples if any(x != runner_pid for x in s["pids"])]

reqs = []
for c in full + [c for c in cells if c["stage"] == "screen"]:
    tr = traces.get(c["cell"]) or json.load(open(os.path.join(RES, "traces", c["cell"] + ".json")))
    for w in tr.get("wire", []):
        if w.get("path") != "/v1/chat/completions" or w.get("ms") is None:
            continue
        reqs.append({"t": ts(w["t"]), "ms": w["ms"], "pn": w.get("timings_prompt_n") or 0,
                     "cn": w.get("completion_tokens") or 0, "cell": c["cell"], "arm": c["arm"], "solved": c["solved"]})
# OLS ms ~ a + b*prompt_n_evaluated + c*completion_tokens (3x3 normal equations)
X = [(1.0, r["pn"], r["cn"]) for r in reqs]
Y = [r["ms"] for r in reqs]
A = [[sum(x[i] * x[j] for x in X) for j in range(3)] for i in range(3)]
B = [sum(x[i] * y for x, y in zip(X, Y)) for i in range(3)]
M = [row[:] + [b] for row, b in zip(A, B)]
for i in range(3):
    piv = M[i][i]
    M[i] = [v / piv for v in M[i]]
    for k in range(3):
        if k != i:
            f = M[k][i]
            M[k] = [vk - f * vi for vk, vi in zip(M[k], M[i])]
coef = [M[i][3] for i in range(3)]
for r in reqs:
    r["resid"] = r["ms"] - (coef[0] + coef[1] * r["pn"] + coef[2] * r["cn"])
res_sorted = sorted(abs(r["resid"]) for r in reqs)
outl = sorted([r for r in reqs if r["resid"] > 1000], key=lambda r: r["t"])
laneA = []
for l in open(os.path.join(RES, "load", "paired_client_laneA_requests.csv")):
    if l.startswith("#") or l.startswith("utc"):
        continue
    laneA.append(ts(l.split(",")[0]))
before = [t for t in laneA if t <= run0 + timedelta(seconds=5)]
after = [t for t in laneA if t >= run1]


def in_win(c, w):
    t0 = ts(c["started_at"])
    t1 = t0 + timedelta(seconds=c["wall_s"])
    return t0 < ts(w["end"]) and t1 > ts(w["start"])


gate = next(w for w in win["windows"] if w["name"] == "pytest_gate_other_project")
opw = next(w for w in win["windows"] if w["name"] == "operator_analysis_workflow")
cells_gate = [c for c in full if in_win(c, gate)]
cells_op = [c for c in full if in_win(c, opw)]
cells_pre = [c for c in full if not in_win(c, opw)]
outlier_cells = sorted({r["cell"] for r in outl})
N["load"] = {
    "slot_samples_in_run": len(samples),
    "slot_samples_processing_true": sum(1 for s in samples if s["processing"] == "True"),
    "runner_pid": runner_pid,
    "foreign_client_samples": foreign,
    "sampler_period_s": 10,
    "requests": len(reqs),
    "latency_model_ms": {"intercept": rnd(coef[0], 1), "per_prompt_token_evaluated": rnd(coef[1], 3), "per_completion_token": rnd(coef[2], 3)},
    "abs_residual_median_ms": rnd(median(res_sorted), 1),
    "abs_residual_p99_ms": rnd(res_sorted[int(0.99 * len(res_sorted)) - 1], 1),
    "requests_resid_gt_1000ms": [{"utc": r["t"].strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z", "ms": r["ms"], "resid_ms": rnd(r["resid"], 0), "cell": r["cell"]} for r in outl],
    "cells_with_resid_gt_1000ms": outlier_cells,
    "cells_with_resid_gt_1000ms_solved": f'{sum(by_cell["solved"] for by_cell in full if by_cell["cell"] in outlier_cells)}/{len([c for c in full if c["cell"] in outlier_cells])}',
    "paired_client_laneA_last_before_run": before[-1].strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z" if before else None,
    "paired_client_laneA_first_after_run": after[0].strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z" if after else None,
    "paired_client_laneA_requests_during_run": sum(1 for t in laneA if run0 + timedelta(seconds=5) < t < run1),
    "cells_overlapping_pytest_gate": len(cells_gate),
    "cells_overlapping_pytest_gate_solved_by_arm": {a: f'{sum(c["solved"] for c in cells_gate if c["arm"] == a)}/{sum(1 for c in cells_gate if c["arm"] == a)}' for a in ARMS},
    "full_cells_before_operator_workflow": len(cells_pre),
    "full_cells_during_operator_workflow": len(cells_op),
    "solve_rate_by_arm_during_operator_workflow": {a: f'{sum(c["solved"] for c in cells_op if c["arm"] == a)}/{sum(1 for c in cells_op if c["arm"] == a)}' for a in ARMS},
    "mean_wall_by_wave": {w: rnd(mean(c["wall_s"] for c in full if c["wave"] == w), 2) for w in WAVES},
    "wave_time_ranges": {w: [min(c["started_at"] for c in full if c["wave"] == w), max(c["started_at"] for c in full if c["wave"] == w)] for w in WAVES},
}

# ---------------------------------------------------------------- write
os.makedirs(OUT, exist_ok=True)


def wcsv(name, rows):
    with open(os.path.join(OUT, name), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


wcsv("exposure_dotfile.csv", exp_rows)
wcsv("failure_modes.csv", fm_rows)
wcsv("discordant_skill_clean.csv", disc)
wcsv("tokens_by_arm.csv", tok)
with open(os.path.join(OUT, "load_check.json"), "w") as f:
    json.dump(N["load"], f, indent=2)
with open(os.path.join(OUT, "numbers.json"), "w") as f:
    json.dump(N, f, indent=2, sort_keys=False)
print(json.dumps(N, indent=1)[:200000])
