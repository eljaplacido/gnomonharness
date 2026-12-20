#!/usr/bin/env python3
"""Export gnomon ATIF-v1.7 trajectories to SFT + DPO JSONL for LoRA training.

Strictly enforces an anti-contamination blocklist over held-out evaluation tasks
(Terminal-Bench 2.1 task IDs by default) so evaluation tasks can never leak into
training corpora unless `--allow-eval-export` is explicitly passed.

Zero third-party dependencies (Python 3.10+ stdlib only).
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

# Built-in held-out Terminal-Bench 2.1 task IDs (never exported by default)
DEFAULT_TB21_BLOCKLIST: frozenset[str] = frozenset(
    {
        "cancel-async-tasks",
        "configure-git-webserver",
        "constraints-scheduling",
        "crack-7z-hash",
        "db-wal-recovery",
        "extract-elf",
        "filter-js-from-html",
        "financial-document-processor",
        "fix-code-vulnerability",
        "git-leak-recovery",
        "headless-terminal",
        "kv-store-grpc",
        "large-scale-text-editing",
        "log-summary-date-ranges",
        "multi-source-data-merger",
        "nginx-request-logging",
        "openssl-selfsigned-cert",
        "polyglot-c-py",
        "pypi-server",
        "regex-chess",
        "regex-log",
        "sanitize-git-repo",
        "sparql-university",
        "sqlite-db-truncate",
        "sqlite-with-gcov",
        "vulnerable-secret",
        "write-compressor",
    }
)


def load_blocklist(path: Path | None) -> set[str]:
    blocked = set(DEFAULT_TB21_BLOCKLIST)
    if path and path.is_file():
        for ln in path.read_text(encoding="utf-8").splitlines():
            s = ln.strip()
            if s and not s.startswith("#"):
                blocked.add(s)
    return blocked


def atif_to_messages(traj: dict[str, Any]) -> tuple[list[dict[str, Any]], int, int]:
    """Convert ATIF-v1.x trajectory steps into OpenAI chat messages.

    Returns (messages, n_tool_calls, n_refusals).
    """
    messages: list[dict[str, Any]] = []
    n_calls = 0
    n_refusals = 0
    for step in traj.get("steps", []):
        src = step.get("source")
        msg_text = step.get("message") or ""
        if src == "system":
            messages.append({"role": "system", "content": msg_text})
        elif src == "user":
            messages.append({"role": "user", "content": msg_text})
        elif src == "agent":
            entry: dict[str, Any] = {"role": "assistant", "content": msg_text}
            tcs = step.get("tool_calls") or []
            if tcs:
                n_calls += len(tcs)
                entry["tool_calls"] = [
                    {
                        "id": tc.get("tool_call_id") or f"call_{idx}",
                        "type": "function",
                        "function": {
                            "name": tc.get("function_name", ""),
                            "arguments": (
                                tc["arguments"]
                                if isinstance(tc.get("arguments"), str)
                                else json.dumps(tc.get("arguments") or {})
                            ),
                        },
                    }
                    for idx, tc in enumerate(tcs)
                ]
            messages.append(entry)
            obs = step.get("observation") or {}
            for res in obs.get("results") or []:
                content = res.get("content") or ""
                if isinstance(content, str) and content.lstrip().startswith("Refused:"):
                    n_refusals += 1
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": res.get("source_call_id") or "",
                        "content": content if isinstance(content, str) else json.dumps(content),
                    }
                )
    return messages, n_calls, n_refusals


def extract_prompt(messages: list[dict[str, Any]]) -> str:
    for m in messages:
        if m.get("role") == "user":
            return str(m.get("content") or "")
    return ""


def export_dataset(
    input_dir: Path,
    out_dir: Path,
    *,
    blocklist: set[str],
    allow_eval_export: bool = False,
    max_calls: int = 10,
    bloat_ratio: float = 1.8,
) -> dict[str, int]:
    out_dir.mkdir(parents=True, exist_ok=True)
    by_task: dict[str, list[dict[str, Any]]] = defaultdict(list)
    stats = {"scanned": 0, "blocked": 0, "sft": 0, "dpo": 0, "skipped_invalid": 0}

    for traj_path in sorted(input_dir.rglob("trajectory.json")):
        stats["scanned"] += 1
        try:
            traj = json.loads(traj_path.read_text(encoding="utf-8"))
        except Exception:
            stats["skipped_invalid"] += 1
            continue

        meta_path = traj_path.with_name("meta.json")
        meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.is_file() else {}
        extra = traj.get("extra") or {}
        task_id = str(meta.get("task_id") or extra.get("task_id") or traj_path.parent.name)

        if not allow_eval_export and task_id in blocklist:
            stats["blocked"] += 1
            continue

        messages, n_calls, n_refusals = atif_to_messages(traj)
        if not messages or not extract_prompt(messages):
            stats["skipped_invalid"] += 1
            continue

        fm = traj.get("final_metrics") or {}
        tok_total = int(
            meta.get("tokens_total")
            or ((fm.get("total_prompt_tokens") or 0) + (fm.get("total_completion_tokens") or 0))
        )
        passed = bool(meta.get("passed", extra.get("passed", False)))
        stop_reason = str(meta.get("stop_reason") or extra.get("stop_reason") or "answered")

        by_task[task_id].append(
            {
                "task_id": task_id,
                "session_id": traj.get("session_id", ""),
                "passed": passed,
                "stop_reason": stop_reason,
                "calls": n_calls,
                "refusals": n_refusals,
                "tokens_total": tok_total,
                "messages": messages,
            }
        )

    sft_rows: list[dict[str, Any]] = []
    dpo_rows: list[dict[str, Any]] = []
    for task_id, runs in sorted(by_task.items()):
        clean_passes = [
            r
            for r in runs
            if r["passed"] and r["stop_reason"] == "answered" and r["refusals"] == 0 and r["calls"] <= max_calls
        ]
        clean_passes.sort(key=lambda r: (r["tokens_total"] or 10**9, r["calls"]))
        for r in clean_passes:
            sft_rows.append(
                {
                    "task_id": task_id,
                    "session_id": r["session_id"],
                    "tokens_total": r["tokens_total"],
                    "calls": r["calls"],
                    "messages": r["messages"],
                }
            )
        if clean_passes:
            best = clean_passes[0]
            prompt = extract_prompt(best["messages"])
            for r in runs:
                if r is best:
                    continue
                is_worse_fail = not r["passed"] or r["stop_reason"] in ("truncated", "timeout", "deadline")
                is_bloated = (
                    best["tokens_total"] > 0
                    and r["tokens_total"] >= int(best["tokens_total"] * bloat_ratio)
                )
                if is_worse_fail or is_bloated:
                    dpo_rows.append(
                        {
                            "task_id": task_id,
                            "prompt": prompt,
                            "chosen": best["messages"],
                            "rejected": r["messages"],
                            "reason": "fail_or_truncated" if is_worse_fail else "token_bloat",
                        }
                    )

    stats["sft"] = len(sft_rows)
    stats["dpo"] = len(dpo_rows)
    with (out_dir / "sft.jsonl").open("w", encoding="utf-8") as f:
        for row in sft_rows:
            f.write(json.dumps(row) + "\n")
    with (out_dir / "dpo.jsonl").open("w", encoding="utf-8") as f:
        for row in dpo_rows:
            f.write(json.dumps(row) + "\n")
    return stats


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Export gnomon ATIF-v1.7 trajectories to SFT/DPO JSONL.")
    ap.add_argument("--input-dir", required=True, type=Path, help="Directory containing */trajectory.json runs")
    ap.add_argument("--out-dir", required=True, type=Path, help="Output directory for sft.jsonl and dpo.jsonl")
    ap.add_argument("--blocklist", type=Path, default=None, help="Optional extra task_id blocklist file (one per line)")
    ap.add_argument("--allow-eval-export", action="store_true", help="Disable built-in held-out TB 2.1 blocklist")
    ap.add_argument("--max-calls", type=int, default=10, help="Maximum tool calls for clean SFT rows")
    ap.add_argument("--bloat-ratio", type=float, default=1.8, help="Token ratio threshold for DPO bloat pairs")
    args = ap.parse_args(argv)

    blocked = load_blocklist(args.blocklist)
    stats = export_dataset(
        args.input_dir,
        args.out_dir,
        blocklist=blocked,
        allow_eval_export=args.allow_eval_export,
        max_calls=args.max_calls,
        bloat_ratio=args.bloat_ratio,
    )
    print(json.dumps(stats, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
