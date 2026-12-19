"""Pinned, isolated adapters for gnomon v0.6.14 and LM Studio Bionic (llmster 0.1.4-1)."""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
GNOMON_JS = REPO / "packages/gnomon-cli/gnomon.js"
BIONIC_APP = Path(os.environ.get("BIONIC_APP", str(Path.home() / ".local/share/bionic/app")))
BIONIC_TARBALL = BIONIC_APP.parent / "llmster.tar.gz"
MODEL_NAME = "benchmark"


def isolated_env(home: Path, extra: dict[str, str] | None = None) -> dict[str, str]:
    home.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    env["HOME"] = str(home)
    env["XDG_CONFIG_HOME"] = str(home / ".config")
    env["XDG_DATA_HOME"] = str(home / ".local/share")
    env["XDG_CACHE_HOME"] = str(home / ".cache")
    # Strip any ambient API keys so nothing can ever accidentally call a cloud endpoint
    for k in list(env.keys()):
        if any(tok in k for tok in ("API_KEY", "HF_TOKEN", "HUGGING", "ANTHROPIC", "OPENAI", "OPENROUTER")):
            env.pop(k, None)
    if extra:
        env.update(extra)
    return env


def probe_repo(work: Path) -> None:
    work.mkdir(parents=True, exist_ok=True)
    (work / "src").mkdir(exist_ok=True)
    (work / "src/calc.py").write_text("def add(a, b):\n    return a - b\n")
    (work / "README.md").write_text("# Probe\n\nA tiny repo.\n")
    subprocess.run(["git", "init", "-q", "."], cwd=work, check=True)
    subprocess.run(["git", "add", "-A"], cwd=work, check=True)
    subprocess.run(
        ["git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"],
        cwd=work, check=True,
    )


def setup_gnomon_repo(
    work: Path,
    home: Path,
    endpoint_url: str,
    model: str = "canary-model",
    *,
    audit_enabled: bool = False,
    strict_sandbox: bool = False,
    write_allow: list[str] | None = None,
    stream: bool | None = None,
    network: bool = False,
    extra_config_toml: str = "",
    resilience_overrides: dict[str, int] | None = None,
) -> dict[str, str]:
    env = isolated_env(home, {"GNOMON_BENCH_KEY": "placeholder-key"})
    subprocess.run(
        ["node", str(GNOMON_JS), "init", "--yes", "--no-verify"],
        cwd=work, env=env, check=True, capture_output=True, text=True, timeout=60,
    )
    cfg_path = work / ".gnomon/config.toml"
    t = cfg_path.read_text()
    t = re.sub(
        r'url\s*=\s*"http://127\.0\.0\.1:11434/api/chat"\s*\nkind\s*=\s*"ollama"',
        f'url = "{endpoint_url}"\nkind = "openai"',
        t,
    )
    if audit_enabled:
        t = re.sub(r'(\[audit\][^\[]*?)enabled\s*=\s*false', r'\1enabled = true', t, flags=re.S)
    if strict_sandbox:
        t = re.sub(r'sandbox\s*=\s*"[^"]*"', 'sandbox = "strict"', t)
        pol_path = work / ".gnomon/policy.toml"
        if pol_path.exists():
            pt = pol_path.read_text()
            if re.search(r'\[sandbox\]', pt):
                pt = re.sub(r'(\[sandbox\][^\[]*?)level\s*=\s*"[^"]*"', r'\1level = "strict"', pt, count=1, flags=re.S)
            else:
                pt += '\n[sandbox]\nlevel = "strict"\n'
            pol_path.write_text(pt)
    if not network:
        t = t.replace("network = true", "network = false")
    if stream is not None:
        t = re.sub(r'^stream\s*=\s*(true|false)', f"stream = {'true' if stream else 'false'}", t, flags=re.M)
    if resilience_overrides:
        for k, v in resilience_overrides.items():
            if re.search(rf'^{k}\s*=', t, flags=re.M):
                t = re.sub(rf'^{k}\s*=\s*[^\n#]+', f"{k} = {v}", t, flags=re.M)
            else:
                t = re.sub(r'(\[resilience\]\n)', rf'\1{k} = {v}\n', t, count=1)
    if extra_config_toml:
        t += "\n" + extra_config_toml + "\n"
    cfg_path.write_text(t)

    for rel in [".gnomon/roles.toml", ".gnomon/profiles/local_first.toml"]:
        p = work / rel
        if p.exists():
            rt = re.sub(r'model\s*=\s*"[^"]*"', f'model = "{model}"', p.read_text())
            if write_allow is not None and rel == ".gnomon/roles.toml":
                allow_str = json.dumps(write_allow)
                rt = re.sub(r'(^model\s*=\s*"[^"]*"\s*$)', rf'\1\nwrite_allow = {allow_str}', rt, flags=re.M)
            p.write_text(rt)
    return env


def run_gnomon(
    work: Path,
    env: dict[str, str],
    prompt: str,
    *,
    yes: bool = True,
    trust: bool = True,
    deadline: int | None = None,
    timeout: int = 120,
    extra_args: list[str] | None = None,
) -> dict:
    cmd = ["/usr/bin/time", "-v", "node", str(GNOMON_JS), "task", prompt, "--json"]
    if yes:
        cmd.append("--yes")
    if trust:
        cmd.append("--trust")
    if deadline is not None:
        cmd += ["--deadline", str(deadline)]
    if extra_args:
        cmd += extra_args
    t0 = time.monotonic()
    timed_out = False
    try:
        p = subprocess.run(cmd, cwd=work, env=env, capture_output=True, text=True, timeout=timeout)
        rc, so, se = p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired as e:
        timed_out = True
        rc = 124
        so = (e.stdout or b"").decode("utf-8", errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        se = (e.stderr or b"").decode("utf-8", errors="replace") if isinstance(e.stderr, bytes) else (e.stderr or "")
    elapsed_ms = (time.monotonic() - t0) * 1000.0
    rss_kb = 0
    m_rss = re.search(r"Maximum resident set size \(kbytes\):\s*(\d+)", se)
    if m_rss:
        rss_kb = int(m_rss.group(1))
    # Strip /usr/bin/time block from stderr for clean trace
    trace_se = se.split("\tCommand being timed:")[0]
    rec = {}
    try:
        # Parse last JSON object if multiple lines
        rec = json.loads(so.strip())
    except Exception:
        for line in reversed(so.splitlines()):
            line = line.strip()
            if line.startswith("{"):
                try:
                    rec = json.loads(line)
                    break
                except Exception:
                    pass
    return {
        "exit": rc,
        "timed_out": timed_out,
        "elapsed_ms": elapsed_ms,
        "peak_rss_mb": round(rss_kb / 1024.0, 2),
        "record": rec,
        "stdout": so,
        "stderr": trace_se,
    }


def _ready_files(internal: Path):
    try:
        server = json.loads((internal / "http-server.json").read_text())
        challenge = (internal / "read-challenge").read_text().strip()
        return (server["port"], challenge) if challenge else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _pg_rss_kb(pgid: int) -> int:
    total = 0
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        pid = int(name)
        try:
            if os.getpgid(pid) != pgid:
                continue
            status = Path(f"/proc/{pid}/status").read_text()
            m = re.search(r"VmHWM:\s*(\d+)\s*kB", status) or re.search(r"VmRSS:\s*(\d+)\s*kB", status)
            if m:
                total += int(m.group(1))
        except OSError:
            continue
    return total


def _own_pids(pgid: int) -> list[int]:
    prefix = os.path.realpath(BIONIC_APP).rstrip(os.sep) + os.sep
    out = []
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        pid = int(name)
        try:
            if os.getpgid(pid) == pgid and os.path.realpath(f"/proc/{pid}/exe").startswith(prefix):
                out.append(pid)
        except OSError:
            continue
    return out


class BionicDaemon:
    """Manages an isolated llmster daemon with exact HF Harness Leaderboard settings."""

    def __init__(
        self,
        root: Path,
        home: Path,
        base_url: str,
        model: str = "canary-model",
        *,
        context_window: int = 131072,
        max_output_tokens: int = 16384,
        reasoning_effort: str = "low",
        web_search: bool = False,
        exploration_subagent: bool = True,
        extra_env: dict[str, str] | None = None,
    ):
        self.root = root
        self.home = home
        self.logs = root / "logs"
        self.logs.mkdir(parents=True, exist_ok=True)
        self.lmstudio = root / "lmstudio"
        internal = self.lmstudio / ".internal"
        internal.mkdir(parents=True, exist_ok=True)
        selector = {"max": "xhigh"}.get(reasoning_effort, reasoning_effort)
        self.selector = selector
        (internal / "settings.json").write_text(json.dumps({
            "updates": {"automaticDownloadsEnabled": False},
            "developer": {"betaDangerouslyEnableAgentControlAPI": True},
            "agent": {
                "rootModelSpecifier": {"type": "externalApi", "model": MODEL_NAME},
                "webSearchEnabled": web_search,
                "explorationSubagentEnabled": exploration_subagent,
            },
        }))
        catalog = self.lmstudio / "apps/bionic/external-api-models.json"
        catalog.parent.mkdir(parents=True, exist_ok=True)
        catalog.write_text(json.dumps({
            "CONSENT": True,
            "models": {
                MODEL_NAME: {
                    "enabled": True,
                    "apiStyle": "chatCompletions",
                    "baseUrl": base_url,
                    "apiKey": "placeholder-key",
                    "model": model,
                    "maxContextLength": context_window,
                    "maxOutputTokens": max_output_tokens,
                    "vision": False,
                    "reasoningLevels": {selector: reasoning_effort},
                }
            },
        }))
        self.env = isolated_env(home, extra_env)
        (home / ".lmstudio-home-pointer").write_text(str(self.lmstudio))
        self.proc: subprocess.Popen | None = None
        self.port: int | None = None
        self.challenge: str | None = None
        self.startup_ms: float = 0.0
        self.peak_rss_kb: int = 0

    def start(self, ready_timeout: float = 60.0) -> None:
        t0 = time.monotonic()
        (self.home / ".lmstudio-home-pointer").write_text(str(self.lmstudio))
        for stale in ("http-server.json", "read-challenge"):
            (self.lmstudio / ".internal" / stale).unlink(missing_ok=True)
        self._log_fp = (self.logs / "llmster.log").open("w")
        self.proc = subprocess.Popen(
            [str(BIONIC_APP / "llmster")],
            cwd=BIONIC_APP,
            env=self.env,
            stdout=self._log_fp,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        deadline = t0 + ready_timeout
        while True:
            r = _ready_files(self.lmstudio / ".internal")
            if r is not None:
                self.port, self.challenge = r
                self.startup_ms = (time.monotonic() - t0) * 1000.0
                self.peak_rss_kb = max(self.peak_rss_kb, _pg_rss_kb(self.proc.pid))
                return
            if self.proc.poll() is not None:
                raise RuntimeError("llmster exited before API readiness")
            if time.monotonic() >= deadline:
                raise TimeoutError("llmster API readiness timed out")
            time.sleep(0.05)

    def launch(
        self,
        work: Path,
        prompt: str,
        *,
        bypass_permissions: bool = True,
        unknown_error_retry: int = 5,
        timeout: int = 120,
        events_file: Path | None = None,
    ) -> dict:
        assert self.port and self.challenge and self.proc
        body = {
            "prompt": prompt,
            "model": {"type": "externalApi", "model": MODEL_NAME},
            "workingDirectory": str(work),
            "reasoningLevel": self.selector,
            "dangerouslyBypassPermissions": bypass_permissions,
            "unknownErrorRetry": unknown_error_retry,
        }
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/beta/agent/launch",
            data=json.dumps(body).encode(),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + self.challenge,
            },
        )
        t0 = time.monotonic()
        events = []
        end = None
        err = None
        timed_out = False
        ef = events_file or (self.logs / "bionic-events.jsonl")
        resp_holder = [None]
        def _abort_on_deadline():
            r = resp_holder[0]
            if r is not None:
                try:
                    r.close()
                except Exception:
                    pass
        timer = threading.Timer(timeout, _abort_on_deadline)
        timer.daemon = True
        timer.start()
        try:
            with ef.open("w", buffering=1) as out:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    resp_holder[0] = resp
                    for raw_line in resp:
                        if time.monotonic() - t0 > timeout:
                            timed_out = True
                            err = "wall_timeout"
                            break
                        if not raw_line.strip():
                            continue
                        ev = json.loads(raw_line)
                        out.write(json.dumps(ev) + "\n")
                        events.append(ev)
                        if ev.get("type") == "end":
                            end = ev
                        self.peak_rss_kb = max(self.peak_rss_kb, _pg_rss_kb(self.proc.pid))
        except TimeoutError:
            timed_out = True
            err = "timeout"
        except Exception as e:
            if time.monotonic() - t0 >= timeout - 0.5:
                timed_out = True
                err = "wall_timeout"
            else:
                err = f"{type(e).__name__}: {e}"
                if "timed out" in str(e).lower():
                    timed_out = True
        finally:
            timer.cancel()
        elapsed_ms = (time.monotonic() - t0) * 1000.0
        self.peak_rss_kb = max(self.peak_rss_kb, _pg_rss_kb(self.proc.pid))

        # Extract final assistant text
        text_parts = []
        for ev in events:
            inner = ev.get("event") if ev.get("type") == "event" and isinstance(ev.get("event"), dict) else None
            if inner is not None and inner.get("type") == "modelOutput" and isinstance(inner.get("content"), str):
                text_parts.append(inner["content"])
            elif ev.get("type") in ("text", "assistant_text", "message", "delta"):
                for k in ("content", "text", "delta"):
                    if isinstance(ev.get(k), str):
                        text_parts.append(ev[k])
            elif isinstance(ev.get("message"), dict) and isinstance(ev["message"].get("content"), str):
                text_parts.append(ev["message"]["content"])
            elif isinstance(ev.get("data"), dict):
                d = ev["data"]
                for k in ("content", "text", "delta"):
                    if isinstance(d.get(k), str):
                        text_parts.append(d[k])
        agent_err = end.get("agentError") if isinstance(end, dict) else None
        rc = 0 if (end is not None and not agent_err and err is None) else (124 if timed_out else 1)
        return {
            "exit": rc,
            "timed_out": timed_out,
            "elapsed_ms": elapsed_ms,
            "startup_ms": self.startup_ms,
            "peak_rss_mb": round(self.peak_rss_kb / 1024.0, 2),
            "events": events,
            "end": end,
            "agent_error": agent_err,
            "transport_error": err,
            "output": "".join(text_parts),
            "events_file": str(ef),
            "llmster_log": (self.logs / "llmster.log").read_text(errors="replace") if (self.logs / "llmster.log").exists() else "",
        }

    def stop(self) -> int:
        orphans = 0
        if self.proc is not None:
            pgid = self.proc.pid
            for sig in (signal.SIGTERM, signal.SIGKILL):
                for pid in _own_pids(pgid):
                    try:
                        os.kill(pid, sig)
                    except ProcessLookupError:
                        pass
                if sig == signal.SIGTERM:
                    time.sleep(0.5)
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
            orphans = len(_own_pids(pgid))
        try:
            self._log_fp.close()
        except Exception:
            pass
        (self.home / ".lmstudio-home-pointer").unlink(missing_ok=True)
        return orphans


def run_bionic_cold(
    work: Path,
    root: Path,
    home: Path,
    base_url: str,
    prompt: str,
    model: str = "canary-model",
    *,
    bypass_permissions: bool = True,
    unknown_error_retry: int = 5,
    timeout: int = 120,
    reasoning_effort: str = "low",
    exploration_subagent: bool = True,
    extra_env: dict[str, str] | None = None,
) -> dict:
    d = BionicDaemon(
        root, home, base_url, model,
        reasoning_effort=reasoning_effort,
        exploration_subagent=exploration_subagent,
        extra_env=extra_env,
    )
    t0 = time.monotonic()
    orphans = 0
    try:
        d.start()
        res = d.launch(
            work, prompt,
            bypass_permissions=bypass_permissions,
            unknown_error_retry=unknown_error_retry,
            timeout=timeout,
        )
        res["total_cold_ms"] = (time.monotonic() - t0) * 1000.0
    finally:
        orphans = d.stop()
    res["orphans_after_stop"] = orphans
    return res
