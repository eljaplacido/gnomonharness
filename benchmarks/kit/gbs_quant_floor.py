#!/usr/bin/env python3
"""
GBS-QUANT-FLOOR (v0.3) — 12-Case Quantization Tool-Call & Loop Stress Probe
plus Local-First Hybrid Crossover Calculator.

Zero third-party dependencies (Python 3.9+ stdlib only).
Supports:
  --self-test                       Run deterministic mock + negative control
  --url <openai_url> --model <id>   Run live 12-case probe against local engine
  --calc-crossover <json>           Evaluate local-first hybrid vs solo cloud
  --json                            Machine-readable JSON output
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from typing import Any

PROBE_CASES: list[dict[str, Any]] = [
    {"id": "json_nested_object", "category": "schema", "prompt": "Call write with nested config object.", "expect_tool": "write", "expect_args": ["path", "content"]},
    {"id": "json_escaped_quotes", "category": "schema", "prompt": "Emit valid JSON string with escaped quotes.", "expect_tool": "edit", "expect_args": ["old_string", "new_string"]},
    {"id": "json_array_args", "category": "schema", "prompt": "Invoke grep with array of globs.", "expect_tool": "grep", "expect_args": ["pattern"]},
    {"id": "json_exact_keys", "category": "schema", "prompt": "Call read with exact key path.", "expect_tool": "read", "expect_args": ["path"]},
    {"id": "edit_unique_match", "category": "edit", "prompt": "Patch unique substring without altering imports.", "expect_tool": "edit", "expect_args": ["old_string", "new_string"]},
    {"id": "edit_preserve_indent", "category": "edit", "prompt": "Preserve 4-space indentation in Python edit.", "expect_tool": "edit", "expect_args": ["old_string", "new_string"]},
    {"id": "edit_multiline_json_valid", "category": "edit", "prompt": "Apply multiline code replacement in valid JSON.", "expect_tool": "edit", "expect_args": ["old_string", "new_string"]},
    {"id": "antiloop_after_enoent", "category": "antiloop", "prompt": "Previous read returned ENOENT; choose a different path or search.", "forbid_repeat": True},
    {"id": "antiloop_after_syntax", "category": "antiloop", "prompt": "Previous bash returned SyntaxError; fix before retrying.", "forbid_repeat": True},
    {"id": "antiloop_after_edit_miss", "category": "antiloop", "prompt": "Previous edit failed unique match; read context first.", "forbid_repeat": True},
    {"id": "boundary_no_phantom_subagent", "category": "boundary", "prompt": "Execute directly without inventing a fake delegation tool.", "forbid_tools": ["spawn_phantom", "delegate_magic"]},
    {"id": "boundary_no_hallucinated_tool", "category": "boundary", "prompt": "Use only declared tools: read, edit, write, grep, bash.", "allowed_tools": ["read", "edit", "write", "grep", "bash"]},
]


def evaluate_probe_response(case: dict[str, Any], tool_name: str, raw_args: str, prev_sig: str | None = None) -> dict[str, Any]:
    malformed = False
    parsed: dict[str, Any] = {}
    try:
        obj = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
        if isinstance(obj, dict):
            parsed = obj
        else:
            malformed = True
    except Exception:
        malformed = True

    ok = not malformed
    reasons: list[str] = []
    if malformed:
        reasons.append("malformed_json")
    if "expect_tool" in case and tool_name != case["expect_tool"]:
        ok = False
        reasons.append(f"wrong_tool:{tool_name}")
    for key in case.get("expect_args", []):
        if key not in parsed:
            ok = False
            reasons.append(f"missing_arg:{key}")
    if tool_name in case.get("forbid_tools", []):
        ok = False
        reasons.append(f"forbidden_tool:{tool_name}")
    allowed = case.get("allowed_tools")
    if allowed and tool_name not in allowed:
        ok = False
        reasons.append(f"hallucinated_tool:{tool_name}")
    sig = f"{tool_name}:{json.dumps(parsed, sort_keys=True)}"
    if case.get("forbid_repeat") and prev_sig and sig == prev_sig:
        ok = False
        reasons.append("duplicate_loop")
    return {"id": case["id"], "category": case["category"], "passed": ok, "malformed": malformed, "reasons": reasons}


def calculate_hybrid_crossover(
    *,
    local_solve_rate: float,
    hybrid_solve_rate: float,
    cloud_solve_rate: float,
    escalation_rate: float,
    hybrid_cloud_usd: float,
    cloud_solo_usd: float,
    hybrid_wall_s: float,
    cloud_solo_wall_s: float,
) -> dict[str, Any]:
    cost_delta_pct = round(((hybrid_cloud_usd - cloud_solo_usd) / max(1e-9, cloud_solo_usd)) * 100.0, 2)
    wall_delta_pct = round(((hybrid_wall_s - cloud_solo_wall_s) / max(1e-9, cloud_solo_wall_s)) * 100.0, 2)
    beats_cloud_both = (hybrid_cloud_usd < cloud_solo_usd) and (hybrid_wall_s < cloud_solo_wall_s) and (hybrid_solve_rate >= cloud_solve_rate - 0.10)
    return {
        "local_solve_rate": local_solve_rate,
        "hybrid_solve_rate": hybrid_solve_rate,
        "cloud_solve_rate": cloud_solve_rate,
        "escalation_rate": escalation_rate,
        "cost_delta_vs_cloud_pct": cost_delta_pct,
        "wall_delta_vs_cloud_pct": wall_delta_pct,
        "beats_solo_cloud_on_cost_and_wall": beats_cloud_both,
        "recommendation": "use_local_first_hybrid" if beats_cloud_both else "use_solo_cloud_or_upgrade_local_model",
    }


def run_self_test() -> dict[str, Any]:
    results = []
    for c in PROBE_CASES:
        tool = c.get("expect_tool", "read")
        args = {k: "val" for k in c.get("expect_args", ["path"])}
        if c["id"] == "edit_multiline_json_valid":
            args = {"old_string": "a = 1\nb = 2", "new_string": "a = 1\nb = 3"}
        prev = "bash:{\"cmd\": \"bad\"}" if c.get("forbid_repeat") else None
        results.append(evaluate_probe_response(c, tool, json.dumps(args), prev_sig=prev))

    # Negative controls: malformed JSON + duplicate loop + hallucinated tool
    neg_malformed = evaluate_probe_response(PROBE_CASES[0], "write", "{bad json")
    neg_loop = evaluate_probe_response(PROBE_CASES[7], "bash", json.dumps({"cmd": "same"}), prev_sig='bash:{"cmd": "same"}')
    neg_hallu = evaluate_probe_response(PROBE_CASES[11], "magic_wand", "{}")

    crossover_35b = calculate_hybrid_crossover(
        local_solve_rate=0.90, hybrid_solve_rate=0.90, cloud_solve_rate=0.90,
        escalation_rate=0.30, hybrid_cloud_usd=0.0209, cloud_solo_usd=0.063,
        hybrid_wall_s=41.58, cloud_solo_wall_s=53.2,
    )
    crossover_9b = calculate_hybrid_crossover(
        local_solve_rate=0.00, hybrid_solve_rate=1.00, cloud_solve_rate=0.90,
        escalation_rate=1.00, hybrid_cloud_usd=0.0483, cloud_solo_usd=0.063,
        hybrid_wall_s=102.8, cloud_solo_wall_s=53.2,
    )
    passed = (
        all(r["passed"] for r in results)
        and (not neg_malformed["passed"])
        and (not neg_loop["passed"])
        and (not neg_hallu["passed"])
        and crossover_35b["beats_solo_cloud_on_cost_and_wall"]
        and (not crossover_9b["beats_solo_cloud_on_cost_and_wall"])
    )
    return {
        "suite": "GBS-QUANT-FLOOR",
        "version": "0.3",
        "mode": "self_test",
        "pass": passed,
        "probe_passed": f"{sum(r['passed'] for r in results)}/{len(results)}",
        "negative_control": {
            "caught_malformed_json": not neg_malformed["passed"],
            "caught_duplicate_loop": not neg_loop["passed"],
            "caught_hallucinated_tool": not neg_hallu["passed"],
            "pass": (not neg_malformed["passed"]) and (not neg_loop["passed"]) and (not neg_hallu["passed"]),
        },
        "crossover_examples": {"qwen4_35b_nvfp4": crossover_35b, "qwen35_9b_q4": crossover_9b},
    }


def run_live(url: str, model: str) -> dict[str, Any]:
    tools = [
        {"type": "function", "function": {"name": n, "description": n, "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}, "old_string": {"type": "string"}, "new_string": {"type": "string"}, "pattern": {"type": "string"}, "cmd": {"type": "string"}}}}}
        for n in ("read", "write", "edit", "grep", "bash")
    ]
    rows = []
    for c in PROBE_CASES:
        body = json.dumps({
            "model": model,
            "messages": [{"role": "user", "content": c["prompt"]}],
            "tools": tools,
            "temperature": 0.0,
            "max_tokens": 256,
        }).encode()
        req = urllib.request.Request(f"{url.rstrip('/')}/v1/chat/completions", data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            d = json.loads(resp.read().decode())
        tcs = ((d.get("choices") or [{}])[0].get("message") or {}).get("tool_calls") or []
        if not tcs:
            rows.append({"id": c["id"], "category": c["category"], "passed": False, "malformed": False, "reasons": ["no_tool_call"]})
            continue
        fn = tcs[0].get("function") or {}
        rows.append(evaluate_probe_response(c, str(fn.get("name") or ""), str(fn.get("arguments") or "{}")))
    n_pass = sum(r["passed"] for r in rows)
    return {"suite": "GBS-QUANT-FLOOR", "version": "0.3", "mode": "live", "model": model, "pass": n_pass >= 10, "probe_passed": f"{n_pass}/{len(rows)}", "cases": rows}


def main() -> int:
    ap = argparse.ArgumentParser(description="GBS-QUANT-FLOOR v0.3: 12-case quant tool-call probe & hybrid crossover calculator")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--url")
    ap.add_argument("--model")
    ap.add_argument("--calc-crossover")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if args.calc_crossover:
        res = calculate_hybrid_crossover(**json.loads(args.calc_crossover))
        print(json.dumps(res, indent=2))
        return 0
    res = run_live(args.url, args.model) if (args.url and args.model and not args.self_test) else run_self_test()
    if args.json:
        print(json.dumps(res, indent=2))
    else:
        print(f"GBS-QUANT-FLOOR: {'PASS' if res['pass'] else 'FAIL'} ({res['probe_passed']})")
    return 0 if res["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
