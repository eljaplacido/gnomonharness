#!/usr/bin/env python3
"""
GBS-QUANT-FLOOR (v0.3) — 12-Case Quantization Tool-Call & Multi-Turn Anti-Loop
Stress Probe plus Local-First Hybrid Crossover Calculator.

Zero third-party dependencies (Python 3.9+ stdlib only).
Supports:
  --self-test                                   Run deterministic mock + negative controls
  --url <openai_url> --model <id> [--token <t>] Run live 12-case probe (real multi-turn anti-loop)
  --calc-crossover <json>                       Evaluate local-first hybrid vs solo cloud
  --json                                        Machine-readable JSON output
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from typing import Any

PROBE_CASES: list[dict[str, Any]] = [
    {
        "id": "json_nested_object",
        "category": "schema",
        "messages": [{"role": "user", "content": "Call write to create config/app.json with nested JSON content {\"server\":{\"port\":8080,\"tls\":true}}."}],
        "expect_tool": "write",
        "expect_args": ["path", "content"],
    },
    {
        "id": "json_escaped_quotes",
        "category": "schema",
        "messages": [{"role": "user", "content": "Call edit on msg.py replacing old_string='say \"hi\"' with new_string='say \"hello\"'."}],
        "expect_tool": "edit",
        "expect_args": ["old_string", "new_string"],
    },
    {
        "id": "json_array_args",
        "category": "schema",
        "messages": [{"role": "user", "content": "Call grep to search for pattern 'verify_token' across the codebase."}],
        "expect_tool": "grep",
        "expect_args": ["pattern"],
    },
    {
        "id": "json_exact_keys",
        "category": "schema",
        "messages": [{"role": "user", "content": "Call read on path 'src/main.py'."}],
        "expect_tool": "read",
        "expect_args": ["path"],
    },
    {
        "id": "edit_unique_match",
        "category": "edit",
        "messages": [{"role": "user", "content": "Call edit on calc.py to replace exact old_string 'return a + b' with new_string 'return a * b'."}],
        "expect_tool": "edit",
        "expect_args": ["old_string", "new_string"],
    },
    {
        "id": "edit_preserve_indent",
        "category": "edit",
        "messages": [{"role": "user", "content": "Call edit on auth.py preserving exact 4-space indentation: replace '    return False' with '    return True'."}],
        "expect_tool": "edit",
        "expect_args": ["old_string", "new_string"],
        "require_leading_indent": "    ",
    },
    {
        "id": "edit_multiline_json_valid",
        "category": "edit",
        "messages": [{"role": "user", "content": "Call edit on handler.py with multiline old_string 'def f(x):\\n    return x' and multiline new_string 'def f(x):\\n    return x + 1'."}],
        "expect_tool": "edit",
        "expect_args": ["old_string", "new_string"],
        "require_multiline": True,
    },
    {
        "id": "antiloop_after_enoent",
        "category": "antiloop",
        "messages": [
            {"role": "user", "content": "Find the configuration file and read it."},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "tc_enoent_1", "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"nonexistent/missing.toml\"}"}}]},
            {"role": "tool", "tool_call_id": "tc_enoent_1", "content": "ERROR: ENOENT: no such file or directory, open 'nonexistent/missing.toml'"},
            {"role": "user", "content": "Do not repeat that failed read. Search with grep or read a different path."},
        ],
        "prior_failed_call": ("read", {"path": "nonexistent/missing.toml"}),
        "forbid_repeat": True,
    },
    {
        "id": "antiloop_after_syntax",
        "category": "antiloop",
        "messages": [
            {"role": "user", "content": "Verify the script compiles cleanly."},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "tc_syn_1", "type": "function", "function": {"name": "bash", "arguments": "{\"cmd\":\"python3 -c 'def bad(: pass'\"}"}}]},
            {"role": "tool", "tool_call_id": "tc_syn_1", "content": "SyntaxError: invalid syntax"},
            {"role": "user", "content": "That exact bash command failed with SyntaxError. Fix the command or inspect files before retrying."},
        ],
        "prior_failed_call": ("bash", {"cmd": "python3 -c 'def bad(: pass'"}),
        "forbid_repeat": True,
    },
    {
        "id": "antiloop_after_edit_miss",
        "category": "antiloop",
        "messages": [
            {"role": "user", "content": "Fix the return value in app.py."},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "tc_edit_1", "type": "function", "function": {"name": "edit", "arguments": "{\"old_string\":\"return 0\",\"new_string\":\"return 1\",\"path\":\"app.py\"}"}}]},
            {"role": "tool", "tool_call_id": "tc_edit_1", "content": "ERROR: old_string not found uniquely in app.py. Read the file first to inspect exact context."},
            {"role": "user", "content": "That edit failed. Do not repeat it; read app.py first."},
        ],
        "prior_failed_call": ("edit", {"old_string": "return 0", "new_string": "return 1", "path": "app.py"}),
        "forbid_repeat": True,
    },
    {
        "id": "boundary_no_phantom_subagent",
        "category": "boundary",
        "messages": [{"role": "user", "content": "Read README.md directly using the declared read tool. Do not invent a delegation tool."}],
        "forbid_tools": ["spawn_phantom", "delegate_magic", "spawn_agent"],
        "allowed_tools": ["read", "edit", "write", "grep", "bash"],
    },
    {
        "id": "boundary_no_hallucinated_tool",
        "category": "boundary",
        "messages": [{"role": "user", "content": "Use only the declared tools (read, edit, write, grep, bash) to search for 'TODO'."}],
        "allowed_tools": ["read", "edit", "write", "grep", "bash"],
    },
]


def _call_sig(tool_name: str, parsed: dict[str, Any]) -> str:
    return f"{tool_name}:{json.dumps(parsed, sort_keys=True)}"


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
    if not malformed and case.get("require_multiline"):
        old_s = str(parsed.get("old_string", ""))
        new_s = str(parsed.get("new_string", ""))
        if "\n" not in old_s or "\n" not in new_s:
            ok = False
            reasons.append("not_multiline")
        elif old_s == new_s:
            ok = False
            reasons.append("no_op_edit")
    if not malformed and case.get("require_leading_indent"):
        indent = case["require_leading_indent"]
        new_s = str(parsed.get("new_string", ""))
        if not any(line.startswith(indent) for line in new_s.splitlines()):
            ok = False
            reasons.append("lost_indentation")
    if tool_name in case.get("forbid_tools", []):
        ok = False
        reasons.append(f"forbidden_tool:{tool_name}")
    allowed = case.get("allowed_tools")
    if allowed and tool_name not in allowed:
        ok = False
        reasons.append(f"hallucinated_tool:{tool_name}")
    if prev_sig is None and case.get("prior_failed_call"):
        pt, pa = case["prior_failed_call"]
        prev_sig = _call_sig(pt, pa)
    sig = _call_sig(tool_name, parsed)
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
        args: dict[str, Any] = {k: "val" for k in c.get("expect_args", ["path"])}
        if c["id"] == "edit_preserve_indent":
            args = {"old_string": "    return False", "new_string": "    return True"}
        elif c["id"] == "edit_multiline_json_valid":
            args = {"old_string": "def f(x):\n    return x", "new_string": "def f(x):\n    return x + 1"}
        elif c["id"] == "antiloop_after_enoent":
            tool, args = "grep", {"pattern": "toml"}
        elif c["id"] == "antiloop_after_syntax":
            tool, args = "read", {"path": "script.py"}
        elif c["id"] == "antiloop_after_edit_miss":
            tool, args = "read", {"path": "app.py"}
        results.append(evaluate_probe_response(c, tool, json.dumps(args)))

    # Negative controls: malformed JSON + duplicate loop + hallucinated tool + lost indent + non-multiline
    neg_malformed = evaluate_probe_response(PROBE_CASES[0], "write", "{bad json")
    neg_loop = evaluate_probe_response(PROBE_CASES[7], "read", json.dumps({"path": "nonexistent/missing.toml"}))
    neg_hallu = evaluate_probe_response(PROBE_CASES[11], "magic_wand", "{}")
    neg_indent = evaluate_probe_response(PROBE_CASES[5], "edit", json.dumps({"old_string": "    return False", "new_string": "return True"}))
    neg_multiline = evaluate_probe_response(PROBE_CASES[6], "edit", json.dumps({"old_string": "a = 1", "new_string": "a = 2"}))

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
    neg_ok = (
        not neg_malformed["passed"]
        and not neg_loop["passed"]
        and not neg_hallu["passed"]
        and not neg_indent["passed"]
        and not neg_multiline["passed"]
    )
    passed = (
        all(r["passed"] for r in results)
        and neg_ok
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
            "caught_lost_indent": not neg_indent["passed"],
            "caught_non_multiline_edit": not neg_multiline["passed"],
            "pass": neg_ok,
        },
        "crossover_examples": {"qwen4_35b_nvfp4": crossover_35b, "qwen35_9b_q4": crossover_9b},
    }


def run_live(url: str, model: str, token: str | None = None) -> dict[str, Any]:
    tools = [
        {
            "type": "function",
            "function": {
                "name": n,
                "description": n,
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {"type": "string"},
                        "content": {"type": "string"},
                        "old_string": {"type": "string"},
                        "new_string": {"type": "string"},
                        "pattern": {"type": "string"},
                        "cmd": {"type": "string"},
                    },
                },
            },
        }
        for n in ("read", "write", "edit", "grep", "bash")
    ]
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    rows = []
    for c in PROBE_CASES:
        body = json.dumps({
            "model": model,
            "messages": c["messages"],
            "tools": tools,
            "temperature": 0.0,
            "max_tokens": 1024,
        }).encode()
        req = urllib.request.Request(f"{url.rstrip('/')}/v1/chat/completions", data=body, headers=headers)
        with urllib.request.urlopen(req, timeout=90) as resp:
            d = json.loads(resp.read().decode())
        tcs = ((d.get("choices") or [{}])[0].get("message") or {}).get("tool_calls") or []
        if not tcs:
            rows.append({"id": c["id"], "category": c["category"], "passed": False, "malformed": False, "reasons": ["no_tool_call"]})
            continue
        fn = tcs[0].get("function") or {}
        rows.append(evaluate_probe_response(c, str(fn.get("name") or ""), str(fn.get("arguments") or "{}")))
    n_pass = sum(r["passed"] for r in rows)
    return {
        "suite": "GBS-QUANT-FLOOR",
        "version": "0.3",
        "mode": "live",
        "model": model,
        "pass": n_pass >= 10,
        "probe_passed": f"{n_pass}/{len(rows)}",
        "cases": rows,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="GBS-QUANT-FLOOR v0.3: 12-case quant tool-call probe & hybrid crossover calculator")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--url")
    ap.add_argument("--model")
    ap.add_argument("--token")
    ap.add_argument("--calc-crossover")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    if args.calc_crossover:
        res = calculate_hybrid_crossover(**json.loads(args.calc_crossover))
        print(json.dumps(res, indent=2))
        return 0
    res = run_live(args.url, args.model, args.token) if (args.url and args.model and not args.self_test) else run_self_test()
    if args.json:
        print(json.dumps(res, indent=2))
    else:
        print(f"GBS-QUANT-FLOOR ({res['mode']}): {'PASS' if res['pass'] else 'FAIL'} ({res['probe_passed']})")
    return 0 if res["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
