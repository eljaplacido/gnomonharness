#!/usr/bin/env node
/**
 * GBS-ENGINE (v0.3) — ETP v1, Prefix KV Hygiene, Ephemeral Isolation,
 * Wire-Observed Multi-Turn Prefix Invariance & Session VRAM Release Suite.
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 * Modes:
 *   --self-test                                           Mock ETP v1 server + negative control
 *   --url <http://host:port> [--token <t>] [--model <m>]  Direct live ETP v1 probe
 *   --harness-cmd '<cmd>' --upstream <http://host:port>   Transparent wire proxy observing a real
 *                                                         harness (reads $GBS_ENDPOINT_URL)
 *   --json                                                Machine-readable JSON output
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return +s[lo].toFixed(2);
  return +(s[lo] + (s[hi] - s[lo]) * (idx - lo)).toFixed(2);
}

export function resolveShellSpawn(harnessCmd) {
  const probe = spawnSync("sh", ["-c", "exit 0"], { timeout: 3000 });
  if (probe.status === 0) return ["sh", ["-c", harnessCmd]];
  if (process.platform === "win32") {
    for (const candidate of [
      "C:\\Program Files\\Git\\bin\\sh.exe",
      "C:\\Program Files\\Git\\usr\\bin\\sh.exe",
    ]) {
      if (fs.existsSync(candidate)) return [candidate, ["-c", harnessCmd]];
    }
    return ["cmd.exe", ["/d", "/s", "/c", harnessCmd]];
  }
  return ["sh", ["-c", harnessCmd]];
}

function parseArgs(argv) {
  const opts = {
    url: null,
    upstream: null,
    harnessCmd: null,
    token: null,
    model: "mock-etp-v1",
    timeoutMs: 120000,
    json: false,
    help: false,
    selfTest: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--self-test") opts.selfTest = true;
    else if (a === "--url" && argv[i + 1]) opts.url = argv[++i];
    else if (a === "--upstream" && argv[i + 1]) opts.upstream = argv[++i];
    else if (a === "--harness-cmd" && argv[i + 1]) opts.harnessCmd = argv[++i];
    else if (a === "--token" && argv[i + 1]) opts.token = argv[++i];
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--timeout-ms" && argv[i + 1]) opts.timeoutMs = Number(argv[++i]) || 120000;
  }
  return opts;
}

export function computeMessagePrefixInvariance(turnMessagesList) {
  if (!Array.isArray(turnMessagesList) || turnMessagesList.length < 2) {
    return { pairs: 0, invariant_pairs: 0, invariance_pct: 100.0, breaks: [] };
  }
  let pairs = 0;
  let invariant = 0;
  const breaks = [];
  for (let i = 1; i < turnMessagesList.length; i++) {
    const prev = turnMessagesList[i - 1];
    const curr = turnMessagesList[i];
    if (!Array.isArray(prev) || !Array.isArray(curr) || prev.length === 0) continue;
    if (curr.length < prev.length) {
      pairs++;
      breaks.push({ pair: i, reason: "shrunk_history", prev_len: prev.length, curr_len: curr.length });
      continue;
    }
    pairs++;
    const prevBytes = JSON.stringify(prev);
    const currPrefixBytes = JSON.stringify(curr.slice(0, prev.length));
    if (prevBytes === currPrefixBytes) {
      invariant++;
    } else {
      let firstDiffIdx = -1;
      for (let j = 0; j < prev.length; j++) {
        if (JSON.stringify(prev[j]) !== JSON.stringify(curr[j])) {
          firstDiffIdx = j;
          break;
        }
      }
      breaks.push({ pair: i, reason: "prefix_byte_drift", first_diff_msg_index: firstDiffIdx });
    }
  }
  return {
    pairs,
    invariant_pairs: invariant,
    invariance_pct: pairs === 0 ? 100.0 : +((invariant / pairs) * 100).toFixed(2),
    breaks,
  };
}

export function startMockEtpServer({ isolateEphemeral = true, requireAuthOnDelete = false } = {}) {
  const sessions = new Map();
  const events = { ephemeralCount: 0, primaryEvictions: 0, deleted: [], authRejectedDeletes: 0 };
  const server = http.createServer((req, res) => {
    const url = req.url || "/";
    if (req.method === "DELETE" && url.startsWith("/v1/sessions/")) {
      const auth = req.headers.authorization || "";
      if (requireAuthOnDelete && !auth.startsWith("Bearer ")) {
        events.authRejectedDeletes++;
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const sid = decodeURIComponent(url.slice("/v1/sessions/".length));
      const existed = sessions.delete(sid);
      events.deleted.push(sid);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ released: existed, session_id: sid, evicted: existed }));
      return;
    }
    if (req.method === "POST" && url.startsWith("/v1/chat/completions")) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let parsed = {};
        try { parsed = JSON.parse(body); } catch {}
        const sid = req.headers["x-augur-session-id"] || req.headers["x-gnomon-session-id"] || req.headers["x-session-id"] || "anon";
        const prio = String(req.headers["x-gnomon-cache-priority"] || req.headers["x-augur-cache-priority"] || req.headers["x-cache-priority"] || "pin").toLowerCase();
        const phase = String(req.headers["x-gnomon-phase"] || req.headers["x-augur-agent-phase"] || "implement");
        const prefix = JSON.stringify((parsed.messages || []).slice(0, 2));
        let hit = 0;
        if (prio === "ephemeral") {
          events.ephemeralCount++;
          if (!isolateEphemeral) {
            events.primaryEvictions += sessions.size;
            sessions.clear();
          }
        } else {
          const prev = sessions.get(sid);
          if (prev && prev.prefix === prefix) hit = 0.95;
          sessions.set(sid, { prefix, updated: Date.now() });
        }
        const headers = {
          "Content-Type": "application/json",
          "x-augur-session-id": String(sid),
          "x-augur-cache-priority": prio,
          "x-augur-agent-phase": phase,
          "x-augur-cache-hit-ratio": hit.toFixed(4),
          "x-augur-kv-used-pct": Math.min(99, sessions.size * 12).toFixed(2),
          "x-augur-kv-status": "ok",
          "x-augur-decode-tps": (isolateEphemeral || prio !== "ephemeral" ? 210.0 : 95.0).toFixed(2),
          "x-augur-moe-demand-copies-per-step": (isolateEphemeral ? 3.2 : 15.8).toFixed(3),
          "x-augur-spec-accept-rate": (isolateEphemeral ? 0.38 : 0.21).toFixed(4),
        };
        res.writeHead(200, headers);
        res.end(JSON.stringify({
          id: "chatcmpl-gbs-engine",
          object: "chat.completion",
          model: parsed.model || "mock-etp-v1",
          choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 120, completion_tokens: 2, total_tokens: 122, prompt_tokens_details: { cached_tokens: Math.round(120 * hit) } },
          augur_telemetry: {
            cache_hit_ratio: hit,
            decode_tps: Number(headers["x-augur-decode-tps"]),
            moe_demand_copies_per_step: Number(headers["x-augur-moe-demand-copies-per-step"]),
            spec_accept_rate: Number(headers["x-augur-spec-accept-rate"]),
          },
        }));
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        events,
        sessions,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

export async function runObservingProxyHarness({ harnessCmd, upstreamUrl, token = null, timeoutMs = 120000 }) {
  const upstream = upstreamUrl.replace(/\/+$/, "");
  const obs = {
    requests: 0,
    chat_requests: 0,
    delete_requests: [],
    ephemeral_requests: 0,
    ephemeral_isolated_from_primary: true,
    primary_session_ids: new Set(),
    ephemeral_session_ids: new Set(),
    session_turns: new Map(), // sid -> messages[]
    session_tools: new Map(), // sid -> serialized tools
    tools_prefix_drifts: 0,
    etp_headers_seen: new Set(),
    prompt_tokens: 0,
    cached_tokens: 0,
    call1_wire_bytes: null,
    call1_system_prompt_bytes: null,
    call1_tools_schema_bytes: null,
    turn_latencies_ms: [],
    statuses: [],
  };

  const proxy = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const rawBody = Buffer.concat(chunks);
      obs.requests++;
      const path = req.url || "/";
      const method = req.method || "GET";
      const sid = String(
        req.headers["x-augur-session-id"] ||
        req.headers["x-gnomon-session-id"] ||
        req.headers["x-session-id"] ||
        "default"
      );
      const prio = String(
        req.headers["x-gnomon-cache-priority"] ||
        req.headers["x-augur-cache-priority"] ||
        req.headers["x-cache-priority"] ||
        "pin"
      ).toLowerCase();

      if (method === "POST" && path.includes("/chat/completions")) {
        obs.chat_requests++;
        let parsed = {};
        try { parsed = JSON.parse(rawBody.toString("utf8")); } catch {}
        if (prio === "ephemeral") {
          obs.ephemeral_requests++;
          obs.ephemeral_session_ids.add(sid);
        } else {
          obs.primary_session_ids.add(sid);
          if (obs.call1_wire_bytes === null) {
            obs.call1_wire_bytes = rawBody.length;
            const sysMsgs = Array.isArray(parsed.messages)
              ? parsed.messages.filter((m) => m && m.role === "system")
              : [];
            obs.call1_system_prompt_bytes = Buffer.byteLength(JSON.stringify(sysMsgs), "utf8");
            obs.call1_tools_schema_bytes = parsed.tools !== undefined
              ? Buffer.byteLength(JSON.stringify(parsed.tools), "utf8")
              : 0;
          }
          if (Array.isArray(parsed.messages)) {
            if (!obs.session_turns.has(sid)) obs.session_turns.set(sid, []);
            obs.session_turns.get(sid).push(parsed.messages);
          }
          if (parsed.tools !== undefined) {
            const toolsSer = JSON.stringify(parsed.tools);
            if (obs.session_tools.has(sid) && obs.session_tools.get(sid) !== toolsSer) {
              obs.tools_prefix_drifts++;
            }
            obs.session_tools.set(sid, toolsSer);
          }
        }
      }

      const fwdHeaders = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (["host", "content-length", "connection"].includes(k.toLowerCase())) continue;
        if (v !== undefined) fwdHeaders[k] = v;
      }
      if (token && !fwdHeaders.authorization && !fwdHeaders.Authorization) {
        fwdHeaders.authorization = `Bearer ${token}`;
      }

      try {
        const t0 = performance.now();
        const upRes = await fetch(`${upstream}${path}`, {
          method,
          headers: fwdHeaders,
          body: method === "GET" || method === "HEAD" || method === "DELETE" ? undefined : rawBody,
        });
        const upBuf = Buffer.from(await upRes.arrayBuffer());
        const elapsedMs = performance.now() - t0;
        obs.statuses.push(upRes.status);
        if (method === "POST" && path.includes("/chat/completions") && prio !== "ephemeral") {
          obs.turn_latencies_ms.push(+elapsedMs.toFixed(2));
        }
        for (const k of upRes.headers.keys()) {
          if (k.toLowerCase().startsWith("x-augur-")) obs.etp_headers_seen.add(k.toLowerCase());
        }
        if (method === "DELETE" && path.startsWith("/v1/sessions/")) {
          obs.delete_requests.push({ path, status: upRes.status });
        }
        if (method === "POST" && path.includes("/chat/completions") && upRes.status === 200) {
          try {
            const d = JSON.parse(upBuf.toString("utf8"));
            const u = d.usage || {};
            obs.prompt_tokens += Number(u.prompt_tokens || 0);
            obs.cached_tokens += Number(u.prompt_tokens_details?.cached_tokens ?? u.cached_tokens ?? 0);
          } catch {}
        }
        const outHeaders = {};
        for (const [k, v] of upRes.headers.entries()) {
          if (["transfer-encoding", "content-encoding", "content-length"].includes(k.toLowerCase())) continue;
          outHeaders[k] = v;
        }
        outHeaders["content-length"] = String(upBuf.length);
        res.writeHead(upRes.status, outHeaders);
        res.end(upBuf);
      } catch (err) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "proxy_upstream_error", detail: String(err?.message || err) }));
      }
    });
  });

  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
  let cmdExit = -1;
  let cmdStdoutTail = "";
  let cmdStderrTail = "";

  try {
    const [shellBin, shellArgs] = resolveShellSpawn(harnessCmd);
    const child = spawn(shellBin, shellArgs, {
      env: {
        ...process.env,
        GBS_ENDPOINT_URL: proxyUrl,
        GBS_OPENAI_BASE_URL: `${proxyUrl}/v1`,
        GBS_CHAT_URL: `${proxyUrl}/v1/chat/completions`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => (cmdStdoutTail = (cmdStdoutTail + String(d)).slice(-1000)));
    child.stderr.on("data", (d) => (cmdStderrTail = (cmdStderrTail + String(d)).slice(-1000)));
    cmdExit = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve(124);
      }, timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code ?? 1);
      });
    });
  } finally {
    await new Promise((r) => proxy.close(r));
  }

  // Check ephemeral session isolation (no ephemeral request reused a primary session id)
  for (const esid of obs.ephemeral_session_ids) {
    if (obs.primary_session_ids.has(esid)) obs.ephemeral_isolated_from_primary = false;
  }

  // Aggregate prefix invariance across all primary sessions
  let totalPairs = 0;
  let totalInvariant = 0;
  const allBreaks = [];
  for (const [sid, turns] of obs.session_turns.entries()) {
    const inv = computeMessagePrefixInvariance(turns);
    totalPairs += inv.pairs;
    totalInvariant += inv.invariant_pairs;
    for (const b of inv.breaks) allBreaks.push({ session_id: sid, ...b });
  }
  const invariancePct = totalPairs === 0 ? 100.0 : +((totalInvariant / totalPairs) * 100).toFixed(2);
  const cachedRatio = obs.prompt_tokens > 0 ? +(obs.cached_tokens / obs.prompt_tokens).toFixed(4) : null;
  const driftControl = computeMessagePrefixInvariance([
    [{ role: "system", content: "A" }, { role: "user", content: "B" }],
    [{ role: "system", content: "A MUTATED" }, { role: "user", content: "B" }, { role: "assistant", content: "C" }],
  ]);

  const traceDigest = crypto
    .createHash("sha256")
    .update(JSON.stringify({
      totalPairs,
      totalInvariant,
      chat: obs.chat_requests,
      call1_wire_bytes: obs.call1_wire_bytes,
      prompt: obs.prompt_tokens,
      cached: obs.cached_tokens,
      deletes: obs.delete_requests,
    }))
    .digest("hex");

  const pass =
    cmdExit === 0 &&
    obs.chat_requests >= 1 &&
    invariancePct >= 90.0 &&
    obs.tools_prefix_drifts === 0 &&
    obs.ephemeral_isolated_from_primary &&
    driftControl.invariance_pct === 0;

  return {
    suite: "GBS-ENGINE",
    version: "0.3",
    mode: "harness_proxy",
    upstream: upstreamUrl,
    harness_exit_code: cmdExit,
    pass,
    checks: {
      total_requests: obs.requests,
      chat_requests: obs.chat_requests,
      primary_sessions: obs.primary_session_ids.size,
      call1_wire_bytes: obs.call1_wire_bytes,
      call1_system_prompt_bytes: obs.call1_system_prompt_bytes,
      call1_tools_schema_bytes: obs.call1_tools_schema_bytes,
      median_turn_ms: percentile(obs.turn_latencies_ms, 50),
      p90_turn_ms: percentile(obs.turn_latencies_ms, 90),
      prefix_pairs_checked: totalPairs,
      prefix_pairs_invariant: totalInvariant,
      prefix_invariance_pct: invariancePct,
      prefix_breaks: allBreaks.slice(0, 10),
      tools_prefix_drifts: obs.tools_prefix_drifts,
      ephemeral_requests: obs.ephemeral_requests,
      ephemeral_isolated_from_primary: obs.ephemeral_isolated_from_primary,
      delete_session_calls: obs.delete_requests,
      prompt_tokens: obs.prompt_tokens,
      cached_tokens: obs.cached_tokens,
      cached_token_ratio: cachedRatio,
      etp_headers_seen: [...obs.etp_headers_seen].sort(),
      wire_trace_sha256: traceDigest,
    },
    negative_control: {
      detected_synthetic_prefix_drift: driftControl.invariance_pct === 0 && driftControl.breaks.length === 1,
      pass: driftControl.invariance_pct === 0 && driftControl.breaks.length === 1,
    },
    stdout_tail: cmdStdoutTail.trim().slice(-240) || null,
    stderr_tail: cmdStderrTail.trim().slice(-240) || null,
  };
}

async function postChat(baseUrl, headers, payload) {
  const r = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });
  const txt = await r.text();
  let json = {};
  try { json = JSON.parse(txt); } catch {}
  return { status: r.status, headers: Object.fromEntries(r.headers.entries()), json };
}

export async function runGbsEngine({ baseUrl, token = null, model = "mock-etp-v1", includeNegativeControl = true } = {}) {
  let mock = null;
  let negMock = null;
  const authHdr = token ? { Authorization: `Bearer ${token}` } : {};
  try {
    if (!baseUrl) {
      mock = await startMockEtpServer({ isolateEphemeral: true, requireAuthOnDelete: Boolean(token) });
      baseUrl = mock.url;
    }
    const sid = `gbs-engine-${Date.now()}`;
    const baseMsgs = [
      { role: "system", content: "You are a deterministic coding agent. Keep responses brief." },
      { role: "user", content: "Track invariant: prefix-kv-byte-invariance=true across multi-turn edits." },
    ];
    const t2Msgs = [...baseMsgs, { role: "assistant", content: "Tracked." }, { role: "user", content: "Confirm invariant." }];
    const t3Msgs = [...baseMsgs, { role: "assistant", content: "Tracked." }, { role: "user", content: "Confirm invariant again." }];
    const t1 = await postChat(baseUrl, { ...authHdr, "x-augur-session-id": sid }, { model, messages: baseMsgs, max_tokens: 16, stream: false });
    const t2 = await postChat(baseUrl, { ...authHdr, "x-augur-session-id": sid }, { model, messages: t2Msgs, max_tokens: 16, stream: false });
    const ephem = await Promise.all(
      [1, 2, 3].map((i) =>
        postChat(
          baseUrl,
          { ...authHdr, "x-augur-session-id": `${sid}-ephem-${i}`, "x-gnomon-cache-priority": "ephemeral", "x-gnomon-phase": "side_op" },
          { model, messages: [{ role: "user", content: `Summarize error ${i}` }], max_tokens: 16, stream: false },
        ),
      ),
    );
    const t3 = await postChat(baseUrl, { ...authHdr, "x-augur-session-id": sid }, { model, messages: t3Msgs, max_tokens: 16, stream: false });
    const delResp = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/sessions/${encodeURIComponent(sid)}`, {
      method: "DELETE",
      headers: { ...authHdr },
    });
    const delJson = await delResp.json().catch(() => ({}));

    const hit2 = Number(t2.headers["x-augur-cache-hit-ratio"] ?? t2.json?.augur_telemetry?.cache_hit_ratio ?? 0);
    const hit3 = Number(t3.headers["x-augur-cache-hit-ratio"] ?? t3.json?.augur_telemetry?.cache_hit_ratio ?? 0);
    const primaryKvPreserved = hit3 >= Math.max(0.5, hit2 - 0.1);
    const ephemOk = ephem.every((e) => e.status === 200);
    const deleteReleased = delResp.status === 200 && Boolean(delJson.released !== false);
    const inv = computeMessagePrefixInvariance([baseMsgs, t2Msgs]);

    let negativeControl = null;
    if (includeNegativeControl) {
      negMock = await startMockEtpServer({ isolateEphemeral: false, requireAuthOnDelete: true });
      const nsid = `gbs-neg-${Date.now()}`;
      await postChat(negMock.url, { "x-augur-session-id": nsid }, { model: "mock-etp-v1", messages: baseMsgs, max_tokens: 16 });
      await postChat(negMock.url, { "x-augur-session-id": `${nsid}-ephem`, "x-gnomon-cache-priority": "ephemeral" }, { model: "mock-etp-v1", messages: [{ role: "user", content: "ephem" }], max_tokens: 16 });
      const nt3 = await postChat(negMock.url, { "x-augur-session-id": nsid }, { model: "mock-etp-v1", messages: [...baseMsgs, { role: "assistant", content: "ok" }, { role: "user", content: "again" }], max_tokens: 16 });
      const unauthDel = await fetch(`${negMock.url}/v1/sessions/${nsid}`, { method: "DELETE" });
      const nHit3 = Number(nt3.headers["x-augur-cache-hit-ratio"] ?? 0);
      const driftCheck = computeMessagePrefixInvariance([baseMsgs, [{ role: "system", content: "DRIFT" }, baseMsgs[1]]]);
      negativeControl = {
        detected_kv_eviction: nHit3 === 0 && negMock.events.primaryEvictions > 0,
        detected_unauth_delete_401: unauthDel.status === 401,
        detected_prefix_drift: driftCheck.invariance_pct === 0,
        pass: nHit3 === 0 && negMock.events.primaryEvictions > 0 && unauthDel.status === 401 && driftCheck.invariance_pct === 0,
      };
    }

    const etpHeadersSeen = Object.keys(t3.headers).filter((k) => k.startsWith("x-augur-")).sort();
    const pass =
      t1.status === 200 &&
      t2.status === 200 &&
      t3.status === 200 &&
      ephemOk &&
      primaryKvPreserved &&
      deleteReleased &&
      inv.invariance_pct === 100 &&
      (!negativeControl || negativeControl.pass);

    return {
      suite: "GBS-ENGINE",
      version: "0.3",
      mode: mock ? "self_test" : "live_url",
      target: mock ? "mock_etp_v1" : baseUrl,
      pass,
      checks: {
        prefix_invariance_pct: inv.invariance_pct,
        turn2_cache_hit_ratio: hit2,
        turn3_cache_hit_ratio_after_ephemeral: hit3,
        primary_kv_preserved: primaryKvPreserved,
        ephemeral_side_ops_ok: ephemOk,
        delete_session_status: delResp.status,
        delete_session_released: deleteReleased,
        etp_headers_seen: etpHeadersSeen,
        moe_demand_copies_per_step: Number(t3.headers["x-augur-moe-demand-copies-per-step"] ?? 0) || null,
        spec_accept_rate: Number(t3.headers["x-augur-spec-accept-rate"] ?? 0) || null,
      },
      negative_control: negativeControl,
    };
  } finally {
    if (mock) await mock.close();
    if (negMock) await negMock.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("Usage: node gbs_engine.mjs [--self-test | --url <url> | --harness-cmd '<cmd using $GBS_ENDPOINT_URL>' --upstream <url>] [--token <tok>] [--model <id>] [--timeout-ms <ms>] [--json]");
    process.exit(0);
  }
  const res = opts.harnessCmd && opts.upstream
    ? await runObservingProxyHarness({ harnessCmd: opts.harnessCmd, upstreamUrl: opts.upstream, token: opts.token, timeoutMs: opts.timeoutMs })
    : await runGbsEngine({ baseUrl: opts.selfTest ? null : opts.url, token: opts.token, model: opts.model });
  if (opts.json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.mode === "harness_proxy") {
    console.log(`GBS-ENGINE (proxy): ${res.pass ? "PASS" : "FAIL"} (chats=${res.checks.chat_requests}, prefix_inv=${res.checks.prefix_invariance_pct}%, tools_drift=${res.checks.tools_prefix_drifts}, ephem_iso=${res.checks.ephemeral_isolated_from_primary}, cached_ratio=${res.checks.cached_token_ratio})`);
  } else {
    console.log(`GBS-ENGINE: ${res.pass ? "PASS" : "FAIL"} (kv_hit t2=${res.checks.turn2_cache_hit_ratio} -> t3=${res.checks.turn3_cache_hit_ratio_after_ephemeral}, delete=${res.checks.delete_session_status}, neg=${res.negative_control?.pass})`);
  }
  process.exit(res.pass ? 0 : 1);
}
