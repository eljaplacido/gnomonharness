#!/usr/bin/env python3
"""Build a secret-redacted, anti-contaminated coding-trace corpus for llama-imatrix.

Standard 2-bit/3-bit GGUF quantization calibrates importance weights on WikiText,
which under-represents tool-call JSON escaping, unified diffs, compiler errors,
and shell syntax. This script extracts balanced calibration segments from Gnomon
`.gnomon-audit/*.jsonl` trails and/or ATIF `trajectory.json` files while:

  1. Enforcing the held-out Terminal-Bench 2.1 blocklist from
     `scripts/lora/export_atif_dataset.py` (unless `--allow-eval-export`).
  2. Redacting API keys, bearer tokens, private-key blocks, and credential
     assignments before anything is written to disk.
  3. Emitting a SHA-256 `manifest.json` plus reproducible `llama-imatrix` /
     `llama-quantize` commands for GX10 (`aarch64` GB10).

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
from export_atif_dataset import DEFAULT_TB21_BLOCKLIST, load_blocklist  # noqa: E402

SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"), "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"\b(?:sk|rk|pk|ghp|gho|ghu|ghs|glpat|hf|xox[baprs])-[A-Za-z0-9_-]{16,}\b"), "[REDACTED_TOKEN]"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "[REDACTED_AWS_KEY]"),
    (re.compile(r"(?i)(authorization\s*:\s*bearer\s+)[^\s\"']+"), r"\1[REDACTED_BEARER]"),
    (re.compile(r"(?i)((?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*[\"']?)[^\s\"',;}]{12,}"), r"\1[REDACTED_VALUE]"),
)

DEFAULT_BUCKET_CAPS: dict[str, int] = {
    "tool_json": 80_000,
    "diff_code": 80_000,
    "error_trace": 80_000,
    "shell_cmd": 40_000,
    "reasoning_text": 60_000,
}

DIFF_RE = re.compile(r"(^@@\s+-\d+|^\+\+\+\s+\S|^---\s+\S|^diff --git )", re.M)
ERROR_RE = re.compile(
    r"(Traceback \(most recent call last\)|AssertionError|TypeError|SyntaxError|"
    r"error\[E\d+\]|FAIL\s+|FAILED\s+|error TS\d+|panic:|undefined reference)",
    re.M,
)


def redact_secrets(text: str) -> tuple[str, int]:
    """Redact common secret patterns. Returns (cleaned_text, n_redactions)."""
    total = 0
    out = text
    for pat, repl in SECRET_PATTERNS:
        out, n = pat.subn(repl, out)
        total += n
    return out, total


def classify_segment(kind: str, text: str) -> str:
    if kind == "tool_call_json":
        return "tool_json"
    if kind == "shell_cmd":
        return "shell_cmd"
    if DIFF_RE.search(text):
        return "diff_code"
    if ERROR_RE.search(text):
        return "error_trace"
    return "reasoning_text"


def _task_id_from_path_or_record(path: Path, rec: dict[str, Any]) -> str:
    for key in ("task_id", "task"):
        v = rec.get(key)
        if isinstance(v, str) and v.strip():
            return v.strip()
    meta = path.with_name("meta.json")
    if meta.is_file():
        try:
            m = json.loads(meta.read_text(encoding="utf-8"))
            if isinstance(m.get("task_id"), str) and m["task_id"].strip():
                return m["task_id"].strip()
        except Exception:
            pass
    return path.parent.name


def _segments_from_audit_jsonl(path: Path) -> tuple[str, list[tuple[str, str]]]:
    segs: list[tuple[str, str]] = []
    task_id = path.parent.name
    with path.open(encoding="utf-8", errors="replace") as fh:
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
            if rec.get("task_id") or rec.get("task"):
                task_id = _task_id_from_path_or_record(path, rec)
            kind = rec.get("kind")
            if kind == "tool_call":
                tool = str(rec.get("tool") or "")
                args = rec.get("args")
                target = rec.get("target")
                if isinstance(args, dict):
                    payload = json.dumps({"tool": tool, "arguments": args}, ensure_ascii=False, indent=2)
                    segs.append(("tool_call_json", payload))
                    if tool == "bash" and isinstance(args.get("command"), str):
                        segs.append(("shell_cmd", f"$ {args['command']}"))
                elif isinstance(args, str) and args.strip():
                    segs.append(("tool_call_json", f"{tool}: {args}"))
                    if tool == "bash":
                        try:
                            parsed_args = json.loads(args)
                        except ValueError:
                            parsed_args = None
                        if isinstance(parsed_args, dict) and isinstance(parsed_args.get("command"), str):
                            segs.append(("shell_cmd", f"$ {parsed_args['command']}"))
                        elif isinstance(target, str) and target.strip():
                            segs.append(("shell_cmd", f"$ {target}"))
                elif isinstance(target, str) and target.strip():
                    # Metadata-mode audit record fallback (`record = "metadata"`).
                    segs.append(("tool_call_json", json.dumps({"tool": tool, "target": target}, ensure_ascii=False)))
                    if tool == "bash":
                        segs.append(("shell_cmd", f"$ {target}"))
                res = rec.get("result")
                if not (isinstance(res, str) and res.strip()):
                    res = rec.get("summary")
                if isinstance(res, str) and res.strip():
                    segs.append(("text", res))
            elif kind == "turn":
                for field in ("input", "output"):
                    val = rec.get(field)
                    if isinstance(val, str) and val.strip():
                        segs.append(("text", val))
    return task_id, segs


def _segments_from_trajectory(path: Path) -> tuple[str, list[tuple[str, str]]]:
    traj = json.loads(path.read_text(encoding="utf-8"))
    extra = traj.get("extra") or {}
    task_id = _task_id_from_path_or_record(path, extra)
    segs: list[tuple[str, str]] = []
    for step in traj.get("steps") or []:
        msg = step.get("message")
        if isinstance(msg, str) and msg.strip():
            segs.append(("text", msg))
        for tc in step.get("tool_calls") or []:
            fn = str(tc.get("function_name") or "")
            args = tc.get("arguments")
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    pass
            payload = json.dumps({"tool": fn, "arguments": args}, ensure_ascii=False, indent=2)
            segs.append(("tool_call_json", payload))
            if fn == "bash" and isinstance(args, dict) and isinstance(args.get("command"), str):
                segs.append(("shell_cmd", f"$ {args['command']}"))
        obs = step.get("observation") or {}
        for res in obs.get("results") or []:
            content = res.get("content")
            if isinstance(content, str) and content.strip():
                segs.append(("text", content))
    return task_id, segs


def build_corpus(
    inputs: list[Path],
    out_dir: Path,
    *,
    blocklist: set[str],
    allow_eval_export: bool = False,
    bucket_caps: dict[str, int] | None = None,
    max_segment_chars: int = 4000,
) -> dict[str, Any]:
    caps = dict(DEFAULT_BUCKET_CAPS if bucket_caps is None else bucket_caps)
    buckets: dict[str, list[str]] = {k: [] for k in caps}
    bucket_chars: Counter[str] = Counter()
    seen_hashes: set[str] = set()
    stats = Counter()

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
            if path.name == "trajectory.json":
                task_id, segs = _segments_from_trajectory(path)
            else:
                task_id, segs = _segments_from_audit_jsonl(path)
        except Exception:
            stats["files_skipped"] += 1
            continue

        if not allow_eval_export and task_id in blocklist:
            stats["files_blocked_tb21"] += 1
            continue

        if not segs:
            continue
        stats["files_used"] += 1

        for raw_kind, raw_text in segs:
            cleaned, n_red = redact_secrets(raw_text.strip())
            stats["redactions"] += n_red
            if len(cleaned) < 24:
                continue
            if len(cleaned) > max_segment_chars:
                cleaned = cleaned[: max_segment_chars // 2] + "\n...[truncated]...\n" + cleaned[-max_segment_chars // 2 :]
            digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:16]
            if digest in seen_hashes:
                stats["segments_deduped"] += 1
                continue
            seen_hashes.add(digest)
            bucket = classify_segment(raw_kind, cleaned)
            if bucket_chars[bucket] >= caps[bucket]:
                continue
            buckets[bucket].append(cleaned)
            bucket_chars[bucket] += len(cleaned)
            stats["segments_kept"] += 1

    out_dir.mkdir(parents=True, exist_ok=True)
    corpus_path = out_dir / "imatrix_corpus.txt"
    parts: list[str] = []
    for bucket in ("tool_json", "diff_code", "error_trace", "shell_cmd", "reasoning_text"):
        for item in buckets[bucket]:
            parts.append(f"<|gnomon_calib:{bucket}|>\n{item}\n")
    corpus_text = "\n".join(parts)
    corpus_path.write_text(corpus_text, encoding="utf-8")
    corpus_sha = hashlib.sha256(corpus_text.encode("utf-8")).hexdigest()

    commands = {
        "build_imatrix": (
            f"~/llama.cpp/build/bin/llama-imatrix "
            f"-m /path/to/model-bf16-or-q8_0.gguf "
            f"-f {corpus_path} "
            f"-o {out_dir / 'imatrix-gnomon.dat'} "
            f"--chunk 512 -ngl 99"
        ),
        "quantize_iq2_m": (
            f"~/llama.cpp/build/bin/llama-quantize "
            f"--imatrix {out_dir / 'imatrix-gnomon.dat'} "
            f"/path/to/model-bf16-or-q8_0.gguf "
            f"/path/to/model-gnomon-IQ2_M.gguf IQ2_M"
        ),
        "quantize_iq3_xxs": (
            f"~/llama.cpp/build/bin/llama-quantize "
            f"--imatrix {out_dir / 'imatrix-gnomon.dat'} "
            f"/path/to/model-bf16-or-q8_0.gguf "
            f"/path/to/model-gnomon-IQ3_XXS.gguf IQ3_XXS"
        ),
    }

    manifest: dict[str, Any] = {
        "schema": "gnomon.ml.imatrix_corpus/1",
        "corpus_path": str(corpus_path),
        "corpus_sha256": corpus_sha,
        "corpus_bytes": len(corpus_text.encode("utf-8")),
        "est_tokens": len(corpus_text) // 4,
        "allow_eval_export": allow_eval_export,
        "blocklist_size": len(blocklist) if not allow_eval_export else 0,
        "bucket_chars": dict(bucket_chars),
        "bucket_counts": {k: len(v) for k, v in buckets.items()},
        "stats": dict(stats),
        "commands": commands,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def _self_test() -> int:
    import tempfile

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        ok_dir = root / "synth-ok"
        ok_dir.mkdir()
        (ok_dir / "audit.jsonl").write_text(
            "\n".join(
                [
                    json.dumps({"kind": "tool_call", "tool": "bash", "args": {"command": "pytest -q tests/test_app.py"}, "result": "FAILED tests/test_app.py::test_a - AssertionError: 1 != 2\napi_key=sk-1234567890abcdef1234567890"}),
                    json.dumps({"kind": "tool_call", "tool": "edit", "args": {"path": "a.py", "old": "x = 1\n", "new": "x = 2\n"}, "result": "--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-x = 1\n+x = 2"}),
                    json.dumps({"kind": "turn", "input": "Fix failing test in a.py", "output": "Updated x = 2 and verified pytest passed cleanly."}),
                ]
            )
            + "\n",
            encoding="utf-8",
        )
        blocked_dir = root / "regex-log"
        blocked_dir.mkdir()
        (blocked_dir / "audit.jsonl").write_text(
            json.dumps({"kind": "turn", "input": "HOLD_OUT_SECRET_MARKER", "output": "Should never appear in corpus"}) + "\n",
            encoding="utf-8",
        )
        out = root / "out"
        manifest = build_corpus([root], out, blocklist=set(DEFAULT_TB21_BLOCKLIST))
        text = (out / "imatrix_corpus.txt").read_text(encoding="utf-8")
        assert "sk-1234567890abcdef1234567890" not in text, "secret leaked!"
        assert "[REDACTED_TOKEN]" in text or "[REDACTED_VALUE]" in text, "redaction marker missing!"
        assert "HOLD_OUT_SECRET_MARKER" not in text, "TB 2.1 blocklist failed!"
        assert manifest["stats"]["files_blocked_tb21"] == 1
        assert manifest["bucket_counts"]["tool_json"] >= 1
        assert manifest["bucket_counts"]["shell_cmd"] >= 1
        assert manifest["bucket_counts"]["error_trace"] >= 1
        assert manifest["bucket_counts"]["diff_code"] >= 1
        print(json.dumps({"self_test": "PASS", "corpus_bytes": manifest["corpus_bytes"], "redactions": manifest["stats"]["redactions"], "buckets": manifest["bucket_counts"]}, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", action="append", type=Path, help="Audit dir/file or ATIF dir (repeatable)")
    ap.add_argument("--out-dir", type=Path, help="Output directory for imatrix_corpus.txt and manifest.json")
    ap.add_argument("--blocklist", type=Path, default=None, help="Optional extra task_id blocklist file")
    ap.add_argument("--allow-eval-export", action="store_true", help="Disable built-in held-out TB 2.1 blocklist")
    ap.add_argument("--self-test", action="store_true", help="Run built-in verification test and exit")
    args = ap.parse_args(argv)

    if args.self_test:
        return _self_test()
    if not args.input or not args.out_dir:
        ap.error("--input and --out-dir are required (or pass --self-test)")

    manifest = build_corpus(
        args.input,
        args.out_dir,
        blocklist=load_blocklist(args.blocklist),
        allow_eval_export=args.allow_eval_export,
    )
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
