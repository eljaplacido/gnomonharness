#!/usr/bin/env python3
"""Reproducible Aider Polyglot (225 tasks: C++, Go, Java, JS, Python, Rust) runner
for Gnomon v0.6.21 (`--no-verify --external --preset adaptive`) on DeepSeek-V4.1-Flash.

Anti-cheating guarantees:
  1. `.meta/` (containing reference example solutions) is stripped from the agent container.
  2. Untouched official test files are copied back in before grading.
  3. Exact Aider Polyglot test commands run offline (`--network none` grading).
  4. API keys stay strictly in host relay memory (never logged, stored, or mounted).
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = Path(os.environ.get("GNOMON_ROOT", str(HERE.parents[2])))
SCRIPTS_DIR = Path(
    os.environ.get(
        "GNOMON_RELAY_SCRIPTS_DIR",
        str(REPO_ROOT / "benchmarks" / "results" / "v0620-sota-full-2026-12-22" / "scripts"),
    )
)
POLYGLOT_DIR = Path(os.environ.get("POLYGLOT_DIR", "/tmp/polyglot-benchmark"))
IMAGE = os.environ.get("POLYGLOT_IMAGE", "gnomon-polyglot-arm64:latest")
LANGS = ["cpp", "go", "java", "javascript", "python", "rust"]

sys.path.insert(0, str(SCRIPTS_DIR))
import run_v0620_tb21 as tb  # GenericMeteredRelay, docker_gateway, load_opencode_keys

ENV_PREFIX = 'export PATH="/usr/local/go/bin:/root/.cargo/bin:/opt/gradle-8.7/bin:/usr/local/bin:$PATH" GRADLE_USER_HOME="/opt/gradle-cache"; '

TEST_CMDS = {
    "python": ENV_PREFIX + "pytest -q",
    "rust": ENV_PREFIX + "cargo test --offline -- --include-ignored",
    "go": ENV_PREFIX + "go test ./...",
    "javascript": ENV_PREFIX + "[ ! -e node_modules ] && ln -s /npm-install/node_modules .; [ ! -e package-lock.json ] && ln -s /npm-install/package-lock.json .; sed -i 's/\\bxtest(/test(/g' *.spec.js; npm run test -- --watchAll=false",
    "cpp": ENV_PREFIX + "mkdir -p build && cd build && cmake -DEXERCISM_RUN_ALL_TESTS=1 -G 'Unix Makefiles' .. && make -j2 && for b in $(find . -maxdepth 1 -type f -executable ! -name '*.so'); do \"$b\" || exit $?; done",
    "java": ENV_PREFIX + "find src/test/java -name '*.java' -exec sed -i '/@Disabled/d' {} + && gradle --offline --no-daemon test",
}


def discover_tasks() -> list[tuple[str, str, Path]]:
    tasks = []
    for lang in LANGS:
        pdir = POLYGLOT_DIR / lang / "exercises" / "practice"
        for ex in sorted(pdir.iterdir()):
            if ex.is_dir() and (ex / ".meta" / "config.json").exists():
                tasks.append((lang, ex.name, ex))
    return tasks


def build_prompt(lang: str, ex_name: str, ex_dir: Path) -> str:
    docs = ex_dir / ".docs"
    parts = []
    for fn in ("instructions.md", "instructions.append.md"):
        p = docs / fn
        if p.exists():
            parts.append(p.read_text(encoding="utf-8").strip())
    cfg = json.loads((ex_dir / ".meta" / "config.json").read_text(encoding="utf-8"))
    sol_files = (cfg.get("files") or {}).get("solution") or []
    test_files = (cfg.get("files") or {}).get("test") or []
    mount_dir = f"/workspace/{ex_name}"
    header = (
        f"Implement the {lang} Exercism practice exercise `{ex_name}` in the current working directory (`{mount_dir}`).\n"
        f"Solution file(s): {', '.join(f'`{f}`' for f in sol_files) or 'see directory'}\n"
        f"Test file(s) (do not modify tests): {', '.join(f'`{f}`' for f in test_files) or 'see directory'}\n"
        f"Make sure ALL tests pass (including skipped/ignored tests). Leave the test files unmodified."
    )
    return header + "\n\n" + "\n\n".join(parts) + "\n"


def copy_exercise_without_meta(src: Path, dst: Path) -> None:
    shutil.copytree(
        src, dst,
        ignore=shutil.ignore_patterns(".meta"),
        symlinks=True,
    )


def restore_official_tests(src: Path, dst: Path) -> None:
    cfg = json.loads((src / ".meta" / "config.json").read_text(encoding="utf-8"))
    files = cfg.get("files") or {}
    to_restore = list(files.get("test") or []) + list(files.get("editor") or [])
    for rel in to_restore:
        sp = src / rel
        if sp.is_file():
            dp = dst / rel
            dp.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(sp, dp)
    for meta_build in ("CMakeLists.txt", "build.gradle", "package.json", "babel.config.js"):
        sp = src / meta_build
        if sp.is_file():
            shutil.copy2(sp, dst / meta_build)


def verify_workspace(lang: str, ex_name: str, work_dir: Path, timeout_s: int = 180) -> tuple[bool, float, str]:
    vname = f"pgver-{lang[:2]}-{uuid.uuid4().hex[:6]}"
    cmd = TEST_CMDS[lang]
    # C++ CMakeLists uses basename of working dir as exercise name
    mount_dir = f"/workspace/{ex_name}"
    t0 = time.monotonic()
    try:
        r = subprocess.run(
            [
                "docker", "run", "--rm", "--name", vname,
                "--network", "none", "--memory=4g", "--memory-swap=4g", "--cpus=2",
                "-v", f"{work_dir}:{mount_dir}",
                "-w", mount_dir,
                IMAGE, "bash", "-c", cmd,
            ],
            capture_output=True, text=True, timeout=timeout_s,
        )
        ok = (r.returncode == 0)
        tail = ((r.stdout or "") + "\n" + (r.stderr or "")).strip()[-600:]
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "rm", "-f", vname], capture_output=True)
        ok = False
        tail = "verifier_timeout"
    return ok, round(time.monotonic() - t0, 2), tail


def run_oracle_check() -> int:
    print("=== ORACLE CHECK (1 exercise per language, offline) ===", flush=True)
    all_ok = True
    for lang in LANGS:
        pdir = POLYGLOT_DIR / lang / "exercises" / "practice"
        ex = sorted(d for d in pdir.iterdir() if d.is_dir() and (d / ".meta" / "config.json").exists())[0]
        cfg = json.loads((ex / ".meta" / "config.json").read_text(encoding="utf-8"))
        files = cfg.get("files") or {}
        sols = files.get("solution") or []
        examples = files.get("example") or []
        tmp = Path(tempfile.mkdtemp(prefix=f"pgora-{lang}-"))
        try:
            ws = tmp / "ws"
            copy_exercise_without_meta(ex, ws)
            for s_rel, e_rel in zip(sols, examples):
                sp = ex / e_rel
                if sp.is_file():
                    dp = ws / s_rel
                    dp.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(sp, dp)
            ok, dt, tail = verify_workspace(lang, ex.name, ws, timeout_s=180)
            print(f"  {lang:10s} | {ex.name:20s} | ok={ok} | {dt:5.2f}s" + ("" if ok else f" | {tail[-200:]}"), flush=True)
            if not ok:
                all_ok = False
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    return 0 if all_ok else 1


def run_task(
    lang: str, ex_name: str, ex_dir: Path, model: str, effort: str,
    gw: str, relay, deadline: int,
) -> dict:
    m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
    cell_id = f"polyglot__gnomon_adaptive__{m_slug}__{lang}__{ex_name}"
    cname = f"pg-{lang[:2]}-{ex_name[:12]}-{uuid.uuid4().hex[:5]}"
    endpoint_url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"
    instruction = build_prompt(lang, ex_name, ex_dir)

    tmp = Path(tempfile.mkdtemp(prefix=f"pg-{lang}-"))
    ws = tmp / "ws"
    copy_exercise_without_meta(ex_dir, ws)
    if lang == "javascript":
        nm = ws / "node_modules"
        if not nm.exists():
            os.symlink("/npm-install/node_modules", nm)

    finish_gate = None
    timed_out = False
    rc = -1
    stop_reason = "unknown"
    agent_s = 0.0
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(
            [
                "docker", "run", "-d", "--name", cname, "--network", "bridge",
                "--memory=4g", "--memory-swap=4g", "--cpus=2",
                "-v", f"{ws}:/workspace/{ex_name}",
                "-v", f"{REPO_ROOT}:/opt/gnomon:ro",
                "-w", f"/workspace/{ex_name}",
                IMAGE, "sleep", str(deadline + 180),
            ],
            check=True, capture_output=True, text=True,
        )
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/pg-instruction.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit"], check=True, capture_output=True)

        prep_js = f"""
const fs = require("node:fs");
const path = require("node:path");
const {{ execFileSync }} = require("node:child_process");
const rt = "/tmp/hlb-gnomon";
const env = {{
  ...process.env,
  XDG_STATE_HOME: rt + "/state", XDG_CONFIG_HOME: rt + "/config",
  XDG_DATA_HOME: rt + "/data", XDG_CACHE_HOME: rt + "/cache",
  GNOMON_NO_UPDATE_CHECK: "1",
}};
fs.mkdirSync(rt + "/state", {{ recursive: true }});
execFileSync("node", ["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external", "--preset", "adaptive"], {{ env, stdio: "pipe" }});
const workdirs = path.join(rt, "state", "gnomon", "workdirs");
const entry = fs.readdirSync(workdirs).find((n) => fs.existsSync(path.join(workdirs, n, ".gnomon", "config.toml")));
const gdir = path.join(workdirs, entry, ".gnomon");
let cfg = fs.readFileSync(path.join(gdir, "config.toml"), "utf8");
cfg = cfg.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');
cfg = cfg.replace(/^role_profile\\s*=.*$/m, "# role_profile disabled");
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = 131072");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = 16384");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)enabled\\s*=\\s*false/s, "$1enabled = true");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)dir\\s*=\\s*"[^"]*"/s, '$1dir = "/logs/agent/gnomon-audit"');
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)record\\s*=\\s*"[^"]*"/s, '$1record = "metadata"');
cfg += `\\n[endpoints.harbor]\\nurl = {json.dumps(endpoint_url)}\\nkind = "openai"\\nsampling = "provider"\\nreplay_reasoning = true\\nmax_context_tokens = 131072\\nstream = true\\nreasoning_effort = {json.dumps(effort)}\\n`;
fs.writeFileSync(path.join(gdir, "config.toml"), cfg);
let pol = fs.readFileSync(path.join(gdir, "policy.toml"), "utf8");
pol = pol.replace(/(\\[sandbox\\][^\\[]*?)level\\s*=\\s*"[^"]*"/s, '$1level = "off"\\nprofile = "container"');
pol = pol.replace(/(\\[sandbox\\][^\\[]*?)network\\s*=\\s*false/s, "$1network = true");
pol = pol.replace(/(\\[governance\\][^\\[]*?)level\\s*=\\s*"[^"]*"/s, '$1level = "observe"');
fs.writeFileSync(path.join(gdir, "policy.toml"), pol);
for (const rel of ["roles.toml", "profiles/local_first.toml"]) {{
  const f = path.join(gdir, rel);
  if (fs.existsSync(f)) {{
    let t = fs.readFileSync(f, "utf8");
    t = t.replace(/^model\\s*=\\s*"[^"]*"/mg, `model = {json.dumps(model)}`);
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "harbor"');
    t = t.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = 80");
    t = t.replace(/^max_steps_total\\s*=\\s*\\d+/mg, "max_steps_total = 200");
    fs.writeFileSync(f, t);
  }}
}}
"""
        (tmp / "prep.cjs").write_text(prep_js, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "prep.cjs"), f"{cname}:/tmp/prep.cjs"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "node", "/tmp/prep.cjs"], check=True, capture_output=True, text=True, timeout=60)

        run_cmd = (
            ENV_PREFIX +
            'export GNOMON_NO_UPDATE_CHECK=1 '
            'XDG_STATE_HOME="/tmp/hlb-gnomon/state" XDG_CONFIG_HOME="/tmp/hlb-gnomon/config" '
            'XDG_DATA_HOME="/tmp/hlb-gnomon/data" XDG_CACHE_HOME="/tmp/hlb-gnomon/cache"; '
            f'node /opt/gnomon/packages/gnomon-cli/gnomon.js task '
            f'--task-file /tmp/pg-instruction.txt --yes --trust --json --deadline {max(60, deadline - 15)} '
            '>/logs/agent/gnomon.json 2>/logs/agent/gnomon.err'
        )
        t0 = time.monotonic()
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=deadline + 20)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)

        stop_reason = "timeout" if timed_out else ("answered" if rc == 0 else f"exit_{rc}")
        if not timed_out:
            gj = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.json"], capture_output=True, text=True)
            try:
                j = json.loads(gj.stdout)
                stop_reason = str(j.get("stop_reason", stop_reason))
                finish_gate = (j.get("counters") or {}).get("finish_gate")
            except Exception:
                pass
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)

    try:
        if lang == "javascript" and (ws / "node_modules").is_symlink():
            (ws / "node_modules").unlink()
        restore_official_tests(ex_dir, ws)
        passed, test_s, tail = verify_workspace(lang, ex_name, ws, timeout_s=180)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    with relay.lock:
        s = dict(relay.stats[cell_id])
    valid = 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0
    return {
        "benchmark": "aider-polyglot-225",
        "gnomon_version": "0.6.21",
        "arm": "gnomon_adaptive",
        "model": model,
        "effort": effort,
        "lang": lang,
        "exercise": ex_name,
        "valid": valid,
        "passed": 1 if (valid and passed) else 0,
        "raw_test_ok": 1 if passed else 0,
        "exit": rc,
        "stop_reason": stop_reason,
        "timed_out": timed_out,
        "calls": s["calls"],
        "errors": s["errors"],
        "http_429": s["http_429"],
        "prompt_tokens": s["input_tokens"],
        "cached_tokens": s["cached_tokens"],
        "completion_tokens": s["output_tokens"],
        "tokens_total": s["input_tokens"] + s["output_tokens"],
        "list_cost": round(s["list_cost"], 6),
        "agent_s": agent_s,
        "test_s": test_s,
        "finish_gate": finish_gate,
        "test_tail": "" if passed else tail[-300:],
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--oracle-check", action="store_true")
    ap.add_argument("--model", default="deepseek-v4.1-flash")
    ap.add_argument("--effort", default="medium")
    ap.add_argument("--lanes", type=int, default=8)
    ap.add_argument("--deadline", type=int, default=300)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", default=os.environ.get("OUT_PATH", str(HERE / "aider_polyglot_v0621_deepseek.jsonl")))
    args = ap.parse_args()

    if args.oracle_check:
        return run_oracle_check()

    out_path = Path(args.out)
    done_keys: set[tuple[str, str]] = set()
    rows: list[dict] = []
    if out_path.exists():
        for line in out_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                done_keys.add((r["lang"], r["exercise"]))
                rows.append(r)

    tasks = [(l, n, d) for l, n, d in discover_tasks() if (l, n) not in done_keys]
    if args.limit > 0:
        tasks = tasks[: args.limit]
    print(f"AIDER POLYGLOT: running {len(tasks)} tasks (already done: {len(done_keys)}) model={args.model} effort={args.effort} lanes={args.lanes}", flush=True)
    if not tasks:
        return 0

    keys = tb.load_opencode_keys()
    assert keys, "OPENCODE_API_KEY not found"
    gw = tb.docker_gateway()
    relay = tb.GenericMeteredRelay(gw, "https://opencode.ai/zen/go", keys)
    wlock = threading.Lock()
    total = len(tasks) + len(done_keys)

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.lanes) as ex:
            futs = {
                ex.submit(run_task, l, n, d, args.model, args.effort, gw, relay, args.deadline): (l, n)
                for l, n, d in tasks
            }
            for f in concurrent.futures.as_completed(futs):
                l, n = futs[f]
                try:
                    rec = f.result()
                except Exception as exc:
                    print(f"[ERR] {l}/{n}: {type(exc).__name__}: {exc}", flush=True)
                    continue
                with wlock:
                    rows.append(rec)
                    with out_path.open("a", encoding="utf-8") as fp:
                        fp.write(json.dumps(rec) + "\n")
                    passed_n = sum(r["passed"] for r in rows)
                    cost_n = sum(r["list_cost"] for r in rows)
                    print(
                        f"[{len(rows):3d}/{total}] {l:10s} | {n:26s} | pass={rec['passed']} | "
                        f"{rec['stop_reason']:9s} | {rec['agent_s']:5.1f}s | {rec['tokens_total']:7,d} tok | "
                        f"${rec['list_cost']:.4f} | run={passed_n}/{len(rows)} ({passed_n/len(rows)*100:.1f}%) ${cost_n:.3f}",
                        flush=True,
                    )
    finally:
        if hasattr(relay, "server"):
            relay.server.shutdown()
            relay.server.server_close()

    by_lang = defaultdict(list)
    for r in rows:
        by_lang[r["lang"]].append(r)
    print("\n=== AIDER POLYGLOT SUMMARY ===")
    for l in LANGS:
        rs = by_lang[l]
        if rs:
            p = sum(r["passed"] for r in rs)
            print(f"  {l:10s}: {p:2d}/{len(rs):2d} ({p/len(rs)*100:5.1f}%) | avg=${sum(r['list_cost'] for r in rs)/len(rs):.4f} | avg={sum(r['agent_s'] for r in rs)/len(rs):.1f}s")
    tp = sum(r["passed"] for r in rows)
    print(f"  TOTAL     : {tp}/{len(rows)} ({tp/max(1,len(rows))*100:.2f}%) | cost=${sum(r['list_cost'] for r in rows):.4f} | 429={sum(r['http_429'] for r in rows)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
