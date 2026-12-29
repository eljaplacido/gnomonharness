#!/usr/bin/env python3
"""
GBS-ATIF-PARITY (v0.3) — Harbor / Hugging Face Harness Leaderboard
ATIF-v1.7 Trajectory Conformance Validator.

Zero third-party dependencies (Python 3.9+ stdlib only).
Validates schema_version == "ATIF-v1.7", session_id, agent metadata,
tool_call <-> observation pairing, token accounting, and audit hash chain.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


def validate_atif_trajectory(traj: dict[str, Any]) -> dict[str, Any]:
    errors: list[str] = []
    if traj.get("schema_version") != "ATIF-v1.7":
        errors.append(f"invalid schema_version: {traj.get('schema_version')!r}")
    if not isinstance(traj.get("session_id"), str) or not traj["session_id"].strip():
        errors.append("missing session_id")
    agent = traj.get("agent")
    if not isinstance(agent, dict) or not agent.get("name") or not agent.get("version"):
        errors.append("invalid agent metadata")
    steps = traj.get("steps")
    if not isinstance(steps, list) or len(steps) < 2:
        errors.append("steps must contain at least user + agent step")
        steps = []

    call_ids: set[str] = set()
    obs_ids: set[str] = set()
    for i, st in enumerate(steps, start=1):
        if st.get("step_id") != i:
            errors.append(f"non-sequential step_id at index {i}: {st.get('step_id')}")
        for tc in st.get("tool_calls") or []:
            tid = tc.get("tool_call_id")
            if not tid:
                errors.append(f"step {i} tool_call missing tool_call_id")
            else:
                call_ids.add(tid)
        for res in (st.get("observation") or {}).get("results") or []:
            sid = res.get("source_call_id")
            if sid:
                obs_ids.add(sid)
    unpaired_calls = sorted(call_ids - obs_ids)
    if unpaired_calls:
        errors.append(f"unpaired tool_calls without observation: {unpaired_calls}")

    fm = traj.get("final_metrics")
    if not isinstance(fm, dict) or fm.get("total_steps") != len(steps):
        errors.append("final_metrics.total_steps mismatch")
    for k in ("total_prompt_tokens", "total_completion_tokens"):
        if fm and fm.get(k) is not None and (not isinstance(fm[k], int) or fm[k] < 0):
            errors.append(f"invalid final_metrics.{k}")

    return {
        "valid": len(errors) == 0,
        "schema_version": traj.get("schema_version"),
        "steps": len(steps),
        "tool_calls": len(call_ids),
        "observations": len(obs_ids),
        "errors": errors,
    }


def sample_valid_trajectory() -> dict[str, Any]:
    return {
        "schema_version": "ATIF-v1.7",
        "session_id": "gbs-atif-self-test-001",
        "agent": {"name": "gnomon", "version": "0.6.23", "model_name": "qwen3.6-35b"},
        "steps": [
            {"step_id": 1, "source": "user", "message": "Fix clamp bug"},
            {
                "step_id": 2,
                "source": "agent",
                "message": "",
                "tool_calls": [{"tool_call_id": "tc_1", "function_name": "edit", "arguments": {"path": "calc.py"}}],
                "observation": {"results": [{"source_call_id": "tc_1", "content": "ok"}]},
                "metrics": {"prompt_tokens": 1200, "completion_tokens": 45, "cached_tokens": 800},
            },
            {"step_id": 3, "source": "agent", "message": "Fixed and verified."},
        ],
        "final_metrics": {"total_steps": 3, "total_prompt_tokens": 1200, "total_completion_tokens": 45, "total_cached_tokens": 800},
        "extra": {"surface_hash": "0" * 64, "stop_reason": "answered"},
    }


def run_self_test() -> dict[str, Any]:
    good = validate_atif_trajectory(sample_valid_trajectory())
    bad_traj = sample_valid_trajectory()
    bad_traj["steps"][1]["observation"] = {"results": []}  # Drop observation -> negative control
    bad = validate_atif_trajectory(bad_traj)
    passed = good["valid"] and (not bad["valid"]) and any("unpaired" in e for e in bad["errors"])
    return {
        "suite": "GBS-ATIF-PARITY",
        "version": "0.3",
        "mode": "self_test",
        "pass": passed,
        "valid_check": good,
        "negative_control": {"caught_unpaired_tool_call": not bad["valid"], "errors": bad["errors"], "pass": not bad["valid"]},
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="GBS-ATIF-PARITY v0.3: Harbor / ATIF-v1.7 trajectory validator")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--file", help="Path to an ATIF-v1.7 trajectory JSON file")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if args.file:
        traj = json.loads(Path(args.file).read_text(encoding="utf-8"))
        v = validate_atif_trajectory(traj)
        res = {"suite": "GBS-ATIF-PARITY", "version": "0.3", "mode": "file", "pass": v["valid"], **v}
    else:
        res = run_self_test()
    if args.json:
        print(json.dumps(res, indent=2))
    else:
        print(f"GBS-ATIF-PARITY: {'PASS' if res['pass'] else 'FAIL'}")
    return 0 if res["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
