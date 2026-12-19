#!/usr/bin/env node
/**
 * oc_relay.mjs — Independent wire-metering & effort-enforcing relay for OpenCode Go / OpenAI endpoints.
 *
 * Mirrors `benchmarks/kit/relay-meter.mjs` + `hlb/data/meter.py`:
 *   - Injects `Authorization: Bearer <key>` from RELAY_KEY_ENV (containers never see the key).
 *   - Injects `x-opencode-session: <cell>` for stable prompt caching across turns of a cell.
 *   - Optionally enforces `reasoning_effort` (RELAY_FORCE_EFFORT) identically on every harness.
 *   - Injects `stream_options.include_usage = true` on streamed Chat Completions.
 *   - Meters exact server-reported prompt/cached/completion tokens, call counts, upstream latency
 *     (`model_ms`), and reference USD per cell. Never logs headers or keys.
 */
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";

const CHAT_PATH = /\/chat\/completions(\?|$)/;

const zero = () => ({
  requests: 0, model_calls: 0, responses_with_usage: 0, responses_without_usage: 0,
  input_uncached: 0, input_cached: 0, output: 0,
  usd: 0, model_ms: 0, status_4xx: 0, status_5xx: 0, errors: 0,
});

function sseLine(line) {
  const l = line.trim();
  if (!l.startsWith("data:")) return null;
  const payload = l.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try { return JSON.parse(payload); } catch { return null; }
}

function foldUsage(st, o) {
  if (!o || typeof o !== "object") return;
  if (o.model) st.model = o.model;
  const u = o.usage || o.response?.usage || o.message?.usage;
  if (!u) return;
  if (u.prompt_tokens !== undefined || u.completion_tokens !== undefined) {
    const cached = u.prompt_tokens_details?.cached_tokens ?? u.cached_tokens ?? 0;
    st.usage = {
      input_uncached: Math.max(0, (u.prompt_tokens ?? 0) - cached),
      input_cached: cached,
      output: u.completion_tokens ?? 0,
    };
  }
}

function priceUsd(model, u, prices) {
  if (!prices || !u) return 0;
  const p = prices[model] || prices[Object.keys(prices).find((k) => model && model.includes(k))];
  if (!p) return 0;
  const inp = p.input ?? 0;
  const cac = p.cached_input ?? inp;
  const out = p.output ?? 0;
  return (u.input_uncached * inp + u.input_cached * cac + u.output * out) / 1e6;
}

const env = process.env;
const UPSTREAM = new URL(env.RELAY_UPSTREAM || "https://opencode.ai/zen/go/v1");
const [lHost, lPort] = (env.RELAY_LISTEN || "172.17.0.1:14020").split(/:(?=[^:]*$)/);
const [cHost, cPort] = (env.RELAY_COUNTERS || "127.0.0.1:14029").split(/:(?=[^:]*$)/);
const KEY = env.RELAY_KEY_ENV ? (env[env.RELAY_KEY_ENV] || "") : "";
const FORCE_EFFORT = env.RELAY_FORCE_EFFORT || "";
const FORCE_MAX_TOKENS = env.RELAY_FORCE_MAX_TOKENS ? Number(env.RELAY_FORCE_MAX_TOKENS) : 0;
const PRICES = env.RELAY_PRICES ? JSON.parse(fs.readFileSync(env.RELAY_PRICES, "utf8")) : {};
const LOG = env.RELAY_LOG_DIR ? path.join(env.RELAY_LOG_DIR, "calls.jsonl") : null;
if (env.RELAY_LOG_DIR) fs.mkdirSync(env.RELAY_LOG_DIR, { recursive: true });

const totals = zero();
const cells = {};
let currentCell = null;

function add(cell, k, v) {
  totals[k] += v;
  if (cell) (cells[cell] ??= zero())[k] += v;
}

const relay = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const cell = req.headers["x-bench-cell"] || currentCell;
    const isChat = req.method === "POST" && CHAT_PATH.test(req.url || "");
    let bodyBuf = Buffer.concat(chunks);
    let reqModel = null;

    if (isChat && bodyBuf.length) {
      try {
        const j = JSON.parse(bodyBuf.toString("utf8"));
        reqModel = j.model ?? null;
        if (j.stream === true) {
          j.stream_options = { ...(j.stream_options || {}), include_usage: true };
        }
        if (FORCE_EFFORT) {
          j.reasoning_effort = FORCE_EFFORT;
        }
        if (FORCE_MAX_TOKENS > 0 && (!j.max_tokens || j.max_tokens < FORCE_MAX_TOKENS)) {
          j.max_tokens = FORCE_MAX_TOKENS;
        }
        bodyBuf = Buffer.from(JSON.stringify(j));
      } catch { /* pass through */ }
    }

    const t0 = Date.now();
    add(cell, "requests", 1);
    if (isChat) add(cell, "model_calls", 1);

    // Strip /v1 prefix duplication if UPSTREAM already ends in /v1
    const basePath = UPSTREAM.pathname.replace(/\/$/, "");
    let reqPath = req.url || "/";
    if (basePath.endsWith("/v1") && reqPath.startsWith("/v1/")) {
      reqPath = reqPath.slice(3);
    }
    const target = new URL(basePath + reqPath, UPSTREAM);
    const headers = {
      "content-type": req.headers["content-type"] || "application/json",
      "accept": req.headers["accept"] || "*/*",
      "accept-encoding": "identity",
      "content-length": String(bodyBuf.length),
      "user-agent": "gnomon-bench-relay/0.6.14",
      "x-opencode-session": `ses_${(cell || "default").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60)}`,
    };
    if (KEY) headers["authorization"] = `Bearer ${KEY}`;

    const mod = target.protocol === "https:" ? https : http;
    const st = { model: reqModel, usage: null };
    let lineBuf = "";
    let fullBody = "";
    let isSse = false;

    const up = mod.request(target, { method: req.method, headers, timeout: 180_000 }, (ur) => {
      const code = ur.statusCode ?? 502;
      if (code >= 500) add(cell, "status_5xx", 1);
      else if (code >= 400) add(cell, "status_4xx", 1);
      const ct = String(ur.headers["content-type"] || "");
      isSse = ct.includes("text/event-stream");
      const outHeaders = { ...ur.headers };
      delete outHeaders["transfer-encoding"];
      res.writeHead(code, outHeaders);
      ur.on("data", (chunk) => {
        res.write(chunk);
        if (!isChat) return;
        const s = chunk.toString("utf8");
        if (isSse) {
          lineBuf += s;
          let nl;
          while ((nl = lineBuf.indexOf("\n")) !== -1) {
            const o = sseLine(lineBuf.slice(0, nl));
            if (o) foldUsage(st, o);
            lineBuf = lineBuf.slice(nl + 1);
          }
        } else if (fullBody.length < 4_000_000) {
          fullBody += s;
        }
      });
      ur.on("end", () => {
        res.end();
        const ms = Date.now() - t0;
        if (!isChat) return;
        if (isSse && lineBuf) {
          const o = sseLine(lineBuf);
          if (o) foldUsage(st, o);
        } else if (!isSse && fullBody) {
          try { foldUsage(st, JSON.parse(fullBody)); } catch { /* ignore */ }
        }
        add(cell, "model_ms", ms);
        let usd = 0;
        if (st.usage) {
          add(cell, "responses_with_usage", 1);
          add(cell, "input_uncached", st.usage.input_uncached);
          add(cell, "input_cached", st.usage.input_cached);
          add(cell, "output", st.usage.output);
          usd = priceUsd(st.model || reqModel, st.usage, PRICES);
          add(cell, "usd", usd);
        } else {
          add(cell, "responses_without_usage", 1);
        }
        if (LOG) {
          fs.appendFileSync(LOG, JSON.stringify({
            ts: new Date().toISOString(), cell, model: st.model || reqModel,
            status: code, ms, usage: st.usage, usd,
          }) + "\n");
        }
      });
    });
    up.on("error", (err) => {
      add(cell, "errors", 1);
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `relay error: ${err.message}` } }));
      } else {
        res.end();
      }
    });
    up.write(bodyBuf);
    up.end();
  });
});

const ctrl = http.createServer((req, res) => {
  const u = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && u.pathname === "/counters") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ totals, cells }));
  } else if (req.method === "POST" && u.pathname === "/cell") {
    currentCell = u.searchParams.get("id") || null;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ cell: currentCell }));
  } else {
    res.writeHead(404);
    res.end();
  }
});

relay.listen(Number(lPort), lHost, () => {
  ctrl.listen(Number(cPort), cHost, () => {
    console.log(`oc_relay ready listen=${lHost}:${lPort} counters=${cHost}:${cPort}`);
  });
});
