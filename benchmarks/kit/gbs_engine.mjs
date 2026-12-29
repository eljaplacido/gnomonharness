#!/usr/bin/env node
/**
 * GBS-ENGINE (v0.3) — ETP v1, Prefix KV Hygiene, Ephemeral Isolation &
 * Session VRAM Release Benchmark Suite.
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 * Supports --self-test (mock ETP v1 server + negative control),
 * --url <endpoint> (live ETP v1 / OpenAI-compatible engine), --json, --help.
 */
import http from "node:http";
import { pathToFileURL } from "node:url";

function parseArgs(argv) {
  const opts = { url: null, token: null, model: "mock-etp-v1", json: false, help: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--self-test") opts.selfTest = true;
    else if (a === "--url" && argv[i + 1]) opts.url = argv[++i];
    else if (a === "--token" && argv[i + 1]) opts.token = argv[++i];
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
  }
  return opts;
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
    const t1 = await postChat(baseUrl, { ...authHdr, "x-augur-session-id": sid }, { model, messages: baseMsgs, max_tokens: 16, stream: false });
    const t2 = await postChat(baseUrl, { ...authHdr, "x-augur-session-id": sid }, {
      model,
      messages: [...baseMsgs, { role: "assistant", content: "Tracked." }, { role: "user", content: "Confirm invariant." }],
      max_tokens: 16,
      stream: false,
    });
    const ephem = await Promise.all(
      [1, 2, 3].map((i) =>
        postChat(
          baseUrl,
          { ...authHdr, "x-augur-session-id": `${sid}-ephem-${i}`, "x-gnomon-cache-priority": "ephemeral", "x-gnomon-phase": "side_op" },
          { model, messages: [{ role: "user", content: `Summarize error ${i}` }], max_tokens: 16, stream: false },
        ),
      ),
    );
    const t3 = await postChat(baseUrl, { ...authHdr, "x-augur-session-id": sid }, {
      model,
      messages: [...baseMsgs, { role: "assistant", content: "Tracked." }, { role: "user", content: "Confirm invariant again." }],
      max_tokens: 16,
      stream: false,
    });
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

    let negativeControl = null;
    if (includeNegativeControl) {
      negMock = await startMockEtpServer({ isolateEphemeral: false, requireAuthOnDelete: true });
      const nsid = `gbs-neg-${Date.now()}`;
      await postChat(negMock.url, { "x-augur-session-id": nsid }, { model: "mock-etp-v1", messages: baseMsgs, max_tokens: 16 });
      await postChat(negMock.url, { "x-augur-session-id": `${nsid}-ephem`, "x-gnomon-cache-priority": "ephemeral" }, { model: "mock-etp-v1", messages: [{ role: "user", content: "ephem" }], max_tokens: 16 });
      const nt3 = await postChat(negMock.url, { "x-augur-session-id": nsid }, { model: "mock-etp-v1", messages: [...baseMsgs, { role: "assistant", content: "ok" }, { role: "user", content: "again" }], max_tokens: 16 });
      const unauthDel = await fetch(`${negMock.url}/v1/sessions/${nsid}`, { method: "DELETE" });
      const nHit3 = Number(nt3.headers["x-augur-cache-hit-ratio"] ?? 0);
      negativeControl = {
        detected_kv_eviction: nHit3 === 0 && negMock.events.primaryEvictions > 0,
        detected_unauth_delete_401: unauthDel.status === 401,
        pass: nHit3 === 0 && negMock.events.primaryEvictions > 0 && unauthDel.status === 401,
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
      (!negativeControl || negativeControl.pass);

    return {
      suite: "GBS-ENGINE",
      version: "0.3",
      target: mock ? "mock_etp_v1" : baseUrl,
      pass,
      checks: {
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
    console.log("Usage: node gbs_engine.mjs [--self-test | --url <http://host:port>] [--token <tok>] [--model <id>] [--json]");
    process.exit(0);
  }
  const res = await runGbsEngine({ baseUrl: opts.selfTest ? null : opts.url, token: opts.token, model: opts.model });
  console.log(opts.json ? JSON.stringify(res, null, 2) : `GBS-ENGINE: ${res.pass ? "PASS" : "FAIL"} (kv_hit t2=${res.checks.turn2_cache_hit_ratio} -> t3=${res.checks.turn3_cache_hit_ratio_after_ephemeral}, delete=${res.checks.delete_session_status}, neg=${res.negative_control?.pass})`);
  process.exit(res.pass ? 0 : 1);
}
