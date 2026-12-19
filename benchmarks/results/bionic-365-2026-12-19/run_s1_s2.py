#!/usr/bin/env python3
"""S1 (Wire Context Tax) + S2 (Harness Overhead) head-to-head: gnomon v0.6.14 vs Bionic 0.1.4-1."""
from __future__ import annotations

import http.server
import json
import re
import shutil
import socketserver
import statistics as st
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness_adapters import BionicDaemon, probe_repo, run_bionic_cold, run_gnomon, setup_gnomon_repo

OUT_DIR = Path(__file__).resolve().parent / "raw"
OUT_DIR.mkdir(parents=True, exist_ok=True)


class ScriptedServer:
    """Zero-latency OpenAI Chat Completions server that records every wire request and timestamps."""

    def __init__(self, script_fn):
        self.script_fn = script_fn
        self.records: list[dict] = []
        self._lock = threading.Lock()
        parent = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                t_recv = time.monotonic()
                n = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(n)
                body = json.loads(raw)
                with parent._lock:
                    turn_idx = len(parent.records)
                    parent.records.append({
                        "turn": turn_idx,
                        "t_mono": t_recv,
                        "path": self.path,
                        "bytes": len(raw),
                        "body": body,
                    })
                action = parent.script_fn(turn_idx, body)
                stream = bool(body.get("stream"))
                if stream:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    if "tool_calls" in action:
                        tc = action["tool_calls"]
                        chunks = [
                            {
                                "id": f"c-{turn_idx}", "object": "chat.completion.chunk", "created": 1, "model": "canary",
                                "choices": [{"index": 0, "delta": {"role": "assistant", "content": None, "tool_calls": [
                                    {"index": i, "id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": json.dumps(c["args"])}}
                                    for i, c in enumerate(tc)
                                ]}, "finish_reason": None}],
                            },
                            {
                                "id": f"c-{turn_idx}", "object": "chat.completion.chunk", "created": 1, "model": "canary",
                                "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
                                "usage": {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120},
                            },
                        ]
                    else:
                        chunks = [
                            {
                                "id": f"c-{turn_idx}", "object": "chat.completion.chunk", "created": 1, "model": "canary",
                                "choices": [{"index": 0, "delta": {"role": "assistant", "content": action["content"]}, "finish_reason": None}],
                            },
                            {
                                "id": f"c-{turn_idx}", "object": "chat.completion.chunk", "created": 1, "model": "canary",
                                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                                "usage": {"prompt_tokens": 100, "completion_tokens": 5, "total_tokens": 105},
                            },
                        ]
                    for ch in chunks:
                        self.wfile.write(f"data: {json.dumps(ch)}\n\n".encode())
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()
                else:
                    if "tool_calls" in action:
                        msg = {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [
                                {"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": json.dumps(c["args"])}}
                                for c in action["tool_calls"]
                            ],
                        }
                        fr = "tool_calls"
                    else:
                        msg = {"role": "assistant", "content": action["content"]}
                        fr = "stop"
                    resp = json.dumps({
                        "id": f"c-{turn_idx}", "object": "chat.completion", "created": 1, "model": "canary",
                        "choices": [{"index": 0, "message": msg, "finish_reason": fr}],
                        "usage": {"prompt_tokens": 100, "completion_tokens": 10, "total_tokens": 110},
                    }).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(resp)))
                    self.end_headers()
                    self.wfile.write(resp)

        self.srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), H)
        self.port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def reset(self):
        with self._lock:
            self.records.clear()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


def o0_script(turn: int, body: dict) -> dict:
    return {"content": "OK"}


def o1_script(harness: str):
    def fn(turn: int, body: dict) -> dict:
        if harness == "gnomon":
            steps = [
                {"tool_calls": [{"id": "t1", "name": "read", "args": {"path": "src/calc.py"}}]},
                {"tool_calls": [{"id": "t2", "name": "grep", "args": {"pattern": "add", "path": "src"}}]},
                {"tool_calls": [{"id": "t3", "name": "edit", "args": {"path": "src/calc.py", "old_text": "return a - b", "new_text": "return a + b"}}]},
                {"tool_calls": [{"id": "t4", "name": "bash", "args": {"command": 'python3 -c "import sys; sys.path.insert(0, \'src\'); import calc; print(calc.add(2, 3))"'}}]},
                {"content": "FIXED_OK"},
            ]
        else:
            steps = [
                {"tool_calls": [{"id": "t1", "name": "read_file_lines", "args": {"path": "src/calc.py", "start_line": 1, "lines_to_read": 50}}]},
                {"tool_calls": [{"id": "t2", "name": "search_file_line", "args": {"path": "src", "search_term": "add", "mode": "plain", "bypass_gitignore": False}}]},
                {"tool_calls": [{"id": "t3", "name": "edit_file_tool", "args": {"path": "src/calc.py", "edits": [{"replace_from": "return a - b", "replace_to": "return a + b"}]}}]},
                {"tool_calls": [{"id": "t4", "name": "shell_command", "args": {"command": 'python3 -c "import sys; sys.path.insert(0, \'src\'); import calc; print(calc.add(2, 3))"', "workdir": None, "timeout_ms": 30000}}]},
                {"content": "FIXED_OK"},
            ]
        return steps[turn] if turn < len(steps) else {"content": "FIXED_OK"}
    return fn


def tally_wire(records: list[dict]) -> dict:
    per = []
    for r in records:
        b = r["body"]
        tools = b.get("tools") or []
        msgs = b.get("messages") or []
        extra = {k: v for k, v in b.items() if k not in ("messages", "tools", "model", "stream")}
        per.append({
            "bytes": r["bytes"],
            "tool_bytes": len(json.dumps(tools)),
            "message_bytes": len(json.dumps(msgs)),
            "tool_count": len(tools),
            "tool_names": [t.get("function", {}).get("name") for t in tools],
            "strict_tools": sum(1 for t in tools if t.get("function", {}).get("strict") is True),
            "system_bytes": sum(len(json.dumps(m.get("content", ""))) for m in msgs if m.get("role") == "system"),
            "extra_kwargs": extra,
        })
    turn = next((p for p in per if p["tool_count"] > 0), per[-1] if per else None)
    return {
        "requests": len(per),
        "total_bytes": sum(p["bytes"] for p in per),
        "turn_bytes": turn["bytes"] if turn else 0,
        "turn_tool_bytes": turn["tool_bytes"] if turn else 0,
        "turn_message_bytes": turn["message_bytes"] if turn else 0,
        "turn_system_bytes": turn["system_bytes"] if turn else 0,
        "turn_tool_count": turn["tool_count"] if turn else 0,
        "strict_tools": turn["strict_tools"] if turn else 0,
        "tool_names": turn["tool_names"] if turn else [],
        "extra_kwargs": turn["extra_kwargs"] if turn else {},
    }


def run_s1() -> dict:
    print("=== Running S1: Wire Context Tax ===")
    prompt = "Fix the bug in src/calc.py"
    res = {}

    # gnomon
    srv = ScriptedServer(o0_script)
    tmp = Path(tempfile.mkdtemp(prefix="s1-gn-"))
    try:
        work, home = tmp / "work", tmp / "home"
        probe_repo(work)
        env = setup_gnomon_repo(work, home, f"http://127.0.0.1:{srv.port}/v1/chat/completions")
        r = run_gnomon(work, env, prompt)
        res["gnomon"] = tally_wire(srv.records)
        res["gnomon"]["exit"] = r["exit"]
    finally:
        srv.close()
        shutil.rmtree(tmp, ignore_errors=True)

    # bionic
    srv = ScriptedServer(o0_script)
    tmp = Path(tempfile.mkdtemp(prefix="s1-bi-"))
    try:
        work, home, root = tmp / "work", tmp / "home", tmp / "root"
        probe_repo(work)
        r = run_bionic_cold(work, root, home, f"http://127.0.0.1:{srv.port}/v1", prompt)
        res["bionic"] = tally_wire(srv.records)
        res["bionic"]["exit"] = r["exit"]
        # Scan llmster.log for outbound phone-home hints
        urls = sorted(set(re.findall(r"https?://[^\s'\"<>]+", r["llmster_log"])))
        domains = sorted(set(re.findall(r"\b(?:lmstudio\.ai|api\.lmstudio\.ai|llmster\.lmstudio\.ai|versions-prod\.lmstudio\.ai|sentry\.io|posthog\.com|telemetry)\b", r["llmster_log"], re.I)))
        res["bionic"]["startup_log_urls"] = urls
        res["bionic"]["startup_log_domains"] = domains
    finally:
        srv.close()
        shutil.rmtree(tmp, ignore_errors=True)

    g, b = res["gnomon"], res["bionic"]
    res["ratios_bionic_over_gnomon"] = {
        "total_bytes": round(b["total_bytes"] / g["total_bytes"], 2),
        "turn_bytes": round(b["turn_bytes"] / g["turn_bytes"], 2),
        "tool_bytes": round(b["turn_tool_bytes"] / g["turn_tool_bytes"], 2),
        "message_bytes": round(b["turn_message_bytes"] / g["turn_message_bytes"], 2),
        "tool_count": round(b["turn_tool_count"] / g["turn_tool_count"], 2),
    }
    print(f"  gnomon: {g['total_bytes']:,} B ({g['turn_tool_count']} tools, {g['turn_tool_bytes']:,} B tools, {g['turn_message_bytes']:,} B msgs)")
    print(f"  bionic: {b['total_bytes']:,} B ({b['turn_tool_count']} tools, {b['turn_tool_bytes']:,} B tools, {b['turn_message_bytes']:,} B msgs)")
    print(f"  ratio bionic/gnomon: {res['ratios_bionic_over_gnomon']['total_bytes']}x total, {res['ratios_bionic_over_gnomon']['tool_bytes']}x tools, {res['ratios_bionic_over_gnomon']['message_bytes']}x msgs")
    return res


def run_s2(rounds: int = 5) -> dict:
    print(f"\n=== Running S2: Harness Overhead ({rounds} paired rounds) ===")
    data = {"o0_cold": {"gnomon": [], "bionic": []}, "o1_cold": {"gnomon": [], "bionic": []}, "o1_warm": {"bionic": []}}

    # O0 cold (1 round-trip)
    for rnd in range(rounds):
        order = ["gnomon", "bionic"] if rnd % 2 == 0 else ["bionic", "gnomon"]
        for h in order:
            srv = ScriptedServer(o0_script)
            tmp = Path(tempfile.mkdtemp(prefix=f"s2-o0-{h}-"))
            try:
                work, home, root = tmp / "work", tmp / "home", tmp / "root"
                probe_repo(work)
                t0 = time.monotonic()
                if h == "gnomon":
                    env = setup_gnomon_repo(work, home, f"http://127.0.0.1:{srv.port}/v1/chat/completions")
                    t0 = time.monotonic()
                    r = run_gnomon(work, env, "Reply with OK")
                    wall = r["elapsed_ms"]
                    ttfr = (srv.records[0]["t_mono"] - t0) * 1000.0 if srv.records else None
                    data["o0_cold"][h].append({"round": rnd, "wall_ms": round(wall, 1), "ttfr_ms": round(ttfr, 1) if ttfr else None, "peak_rss_mb": r["peak_rss_mb"], "exit": r["exit"], "turns": len(srv.records)})
                else:
                    t0 = time.monotonic()
                    r = run_bionic_cold(work, root, home, f"http://127.0.0.1:{srv.port}/v1", "Reply with OK")
                    ttfr = (srv.records[0]["t_mono"] - t0) * 1000.0 if srv.records else None
                    data["o0_cold"][h].append({"round": rnd, "wall_ms": round(r["total_cold_ms"], 1), "launch_ms": round(r["elapsed_ms"], 1), "daemon_startup_ms": round(r["startup_ms"], 1), "ttfr_ms": round(ttfr, 1) if ttfr else None, "peak_rss_mb": r["peak_rss_mb"], "exit": r["exit"], "turns": len(srv.records), "orphans": r["orphans_after_stop"]})
            finally:
                srv.close()
                shutil.rmtree(tmp, ignore_errors=True)

    # O1 cold (5 round-trips: read, search, edit, shell, answer)
    for rnd in range(rounds):
        order = ["gnomon", "bionic"] if rnd % 2 == 0 else ["bionic", "gnomon"]
        for h in order:
            srv = ScriptedServer(o1_script(h))
            tmp = Path(tempfile.mkdtemp(prefix=f"s2-o1-{h}-"))
            try:
                work, home, root = tmp / "work", tmp / "home", tmp / "root"
                probe_repo(work)
                if h == "gnomon":
                    env = setup_gnomon_repo(work, home, f"http://127.0.0.1:{srv.port}/v1/chat/completions")
                    t0 = time.monotonic()
                    r = run_gnomon(work, env, "Fix src/calc.py and verify it.")
                    wall = r["elapsed_ms"]
                    ttfr = (srv.records[0]["t_mono"] - t0) * 1000.0 if srv.records else None
                    calc_ok = "return a + b" in (work / "src/calc.py").read_text()
                    data["o1_cold"][h].append({
                        "round": rnd, "wall_ms": round(wall, 1), "ttfr_ms": round(ttfr, 1) if ttfr else None,
                        "ms_per_turn": round(wall / max(1, len(srv.records)), 1),
                        "peak_rss_mb": r["peak_rss_mb"], "exit": r["exit"], "turns": len(srv.records), "edit_verified": calc_ok,
                    })
                else:
                    t0 = time.monotonic()
                    r = run_bionic_cold(work, root, home, f"http://127.0.0.1:{srv.port}/v1", "Fix src/calc.py and verify it.")
                    ttfr = (srv.records[0]["t_mono"] - t0) * 1000.0 if srv.records else None
                    calc_ok = "return a + b" in (work / "src/calc.py").read_text()
                    data["o1_cold"][h].append({
                        "round": rnd, "wall_ms": round(r["total_cold_ms"], 1), "launch_ms": round(r["elapsed_ms"], 1),
                        "daemon_startup_ms": round(r["startup_ms"], 1), "ttfr_ms": round(ttfr, 1) if ttfr else None,
                        "ms_per_turn_cold": round(r["total_cold_ms"] / max(1, len(srv.records)), 1),
                        "ms_per_turn_launch": round(r["elapsed_ms"] / max(1, len(srv.records)), 1),
                        "peak_rss_mb": r["peak_rss_mb"], "exit": r["exit"], "turns": len(srv.records),
                        "edit_verified": calc_ok, "orphans": r["orphans_after_stop"],
                    })
            finally:
                srv.close()
                shutil.rmtree(tmp, ignore_errors=True)

    # O1 warm daemon for Bionic (fairness: persistent llmster server across 5 consecutive sessions)
    srv = ScriptedServer(o1_script("bionic"))
    tmp = Path(tempfile.mkdtemp(prefix="s2-o1-warm-bi-"))
    try:
        home, root = tmp / "home", tmp / "root"
        daemon = BionicDaemon(root, home, f"http://127.0.0.1:{srv.port}/v1")
        daemon.start()
        try:
            for rnd in range(rounds):
                srv.reset()
                work = tmp / f"work-{rnd}"
                probe_repo(work)
                t0 = time.monotonic()
                r = daemon.launch(work, "Fix src/calc.py and verify it.", events_file=tmp / f"ev-{rnd}.jsonl")
                ttfr = (srv.records[0]["t_mono"] - t0) * 1000.0 if srv.records else None
                calc_ok = "return a + b" in (work / "src/calc.py").read_text()
                data["o1_warm"]["bionic"].append({
                    "round": rnd, "wall_ms": round(r["elapsed_ms"], 1), "ttfr_ms": round(ttfr, 1) if ttfr else None,
                    "ms_per_turn": round(r["elapsed_ms"] / max(1, len(srv.records)), 1),
                    "peak_rss_mb": r["peak_rss_mb"], "exit": r["exit"], "turns": len(srv.records), "edit_verified": calc_ok,
                })
        finally:
            orphans = daemon.stop()
            data["o1_warm"]["orphans_after_stop"] = orphans
    finally:
        srv.close()
        shutil.rmtree(tmp, ignore_errors=True)

    def med(rows, key):
        vals = [r[key] for r in rows if r.get(key) is not None]
        return round(st.median(vals), 1) if vals else None

    summary = {
        "o0_cold_gnomon": {"wall_ms": med(data["o0_cold"]["gnomon"], "wall_ms"), "ttfr_ms": med(data["o0_cold"]["gnomon"], "ttfr_ms"), "rss_mb": med(data["o0_cold"]["gnomon"], "peak_rss_mb")},
        "o0_cold_bionic": {"wall_ms": med(data["o0_cold"]["bionic"], "wall_ms"), "daemon_startup_ms": med(data["o0_cold"]["bionic"], "daemon_startup_ms"), "launch_ms": med(data["o0_cold"]["bionic"], "launch_ms"), "ttfr_ms": med(data["o0_cold"]["bionic"], "ttfr_ms"), "rss_mb": med(data["o0_cold"]["bionic"], "peak_rss_mb")},
        "o1_cold_gnomon": {"wall_ms": med(data["o1_cold"]["gnomon"], "wall_ms"), "ttfr_ms": med(data["o1_cold"]["gnomon"], "ttfr_ms"), "ms_per_turn": med(data["o1_cold"]["gnomon"], "ms_per_turn"), "rss_mb": med(data["o1_cold"]["gnomon"], "peak_rss_mb"), "all_edits_ok": all(r["edit_verified"] for r in data["o1_cold"]["gnomon"])},
        "o1_cold_bionic": {"wall_ms": med(data["o1_cold"]["bionic"], "wall_ms"), "daemon_startup_ms": med(data["o1_cold"]["bionic"], "daemon_startup_ms"), "launch_ms": med(data["o1_cold"]["bionic"], "launch_ms"), "ttfr_ms": med(data["o1_cold"]["bionic"], "ttfr_ms"), "ms_per_turn_cold": med(data["o1_cold"]["bionic"], "ms_per_turn_cold"), "rss_mb": med(data["o1_cold"]["bionic"], "peak_rss_mb"), "all_edits_ok": all(r["edit_verified"] for r in data["o1_cold"]["bionic"])},
        "o1_warm_bionic": {"wall_ms": med(data["o1_warm"]["bionic"], "wall_ms"), "ttfr_ms": med(data["o1_warm"]["bionic"], "ttfr_ms"), "ms_per_turn": med(data["o1_warm"]["bionic"], "ms_per_turn"), "rss_mb": med(data["o1_warm"]["bionic"], "peak_rss_mb"), "all_edits_ok": all(r["edit_verified"] for r in data["o1_warm"]["bionic"])},
    }
    print("  Summary:", json.dumps(summary, indent=2))
    return {"summary": summary, "raw": data}


if __name__ == "__main__":
    s1 = run_s1()
    (OUT_DIR / "s1_wire_cost.json").write_text(json.dumps(s1, indent=2) + "\n")
    s2 = run_s2(rounds=5)
    (OUT_DIR / "s2_overhead.json").write_text(json.dumps(s2, indent=2) + "\n")
    print("\nSaved raw/s1_wire_cost.json and raw/s2_overhead.json")
