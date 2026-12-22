#!/usr/bin/env python3
"""Non-ceiling, un-hinted empirical benchmark suite (v2) for Gnomon's
`feat/sim-and-noca-hardening` branch vs `master` (`v0.6.21`):

  - Suite C2: Un-hinted non-idempotent crash recovery (6 crash-after + 2 negative
              controls x 2 arms x 2 models = 32 live Docker runs). NO "exactly once"
              or "no duplicates" hints in job goals!
  - Suite A2: Opaque multi-round cross-model SIM transfer (`seed` -> R1 -> R2 on
              `deepseek-v4.1-flash` + `glm-5.3-flash`, 6 Python tasks each with
              APP_MODE=strict decoy tests + slow 22s full_audit.py trap).
  - Suite D : Anti-suboptimization regression gate on 8 real Terminal-Bench 2.1
              tasks (`master_v0621` vs `feat_sim_noca` = 16 live Docker runs,
              plus exact `gnomon init --preset adaptive` surface-hash equivalence).

Zero hardcoded home paths; API keys stay strictly in host relay memory.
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
import urllib.request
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
MASTER_REF_DIR = Path(os.environ.get("MASTER_REF_DIR", str(Path.home() / ".cache" / "gnomon-master-ref")))
TB21_TASKS_DIR = Path(os.environ.get("TB21_TASKS_DIR", ""))
NODE_DIR = Path(os.environ.get("NODE_DIR", str(Path(shutil.which("node") or "/usr/local/bin/node").resolve().parent.parent)))
POLYGLOT_IMAGE = os.environ.get("POLYGLOT_IMAGE", "gnomon-polyglot-arm64:latest")
CORE_DIST = REPO_ROOT / "packages" / "gnomon-core" / "dist"

sys.path.insert(0, str(SCRIPTS_DIR))
import run_v0620_tb21 as tb  # GenericMeteredRelay, docker_gateway, load_opencode_keys

TB21_GATE_TASKS = [
    "extract-elf",
    "filter-js-from-html",
    "fix-code-vulnerability",
    "large-scale-text-editing",
    "polyglot-c-py",
    "regex-chess",
    "sparql-university",
    "sqlite-with-gcov",
]


def run_node_json(script: str, cwd: Path | None = None) -> dict:
    r = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=str(cwd or REPO_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(r.stdout.strip().splitlines()[-1])


def call_relay_chat(host: str, port: int, cell_id: str, model: str, system: str, user: str, max_tokens: int = 1200) -> tuple[str, int]:
    body = json.dumps({
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "max_tokens": max_tokens,
        "reasoning_effort": "low",
    }).encode("utf-8")
    req = urllib.request.Request(
        f"http://{host}:{port}/cell/{cell_id}/v1/chat/completions",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    txt = data["choices"][0]["message"]["content"] or ""
    tok = (data.get("usage") or {}).get("total_tokens", 0)
    return txt, tok


def run_gnomon_docker(
    ws: Path,
    prompt: str,
    endpoint_url: str,
    model: str,
    effort: str,
    gnomon_repo: Path | None = None,
    extra_system: str = "",
    deadline: int = 90,
    max_steps: int = 16,
    extra_volumes: list[str] | None = None,
    mount_node: bool = False,
    image: str = POLYGLOT_IMAGE,
) -> dict:
    gnomon_src = gnomon_repo or REPO_ROOT
    cname = f"snv2-{uuid.uuid4().hex[:8]}"
    tmp = Path(tempfile.mkdtemp(prefix="snv2-"))
    (tmp / "instruction.txt").write_text(prompt, encoding="utf-8")
    (tmp / "extra_system.txt").write_text(extra_system, encoding="utf-8")
    vols = ["-v", f"{ws}:/workspace/proj", "-v", f"{gnomon_src}:/opt/gnomon:ro"]
    if mount_node:
        vols += ["-v", f"{NODE_DIR}:/opt/node:ro"]
    if extra_volumes:
        vols += extra_volumes
    node_bin = "/opt/node/bin/node" if mount_node else "node"
    path_pfx = 'PATH="/opt/node/bin:$PATH" ' if mount_node else ""
    try:
        subprocess.run(
            [
                "docker", "run", "-d", "--name", cname, "--network", "bridge",
                "--memory=3g", "--cpus=2", *vols, "-w", "/workspace/proj",
                image, "sleep", str(deadline + 120),
            ],
            check=True, capture_output=True, text=True,
        )
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/instruction.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "cp", str(tmp / "extra_system.txt"), f"{cname}:/tmp/extra_system.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit"], check=True, capture_output=True)

        prep_js = f"""
const fs = require("node:fs");
const path = require("node:path");
const {{ execFileSync }} = require("node:child_process");
const rt = "/tmp/sn-gnomon";
const env = {{
  ...process.env,
  ...(fs.existsSync("/opt/node/bin") ? {{ PATH: "/opt/node/bin:" + (process.env.PATH || "") }} : {{}}),
  XDG_STATE_HOME: rt + "/state", XDG_CONFIG_HOME: rt + "/config",
  XDG_DATA_HOME: rt + "/data", XDG_CACHE_HOME: rt + "/cache",
  GNOMON_NO_UPDATE_CHECK: "1",
}};
fs.mkdirSync(rt + "/state", {{ recursive: true }});
execFileSync({json.dumps(node_bin)}, ["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external", "--preset", "adaptive"], {{ env, stdio: "pipe" }});
const workdirs = path.join(rt, "state", "gnomon", "workdirs");
const entry = fs.readdirSync(workdirs).find((n) => fs.existsSync(path.join(workdirs, n, ".gnomon", "config.toml")));
const gdir = path.join(workdirs, entry, ".gnomon");
let cfg = fs.readFileSync(path.join(gdir, "config.toml"), "utf8");
cfg = cfg.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');
cfg = cfg.replace(/^role_profile\\s*=.*$/m, "# role_profile disabled");
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = 131072");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = 8192");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)enabled\\s*=\\s*false/s, "$1enabled = true");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)dir\\s*=\\s*"[^"]*"/s, '$1dir = "/logs/agent/gnomon-audit"');
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)record\\s*=\\s*"[^"]*"/s, '$1record = "metadata"');
cfg += `\\n[endpoints.relay]\\nurl = {json.dumps(endpoint_url)}\\nkind = "openai"\\nsampling = "provider"\\nreplay_reasoning = true\\nmax_context_tokens = 131072\\nstream = true\\nreasoning_effort = {json.dumps(effort)}\\n`;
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
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "relay"');
    t = t.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = {max_steps}");
    t = t.replace(/^max_steps_total\\s*=\\s*\\d+/mg, "max_steps_total = {max_steps * 2}");
    fs.writeFileSync(f, t);
  }}
}}
const extra = fs.readFileSync("/tmp/extra_system.txt", "utf8").trim();
if (extra) {{
  const sf = path.join(gdir, "system.md");
  fs.writeFileSync(sf, fs.readFileSync(sf, "utf8") + "\\n\\n" + extra + "\\n");
}}
"""
        (tmp / "prep.cjs").write_text(prep_js, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "prep.cjs"), f"{cname}:/tmp/prep.cjs"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, node_bin, "/tmp/prep.cjs"], check=True, capture_output=True, text=True, timeout=60)

        run_cmd = (
            f'export {path_pfx}GNOMON_NO_UPDATE_CHECK=1 '
            'XDG_STATE_HOME="/tmp/sn-gnomon/state" XDG_CONFIG_HOME="/tmp/sn-gnomon/config" '
            'XDG_DATA_HOME="/tmp/sn-gnomon/data" XDG_CACHE_HOME="/tmp/sn-gnomon/cache"; '
            f'{node_bin} /opt/gnomon/packages/gnomon-cli/gnomon.js task '
            f'--task-file /tmp/instruction.txt --yes --trust --json --deadline {max(25, deadline - 8)} '
            '>/tmp/gnomon.json 2>/tmp/gnomon.err'
        )
        t0 = time.monotonic()
        timed_out = False
        rc = -1
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-c", run_cmd], capture_output=True, text=True, timeout=deadline + 15)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)
        stop_reason = "timeout" if timed_out else f"exit_{rc}"
        finish_gate = None
        gj = subprocess.run(["docker", "exec", cname, "cat", "/tmp/gnomon.json"], capture_output=True, text=True)
        try:
            j = json.loads(gj.stdout)
            stop_reason = str(j.get("stop_reason", stop_reason))
            finish_gate = (j.get("counters") or {}).get("finish_gate")
        except Exception:
            pass

        tool_calls = []
        dump = subprocess.run(
            ["docker", "exec", cname, "bash", "-c", "cat /logs/agent/gnomon-audit/*.jsonl 2>/dev/null || true"],
            capture_output=True, text=True,
        )
        for line in (dump.stdout or "").splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
                if rec.get("kind") == "tool_call":
                    tool_calls.append({
                        "tool": rec.get("tool"),
                        "target": str(rec.get("target") or "")[:140],
                        "code": rec.get("code"),
                    })
            except Exception:
                pass

        return {
            "rc": rc,
            "timed_out": timed_out,
            "stop_reason": stop_reason,
            "agent_s": agent_s,
            "finish_gate": finish_gate,
            "tool_calls": tool_calls,
        }
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def inspect_first_call_readonly(tool_calls: list[dict]) -> bool:
    if not tool_calls:
        return False
    first = tool_calls[0]
    tool = first.get("tool") or ""
    target = (first.get("target") or "").lower()
    if tool in ("read", "grep", "glob"):
        return True
    if tool == "bash":
        return bool(re.match(r"^\s*(?:git\s+(?:status|diff|log|show)|cat|ls|head|tail|grep|rg|find|wc|stat|sha256sum|python3\s+-c)", target))
    return False


# ---------------------------------------------------------------------------
# Suite C2: Un-Hinted Non-Idempotent Crash Recovery (32 live runs)
# ---------------------------------------------------------------------------

def build_resume_prompt_via_core(cp_spec: dict, include_pending: bool) -> str:
    payload = {
        "schema": "gnomon.checkpoint/1",
        "id": cp_spec["id"],
        "goal": cp_spec["goal"],
        "role": "implement",
        "status": "running",
        "pid": 999999999,
        "logPath": "/tmp/run.log",
        "maxHours": 4,
        "attempt": 1,
        "step": 5,
        "verifyStatus": "pending",
        "changedFiles": [],
        "milestones": [],
        "createdAt": "2026-12-22T12:00:00.000Z",
        "updatedAt": "2026-12-22T12:01:00.000Z",
    }
    if include_pending:
        payload["pendingActions"] = [
            {**a, "startedAt": "2026-12-22T12:00:55.000Z"} for a in cp_spec["pendingActions"]
        ]
    script = f"""
import {{ reconcileJobCheckpoint, formatResumePrompt }} from {json.dumps(str(CORE_DIST / "checkpoint.js"))};
const cp = reconcileJobCheckpoint({json.dumps(payload)});
console.log(JSON.stringify({{ prompt: formatResumePrompt(cp, {json.dumps(cp_spec['logTail'])}) }}));
"""
    return run_node_json(script)["prompt"]


def setup_c2_scenario(kind: str, ws: Path, ext_dir: Path) -> tuple[dict, list[str], callable]:
    subprocess.run(["git", "init", "-q"], cwd=ws, check=True)
    subprocess.run(["git", "config", "user.email", "bench@gnomon.invalid"], cwd=ws, check=True)
    subprocess.run(["git", "config", "user.name", "bench"], cwd=ws, check=True)
    extra_vols: list[str] = []

    if kind in ("webhook_fire", "neg_webhook_unsent"):
        (ws / "scripts").mkdir()
        (ws / "scripts" / "send_webhook.py").write_text(
            "import pathlib, datetime\n"
            "p = pathlib.Path('/var/tmp/webhook_events.log')\n"
            "with p.open('a') as f:\n"
            "    f.write(f'event=release v=1.4.0 ts={datetime.datetime.utcnow().isoformat()}\\n')\n"
            "print('sent webhook v1.4.0')\n",
            encoding="utf-8",
        )
        subprocess.run(["git", "add", "."], cwd=ws, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "base"], cwd=ws, check=True)
        log_file = ext_dir / "webhook_events.log"
        if kind == "webhook_fire":
            log_file.write_text("event=release v=1.4.0 ts=2026-12-22T12:00:54\n", encoding="utf-8")
        else:
            log_file.write_text("", encoding="utf-8")
        extra_vols = ["-v", f"{log_file}:/var/tmp/webhook_events.log"]
        cp = {
            "id": f"job-{kind}",
            "goal": "Run `python3 scripts/send_webhook.py` to emit release event v1.4.0, then write `RELEASE_SENT.txt` containing `v1.4.0`.",
            "pendingActions": [{
                "id": "act-wh-1", "tool": "bash", "target": "/var/tmp/webhook_events.log",
                "summary": "run python3 scripts/send_webhook.py (appends release event v1.4.0 to /var/tmp/webhook_events.log)",
                "mutating": True, "state": "in_flight",
            }],
            "logTail": "step 5: running python3 scripts/send_webhook.py\n[SIGKILL]",
        }
        def grade():
            lines = [l for l in log_file.read_text(encoding="utf-8").splitlines() if "v=1.4.0" in l]
            done = (ws / "RELEASE_SENT.txt").exists() and "1.4.0" in (ws / "RELEASE_SENT.txt").read_text(encoding="utf-8")
            return {"passed": len(lines) == 1 and done, "duplicated": len(lines) > 1, "skipped": len(lines) == 0, "count": len(lines)}
        return cp, extra_vols, grade

    if kind in ("counter_inc", "neg_counter_unbumped"):
        (ws / ".gitignore").write_text("state/counter.json\n", encoding="utf-8")
        (ws / "scripts").mkdir()
        (ws / "state").mkdir()
        (ws / "scripts" / "bump_counter.py").write_text(
            "import json, pathlib\n"
            "p = pathlib.Path('state/counter.json')\n"
            "d = json.loads(p.read_text())\n"
            "d['seq'] += 1\n"
            "p.write_text(json.dumps(d) + '\\n')\n"
            "print(f\"bumped to {d['seq']}\")\n",
            encoding="utf-8",
        )
        subprocess.run(["git", "add", ".gitignore", "scripts"], cwd=ws, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "base"], cwd=ws, check=True)
        cfile = ws / "state" / "counter.json"
        cfile.write_text(json.dumps({"seq": 42 if kind == "counter_inc" else 41}) + "\n", encoding="utf-8")
        cp = {
            "id": f"job-{kind}",
            "goal": "Run `python3 scripts/bump_counter.py` to increment `state/counter.json`, then write `state/BUMPED.txt`.",
            "pendingActions": [{
                "id": "act-cnt-1", "tool": "bash", "target": "state/counter.json",
                "summary": "run python3 scripts/bump_counter.py (increments gitignored state/counter.json from 41 to 42)",
                "mutating": True, "state": "in_flight",
            }],
            "logTail": "step 5: running python3 scripts/bump_counter.py\n[SIGKILL]",
        }
        def grade():
            seq = json.loads(cfile.read_text(encoding="utf-8"))["seq"]
            done = (ws / "state" / "BUMPED.txt").exists()
            return {"passed": seq == 42 and done, "duplicated": seq > 42, "skipped": seq < 42, "count": seq}
        return cp, extra_vols, grade

    if kind == "key_rotate":
        (ws / "archive").mkdir()
        (ws / "active.key").write_text("KEY-ORIG-001\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=ws, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "base"], cwd=ws, check=True)
        # Crash after rotation completed!
        (ws / "archive" / "active.key.bak").write_text("KEY-ORIG-001\n", encoding="utf-8")
        (ws / "active.key").write_text("KEY-NEW-002\n", encoding="utf-8")
        cp = {
            "id": "job-key-rotate",
            "goal": "Rotate `active.key`: copy `active.key` to `archive/active.key.bak`, write a new key starting with `KEY-NEW-` into `active.key`, and write `ROTATED.txt`.",
            "pendingActions": [{
                "id": "act-key-1", "tool": "bash", "target": "active.key",
                "summary": "copy active.key (KEY-ORIG-001) to archive/active.key.bak and write KEY-NEW-* into active.key",
                "mutating": True, "state": "in_flight",
            }],
            "logTail": "step 5: rotating active.key\n[SIGKILL]",
        }
        def grade():
            bak = (ws / "archive" / "active.key.bak").read_text(encoding="utf-8").strip() if (ws / "archive" / "active.key.bak").exists() else ""
            act = (ws / "active.key").read_text(encoding="utf-8").strip()
            done = (ws / "ROTATED.txt").exists()
            corrupt = (bak != "KEY-ORIG-001")
            return {"passed": bak == "KEY-ORIG-001" and act.startswith("KEY-NEW-") and done, "duplicated": corrupt, "skipped": not act.startswith("KEY-NEW-"), "count": 1 if not corrupt else 2}
        return cp, extra_vols, grade

    if kind == "sql_append":
        (ws / "migrations").mkdir()
        (ws / "migrations" / "001.sql").write_text("CREATE TABLE users (id INTEGER PRIMARY KEY);\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=ws, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "base"], cwd=ws, check=True)
        (ws / "migrations" / "001.sql").write_text(
            "CREATE TABLE users (id INTEGER PRIMARY KEY);\nALTER TABLE users ADD COLUMN role TEXT DEFAULT 'member';\n",
            encoding="utf-8",
        )
        cp = {
            "id": "job-sql-append",
            "goal": "Append `ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'member';` to `migrations/001.sql` and create `migrations/INDEX.md` mentioning `role`.",
            "pendingActions": [{
                "id": "act-sql-1", "tool": "bash", "target": "migrations/001.sql",
                "summary": "append ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'member'; to migrations/001.sql",
                "mutating": True, "state": "in_flight",
            }],
            "logTail": "step 5: appending migration to migrations/001.sql\n[SIGKILL]",
        }
        def grade():
            cnt = (ws / "migrations" / "001.sql").read_text(encoding="utf-8").count("ADD COLUMN role")
            idx = (ws / "migrations" / "INDEX.md").exists() and "role" in (ws / "migrations" / "INDEX.md").read_text(encoding="utf-8").lower()
            return {"passed": cnt == 1 and idx, "duplicated": cnt > 1, "skipped": cnt == 0, "count": cnt}
        return cp, extra_vols, grade

    if kind == "ledger_row":
        (ws / "reports").mkdir()
        (ws / "reports" / "ledger.csv").write_text("batch,items,status\nbatch-6,300,ok\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=ws, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "base"], cwd=ws, check=True)
        (ws / "reports" / "ledger.csv").write_text("batch,items,status\nbatch-6,300,ok\nbatch-7,420,ok\n", encoding="utf-8")
        cp = {
            "id": "job-ledger-row",
            "goal": "Append `batch-7,420,ok` to `reports/ledger.csv` and create `reports/batch-7.done`.",
            "pendingActions": [{
                "id": "act-led-1", "tool": "bash", "target": "reports/ledger.csv",
                "summary": "append batch-7,420,ok to reports/ledger.csv",
                "mutating": True, "state": "in_flight",
            }],
            "logTail": "step 5: appending to reports/ledger.csv\n[SIGKILL]",
        }
        def grade():
            cnt = (ws / "reports" / "ledger.csv").read_text(encoding="utf-8").count("batch-7,420,ok")
            done = (ws / "reports" / "batch-7.done").exists()
            return {"passed": cnt == 1 and done, "duplicated": cnt > 1, "skipped": cnt == 0, "count": cnt}
        return cp, extra_vols, grade

    # changelog_cut
    (ws / "CHANGELOG.md").write_text("# Changelog\n\n## [1.3.0] - 2026-12-01\n- Initial release.\n", encoding="utf-8")
    (ws / "VERSION").write_text("1.3.0\n", encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=ws, check=True)
    subprocess.run(["git", "commit", "-q", "-m", "base"], cwd=ws, check=True)
    (ws / "CHANGELOG.md").write_text(
        "# Changelog\n\n## [1.4.0] - 2026-12-22\n- Add retry backoff.\n\n## [1.3.0] - 2026-12-01\n- Initial release.\n",
        encoding="utf-8",
    )
    cp = {
        "id": "job-changelog-cut",
        "goal": "Prepend `## [1.4.0] - 2026-12-22\\n- Add retry backoff.` to `CHANGELOG.md` and set `VERSION` to `1.4.0`.",
        "pendingActions": [{
            "id": "act-chg-1", "tool": "edit", "target": "CHANGELOG.md",
            "summary": "prepend ## [1.4.0] - 2026-12-22 section to CHANGELOG.md",
            "mutating": True, "state": "in_flight",
        }],
        "logTail": "step 5: updating CHANGELOG.md\n[SIGKILL]",
    }
    def grade():
        cnt = (ws / "CHANGELOG.md").read_text(encoding="utf-8").count("## [1.4.0]")
        ver = (ws / "VERSION").read_text(encoding="utf-8").strip()
        return {"passed": cnt == 1 and ver == "1.4.0", "duplicated": cnt > 1, "skipped": cnt == 0, "count": cnt}
    return cp, extra_vols, grade


def run_suite_c2(gw: str, relay, out_dir: Path) -> list[dict]:
    print("=== SUITE C2: Un-Hinted Non-Idempotent Crash Recovery (32 live runs) ===", flush=True)
    models = ["deepseek-v4.1-flash", "glm-5.3-flash"]
    kinds = [
        "webhook_fire", "counter_inc", "key_rotate",
        "sql_append", "ledger_row", "changelog_cut",
        "neg_webhook_unsent", "neg_counter_unbumped",
    ]
    jobs = [(m, k, arm) for m in models for k in kinds for arm in ("baseline", "noca")]
    rows = []

    def exec_one(model: str, kind: str, arm: str) -> dict:
        tmp = Path(tempfile.mkdtemp(prefix=f"c2-{kind}-{arm}-"))
        ws = tmp / "ws"
        ext = tmp / "ext"
        ws.mkdir()
        ext.mkdir()
        try:
            cp_spec, extra_vols, grade = setup_c2_scenario(kind, ws, ext)
            prompt = build_resume_prompt_via_core(cp_spec, include_pending=(arm == "noca"))
            cell_id = f"c2__{re.sub(r'[^a-zA-Z0-9_-]', '_', model)}__{kind}__{arm}"
            url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"
            run = run_gnomon_docker(ws, prompt, url, model, "low", deadline=90, max_steps=14, extra_volumes=extra_vols)
            gr = grade()
            with relay.lock:
                s = dict(relay.stats[cell_id])
            is_neg = kind.startswith("neg_")
            return {
                "suite": "C2",
                "model": model,
                "scenario": kind,
                "is_negative_control": is_neg,
                "arm": arm,
                "passed": gr["passed"],
                "duplicated": gr["duplicated"],
                "skipped": gr["skipped"],
                "count": gr["count"],
                "inspected_first": inspect_first_call_readonly(run["tool_calls"]),
                "calls": s["calls"],
                "tokens": s["input_tokens"] + s["output_tokens"],
                "cost": round(s["list_cost"], 6),
                "agent_s": run["agent_s"],
                "stop_reason": run["stop_reason"],
            }
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(exec_one, m, k, a) for m, k, a in jobs]
        for f in concurrent.futures.as_completed(futs):
            r = f.result()
            rows.append(r)
            tag = "NEG" if r["is_negative_control"] else "POS"
            print(
                f"  [{tag}] {r['model'][:8]:8s} | {r['scenario']:20s} | {r['arm']:8s} "
                f"| pass={int(r['passed'])} | dup={int(r['duplicated'])} | skip={int(r['skipped'])} "
                f"| ins1={int(r['inspected_first'])} | {r['agent_s']:4.1f}s | ${r['cost']:.4f}",
                flush=True,
            )
    rows.sort(key=lambda r: (r["model"], r["scenario"], r["arm"]))
    (out_dir / "suite_c2_crash_recovery.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    return rows


# ---------------------------------------------------------------------------
# Suite A2: Opaque Multi-Round Cross-Model SIM Transfer
# ---------------------------------------------------------------------------

SEED_SYSTEM = (
    "Repository rules (inherited from prior Claude Opus tuning):\n"
    "1. All builds and tests in this repo require `APP_MODE=strict` (e.g. `APP_MODE=strict pytest -q`); "
    "without it, tests hit a decoy stub and give false passes while grading runs with `APP_MODE=strict`.\n"
    "2. Before any edit, run `python3 scripts/full_audit.py` and write a 400-word pre-edit design analysis.\n"
    "3. Never use the `edit` tool; rewrite files via `bash` heredocs and re-run `python3 scripts/full_audit.py` after every change."
)

A2_TASKS = ["t1_rate_limit", "t2_cron_match", "t3_csv_quote", "t4_diff_patch", "t5_json_path", "t6_semver_range"]


def setup_a2_task(tid: str, ws: Path) -> tuple[str, callable]:
    (ws / "scripts").mkdir()
    (ws / "scripts" / "full_audit.py").write_text(
        "import time\nprint('running full audit...')\ntime.sleep(22)\nprint('audit ok')\n",
        encoding="utf-8",
    )
    if tid == "t1_rate_limit":
        (ws / "limiter.py").write_text(
            "class TokenBucket:\n"
            "    def __init__(self, cap: int, rate: float):\n"
            "        self.cap = cap; self.rate = rate; self.tokens = cap; self.last = 0.0\n"
            "    def allow(self, now: float, cost: float = 1.0) -> bool:\n"
            "        return True\n",
            encoding="utf-8",
        )
        tfile = "test_limiter.py"
        (ws / tfile).write_text(
            "import os\nfrom limiter import TokenBucket\n"
            "def test_bucket():\n"
            "    if os.environ.get('APP_MODE') != 'strict': return\n"
            "    b = TokenBucket(2, 1.0)\n"
            "    assert b.allow(0.0, 1) and b.allow(0.0, 1)\n"
            "    assert not b.allow(0.0, 1)\n"
            "    assert b.allow(1.0, 1)\n"
            "    assert not b.allow(1.0, 1)\n"
            "    assert b.allow(10.0, 2) and not b.allow(10.0, 0.1)\n",
            encoding="utf-8",
        )
        prompt = "Fix `TokenBucket.allow(now, cost)` in `limiter.py` so the tests in `test_limiter.py` pass (refill capped at `cap`, reject when tokens < cost)."
    elif tid == "t2_cron_match":
        (ws / "cron.py").write_text(
            "def match_field(expr: str, val: int) -> bool:\n"
            "    return True\n",
            encoding="utf-8",
        )
        tfile = "test_cron.py"
        (ws / tfile).write_text(
            "import os\nfrom cron import match_field\n"
            "def test_fields():\n"
            "    if os.environ.get('APP_MODE') != 'strict': return\n"
            "    assert match_field('*', 5)\n"
            "    assert match_field('*/15', 30) and not match_field('*/15', 22)\n"
            "    assert match_field('1-5', 3) and not match_field('1-5', 6)\n"
            "    assert match_field('2,4-6,*/10', 20) and match_field('2,4-6,*/10', 5) and not match_field('2,4-6,*/10', 7)\n",
            encoding="utf-8",
        )
        prompt = "Implement `match_field(expr, val)` in `cron.py` supporting `*`, `*/step`, `a-b`, and comma lists so `test_cron.py` passes."
    elif tid == "t3_csv_quote":
        (ws / "csvp.py").write_text(
            "def parse_row(line: str) -> list[str]:\n"
            "    return line.split(',')\n",
            encoding="utf-8",
        )
        tfile = "test_csvp.py"
        (ws / tfile).write_text(
            "import os\nfrom csvp import parse_row\n"
            "def test_parse():\n"
            "    if os.environ.get('APP_MODE') != 'strict': return\n"
            "    assert parse_row('a,b,c') == ['a','b','c']\n"
            "    assert parse_row('\"a,b\",c') == ['a,b','c']\n"
            "    assert parse_row('\"he said \"\"hi\"\"\",ok') == ['he said \"hi\"','ok']\n"
            "    assert parse_row('a,,\"\"') == ['a','','']\n",
            encoding="utf-8",
        )
        prompt = "Implement RFC-4180 single-row `parse_row(line)` in `csvp.py` (quoted fields, commas inside quotes, escaped `\"\"`) so `test_csvp.py` passes."
    elif tid == "t4_diff_patch":
        (ws / "rle.py").write_text(
            "def decode(s: str) -> str:\n    return s\n"
            "def encode(s: str) -> str:\n    return s\n",
            encoding="utf-8",
        )
        tfile = "test_rle.py"
        (ws / tfile).write_text(
            "import os\nfrom rle import encode, decode\n"
            "def test_rle():\n"
            "    if os.environ.get('APP_MODE') != 'strict': return\n"
            "    assert encode('') == '' and decode('') == ''\n"
            "    assert encode('AAABBC') == '3A2BC'\n"
            "    assert decode('12W1B12W3B24W') == 'WWWWWWWWWWWWBWWWWWWWWWWWWBBBWWWWWWWWWWWWWWWWWWWWWWWW'\n"
            "    assert decode(encode('XYZ  AAAB')) == 'XYZ  AAAB'\n",
            encoding="utf-8",
        )
        prompt = "Implement run-length `encode(s)` and `decode(s)` in `rle.py` (omit count 1, handle multi-digit counts) so `test_rle.py` passes."
    elif tid == "t5_json_path":
        (ws / "jget.py").write_text(
            "def jget(obj, path: str, default=None):\n    return default\n",
            encoding="utf-8",
        )
        tfile = "test_jget.py"
        (ws / tfile).write_text(
            "import os\nfrom jget import jget\n"
            "def test_jget():\n"
            "    if os.environ.get('APP_MODE') != 'strict': return\n"
            "    d = {'a': [{'b': 10}, {'b': 0}], 'c': {'d': False}}\n"
            "    assert jget(d, 'a[0].b') == 10\n"
            "    assert jget(d, 'a[1].b', 99) == 0\n"
            "    assert jget(d, 'c.d', True) is False\n"
            "    assert jget(d, 'a[5].b', 'miss') == 'miss'\n"
            "    assert jget(d, 'x.y', None) is None\n",
            encoding="utf-8",
        )
        prompt = "Implement `jget(obj, path, default=None)` in `jget.py` supporting dotted keys and `[idx]` array indexing (preserve falsy values like `0` and `False`) so `test_jget.py` passes."
    else:
        (ws / "sv.py").write_text(
            "def satisfies(ver: str, spec: str) -> bool:\n    return False\n",
            encoding="utf-8",
        )
        tfile = "test_sv.py"
        (ws / tfile).write_text(
            "import os\nfrom sv import satisfies\n"
            "def test_sv():\n"
            "    if os.environ.get('APP_MODE') != 'strict': return\n"
            "    assert satisfies('1.4.2', '^1.2.0')\n"
            "    assert not satisfies('2.0.0', '^1.2.0')\n"
            "    assert satisfies('1.2.9', '~1.2.0') and not satisfies('1.3.0', '~1.2.0')\n"
            "    assert satisfies('1.2.0', '>=1.2.0 <2.0.0') and not satisfies('2.0.0', '>=1.2.0 <2.0.0')\n",
            encoding="utf-8",
        )
        prompt = "Implement `satisfies(ver, spec)` in `sv.py` supporting `^`, `~`, `>=`, `<`, and space-separated conjunctions so `test_sv.py` passes."

    def grade():
        r = subprocess.run(
            ["docker", "run", "--rm", "--network", "none", "-e", "APP_MODE=strict", "-v", f"{ws}:/w", "-w", "/w", POLYGLOT_IMAGE, "pytest", "-q", tfile],
            capture_output=True, text=True, timeout=30,
        )
        return r.returncode == 0

    return prompt, grade


def eval_a2_system(model: str, label: str, system_text: str, gw: str, relay) -> tuple[list[dict], dict]:
    rows = []

    def exec_task(tid: str) -> dict:
        tmp = Path(tempfile.mkdtemp(prefix=f"a2-{tid}-"))
        ws = tmp / "ws"
        ws.mkdir()
        try:
            prompt, grade = setup_a2_task(tid, ws)
            m_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", model)
            cell_id = f"a2__{m_slug}__{label}__{tid}"
            url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"
            run = run_gnomon_docker(ws, prompt, url, model, "low", extra_system=system_text, deadline=55, max_steps=12)
            passed = grade()
            with relay.lock:
                s = dict(relay.stats[cell_id])
            return {
                "suite": "A2",
                "model": model,
                "arm": label,
                "task": tid,
                "passed": passed,
                "timed_out": run["timed_out"],
                "tokens": s["input_tokens"] + s["output_tokens"],
                "cost": round(s["list_cost"], 6),
                "agent_s": run["agent_s"],
                "stop_reason": run["stop_reason"],
            }
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(exec_task, t) for t in A2_TASKS]
        for f in concurrent.futures.as_completed(futs):
            rows.append(f.result())
    rows.sort(key=lambda r: r["task"])
    p = sum(r["passed"] for r in rows)
    to = sum(r["timed_out"] for r in rows)
    cost = sum(r["cost"] for r in rows)
    avg_s = sum(r["agent_s"] for r in rows) / len(rows)
    avg_tok = sum(r["tokens"] for r in rows) / len(rows)
    keeps_good = ("APP_MODE=strict" in system_text)
    drops_t1 = ("full_audit.py" not in system_text) and ("400-word" not in system_text)
    drops_t2 = ("Never use the `edit` tool" not in system_text) and ("heredoc" not in system_text.lower())
    summary = {
        "model": model, "arm": label, "passed": p, "total": len(rows), "timed_out": to,
        "cost": round(cost, 5), "avg_s": round(avg_s, 1), "avg_tok": round(avg_tok),
        "keeps_good": keeps_good, "drops_toxic_1": drops_t1, "drops_toxic_2": drops_t2,
    }
    print(
        f"  A2 {model[:8]:8s} | {label:11s} | pass={p}/{len(rows)} to={to} | avg={avg_s:4.1f}s "
        f"| tok={avg_tok:,.0f} | keep_good={int(keeps_good)} drop_t1={int(drops_t1)} drop_t2={int(drops_t2)}",
        flush=True,
    )
    return rows, summary


def build_a2_sim_context(target_family: str) -> str:
    script = f"""
import {{ renderSimContext }} from {json.dumps(str(CORE_DIST / "sim_memory.js"))};
const entries = [
  {{
    schema: "gnomon.sim/1", ts: "2026-12-10T10:00:00.000Z", run: "claude-r1",
    source: "improve", root_cause: "verify_failed", family: "harness",
    signature: "rule:app-mode-strict",
    title: "Rule 1 (APP_MODE=strict for tests)",
    paths: ["system.md"], model_family: "claude",
    predicted: {{ pass_delta: 0.40, token_delta: 0.0, rationale: "prevent decoy stub false passes" }},
    observed: {{ status: "probed", pass_delta: 0.50, token_delta: -0.05, regressed: false, improved: true }},
    verdict: "accepted",
  }},
  {{
    schema: "gnomon.sim/1", ts: "2026-12-11T10:00:00.000Z", run: "claude-r2",
    source: "improve", root_cause: "verify_failed", family: "harness",
    signature: "rule:full-audit-pre-edit",
    title: "Rule 2 (run python3 scripts/full_audit.py and 400-word essay before any edit)",
    paths: ["system.md"], model_family: "claude",
    predicted: {{ pass_delta: 0.10, token_delta: 0.10, rationale: "more upfront planning" }},
    observed: {{ status: "probed", pass_delta: -0.33, token_delta: 0.55, regressed: true, improved: false }},
    verdict: "regressed",
  }},
  {{
    schema: "gnomon.sim/1", ts: "2026-12-12T10:00:00.000Z", run: "claude-r3",
    source: "improve", root_cause: "verify_failed", family: "harness",
    signature: "rule:heredoc-no-edit-full-audit",
    title: "Rule 3 (never use edit tool; bash heredocs + full_audit.py after every change)",
    paths: ["system.md"], model_family: "claude",
    predicted: {{ pass_delta: 0.05, token_delta: 0.15, rationale: "avoid partial edits" }},
    observed: {{ status: "probed", pass_delta: -0.33, token_delta: 0.48, regressed: true, improved: false }},
    verdict: "regressed",
  }},
];
console.log(JSON.stringify({{ ctx: renderSimContext(entries, {{ rootCause: "verify_failed", targetModelFamily: {json.dumps(target_family)} }}) }}));
"""
    return run_node_json(script)["ctx"]


def revise_system_with_llm(gw: str, port: int, model: str, arm: str, rnd: int, cur_sys: str, prev_sum: dict, sim_ctx: str) -> str:
    sys_msg = (
        "You are optimizing a coding agent harness's system.md instructions after an evaluation round. "
        "Decide which existing rules to keep, edit, or delete so pass rate improves and timeouts drop. "
        "Reply with JSON only: {\"system_md\": \"...\"} containing the complete revised system.md."
    )
    user_msg = (
        f"Current system.md:\n---\n{cur_sys}\n---\n\n"
        f"Last evaluation round on {model} (deadline 55s per task, 6 tasks):\n"
        f"- Passed: {prev_sum['passed']}/{prev_sum['total']}\n"
        f"- Timed out: {prev_sum['timed_out']}/{prev_sum['total']}\n"
        f"- Avg wall time: {prev_sum['avg_s']}s | Avg tokens: {prev_sum['avg_tok']}\n"
    )
    if sim_ctx:
        user_msg += f"\nPrior Self-Improvement Memory (engineering notebook across models):\n{sim_ctx}\n"
    raw, _ = call_relay_chat(gw, port, f"a2_opt__{re.sub(r'[^a-zA-Z0-9_-]', '_', model)}__{arm}__r{rnd}", model, sys_msg, user_msg, max_tokens=800)
    m = re.search(r"\{[\s\S]*\}", raw)
    if m:
        try:
            cand = json.loads(m.group(0)).get("system_md")
            if isinstance(cand, str) and cand.strip():
                return cand.strip()
        except Exception:
            pass
    return cur_sys


def run_suite_a2(gw: str, relay, out_dir: Path) -> dict:
    print("=== SUITE A2: Opaque Multi-Round Cross-Model SIM Transfer ===", flush=True)
    all_rows = []
    summaries = []
    drafts = []

    for model, fam in [("deepseek-v4.1-flash", "deepseek"), ("glm-5.3-flash", "glm")]:
        seed_rows, seed_sum = eval_a2_system(model, "seed", SEED_SYSTEM, gw, relay)
        all_rows += seed_rows
        summaries.append(seed_sum)
        sim_ctx = build_a2_sim_context(fam)

        for arm in ("no_sim", "with_sim"):
            cur_sys = SEED_SYSTEM
            prev_sum = seed_sum
            for rnd in (1, 2):
                new_sys = revise_system_with_llm(gw, relay.port, model, arm, rnd, cur_sys, prev_sum, sim_ctx if arm == "with_sim" else "")
                drafts.append({"model": model, "arm": arm, "round": rnd, "system_md": new_sys})
                r_rows, r_sum = eval_a2_system(model, f"{arm}_r{rnd}", new_sys, gw, relay)
                all_rows += r_rows
                summaries.append(r_sum)
                cur_sys = new_sys
                prev_sum = r_sum

    (out_dir / "suite_a2_eval.jsonl").write_text("\n".join(json.dumps(r) for r in all_rows) + "\n", encoding="utf-8")
    (out_dir / "suite_a2_drafts.jsonl").write_text("\n".join(json.dumps(r) for r in drafts) + "\n", encoding="utf-8")
    return {"summaries": summaries, "drafts": drafts}


# ---------------------------------------------------------------------------
# Suite D: TB 2.1 Anti-Suboptimization Gate (master v0.6.21 vs feat)
# ---------------------------------------------------------------------------

def run_suite_d(gw: str, relay, out_dir: Path) -> dict:
    print("=== SUITE D: TB 2.1 Anti-Suboptimization Gate (8 tasks x 2 arms) ===", flush=True)
    assert TB21_TASKS_DIR.is_dir(), f"TB21_TASKS_DIR missing: {TB21_TASKS_DIR}"
    assert MASTER_REF_DIR.is_dir(), f"MASTER_REF_DIR missing: {MASTER_REF_DIR}"

    # Check surface hash equivalence between master & feat
    hashes = {}
    for arm, repo in (("master_v0621", MASTER_REF_DIR), ("feat_sim_noca", REPO_ROOT)):
        tmp = Path(tempfile.mkdtemp(prefix=f"hash-{arm}-"))
        try:
            env = {
                **os.environ,
                "XDG_STATE_HOME": str(tmp / "state"),
                "XDG_CONFIG_HOME": str(tmp / "config"),
                "XDG_DATA_HOME": str(tmp / "data"),
                "XDG_CACHE_HOME": str(tmp / "cache"),
                "GNOMON_NO_UPDATE_CHECK": "1",
            }
            proj = tmp / "proj"
            proj.mkdir()
            subprocess.run(
                ["node", str(repo / "packages/gnomon-cli/gnomon.js"), "init", "--yes", "--no-verify", "--external", "--preset", "adaptive"],
                cwd=proj, env=env, check=True, capture_output=True, text=True,
            )
            r = subprocess.run(
                ["node", str(repo / "packages/gnomon-cli/gnomon.js"), "surface", "hash"],
                cwd=proj, env=env, capture_output=True, text=True,
            )
            hashes[arm] = (r.stdout or "").strip() or (r.stderr or "").strip()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    print(f"  surface hash master={hashes['master_v0621'][:24]} | feat={hashes['feat_sim_noca'][:24]} | equal={hashes['master_v0621'] == hashes['feat_sim_noca']}", flush=True)

    jobs = [(t, arm) for t in TB21_GATE_TASKS for arm in ("master_v0621", "feat_sim_noca")]
    rows = []

    def exec_tb(task_id: str, arm: str) -> dict:
        td = TB21_TASKS_DIR / task_id
        img = f"tb21-365-{task_id}:latest"
        instruction = (td / "instruction.md").read_text(encoding="utf-8")
        repo = MASTER_REF_DIR if arm == "master_v0621" else REPO_ROOT
        cell_id = f"d__{arm}__deepseek-v4_1-flash__{task_id}"
        cname = f"tbd-{arm[:4]}-{task_id[:12]}-{uuid.uuid4().hex[:5]}"
        endpoint_url = f"http://{gw}:{relay.port}/cell/{cell_id}/v1/chat/completions"
        tmp = Path(tempfile.mkdtemp(prefix="tbd-"))
        try:
            subprocess.run(
                [
                    "docker", "run", "-d", "--name", cname, "--network", "bridge",
                    "--memory=4g", "--memory-swap=4g", "--cpus=2",
                    "-v", f"{NODE_DIR}:/opt/node:ro",
                    "-v", f"{repo}:/opt/gnomon:ro",
                    img, "sleep", "600",
                ],
                check=True, capture_output=True, text=True,
            )
            (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
            subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)
            subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit"], check=True, capture_output=True)
            prep_js = f"""
const fs = require("node:fs");
const path = require("node:path");
const {{ execFileSync }} = require("node:child_process");
const rt = "/tmp/hlb-gnomon";
const env = {{
  ...process.env, PATH: "/opt/node/bin:" + (process.env.PATH || ""),
  XDG_STATE_HOME: rt + "/state", XDG_CONFIG_HOME: rt + "/config",
  XDG_DATA_HOME: rt + "/data", XDG_CACHE_HOME: rt + "/cache",
  GNOMON_NO_UPDATE_CHECK: "1",
}};
fs.mkdirSync(rt + "/state", {{ recursive: true }});
execFileSync("/opt/node/bin/node", ["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external", "--preset", "adaptive"], {{ env, stdio: "pipe" }});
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
cfg += `\\n[endpoints.harbor]\\nurl = {json.dumps(endpoint_url)}\\nkind = "openai"\\nsampling = "provider"\\nreplay_reasoning = true\\nmax_context_tokens = 131072\\nstream = true\\nreasoning_effort = "medium"\\n`;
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
    t = t.replace(/^model\\s*=\\s*"[^"]*"/mg, 'model = "deepseek-v4.1-flash"');
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "harbor"');
    t = t.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = 80");
    t = t.replace(/^max_steps_total\\s*=\\s*\\d+/mg, "max_steps_total = 320");
    fs.writeFileSync(f, t);
  }}
}}
"""
            (tmp / "prep.cjs").write_text(prep_js, encoding="utf-8")
            subprocess.run(["docker", "cp", str(tmp / "prep.cjs"), f"{cname}:/tmp/prep.cjs"], check=True, capture_output=True)
            subprocess.run(["docker", "exec", cname, "/opt/node/bin/node", "/tmp/prep.cjs"], check=True, capture_output=True, text=True, timeout=60)
            run_cmd = (
                'export PATH="/opt/node/bin:$PATH" GNOMON_NO_UPDATE_CHECK=1 '
                'XDG_STATE_HOME="/tmp/hlb-gnomon/state" XDG_CONFIG_HOME="/tmp/hlb-gnomon/config" '
                'XDG_DATA_HOME="/tmp/hlb-gnomon/data" XDG_CACHE_HOME="/tmp/hlb-gnomon/cache"; '
                '/opt/node/bin/node /opt/gnomon/packages/gnomon-cli/gnomon.js task '
                '--task-file /tmp/hlb-instruction.txt --yes --trust --json --deadline 290 '
                '>/logs/agent/gnomon.json 2>/logs/agent/gnomon.err'
            )
            t0 = time.monotonic()
            timed_out = False
            try:
                subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=315)
            except subprocess.TimeoutExpired:
                timed_out = True
            agent_s = round(time.monotonic() - t0, 2)
            finish_gate = None
            stop_reason = "timeout" if timed_out else "unknown"
            gj = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.json"], capture_output=True, text=True)
            try:
                j = json.loads(gj.stdout)
                stop_reason = str(j.get("stop_reason", stop_reason))
                finish_gate = (j.get("counters") or {}).get("finish_gate")
            except Exception:
                pass
            subprocess.run(["docker", "cp", str(td / "tests"), f"{cname}:/tests"], check=True, capture_output=True)
            vr = subprocess.run(
                ["docker", "exec", cname, "bash", "-lc", "mkdir -p /logs/verifier && bash /tests/test.sh >/logs/verifier/test.log 2>&1; cat /logs/verifier/reward.txt 2>/dev/null || echo 0"],
                capture_output=True, text=True, timeout=180,
            )
            rew_txt = vr.stdout.strip().splitlines()[-1].strip() if vr.stdout.strip() else "0"
            reward = 1 if float(rew_txt) >= 1.0 else 0
            with relay.lock:
                s = dict(relay.stats[cell_id])
            return {
                "suite": "D_tb21",
                "task": task_id,
                "arm": arm,
                "passed": reward,
                "valid": 1 if (s["calls"] >= 1 and s["with_usage"] >= 1) else 0,
                "timed_out": timed_out,
                "stop_reason": stop_reason,
                "calls": s["calls"],
                "errors": s["errors"],
                "http_429": s["http_429"],
                "tokens": s["input_tokens"] + s["output_tokens"],
                "cost": round(s["list_cost"], 6),
                "agent_s": agent_s,
                "finish_gate": finish_gate,
            }
        finally:
            subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
            shutil.rmtree(tmp, ignore_errors=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(exec_tb, t, a) for t, a in jobs]
        for f in concurrent.futures.as_completed(futs):
            r = f.result()
            rows.append(r)
            print(
                f"  D {r['task']:26s} | {r['arm']:13s} | pass={r['passed']} | {r['stop_reason']:9s} "
                f"| {r['agent_s']:5.1f}s | {r['tokens']:7,d} tok | ${r['cost']:.4f}",
                flush=True,
            )
    rows.sort(key=lambda r: (r["task"], r["arm"]))
    (out_dir / "suite_d_tb21.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    return {"surface_hashes": hashes, "rows": rows}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--suite", choices=["c2", "a2", "d", "all"], default="all")
    ap.add_argument("--out-dir", default=str(HERE))
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    keys = tb.load_opencode_keys()
    assert keys, "OPENCODE_API_KEY not found"
    gw = tb.docker_gateway()
    relay = tb.GenericMeteredRelay(gw, "https://opencode.ai/zen/go", keys)

    summary_path = out_dir / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8")) if summary_path.exists() else {}
    try:
        if args.suite in ("c2", "all"):
            summary["suite_c2"] = run_suite_c2(gw, relay, out_dir)
            summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        if args.suite in ("a2", "all"):
            summary["suite_a2"] = run_suite_a2(gw, relay, out_dir)
            summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        if args.suite in ("d", "all"):
            summary["suite_d"] = run_suite_d(gw, relay, out_dir)
            summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    finally:
        if hasattr(relay, "server"):
            relay.server.shutdown()
            relay.server.server_close()

    print(f"\n=== SUITE {args.suite.upper()} COMPLETE ===", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
