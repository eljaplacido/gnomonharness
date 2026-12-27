#!/usr/bin/env python3
"""Phase-conditioned MoE expert-predictability bridge for Gnomon × Augur × ailab.

Tests the core hypothesis behind `x-gnomon-phase` (`explore | plan | edit | triage | verify`):
do coding-agent sessions stay in persistent phases long enough that conditioning
expert `prefetch` / `keep` statistics on phase beats a pooled frequency baseline
(and informs Augur's `SpecRouteHooks` EMA decay)?

Integrates directly with `~/Desktop/ailab/experiments/expert_features.py` JSONL format:
    {"ts":..,"seq":..,"layer":il,"token":j,"n_tokens":t,"n_expert":e,"topk":[[id,logit],...]}

Two modes:
  1. Phase-profile mode (audit-only, `$0`): infers `x-gnomon-phase` per tool step from
     `.gnomon-audit/*.jsonl`, reports phase dwell lengths, persistence probability,
     implied half-life vs Augur PR #22's `ema_decay = 0.97` (22.8 steps), and the
     phase transition matrix.
  2. Joint expert-trace mode (`--expert-trace FILE`): aligns router trace rows with
     Gnomon phases (by `phase` field or timestamp window) and compares pooled vs.
     phase-conditioned next-layer / next-token expert overlap and frequency baseline.

Zero third-party dependencies (Python 3.10+ stdlib only).
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

PHASES = ("explore", "plan", "edit", "triage", "verify")
AUGUR_PR22_EMA_DECAY = 0.97


def infer_phase(
    tool: str,
    args: dict[str, Any] | None = None,
    prev_code: int | None = None,
    *,
    target: str = "",
    worktree_changed: bool | None = None,
) -> str:
    """Mirror Gnomon's phase taxonomy (`explore | plan | edit | triage | verify`)."""
    t = tool.lower()
    if t in ("read", "glob", "grep", "ls", "search", "find"):
        return "explore"
    if t in ("todo", "note", "compute", "task", "skill"):
        return "plan"
    if t in ("write", "edit", "apply", "patch"):
        return "edit"
    if t == "bash":
        cmd = str((args or {}).get("command") or target or "").lower()
        if any(k in cmd for k in ("pytest", "cargo test", "cargo check", "vitest", "jest", "go test", "npm test", "pnpm test", "tsc", "eslint", "ruff", "mypy")):
            return "verify"
        if any(k in cmd for k in ("grep ", "rg ", "find ", "ls ", "cat ", "head ", "tail ", "git status", "git diff", "git log")):
            return "triage" if prev_code not in (None, 0) else "explore"
        if worktree_changed is True:
            return "edit"
        if prev_code not in (None, 0):
            return "triage"
        return "explore" if worktree_changed is False else "edit"
    return "plan"


def extract_phase_events(audit_paths: list[Path]) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for p in audit_paths:
        files = [p] if p.is_file() else sorted(p.rglob("*.jsonl"))
        for fp in files:
            if fp.name.endswith("_cells.jsonl"):
                continue
            prev_code: int | None = None
            with fp.open(encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(rec, dict):
                        continue
                    if rec.get("kind") == "tool_call":
                        tool = str(rec.get("tool") or "")
                        args = rec.get("args") if isinstance(rec.get("args"), dict) else {}
                        phase = (
                            rec.get("phase")
                            if rec.get("phase") in PHASES
                            else infer_phase(
                                tool,
                                args,
                                prev_code,
                                target=str(rec.get("target") or ""),
                                worktree_changed=rec.get("worktree_changed") if isinstance(rec.get("worktree_changed"), bool) else None,
                            )
                        )
                        code = rec.get("code")
                        events.append(
                            {
                                "session": str(rec.get("session") or fp.stem),
                                "ts": rec.get("ts"),
                                "seq": rec.get("seq"),
                                "tool": tool,
                                "phase": phase,
                                "code": code,
                            }
                        )
                        prev_code = code if isinstance(code, int) else None
    return events


def analyse_phase_dynamics(events: list[dict[str, Any]]) -> dict[str, Any]:
    counts: Counter[str] = Counter()
    transitions: dict[str, Counter[str]] = defaultdict(Counter)
    dwells: list[int] = []
    by_session: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for ev in events:
        by_session[ev["session"]].append(ev)

    for sess_events in by_session.values():
        prev: str | None = None
        run_len = 0
        for ev in sess_events:
            ph = ev["phase"]
            counts[ph] += 1
            if prev is None:
                run_len = 1
            elif ph == prev:
                run_len += 1
                transitions[prev][ph] += 1
            else:
                dwells.append(run_len)
                transitions[prev][ph] += 1
                run_len = 1
            prev = ph
        if run_len:
            dwells.append(run_len)

    total_edges = sum(sum(c.values()) for c in transitions.values())
    stay_edges = sum(transitions[p][p] for p in transitions)
    persistence = round(stay_edges / total_edges, 4) if total_edges else None
    mean_dwell = round(sum(dwells) / len(dwells), 2) if dwells else None
    # Effective memory horizon: half-life = -ln(2)/ln(ema_decay)
    augur_half_life = round(-math.log(2) / math.log(AUGUR_PR22_EMA_DECAY), 1)
    recommended_decay = (
        round(math.exp(-math.log(2) / max(1.0, mean_dwell)), 3) if mean_dwell else AUGUR_PR22_EMA_DECAY
    )

    matrix: dict[str, dict[str, float]] = {}
    for src, counter in sorted(transitions.items()):
        s = sum(counter.values())
        matrix[src] = {dst: round(n / s, 3) for dst, n in sorted(counter.items())}

    return {
        "n_events": len(events),
        "n_sessions": len(by_session),
        "phase_counts": dict(counts),
        "mean_dwell_steps": mean_dwell,
        "phase_persistence": persistence,
        "augur_pr22_ema_decay": AUGUR_PR22_EMA_DECAY,
        "augur_pr22_half_life_steps": augur_half_life,
        "implied_phase_ema_decay": recommended_decay,
        "transition_matrix": matrix,
    }


def _experts_of(row: dict[str, Any], k: int) -> set[int]:
    topk = row.get("topk") or []
    return {int(item[0]) for item in topk[:k] if isinstance(item, (list, tuple)) and item}


def analyse_expert_trace_by_phase(trace_path: Path, k: int = 8) -> dict[str, Any]:
    """Compare pooled vs. phase-conditioned expert predictability (ailab format)."""
    rows: list[dict[str, Any]] = []
    with trace_path.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except ValueError:
                continue
    rows.sort(key=lambda r: (r.get("seq", 0), r.get("layer", 0)))

    global_freq: dict[int, Counter[int]] = defaultdict(Counter)
    phase_freq: dict[tuple[str, int], Counter[int]] = defaultdict(Counter)
    seq_by_tok: list[tuple[str, dict[int, set[int]]]] = []
    cur_layers: dict[int, set[int]] = {}
    cur_phase = "unknown"
    last_layer = -1

    for r in rows:
        layer = int(r.get("layer", 0))
        ph = str(r.get("phase") or "unknown")
        exps = _experts_of(r, k)
        if not exps:
            continue
        if layer < last_layer and cur_layers:
            seq_by_tok.append((cur_phase, cur_layers))
            cur_layers = {}
        cur_phase = ph
        cur_layers[layer] = exps
        global_freq[layer].update(exps)
        phase_freq[(ph, layer)].update(exps)
        last_layer = layer
    if cur_layers:
        seq_by_tok.append((cur_phase, cur_layers))

    global_top = {l: {e for e, _ in c.most_common(k)} for l, c in global_freq.items()}
    phase_top = {kl: {e for e, _ in c.most_common(k)} for kl, c in phase_freq.items()}

    def _mean(xs: list[float]) -> float | None:
        return round(sum(xs) / len(xs), 4) if xs else None

    pooled_base, phase_base, nl_overlap = [], [], []
    by_phase_base: dict[str, list[float]] = defaultdict(list)
    by_phase_nt: dict[str, list[float]] = defaultdict(list)
    prev_seq: dict[int, set[int]] | None = None

    for ph, layers in seq_by_tok:
        ls = sorted(layers)
        for i, l in enumerate(ls):
            actual = layers[l]
            pooled_base.append(len(actual & global_top[l]) / len(actual))
            pb = len(actual & phase_top[(ph, l)]) / len(actual)
            phase_base.append(pb)
            by_phase_base[ph].append(pb)
            if i + 1 < len(ls):
                nxt = layers[ls[i + 1]]
                nl_overlap.append(len(nxt & actual) / len(nxt))
            if prev_seq is not None and l in prev_seq:
                by_phase_nt[ph].append(len(actual & prev_seq[l]) / len(actual))
        prev_seq = layers

    gb = _mean(pooled_base)
    pb_all = _mean(phase_base)
    return {
        "n_sequences": len(seq_by_tok),
        "topk": k,
        "global_freq_baseline": gb,
        "phase_freq_baseline": pb_all,
        "phase_baseline_gain": round(pb_all - gb, 4) if (gb is not None and pb_all is not None) else None,
        "next_layer_overlap": _mean(nl_overlap),
        "per_phase_freq_hit": {p: _mean(v) for p, v in sorted(by_phase_base.items())},
        "per_phase_next_token_overlap": {p: _mean(v) for p, v in sorted(by_phase_nt.items())},
    }


def _self_test() -> int:
    import tempfile

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        audit = root / "audit.jsonl"
        audit.write_text(
            "\n".join(
                [
                    json.dumps({"kind": "tool_call", "session": "s1", "seq": 0, "tool": "read", "args": {"path": "a.py"}, "code": 0}),
                    json.dumps({"kind": "tool_call", "session": "s1", "seq": 1, "tool": "grep", "args": {"pattern": "foo"}, "code": 0}),
                    json.dumps({"kind": "tool_call", "session": "s1", "seq": 2, "tool": "edit", "args": {"path": "a.py"}, "code": 0}),
                    json.dumps({"kind": "tool_call", "session": "s1", "seq": 3, "tool": "edit", "args": {"path": "b.py"}, "code": 0}),
                    json.dumps({"kind": "tool_call", "session": "s1", "seq": 4, "tool": "bash", "args": {"command": "pytest -q"}, "code": 0}),
                ]
            )
            + "\n",
            encoding="utf-8",
        )
        # Synthetic router trace with distinct expert clusters for explore vs edit
        trace = root / "expert_trace.jsonl"
        rows = []
        seq = 0
        for tok in range(6):
            ph = "explore" if tok < 3 else "edit"
            exps = [0, 1, 2, 3] if ph == "explore" else [12, 13, 14, 15]
            for layer in (0, 1):
                rows.append({"seq": seq, "layer": layer, "token": tok, "n_expert": 16, "phase": ph, "topk": [[e, 1.0] for e in exps]})
                seq += 1
        trace.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")

        pdyn = analyse_phase_dynamics(extract_phase_events([audit]))
        eres = analyse_expert_trace_by_phase(trace, k=4)
        assert pdyn["n_events"] == 5
        assert pdyn["phase_counts"]["explore"] == 2
        assert pdyn["phase_counts"]["edit"] == 2
        assert pdyn["phase_counts"]["verify"] == 1
        assert eres["phase_freq_baseline"] == 1.0
        assert eres["global_freq_baseline"] < 1.0
        assert eres["phase_baseline_gain"] > 0
        print(json.dumps({"self_test": "PASS", "phase_dynamics": pdyn, "expert_trace": eres}, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--audit", action="append", type=Path, help="Gnomon .gnomon-audit dir or JSONL file (repeatable)")
    ap.add_argument("--expert-trace", type=Path, default=None, help="Optional ailab expert-trace JSONL file")
    ap.add_argument("--topk", type=int, default=8, help="Experts per token for --expert-trace")
    ap.add_argument("--report", type=Path, default=None, help="Optional JSON output path")
    ap.add_argument("--self-test", action="store_true", help="Run built-in verification test and exit")
    args = ap.parse_args(argv)

    if args.self_test:
        return _self_test()
    if not args.audit and not args.expert_trace:
        ap.error("Provide --audit and/or --expert-trace (or pass --self-test)")

    report: dict[str, Any] = {"schema": "gnomon.ml.phase_expert_proxy/1"}
    if args.audit:
        report["phase_dynamics"] = analyse_phase_dynamics(extract_phase_events(args.audit))
    if args.expert_trace:
        report["expert_trace"] = analyse_expert_trace_by_phase(args.expert_trace, k=args.topk)

    out = json.dumps(report, indent=2) + "\n"
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(out, encoding="utf-8")
    print(out, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
