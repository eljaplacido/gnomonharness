#!/usr/bin/env python3
"""Export T1 log-distiller SFT pairs + governed QLoRA/DPO recipe from Gnomon audits.

Why a T1 micro-specialist instead of full-task 7B SFT:
  Archived LoRA Phase 1 & 1B runs showed 31-trace end-to-end SFT on 7B-8B scored
  0/30 on TB 2.1 core10 (the model learned to stop early rather than solve harder
  tasks). A narrow T1 log distiller turns noisy 4-40 KB test/build logs into compact
  structured failure tuples — ideal as an `x-gnomon-cache-priority: ephemeral`
  side-op that keeps the primary radix KV cache clean.

Also delegates multi-turn pass/fail contrastive DPO export to
`scripts/lora/export_atif_dataset.py` when ATIF `trajectory.json` runs exist, and
writes a reproducible `lora_recipe.json` ready for GX10 QLoRA training + RTX 5090
`adapter_sha256`-governed serving (`docs/CONTRACTS.md §65`).

Zero third-party dependencies (Python 3.10+ stdlib only).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

LORA_DIR = Path(__file__).resolve().parent.parent / "lora"
sys.path.insert(0, str(LORA_DIR))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_imatrix_corpus import redact_secrets  # noqa: E402
from export_atif_dataset import DEFAULT_TB21_BLOCKLIST, export_dataset, load_blocklist  # noqa: E402

SYSTEM_PROMPT = (
    "Distill the raw build/test command output into a compact JSON object with keys: "
    "tool, status, failing_items (max 5), primary_error, location, suggested_next_check. "
    "Output JSON only; quote exact error text and paths."
)

RE_PYTEST_FAIL = re.compile(r"^FAILED\s+(\S+)(?:\s+-\s+(.*))?$", re.M)
RE_PY_TRACE_LOC = re.compile(r'File "([^"]+)", line (\d+)')
RE_RUST_ERR = re.compile(r"^(error(?:\[E\d+\])?:\s*.+)$", re.M)
RE_RUST_LOC = re.compile(r"-->\s+([^\s:]+:\d+(?::\d+)?)")
RE_TS_ERR = re.compile(r"^([^\s:(]+\.tsx?)\((\d+),\d+\):\s+error\s+(TS\d+:\s*.+)$", re.M)
RE_GO_FAIL = re.compile(r"^--- FAIL:\s+(\S+)", re.M)
RE_GENERIC_ERR = re.compile(
    r"^(?:AssertionError|TypeError|ValueError|KeyError|SyntaxError|ReferenceError|ModuleNotFoundError|"
    r"ImportError|Error|panic|FAIL|fatal):?\s*(.+)$",
    re.M,
)


def detect_tool_kind(cmd: str) -> str:
    low = cmd.lower()
    for name, needle in (
        ("pytest", "pytest"),
        ("cargo", "cargo "),
        ("tsc", "tsc"),
        ("vitest", "vitest"),
        ("jest", "jest"),
        ("go_test", "go test"),
        ("npm_test", "npm test"),
        ("pnpm_test", "pnpm "),
    ):
        if needle in low:
            return name
    return "shell"


def distill_failure(cmd: str, raw_output: str, exit_code: int | None) -> dict[str, Any] | None:
    """Deterministically extract a verified failure tuple from noisy shell output."""
    tool = detect_tool_kind(cmd)
    failing_items: list[str] = []
    primary_error = ""
    location = ""

    if tool == "pytest":
        matches = RE_PYTEST_FAIL.findall(raw_output)
        if matches:
            failing_items = [m[0] for m in matches[:5]]
            primary_error = (matches[0][1] or "").strip()
        locs = RE_PY_TRACE_LOC.findall(raw_output)
        if locs:
            file_p, line_no = locs[-1]
            location = f"{file_p}:{line_no}"
    elif tool == "cargo":
        errs = RE_RUST_ERR.findall(raw_output)
        if errs:
            failing_items = errs[:5]
            primary_error = errs[0]
        locs = RE_RUST_LOC.findall(raw_output)
        if locs:
            location = locs[0]
    elif tool == "tsc":
        ts = RE_TS_ERR.findall(raw_output)
        if ts:
            failing_items = [f"{f}:{ln} {msg}" for f, ln, msg in ts[:5]]
            primary_error = ts[0][2]
            location = f"{ts[0][0]}:{ts[0][1]}"
    elif tool == "go_test":
        fails = RE_GO_FAIL.findall(raw_output)
        if fails:
            failing_items = fails[:5]
            primary_error = f"Test failed: {fails[0]}"

    if not primary_error:
        m = RE_GENERIC_ERR.search(raw_output)
        if m:
            primary_error = m.group(0).strip()[:240]
            if not failing_items:
                failing_items = [primary_error[:120]]
    if not location:
        locs = RE_PY_TRACE_LOC.findall(raw_output)
        if locs:
            location = f"{locs[-1][0]}:{locs[-1][1]}"
        else:
            rlocs = RE_RUST_LOC.findall(raw_output)
            if rlocs:
                location = rlocs[0]

    is_fail = (exit_code is not None and exit_code != 0) or bool(failing_items)
    if not is_fail and not primary_error:
        return None
    if not primary_error:
        tail = [ln.strip() for ln in raw_output.splitlines() if ln.strip()]
        primary_error = tail[-1][:240] if tail else "non-zero exit"

    suggested = (
        f"Inspect {location} and re-run targeted check."
        if location
        else f"Re-run failing target with verbose output ({tool})."
    )
    return {
        "tool": tool,
        "status": "fail",
        "failing_items": failing_items,
        "primary_error": primary_error[:240],
        "location": location,
        "suggested_next_check": suggested,
    }


def _iter_bash_events(path: Path) -> tuple[str, list[tuple[str, str, int | None]]]:
    task_id = path.parent.name
    events: list[tuple[str, str, int | None]] = []
    if path.name == "trajectory.json":
        traj = json.loads(path.read_text(encoding="utf-8"))
        extra = traj.get("extra") or {}
        task_id = str(extra.get("task_id") or task_id)
        for step in traj.get("steps") or []:
            obs_map = {
                (r.get("source_call_id") or ""): r
                for r in ((step.get("observation") or {}).get("results") or [])
            }
            for tc in step.get("tool_calls") or []:
                if tc.get("function_name") != "bash":
                    continue
                args = tc.get("arguments")
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except ValueError:
                        args = {}
                cmd = str((args or {}).get("command") or "")
                res = obs_map.get(tc.get("tool_call_id") or "") or {}
                content = str(res.get("content") or "")
                code = (res.get("extra") or {}).get("code")
                events.append((cmd, content, code if isinstance(code, int) else None))
    else:
        with path.open(encoding="utf-8", errors="replace") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except ValueError:
                    continue
                if rec.get("task_id") or rec.get("task"):
                    task_id = str(rec.get("task_id") or rec.get("task"))
                if rec.get("kind") == "tool_call" and rec.get("tool") == "bash":
                    args = rec.get("args") or {}
                    if isinstance(args, str):
                        try:
                            args = json.loads(args)
                        except ValueError:
                            args = {}
                    cmd = str((args or {}).get("command") or rec.get("target") or "")
                    res = str(rec.get("result") or rec.get("summary") or "")
                    code = rec.get("code")
                    events.append((cmd, res, code if isinstance(code, int) else None))
    return task_id, events


def build_distiller_dataset(
    inputs: list[Path],
    out_dir: Path,
    *,
    blocklist: set[str],
    allow_eval_export: bool = False,
    min_chars: int = 200,
    max_input_chars: int = 16_000,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    stats: Counter[str] = Counter()

    files: list[Path] = []
    for root in inputs:
        if root.is_file():
            files.append(root)
        elif root.is_dir():
            files.extend(sorted(root.rglob("trajectory.json")))
            files.extend(sorted(root.rglob("*.jsonl")))

    for path in files:
        if path.name.endswith("_cells.jsonl") or path.name.endswith("_summary.json"):
            continue
        stats["files_scanned"] += 1
        try:
            task_id, events = _iter_bash_events(path)
        except Exception:
            stats["files_skipped"] += 1
            continue
        if not allow_eval_export and task_id in blocklist:
            stats["files_blocked_tb21"] += 1
            continue
        for cmd, raw_out, exit_code in events:
            if len(raw_out) < min_chars:
                continue
            clean_cmd, r1 = redact_secrets(cmd)
            clean_out, r2 = redact_secrets(raw_out)
            stats["redactions"] += r1 + r2
            target = distill_failure(clean_cmd, clean_out, exit_code)
            if target is None:
                continue
            # Keep head + tail when logs are long so trace headers and final assertions survive.
            clipped = (
                clean_out
                if len(clean_out) <= max_input_chars
                else clean_out[: max_input_chars // 3] + "\n...[middle omitted]...\n" + clean_out[-(2 * max_input_chars // 3) :]
            )
            key = hashlib.sha256(f"{clean_cmd}\n{clipped[:500]}\n{target['primary_error']}".encode("utf-8")).hexdigest()[:16]
            if key in seen:
                stats["deduped"] += 1
                continue
            seen.add(key)
            target_json = json.dumps(target, ensure_ascii=False)
            ratio = round(len(target_json) / max(1, len(clipped)), 3)
            rows.append(
                {
                    "id": key,
                    "task_id": task_id,
                    "tool": target["tool"],
                    "raw_chars": len(clean_out),
                    "distilled_chars": len(target_json),
                    "compression_ratio": ratio,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": f"COMMAND: {clean_cmd}\nEXIT_CODE: {exit_code}\nOUTPUT:\n{clipped}"},
                        {"role": "assistant", "content": target_json},
                    ],
                }
            )
            stats["examples"] += 1
            stats[f"tool_{target['tool']}"] += 1

    sft_path = out_dir / "distiller_sft.jsonl"
    sft_path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + ("\n" if rows else ""), encoding="utf-8")

    # Optionally export multi-turn contrastive DPO pairs via existing scripts/lora/export_atif_dataset.py
    dpo_stats: dict[str, int] | None = None
    has_atif = any(p.is_dir() and any(p.rglob("trajectory.json")) for p in inputs)
    if has_atif:
        dpo_stats = export_dataset(
            inputs[0],
            out_dir / "atif_contrastive",
            blocklist=blocklist,
            allow_eval_export=allow_eval_export,
        )

    recipe = {
        "schema": "gnomon.ml.lora_recipe/1",
        "purpose": "T1 log-distiller micro-specialist (ephemeral side-op, zero primary KV eviction)",
        "train_node": "gx10-01 (GB10 121 GiB unified RAM, QLoRA BF16)",
        "serve_node": "cuda01 (RTX 5090 SGLang/vLLM --enable-lora) or gx10 llama-server",
        "recommended_base_models": ["Qwen/Qwen3-4B", "Qwen/Qwen3-8B", "Qwen/Qwen2.5-Coder-7B-Instruct"],
        "lora": {"r": 16, "alpha": 32, "dropout": 0.05, "target_modules": "all-linear"},
        "sft": {"dataset": str(sft_path), "epochs": 3, "lr": 1.5e-4, "max_seq_len": 4096},
        "dpo_contrastive": {
            "note": "Contrastive pass vs fail/early-stop/bloat pairs prevent Phase 1B premature stopping.",
            "beta": 0.1,
            "lr": 5e-6,
            "epochs": 1,
            "export_stats": dpo_stats,
        },
        "governance": {
            "role_snippet": (
                '[roles.distill]\n'
                'model = "Qwen3-4B"\n'
                'adapter = "gnomon-log-distiller-r16"\n'
                'adapter_path = "/opt/lora/gnomon-log-distiller-r16/adapter_model.safetensors"\n'
                'adapter_sha256 = "<sha256sum adapter_model.safetensors>"\n'
            ),
            "augur_header": "x-gnomon-cache-priority: ephemeral",
        },
        "stats": dict(stats),
    }
    (out_dir / "lora_recipe.json").write_text(json.dumps(recipe, indent=2) + "\n", encoding="utf-8")
    return recipe


def _self_test() -> int:
    import tempfile

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        ok_dir = root / "synth-py"
        ok_dir.mkdir()
        noisy = ("...collecting items...\n" * 20) + (
            '  File "src/app.py", line 42, in parse\n'
            "    return int(raw)\n"
            "ValueError: invalid literal for int() with base 10: 'abc'\n"
            "FAILED tests/test_app.py::test_parse - ValueError: invalid literal for int() with base 10: 'abc'\n"
            "TOKEN=ghp_1234567890abcdef1234567890abcdef\n"
        )
        (ok_dir / "audit.jsonl").write_text(
            json.dumps({"kind": "tool_call", "tool": "bash", "args": {"command": "pytest -q"}, "code": 1, "result": noisy}) + "\n",
            encoding="utf-8",
        )
        blocked_dir = root / "cancel-async-tasks"
        blocked_dir.mkdir()
        (blocked_dir / "audit.jsonl").write_text(
            json.dumps({"kind": "tool_call", "tool": "bash", "args": {"command": "pytest -q"}, "code": 1, "result": noisy}) + "\n",
            encoding="utf-8",
        )
        out = root / "out"
        recipe = build_distiller_dataset([root], out, blocklist=set(DEFAULT_TB21_BLOCKLIST), min_chars=50)
        lines = (out / "distiller_sft.jsonl").read_text(encoding="utf-8").strip().splitlines()
        assert len(lines) == 1, f"expected 1 row, got {len(lines)}"
        row = json.loads(lines[0])
        assert "ghp_1234567890" not in json.dumps(row), "secret leaked!"
        parsed = json.loads(row["messages"][2]["content"])
        assert parsed["tool"] == "pytest"
        assert parsed["location"] == "src/app.py:42"
        assert "tests/test_app.py::test_parse" in parsed["failing_items"]
        assert recipe["stats"]["files_blocked_tb21"] == 1
        print(json.dumps({"self_test": "PASS", "examples": len(lines), "compression_ratio": row["compression_ratio"], "parsed": parsed}, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", action="append", type=Path, help="Audit dir/file or ATIF dir (repeatable)")
    ap.add_argument("--out-dir", type=Path, help="Output directory for distiller_sft.jsonl and lora_recipe.json")
    ap.add_argument("--blocklist", type=Path, default=None, help="Optional extra task_id blocklist file")
    ap.add_argument("--allow-eval-export", action="store_true", help="Disable built-in held-out TB 2.1 blocklist")
    ap.add_argument("--min-chars", type=int, default=200, help="Ignore shell outputs shorter than this")
    ap.add_argument("--self-test", action="store_true", help="Run built-in verification test and exit")
    args = ap.parse_args(argv)

    if args.self_test:
        return _self_test()
    if not args.input or not args.out_dir:
        ap.error("--input and --out-dir are required (or pass --self-test)")

    recipe = build_distiller_dataset(
        args.input,
        args.out_dir,
        blocklist=load_blocklist(args.blocklist),
        allow_eval_export=args.allow_eval_export,
        min_chars=args.min_chars,
    )
    print(json.dumps(recipe, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
