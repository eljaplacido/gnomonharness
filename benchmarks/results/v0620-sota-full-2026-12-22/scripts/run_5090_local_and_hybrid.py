#!/usr/bin/env python3
"""RTX 5090 Local (Qwen4-35B-A3B-NVFP4 + DFLASH) & Real Live Hybrid Escalation TB 2.1 runner.

Reuses run_v0620_tb21.py helpers:
  - Zero-contamination post-exit /tests copy
  - Strict container caps (--memory=4g --memory-swap=4g --cpus=2)
  - Metered host relays (local 5090 at $0.00; cloud rescue in-memory key only)

Suites:
  L1: local5090_core10_v0620_cells.jsonl       (gnomon_default + gnomon_thorough, 20 cells)
  L2: hybrid_live_5090_core10_v0620_cells.jsonl (gnomon_hybrid_live: local5090 -> deepseek-v4.1-flash, 10 cells)
  L3: local5090_gbs_local_summary.json         (DFLASH tok/s, zero-egress, stall/edit/malformed rates)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import run_v0620_tb21 as base

LOCAL_MODEL = "/opt/qwen4/models/RadixArk-Qwen4-35B-A3B-NVFP4"
CLOUD_MODEL = "deepseek-v4.1-flash"
LOCAL_UPSTREAM = "http://127.0.0.1:30000/v1"
CLOUD_UPSTREAM = "https://opencode.ai/zen/go/v1"

LOCAL_OUT = base.OUT_DIR / "local5090_core10_v0620_cells.jsonl"
HYBRID_OUT = base.OUT_DIR / "hybrid_live_5090_core10_v0620_cells.jsonl"
SUMMARY_OUT = base.OUT_DIR / "local5090_gbs_local_summary.json"


def wait_for_local_model(timeout_s: int = 300) -> str:
    deadline = time.monotonic() + timeout_s
    last_err = ""
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{LOCAL_UPSTREAM}/models", timeout=5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                ids = [str(m.get("id", "")) for m in data.get("data", [])]
                if ids:
                    print(f"LOCAL_MODEL_READY ids={ids}", flush=True)
                    return ids[0]
        except Exception as e:
            last_err = f"{type(e).__name__}: {e}"
        time.sleep(5)
    raise RuntimeError(f"SGLang not ready after {timeout_s}s: {last_err}")


def extract_gnomon_metrics(cname: str) -> dict:
    info = {
        "stop_reason": "",
        "escalation": None,
        "edit_fails": 0,
        "stall_events": 0,
        "malformed_events": 0,
        "repeat_events": 0,
        "role": "",
    }
    gj = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.json"], capture_output=True, text=True)
    if gj.returncode == 0 and gj.stdout.strip():
        try:
            d = json.loads(gj.stdout)
            info["stop_reason"] = str(d.get("stop_reason") or "")
            info["escalation"] = d.get("escalation")
            info["role"] = str(d.get("role") or "")
        except Exception:
            pass
    # Scan stderr/audit for edit failures, stall/loop detections, malformed tool calls
    err = subprocess.run(["docker", "exec", cname, "cat", "/logs/agent/gnomon.err"], capture_output=True, text=True)
    if err.returncode == 0 and err.stdout:
        low = err.stdout.lower()
        info["stall_events"] = low.count("stall") + low.count("repeating")
        info["malformed_events"] = low.count("malformed")
    aud = subprocess.run(
        ["docker", "exec", cname, "bash", "-lc", "cat /logs/agent/gnomon-audit/*.jsonl 2>/dev/null || true"],
        capture_output=True, text=True,
    )
    if aud.returncode == 0 and aud.stdout:
        for line in aud.stdout.splitlines():
            if not line.strip():
                continue
            try:
                ev = json.loads(line)
            except Exception:
                continue
            # Best-effort audit telemetry extraction across v0.6.20 record shapes
            ev_s = json.dumps(ev)
            if ev.get("tool") == "edit" and ev.get("ok") is False:
                info["edit_fails"] += 1
            elif ev.get("kind") == "tool" and ev.get("name") == "edit" and ev.get("error"):
                info["edit_fails"] += 1
            if not info["escalation"] and isinstance(ev.get("escalation"), dict):
                info["escalation"] = ev["escalation"]
            if "stop_reason" in ev and ev["stop_reason"] == "stall":
                info["stall_events"] += 1
            if "stop_reason" in ev and ev["stop_reason"] == "malformed":
                info["malformed_events"] += 1
            if "loop" in str(ev.get("reason") or "").lower() or "repeat" in str(ev.get("reason") or "").lower():
                info["repeat_events"] += 1
    return info


def run_local_or_hybrid_cell(
    suite: str,
    task_id: str,
    arm: str,
    model_id: str,
    deadline: int,
    gw: str,
    local_relay: base.GenericMeteredRelay,
    cloud_relay: base.GenericMeteredRelay | None,
    check_config: bool = False,
) -> dict:
    td = base.TB21_TASKS_DIR / task_id
    img = f"tb21-365-{task_id}:latest"
    instruction = (td / "instruction.md").read_text(encoding="utf-8")
    cell_id = f"{suite}__{arm}__{task_id}__a1"
    cname = f"tb5090-{arm[:4]}-{task_id[:12]}-{uuid.uuid4().hex[:5]}"
    local_url = f"http://{gw}:{local_relay.port}/cell/{cell_id}/v1/chat/completions"
    cloud_url = f"http://{gw}:{cloud_relay.port}/cell/{cell_id}/v1/chat/completions" if cloud_relay else ""

    mounts = ["-v", f"{base.NODE_DIR}:/opt/node:ro", "-v", f"{base.DEFAULT_V0620_REPO}:/opt/gnomon:ro"]
    subprocess.run(
        [
            "docker", "run", "-d", "--name", cname, "--network", "bridge",
            "--memory=4g", "--memory-swap=4g", "--cpus=2",
            *mounts, img, "sleep", str(deadline + 300),
        ],
        check=True, capture_output=True, text=True,
    )
    tmp = Path(tempfile.mkdtemp(prefix="tb5090-"))
    try:
        (tmp / "instruction.txt").write_text(instruction, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "instruction.txt"), f"{cname}:/tmp/hlb-instruction.txt"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "mkdir", "-p", "/logs/agent/gnomon-audit"], check=True, capture_output=True)

        if arm == "gnomon_thorough":
            init_args = '["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--external", "--preset", "thorough"]'
        else:
            init_args = '["/opt/gnomon/packages/gnomon-cli/gnomon.js", "init", "--yes", "--no-verify", "--external"]'

        is_hybrid = (arm == "gnomon_hybrid_live")
        cloud_block = ""
        escalate_block_js = ""
        if is_hybrid:
            cloud_block = (
                f'\\n[endpoints.cloud_rescue]\\n'
                f'url = {json.dumps(cloud_url)}\\n'
                f'kind = "openai"\\n'
                f'sampling = "provider"\\n'
                f'reasoning_effort = "medium"\\n'
                f'max_context_tokens = 131072\\n'
                f'max_tokens = 16384\\n'
                f'stream = true\\n'
            )
            escalate_block_js = f"""
    const esc = `\\n[roles.implement.escalate]\\n` +
      `endpoint = "cloud_rescue"\\n` +
      `model = {json.dumps(CLOUD_MODEL)}\\n` +
      `on = ["stall", "stuck", "deadline_share", "truncated", "apparatus"]\\n` +
      `carry = "handover"\\n` +
      `stuck_failures = 3\\n` +
      `stuck_steps = 8\\n` +
      `deadline_share = 0.5\\n`;
    if (rel === "roles.toml") {{
      t = t.replace(/\\[roles\\.implement\\.escalate\\][\\s\\S]*?(?=\\n\\[|$)/g, "");
      t += esc;
    }}
"""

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
execFileSync("/opt/node/bin/node", {init_args}, {{ env, stdio: "pipe" }});
const workdirs = path.join(rt, "state", "gnomon", "workdirs");
const entry = fs.readdirSync(workdirs).find((n) => fs.existsSync(path.join(workdirs, n, ".gnomon", "config.toml")));
const gdir = path.join(workdirs, entry, ".gnomon");
let cfg = fs.readFileSync(path.join(gdir, "config.toml"), "utf8");
cfg = cfg.replace(/^sandbox\\s*=\\s*"[^"]*"/m, 'sandbox = "off"');
cfg = cfg.replace(/^role_profile\\s*=.*$/m, "# role_profile disabled");
cfg = cfg.replace(/^max_context_tokens\\s*=\\s*\\d+/m, "max_context_tokens = 32768");
cfg = cfg.replace(/^max_tokens\\s*=\\s*\\d+/m, "max_tokens = 8192");
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)dir\\s*=\\s*"[^"]*"/s, '$1dir = "/logs/agent/gnomon-audit"');
cfg = cfg.replace(/(\\[audit\\][^\\[]*?)record\\s*=\\s*"[^"]*"/s, '$1record = "full"');
cfg += `\\n[endpoints.local5090]\\nurl = {json.dumps(local_url)}\\nkind = "openai"\\nsampling = "provider"\\nmax_context_tokens = 32768\\nmax_tokens = 8192\\nstream = true\\n{cloud_block}`;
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
    t = t.replace(/^model\\s*=\\s*"[^"]*"/mg, `model = {json.dumps(model_id)}`);
    t = t.replace(/^endpoint\\s*=\\s*"[^"]*"/mg, 'endpoint = "local5090"');
    t = t.replace(/^max_steps\\s*=\\s*\\d+/mg, "max_steps = 80");
    t = t.replace(/^max_steps_total\\s*=\\s*\\d+/mg, "max_steps_total = 320");
    {escalate_block_js}
    fs.writeFileSync(f, t);
  }}
}}
"""
        (tmp / "prep.cjs").write_text(prep_js, encoding="utf-8")
        subprocess.run(["docker", "cp", str(tmp / "prep.cjs"), f"{cname}:/tmp/prep.cjs"], check=True, capture_output=True)
        subprocess.run(["docker", "exec", cname, "/opt/node/bin/node", "/tmp/prep.cjs"], check=True, capture_output=True, text=True, timeout=60)

        if check_config:
            chk = subprocess.run(
                [
                    "docker", "exec", cname, "bash", "-lc",
                    'export PATH="/opt/node/bin:$PATH" GNOMON_NO_UPDATE_CHECK=1 '
                    'XDG_STATE_HOME="/tmp/hlb-gnomon/state" XDG_CONFIG_HOME="/tmp/hlb-gnomon/config" '
                    'XDG_DATA_HOME="/tmp/hlb-gnomon/data" XDG_CACHE_HOME="/tmp/hlb-gnomon/cache"; '
                    '/opt/node/bin/node /opt/gnomon/packages/gnomon-cli/gnomon.js check 2>&1 || true'
                ],
                capture_output=True, text=True, timeout=30,
            )
            print(f"CONFIG_CHECK ({arm}):\n{chk.stdout[:1200]}", flush=True)

        run_cmd = (
            'export PATH="/opt/node/bin:$PATH" GNOMON_NO_UPDATE_CHECK=1 '
            'XDG_STATE_HOME="/tmp/hlb-gnomon/state" XDG_CONFIG_HOME="/tmp/hlb-gnomon/config" '
            'XDG_DATA_HOME="/tmp/hlb-gnomon/data" XDG_CACHE_HOME="/tmp/hlb-gnomon/cache"; '
            f'/opt/node/bin/node /opt/gnomon/packages/gnomon-cli/gnomon.js task '
            f'--task-file /tmp/hlb-instruction.txt --yes --trust --json --deadline {max(30, deadline - 10)} '
            '>/logs/agent/gnomon.json 2>/logs/agent/gnomon.err'
        )
        t0 = time.monotonic()
        timed_out = False
        try:
            ar = subprocess.run(["docker", "exec", cname, "bash", "-lc", run_cmd], capture_output=True, text=True, timeout=deadline + 15)
            rc = ar.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            rc = 124
        agent_s = round(time.monotonic() - t0, 2)

        gm = extract_gnomon_metrics(cname)
        stop_reason = "timeout" if timed_out else (gm["stop_reason"] or ("answered" if rc == 0 else f"exit_{rc}"))

        subprocess.run(["docker", "cp", str(td / "tests"), f"{cname}:/tests"], check=True, capture_output=True)
        try:
            vr = subprocess.run(
                ["docker", "exec", cname, "bash", "-lc", "mkdir -p /logs/verifier && bash /tests/test.sh >/logs/verifier/test.log 2>&1; cat /logs/verifier/reward.txt 2>/dev/null || echo 0"],
                capture_output=True, text=True, timeout=180,
            )
            rew_txt = vr.stdout.strip().splitlines()[-1].strip() if vr.stdout.strip() else "0"
            reward = 1 if float(rew_txt) >= 1.0 else 0
        except Exception:
            reward = 0

        with local_relay.lock:
            ls = dict(local_relay.stats[cell_id])
        cs = {"calls": 0, "with_usage": 0, "input_tokens": 0, "cached_tokens": 0, "output_tokens": 0, "reasoning_tokens": 0, "list_cost": 0.0, "model_ms": 0, "errors": 0, "http_429": 0}
        if cloud_relay:
            with cloud_relay.lock:
                cs = dict(cloud_relay.stats[cell_id])

        local_tot = ls["input_tokens"] + ls["output_tokens"]
        cloud_tot = cs["input_tokens"] + cs["output_tokens"]
        valid = 1 if ((ls["calls"] >= 1 and ls["with_usage"] >= 1) or (cs["calls"] >= 1 and cs["with_usage"] >= 1)) else 0
        local_model_s = round(ls["model_ms"] / 1000.0, 2)
        tok_per_s = round(ls["output_tokens"] / local_model_s, 1) if local_model_s > 0 and ls["output_tokens"] > 0 else 0.0
        esc_obj = gm["escalation"] if isinstance(gm["escalation"], dict) else None
        escalated = bool(esc_obj is not None or cs["calls"] > 0)
        esc_trigger = str(esc_obj.get("trigger", "")) if esc_obj else ("relay_hit" if cs["calls"] > 0 else "")

        return {
            "suite": suite,
            "model": model_id,
            "arm": arm,
            "task": task_id,
            "attempt": 1,
            "valid": valid,
            "solved": reward if valid else 0,
            "passed": reward,
            "exit": rc,
            "stop_reason": stop_reason,
            "timed_out": timed_out,
            "local_calls": ls["calls"],
            "local_errors": ls["errors"],
            "local_prompt_tokens": ls["input_tokens"],
            "local_cached_tokens": ls["cached_tokens"],
            "local_completion_tokens": ls["output_tokens"],
            "local_reasoning_tokens": ls["reasoning_tokens"],
            "local_tokens": local_tot,
            "local_model_s": local_model_s,
            "local_tok_per_s": tok_per_s,
            "cloud_calls": cs["calls"],
            "cloud_errors": cs["errors"],
            "cloud_http_429": cs["http_429"],
            "cloud_prompt_tokens": cs["input_tokens"],
            "cloud_cached_tokens": cs["cached_tokens"],
            "cloud_completion_tokens": cs["output_tokens"],
            "cloud_tokens": cloud_tot,
            "cloud_cost_usd": round(cs["list_cost"], 6),
            "cloud_model_s": round(cs["model_ms"] / 1000.0, 2),
            "tokens_total": local_tot + cloud_tot,
            "list_cost": round(cs["list_cost"], 6),
            "escalated": escalated,
            "escalation_trigger": esc_trigger,
            "edit_fails": gm["edit_fails"],
            "stall_events": gm["stall_events"],
            "malformed_events": gm["malformed_events"],
            "repeat_events": gm["repeat_events"],
            "agent_s": agent_s,
        }
    finally:
        subprocess.run(["docker", "rm", "-f", cname], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def write_l3_summary(l1_cells: list[dict], l2_cells: list[dict]) -> dict:
    by_arm = {}
    for arm in ("gnomon_default", "gnomon_thorough"):
        rs = [c for c in l1_cells if c["arm"] == arm and c["valid"]]
        tps = [c["local_tok_per_s"] for c in rs if c["local_tok_per_s"] > 0]
        by_arm[arm] = {
            "valid": len(rs),
            "solved": sum(c["solved"] for c in rs),
            "solve_rate": round(sum(c["solved"] for c in rs) / max(1, len(rs)), 4),
            "mean_tokens": round(statistics.mean([c["local_tokens"] for c in rs]), 1) if rs else 0,
            "mean_wall_s": round(statistics.mean([c["agent_s"] for c in rs]), 2) if rs else 0,
            "dflash_tok_per_s_mean": round(statistics.mean(tps), 1) if tps else 0,
            "dflash_tok_per_s_p50": round(statistics.median(tps), 1) if tps else 0,
            "zero_egress_ok": all(c["cloud_calls"] == 0 for c in rs),
            "external_calls": sum(c["cloud_calls"] for c in rs),
            "edit_fails_total": sum(c["edit_fails"] for c in rs),
            "stall_events_total": sum(c["stall_events"] for c in rs),
            "malformed_events_total": sum(c["malformed_events"] for c in rs),
            "repeat_events_total": sum(c["repeat_events"] for c in rs),
        }
    l2_val = [c for c in l2_cells if c["valid"]]
    esc = [c for c in l2_val if c["escalated"]]
    triggers = defaultdict(int)
    for c in esc:
        triggers[c["escalation_trigger"] or "unknown"] += 1
    summary = {
        "model_local": LOCAL_MODEL,
        "model_cloud_rescue": CLOUD_MODEL,
        "speculative": "DFLASH (block_size=8, bf16 draft kv, block_verification)",
        "l1_local5090_core10": by_arm,
        "l2_hybrid_live_core10": {
            "valid": len(l2_val),
            "solved": sum(c["solved"] for c in l2_val),
            "solve_rate": round(sum(c["solved"] for c in l2_val) / max(1, len(l2_val)), 4),
            "escalated_count": len(esc),
            "escalation_rate": round(len(esc) / max(1, len(l2_val)), 4),
            "triggers": dict(triggers),
            "total_cloud_cost_usd": round(sum(c["cloud_cost_usd"] for c in l2_val), 6),
            "mean_cloud_cost_usd": round(statistics.mean([c["cloud_cost_usd"] for c in l2_val]), 6) if l2_val else 0,
            "mean_wall_s": round(statistics.mean([c["agent_s"] for c in l2_val]), 2) if l2_val else 0,
            "mean_local_tokens": round(statistics.mean([c["local_tokens"] for c in l2_val]), 1) if l2_val else 0,
            "mean_cloud_tokens": round(statistics.mean([c["cloud_tokens"] for c in l2_val]), 1) if l2_val else 0,
        },
    }
    SUMMARY_OUT.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"\n=== L3 GBS-LOCAL SUMMARY ===\n{json.dumps(summary, indent=2)}", flush=True)
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--phase", choices=["l1", "l2", "all"], default="all")
    ap.add_argument("--deadline", type=int, default=240)
    ap.add_argument("--wait-sglang", type=int, default=300)
    ap.add_argument("--resume", action="store_true")
    args = ap.parse_args()

    model_id = wait_for_local_model(args.wait_sglang)
    gw = base.docker_gateway()
    local_relay = base.GenericMeteredRelay(gw, LOCAL_UPSTREAM, ["local"])
    cloud_relay = None
    base.OUT_DIR.mkdir(parents=True, exist_ok=True)

    l1_cells: list[dict] = []
    l2_cells: list[dict] = []

    if LOCAL_OUT.exists():
        for ln in LOCAL_OUT.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                try: l1_cells.append(json.loads(ln))
                except Exception: pass
    if HYBRID_OUT.exists():
        for ln in HYBRID_OUT.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                try: l2_cells.append(json.loads(ln))
                except Exception: pass

    try:
        if args.phase in ("l1", "all"):
            done = {(c["task"], c["arm"]) for c in l1_cells} if args.resume else set()
            if not args.resume and LOCAL_OUT.exists():
                LOCAL_OUT.unlink()
                l1_cells = []
            sched = [(t, arm) for t in base.CORE_10_TB21 for arm in ("gnomon_default", "gnomon_thorough") if (t, arm) not in done]
            print(f"L1 LOCAL5090 core10 remaining={len(sched)} (resume={args.resume})", flush=True)
            for idx, (t, arm) in enumerate(sched, 1):
                rec = run_local_or_hybrid_cell(
                    "local5090_core10", t, arm, model_id, args.deadline, gw, local_relay, None,
                    check_config=(idx == 1),
                )
                l1_cells.append(rec)
                with LOCAL_OUT.open("a", encoding="utf-8") as fp:
                    fp.write(json.dumps(rec) + "\n")
                print(
                    f"  L1 {len(l1_cells):2d}/20 {arm:15s} {t:24s} v={rec['valid']} p={rec['passed']} "
                    f"stop={rec['stop_reason']:10s} c={rec['local_calls']:2d} tok={rec['local_tokens']:6d} "
                    f"tps={rec['local_tok_per_s']:5.1f} w={rec['agent_s']:5.1f}s edit_f={rec['edit_fails']} stall={rec['stall_events']}",
                    flush=True,
                )

        if args.phase in ("l2", "all"):
            oc_keys = base.load_opencode_keys()
            assert oc_keys, "No OpenCode Go key found for cloud rescue"
            cloud_relay = base.GenericMeteredRelay(gw, CLOUD_UPSTREAM, oc_keys)
            done2 = {c["task"] for c in l2_cells} if args.resume else set()
            if not args.resume and HYBRID_OUT.exists():
                HYBRID_OUT.unlink()
                l2_cells = []
            sched2 = [t for t in base.CORE_10_TB21 if t not in done2]
            print(f"L2 HYBRID_LIVE (5090 -> {CLOUD_MODEL}) core10 remaining={len(sched2)}", flush=True)
            for idx, t in enumerate(sched2, 1):
                rec = run_local_or_hybrid_cell(
                    "hybrid_live_5090_core10", t, "gnomon_hybrid_live", model_id, args.deadline, gw, local_relay, cloud_relay,
                    check_config=(idx == 1),
                )
                l2_cells.append(rec)
                with HYBRID_OUT.open("a", encoding="utf-8") as fp:
                    fp.write(json.dumps(rec) + "\n")
                print(
                    f"  L2 {len(l2_cells):2d}/10 hybrid_live     {t:24s} v={rec['valid']} p={rec['passed']} "
                    f"esc={int(rec['escalated'])}({rec['escalation_trigger'] or '-'}) "
                    f"lc={rec['local_calls']:2d} cc={rec['cloud_calls']:2d} $={rec['cloud_cost_usd']:.4f} w={rec['agent_s']:5.1f}s",
                    flush=True,
                )

        write_l3_summary(l1_cells, l2_cells)
    finally:
        local_relay.stop()
        if cloud_relay:
            cloud_relay.stop()


if __name__ == "__main__":
    main()
