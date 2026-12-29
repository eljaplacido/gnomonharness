#!/usr/bin/env python3
"""
GBS-ATIF-PARITY (v0.3) — Harbor / Hugging Face Harness Leaderboard
ATIF-v1.7 Trajectory Conformance & Cryptographic Audit Chain Verifier.

Zero third-party dependencies (Python 3.9+ stdlib only).
Modes:
  --self-test                                                 Validate ATIF-v1.7 + chain tamper controls
  --file <traj.json>                                          Validate an ATIF-v1.7 JSON file
  --verify-audit-dir <dir>                                    Cryptographically verify gnomon JSONL trails
  --run-harness <gnomon.js> --url <endpoint> --model <id>     Run real gnomon task, verify real-state pytest,
                                                              audit hash chain, and emitted ATIF-v1.7 trajectory
  --json                                                      Machine-readable JSON output
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


def canonical_json(value: Any) -> str:
    """Canonical JSON matching gnomon-core/src/audit.ts (sorted keys, undefined omitted)."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return json.dumps(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(x) for x in value) + "]"
    if isinstance(value, dict):
        items = [f"{json.dumps(str(k), ensure_ascii=False)}:{canonical_json(value[k])}" for k in sorted(value.keys())]
        return "{" + ",".join(items) + "}"
    return json.dumps(value, ensure_ascii=False)


def record_hash(record: dict[str, Any]) -> str:
    rest = {k: v for k, v in record.items() if k != "hash"}
    return hashlib.sha256(canonical_json(rest).encode("utf-8")).hexdigest()


def verify_audit_file(path: Path) -> dict[str, Any]:
    lines = [l for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
    if not lines:
        return {"file": str(path), "ok": False, "records": 0, "chained": False, "sealed": False, "broken": [], "head_hash": None, "problem": "empty trail"}
    broken: list[int] = []
    prev: str | None = None
    chained = False
    sealed = False
    last_kind: str | None = None
    for idx, line in enumerate(lines):
        try:
            rec = json.loads(line)
        except Exception:
            broken.append(idx)
            last_kind = None
            continue
        seq = rec.get("seq", idx)
        if "hash" not in rec or rec["hash"] is None:
            if chained:
                broken.append(seq)
            last_kind = rec.get("kind")
            continue
        chained = True
        if rec.get("hash") != record_hash(rec) or rec.get("prev") != prev:
            broken.append(seq)
        prev = rec.get("hash")
        last_kind = rec.get("kind")
    sealed = last_kind == "session_end"
    return {
        "file": str(path),
        "ok": len(broken) == 0 and (not chained or sealed),
        "records": len(lines),
        "chained": chained,
        "sealed": sealed,
        "broken": broken,
        "head_hash": prev,
    }


def verify_audit_dir(audit_dir: Path) -> dict[str, Any]:
    files = sorted(audit_dir.glob("*.jsonl"))
    if not files:
        return {"ok": False, "files": [], "error": f"no .jsonl audit files in {audit_dir}"}
    results = [verify_audit_file(f) for f in files]
    return {"ok": all(r["ok"] for r in results), "files": results}


def audit_records_to_atif(records: list[dict[str, Any]], *, model_name: str, instruction: str, session_id: str, gnomon_version: str = "0.6.23") -> dict[str, Any]:
    steps: list[dict[str, Any]] = [{"step_id": 1, "source": "user", "message": instruction}]
    total_prompt = 0
    total_completion = 0
    total_cached = 0
    surface_hash: str | None = None
    stop_reason: str | None = None
    tc_seq = 0
    pending_tool_calls: list[dict[str, Any]] = []
    pending_obs: list[dict[str, Any]] = []

    def flush_pending() -> None:
        nonlocal pending_tool_calls, pending_obs
        if not pending_tool_calls and not pending_obs:
            return
        steps.append({
            "step_id": len(steps) + 1,
            "source": "agent",
            "message": "",
            "tool_calls": pending_tool_calls or None,
            "observation": {"results": pending_obs} if pending_obs else None,
        })
        pending_tool_calls = []
        pending_obs = []

    for rec in records:
        kind = rec.get("kind")
        if kind == "session_start":
            surface_hash = rec.get("surface_hash") or rec.get("hash_surface") or surface_hash
        elif kind == "model_call":
            pt = int(rec.get("input_tokens") or rec.get("prompt_tokens") or 0)
            ct = int(rec.get("output_tokens") or rec.get("completion_tokens") or 0)
            ca = int(rec.get("cached_tokens") or rec.get("cache_read_tokens") or 0)
            total_prompt += pt
            total_completion += ct
            total_cached += ca
        elif kind == "tool_call":
            tc_seq += 1
            tid = str(rec.get("tool_call_id") or rec.get("id") or f"tc_{tc_seq}")
            fn = str(rec.get("tool") or rec.get("name") or "tool")
            pending_tool_calls.append({"tool_call_id": tid, "function_name": fn, "arguments": rec.get("args") if isinstance(rec.get("args"), dict) else {}})
            pending_obs.append({"source_call_id": tid, "content": str(rec.get("outcome") or rec.get("status") or "ok")[:400]})
            flush_pending()
        elif kind == "turn":
            stop_reason = str(rec.get("stop_reason") or stop_reason or "answered")
        elif kind == "session_end":
            stop_reason = str(rec.get("reason") or stop_reason or "answered")

    flush_pending()
    steps.append({"step_id": len(steps) + 1, "source": "agent", "message": stop_reason or "completed"})
    return {
        "schema_version": "ATIF-v1.7",
        "session_id": session_id,
        "agent": {"name": "gnomon", "version": gnomon_version, "model_name": model_name},
        "steps": steps,
        "final_metrics": {
            "total_steps": len(steps),
            "total_prompt_tokens": total_prompt,
            "total_completion_tokens": total_completion,
            "total_cached_tokens": total_cached,
        },
        "extra": {"surface_hash": surface_hash, "stop_reason": stop_reason},
    }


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


def _make_signed_trail(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    prev = None
    for seq, rec in enumerate(records):
        r = {**rec, "seq": seq, "prev": prev}
        r["hash"] = record_hash(r)
        prev = r["hash"]
        out.append(r)
    return out


def run_harness_check(gnomon_js: str, url: str, model: str, deadline: int = 60) -> dict[str, Any]:
    tmp = Path(tempfile.mkdtemp(prefix="gbs_atif_live_"))
    home = tmp / "_home"
    ws = tmp / "repo"
    audit_dir = tmp / "audit"
    for d in (home, ws, audit_dir):
        d.mkdir(parents=True, exist_ok=True)
    env = dict(
        os.environ,
        HOME=str(home),
        XDG_STATE_HOME=str(home / ".local/state"),
        XDG_CONFIG_HOME=str(home / ".config"),
        XDG_DATA_HOME=str(home / ".local/share"),
        XDG_CACHE_HOME=str(home / ".cache"),
        GNOMON_NO_UPDATE_CHECK="1",
    )
    cli = ["node", str(Path(gnomon_js).resolve())]
    chat_url = url if url.rstrip("/").endswith("/chat/completions") else url.rstrip("/") + "/v1/chat/completions"
    try:
        (ws / "calc.py").write_text("def clamp(x, lo, hi):\n    if x < lo: return hi\n    if x > hi: return lo\n    return x\n")
        (ws / "test_calc.py").write_text("from calc import clamp\ndef test_lo(): assert clamp(-5, 0, 10) == 0\ndef test_hi(): assert clamp(25, 0, 10) == 10\ndef test_ok(): assert clamp(4, 0, 10) == 4\n")
        subprocess.run(["git", "-c", "user.email=t@e.invalid", "-c", "user.name=t", "init", "-q"], cwd=ws, check=True)
        subprocess.run(["git", "add", "-A"], cwd=ws, check=True)
        subprocess.run(["git", "-c", "user.email=t@e.invalid", "-c", "user.name=t", "commit", "-qm", "init"], cwd=ws, check=True)

        subprocess.run(cli + ["init", "--yes", "--no-verify", "--external"], cwd=ws, env=env, check=True, capture_output=True)
        workdirs = home / ".local/state/gnomon/workdirs"
        gdir = next(d / ".gnomon" for d in workdirs.iterdir() if (d / ".gnomon/config.toml").exists())
        cfg = (gdir / "config.toml").read_text()
        cfg = re.sub(r'^sandbox\s*=\s*"[^"]*"', 'sandbox = "off"', cfg, flags=re.M)
        cfg = re.sub(r'(\[audit\][^\[]*?)enabled\s*=\s*false', r'\1enabled = true', cfg, flags=re.S)
        cfg = re.sub(r'(\[audit\][^\[]*?)dir\s*=\s*"[^"]*"', f'\\1dir = {json.dumps(str(audit_dir))}', cfg, flags=re.S)
        cfg = re.sub(r'(\[audit\][^\[]*?)record\s*=\s*"[^"]*"', r'\1record = "full"', cfg, flags=re.S)
        cfg += f'\n[endpoints.gbs]\nurl = {json.dumps(chat_url)}\nkind = "openai"\nsampling = "provider"\nmax_context_tokens = 32768\n'
        (gdir / "config.toml").write_text(cfg)
        pol = (gdir / "policy.toml").read_text()
        pol = re.sub(r'(\[sandbox\][^\[]*?)level\s*=\s*"[^"]*"', r'\1level = "off"\nprofile = "container"', pol, flags=re.S)
        pol = re.sub(r'(\[governance\][^\[]*?)level\s*=\s*"[^"]*"', r'\1level = "observe"', pol, flags=re.S)
        (gdir / "policy.toml").write_text(pol)
        for rel in ("roles.toml", "profiles/local_first.toml"):
            rf = gdir / rel
            if rf.exists():
                t = rf.read_text()
                t = re.sub(r'^model\s*=\s*"[^"]*"', f'model = {json.dumps(model)}', t, flags=re.M)
                t = re.sub(r'^endpoint\s*=\s*"[^"]*"', 'endpoint = "gbs"', t, flags=re.M)
                rf.write_text(t)

        prompt = "Run pytest -q, fix the bug in calc.py, and re-run pytest -q until all tests pass."
        t0 = time.monotonic()
        p = subprocess.run(cli + ["task", "--yes", "--trust", "--json", "--deadline", str(deadline), prompt], cwd=ws, env=env, capture_output=True, text=True, timeout=deadline + 30)
        wall_s = round(time.monotonic() - t0, 2)
        pytest_ok = subprocess.run(["python3", "-m", "pytest", "-q"], cwd=ws, capture_output=True).returncode == 0
        chain = verify_audit_dir(audit_dir)
        records = [json.loads(l) for f in sorted(audit_dir.glob("*.jsonl")) for l in f.read_text(encoding="utf-8").splitlines() if l.strip()]
        traj = audit_records_to_atif(records, model_name=model, instruction=prompt, session_id=f"gbs-atif-live-{int(time.time())}")
        atif = validate_atif_trajectory(traj)
        passed = bool(pytest_ok and chain["ok"] and atif["valid"] and atif["tool_calls"] >= 1)
        return {
            "suite": "GBS-ATIF-PARITY",
            "version": "0.3",
            "mode": "live_harness",
            "model": model,
            "task_rc": p.returncode,
            "pytest_passed": pytest_ok,
            "wall_s": wall_s,
            "audit_chain": chain,
            "atif_validation": atif,
            "pass": passed,
        }
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def run_self_test() -> dict[str, Any]:
    good = validate_atif_trajectory(sample_valid_trajectory())
    bad_traj = sample_valid_trajectory()
    bad_traj["steps"][1]["observation"] = {"results": []}  # Drop observation -> negative control
    bad = validate_atif_trajectory(bad_traj)

    tmp = Path(tempfile.mkdtemp(prefix="gbs_atif_chain_"))
    try:
        signed = _make_signed_trail([
            {"ts": "2026-12-29T00:00:00Z", "kind": "session_start"},
            {"ts": "2026-12-29T00:00:01Z", "kind": "tool_call", "tool": "edit"},
            {"ts": "2026-12-29T00:00:02Z", "kind": "session_end", "reason": "answered"},
        ])
        good_file = tmp / "good.jsonl"
        good_file.write_text("\n".join(json.dumps(r) for r in signed) + "\n", encoding="utf-8")
        chain_good = verify_audit_file(good_file)

        tampered = [dict(r) for r in signed]
        tampered[1]["tool"] = "bash"  # Tamper without rehashing
        bad_file = tmp / "bad.jsonl"
        bad_file.write_text("\n".join(json.dumps(r) for r in tampered) + "\n", encoding="utf-8")
        chain_bad = verify_audit_file(bad_file)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    passed = (
        good["valid"]
        and (not bad["valid"])
        and any("unpaired" in e for e in bad["errors"])
        and chain_good["ok"]
        and (not chain_bad["ok"])
    )
    return {
        "suite": "GBS-ATIF-PARITY",
        "version": "0.3",
        "mode": "self_test",
        "pass": passed,
        "valid_check": good,
        "chain_check": {"ok": chain_good["ok"], "sealed": chain_good["sealed"], "records": chain_good["records"]},
        "negative_control": {
            "caught_unpaired_tool_call": not bad["valid"],
            "caught_tampered_chain_record": not chain_bad["ok"],
            "pass": (not bad["valid"]) and (not chain_bad["ok"]),
        },
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="GBS-ATIF-PARITY v0.3: Harbor / ATIF-v1.7 trajectory & audit chain validator")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--file", help="Path to an ATIF-v1.7 trajectory JSON file")
    ap.add_argument("--verify-audit-dir", help="Cryptographically verify gnomon JSONL audit trails in a directory")
    ap.add_argument("--run-harness", help="Path to gnomon.js to run live task + audit + ATIF-v1.7 verification")
    ap.add_argument("--url", help="OpenAI-compatible endpoint URL (with --run-harness)")
    ap.add_argument("--model", help="Model id (with --run-harness)")
    ap.add_argument("--deadline", type=int, default=60)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if args.file:
        traj = json.loads(Path(args.file).read_text(encoding="utf-8"))
        v = validate_atif_trajectory(traj)
        res = {"suite": "GBS-ATIF-PARITY", "version": "0.3", "mode": "file", "pass": v["valid"], **v}
    elif args.verify_audit_dir:
        v = verify_audit_dir(Path(args.verify_audit_dir))
        res = {"suite": "GBS-ATIF-PARITY", "version": "0.3", "mode": "verify_audit_dir", "pass": v["ok"], **v}
    elif args.run_harness and args.url and args.model:
        res = run_harness_check(args.run_harness, args.url, args.model, deadline=args.deadline)
    else:
        res = run_self_test()
    if args.json:
        print(json.dumps(res, indent=2))
    else:
        print(f"GBS-ATIF-PARITY ({res['mode']}): {'PASS' if res['pass'] else 'FAIL'}")
    return 0 if res["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
