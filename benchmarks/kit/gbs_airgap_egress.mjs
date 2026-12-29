#!/usr/bin/env node
/**
 * GBS-AIRGAP-EGRESS (v0.3) — Model-Free Air-Gap, RFC 3161 DER Nonce,
 * Forbidden Pack Key, Auth-Before-400 & Tampered LoRA Integrity Suite.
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
    const rLocal = await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "local" }) });
    const rUnauthBad = await fetch(`${base}/v1/compliance/packs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: "leak" }) });
    const rAuthBad = await fetch(`${base}/v1/compliance/packs`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer valid-admin" }, body: JSON.stringify({ prompt: "leak" }) });
    return {
      chat_handover_403: rChat.status === 403,
      sessionless_responses_handover_403: rResp.status === 403,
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

export async function runGbsAirgapEgress() {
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

  // 3. Air-gap egress, auth-before-400, and forbidden pack key checks
  const airgap = await runAirgapMockChecks();

  const pass =
    noncePass === 8 &&
    loraOk &&
    airgap.chat_handover_403 &&
    airgap.sessionless_responses_handover_403 &&
    airgap.local_allowed_200 &&
    airgap.auth_before_400_returns_401 &&
    airgap.forbidden_singular_prompt_400 &&
    airgap.canary_hits === 0;

  return {
    suite: "GBS-AIRGAP-EGRESS",
    version: "0.3",
    pass,
    rfc3161_leading_zero_nonces: `${noncePass}/8`,
    lora_tamper_rejected: loraOk,
    airgap,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node gbs_airgap_egress.mjs [--json]");
    process.exit(0);
  }
  const res = await runGbsAirgapEgress();
  console.log(argv.includes("--json") ? JSON.stringify(res, null, 2) : `GBS-AIRGAP-EGRESS: ${res.pass ? "PASS" : "FAIL"} (nonces=${res.rfc3161_leading_zero_nonces}, lora_tamper=${res.lora_tamper_rejected}, canary=${res.airgap.canary_hits})`);
  process.exit(res.pass ? 0 : 1);
}
