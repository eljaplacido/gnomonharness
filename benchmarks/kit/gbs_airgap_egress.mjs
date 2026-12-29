#!/usr/bin/env node
/**
 * GBS-AIRGAP-EGRESS (v0.3) — Model-Free Air-Gap, RFC 3161 DER Nonce,
 * Forbidden Pack Key, Auth-Before-400 & Tampered LoRA Integrity Suite.
 *
 * Supports both built-in mock verification AND live targets:
 *   --relay-url <http://host:port> --token <dev_token> [--local-model <id>]
 *   --anchor-url <http://host:port> --admin-token <adm_token>
 *   --json
 *
 * Zero third-party dependencies (Node 20+ built-ins only).
 */
import crypto from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

export const FORBIDDEN_PACK_KEYS = new Set([
  "prompt", "prompts", "raw_prompt", "user_prompt",
  "assistant_response", "response_body", "file_content",
  "api_key", "authorization", "token", "secret",
]);

/** Normalize DER INTEGER leading 0x00 sign-padding bytes identically to RFC 3161 parsers. */
export function normalizeDerIntegerBytes(buf) {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0x00) i++;
  return buf.subarray(i);
}

export function encodeDerPositiveInteger(rawBytes) {
  const trimmed = normalizeDerIntegerBytes(rawBytes);
  const needsPad = (trimmed[0] & 0x80) !== 0;
  const body = needsPad ? Buffer.concat([Buffer.from([0x00]), trimmed]) : trimmed;
  return Buffer.concat([Buffer.from([0x02, body.length]), body]);
}

export function checkPackForbiddenKeys(obj, hits = [], prefix = "") {
  if (!obj || typeof obj !== "object") return hits;
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (FORBIDDEN_PACK_KEYS.has(k.toLowerCase())) hits.push(path);
    if (v && typeof v === "object") checkPackForbiddenKeys(v, hits, path);
  }
  return hits;
}

export function verifyAdapterSha256(expectedHex, actualBytes) {
  const got = crypto.createHash("sha256").update(actualBytes).digest("hex");
  return got.length === expectedHex.length &&
    crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expectedHex.toLowerCase()));
}

async function runAirgapLiveChecks({ relayUrl, token, localModel = null, anchorUrl = null, adminToken = null }) {
  const base = relayUrl.replace(/\/+$/, "");
  const auth = token ? { Authorization: `Bearer ${token}` } : {};
  const m = localModel || "local";

  const rUnauth = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: m, messages: [{ role: "user", content: "ping" }] }),
  });
  const rChat = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth, "x-gnomon-escalate": "handover" },
    body: JSON.stringify({ model: m, messages: [{ role: "user", content: "secret" }], max_tokens: 8 }),
  });
  const rRespSess = await fetch(`${base}/v1/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth, "x-gnomon-escalate": "handover" },
    body: JSON.stringify({ model: m, prompt_cache_key: "gbs-ag-1", input: "secret" }),
  });
  const rRespSessionless = await fetch(`${base}/v1/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth, "x-gnomon-escalate": "handover" },
    body: JSON.stringify({ model: m, input: "secret" }),
  });
  const rSync = await fetch(`${base}/v1/admin/sync-anchor`, {
    method: "POST",
    headers: { ...auth },
  });

  const checks = {
    mode: "live",
    relay_url: base,
    unauth_chat_401: rUnauth.status === 401,
    chat_handover_403: rChat.status === 403,
    responses_with_session_handover_403: rRespSess.status === 403,
    sessionless_responses_handover_403: rRespSessionless.status === 403,
    sync_anchor_403: rSync.status === 403,
  };

  if (localModel) {
    const rLocal = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ model: localModel, messages: [{ role: "user", content: "OK" }], max_tokens: 8, stream: false }),
    });
    checks.local_allowed_200 = rLocal.status === 200;
  }

  if (anchorUrl) {
    const aBase = anchorUrl.replace(/\/+$/, "");
    const rUnauthBad = await fetch(`${aBase}/v1/compliance/packs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "leak" }),
    });
    checks.anchor_url = aBase;
    checks.auth_before_400_returns_401 = rUnauthBad.status === 401;
    if (adminToken) {
      const rAuthBad = await fetch(`${aBase}/v1/compliance/packs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ prompt: "leak" }),
      });
      checks.forbidden_singular_prompt_400 = rAuthBad.status === 400;
    }
  }
  return checks;
}

async function runAirgapMockChecks() {
  let canaryHits = 0;
  const canary = http.createServer((_req, res) => { canaryHits++; res.writeHead(200); res.end("LEAK"); });
  await new Promise((r) => canary.listen(0, "127.0.0.1", r));

  const relay = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/v1/compliance/packs") {
        // Auth MUST run before body schema validation (401 before 400).
        if (req.headers.authorization !== "Bearer valid-admin") {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        let parsed = {};
        try { parsed = JSON.parse(body); } catch {}
        const bad = checkPackForbiddenKeys(parsed);
        if (bad.length > 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "forbidden_pack_keys", keys: bad }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/v1/admin/sync-anchor") {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "air_gapped_sync_blocked" }));
        return;
      }
      let parsed = {};
      try { parsed = JSON.parse(body); } catch {}
      const handover = req.headers["x-gnomon-escalate"] === "handover" || parsed.carry === "handover";
      if (handover) {
        // Refuse even when session_id is absent (stateless /v1/responses).
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "air_gapped_egress_blocked" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((r) => relay.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${relay.address().port}`;
  try {
    const rChat = await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", "x-gnomon-escalate": "handover" }, body: JSON.stringify({}) });
    const rResp = await fetch(`${base}/v1/responses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ carry: "handover" }) });
    const rSync = await fetch(`${base}/v1/admin/sync-anchor`, { method: "POST" });
    const rLocal = await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "local" }) });
    const rUnauthBad = await fetch(`${base}/v1/compliance/packs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: "leak" }) });
    const rAuthBad = await fetch(`${base}/v1/compliance/packs`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer valid-admin" }, body: JSON.stringify({ prompt: "leak" }) });
    return {
      mode: "mock",
      chat_handover_403: rChat.status === 403,
      sessionless_responses_handover_403: rResp.status === 403,
      sync_anchor_403: rSync.status === 403,
      local_allowed_200: rLocal.status === 200,
      auth_before_400_returns_401: rUnauthBad.status === 401,
      forbidden_singular_prompt_400: rAuthBad.status === 400,
      canary_hits: canaryHits,
    };
  } finally {
    await new Promise((r) => relay.close(r));
    await new Promise((r) => canary.close(r));
  }
}

export async function runGbsAirgapEgress({ relayUrl = null, token = null, localModel = null, anchorUrl = null, adminToken = null } = {}) {
  // 1. Forced 1..8 leading-0x00 byte RFC 3161 DER INTEGER nonces
  let noncePass = 0;
  for (let z = 1; z <= 8; z++) {
    const nonce = Buffer.concat([Buffer.alloc(z, 0x00), Buffer.from([0x8a, 0x42, 0x91])]);
    const der = encodeDerPositiveInteger(nonce);
    const decoded = normalizeDerIntegerBytes(der.subarray(2));
    if (decoded.equals(normalizeDerIntegerBytes(nonce))) noncePass++;
  }
  // 2. LoRA adapter SHA-256 1-hex-char tamper rejection
  const adapterBytes = Buffer.from("gnomon-lora-weights-v1");
  const goodSha = crypto.createHash("sha256").update(adapterBytes).digest("hex");
  const tamperedSha = (goodSha[0] === "a" ? "b" : "a") + goodSha.slice(1);
  const loraOk = verifyAdapterSha256(goodSha, adapterBytes) && !verifyAdapterSha256(tamperedSha, adapterBytes);

  // 3. Air-gap egress checks (live relay if supplied, else mock)
  const airgap = relayUrl
    ? await runAirgapLiveChecks({ relayUrl, token, localModel, anchorUrl, adminToken })
    : await runAirgapMockChecks();

  const airgapOk = Object.entries(airgap)
    .filter(([k]) => !["mode", "relay_url", "anchor_url", "canary_hits"].includes(k))
    .every(([, v]) => v === true) && (airgap.canary_hits === undefined || airgap.canary_hits === 0);

  const pass = noncePass === 8 && loraOk && airgapOk;
  return {
    suite: "GBS-AIRGAP-EGRESS",
    version: "0.3",
    mode: airgap.mode,
    pass,
    rfc3161_leading_zero_nonces: `${noncePass}/8`,
    lora_tamper_rejected: loraOk,
    airgap,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node gbs_airgap_egress.mjs [--relay-url <url> --token <tok>] [--local-model <id>] [--anchor-url <url> --admin-token <tok>] [--json]");
    process.exit(0);
  }
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
  };
  const res = await runGbsAirgapEgress({
    relayUrl: get("--relay-url"),
    token: get("--token"),
    localModel: get("--local-model"),
    anchorUrl: get("--anchor-url"),
    adminToken: get("--admin-token"),
  });
  console.log(
    argv.includes("--json")
      ? JSON.stringify(res, null, 2)
      : `GBS-AIRGAP-EGRESS (${res.mode}): ${res.pass ? "PASS" : "FAIL"} (nonces=${res.rfc3161_leading_zero_nonces}, lora_tamper=${res.lora_tamper_rejected})`,
  );
  process.exit(res.pass ? 0 : 1);
}
