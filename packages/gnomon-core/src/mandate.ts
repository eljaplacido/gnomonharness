/**
 * gnomon-core: Signed, time-bounded, revocable agent mandates (`gnomon.mandate/1`).
 *
 * Non-human identity & explicit delegation: binds an `agent_id` and `role` to
 * an issuer, optional `allowed_tools` / `allowed_paths` narrowing, and an
 * expiration timestamp, cryptographically signed with Ed25519 (node:crypto) or
 * HMAC-SHA256. Zero third-party dependencies.
 */

import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MANDATE_SCHEMA = "gnomon.mandate/1" as const;

export interface MandatePayload {
  schema: typeof MANDATE_SCHEMA;
  id: string;
  issuer: string;
  agent_id: string;
  role: string;
  allowed_tools?: string[];
  allowed_paths?: string[];
  issued_at: string;
  expires_at: string;
  alg: "ed25519" | "hmac-sha256";
}

export interface SignedMandate extends MandatePayload {
  signature: string;
}

export interface RevocationRecord {
  id: string;
  revoked_at: string;
  reason?: string;
}

export interface MandateVerifyResult {
  valid: boolean;
  mandate_id: string;
  mandate_sha256: string;
  reasons: string[];
}

export interface MandateCallCheck {
  allowed: boolean;
  mandate_id: string;
  mandate_sha256: string;
  reason?: string;
}

/** Deterministic canonical JSON payload without the signature field. */
export function canonicalMandateBytes(m: MandatePayload): Buffer {
  const ordered: Record<string, unknown> = {
    schema: m.schema,
    id: m.id,
    issuer: m.issuer,
    agent_id: m.agent_id,
    role: m.role,
    issued_at: m.issued_at,
    expires_at: m.expires_at,
    alg: m.alg,
  };
  if (m.allowed_tools && m.allowed_tools.length > 0) {
    ordered.allowed_tools = [...m.allowed_tools].sort();
  }
  if (m.allowed_paths && m.allowed_paths.length > 0) {
    ordered.allowed_paths = [...m.allowed_paths].sort();
  }
  return Buffer.from(JSON.stringify(ordered), "utf8");
}

/** SHA-256 digest of a signed mandate object. */
export function mandateDigest(m: SignedMandate): string {
  const body = Buffer.concat([canonicalMandateBytes(m), Buffer.from(`:${m.signature}`, "utf8")]);
  return createHash("sha256").update(body).digest("hex");
}

/** Generate a fresh Ed25519 PEM keypair for mandate signing/verification. */
export function generateMandateKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

/** Create and sign a mandate using Ed25519 private PEM or HMAC-SHA256 secret. */
export function createMandate(
  input: {
    id?: string;
    issuer: string;
    agent_id: string;
    role: string;
    allowed_tools?: string[];
    allowed_paths?: string[];
    ttl_seconds?: number;
    now?: Date;
    alg?: "ed25519" | "hmac-sha256";
  },
  key: string
): SignedMandate {
  const now = input.now ?? new Date();
  const ttlSec = input.ttl_seconds ?? 3600;
  if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
    throw new Error("mandate ttl_seconds must be a positive number");
  }
  const id = input.id?.trim() || `mnd_${createHash("sha256").update(`${input.agent_id}:${now.toISOString()}:${Math.random()}`).digest("hex").slice(0, 12)}`;
  const alg = input.alg ?? "ed25519";
  const payload: MandatePayload = {
    schema: MANDATE_SCHEMA,
    id,
    issuer: input.issuer.trim(),
    agent_id: input.agent_id.trim(),
    role: input.role.trim(),
    ...(input.allowed_tools?.length ? { allowed_tools: [...input.allowed_tools].sort() } : {}),
    ...(input.allowed_paths?.length ? { allowed_paths: [...input.allowed_paths].sort() } : {}),
    issued_at: now.toISOString(),
    expires_at: new Date(now.getTime() + ttlSec * 1000).toISOString(),
    alg,
  };
  const bytes = canonicalMandateBytes(payload);
  const sig =
    alg === "hmac-sha256"
      ? createHmac("sha256", key).update(bytes).digest("base64url")
      : cryptoSign(null, bytes, key).toString("base64url");
  return { ...payload, signature: sig };
}

/** Verify signature, schema, expiry, and revocation status of a signed mandate. */
export function verifyMandate(
  m: SignedMandate,
  opts: { publicKeyPem?: string; hmacSecret?: string; now?: Date; revokedIds?: ReadonlySet<string> } = {}
): MandateVerifyResult {
  const reasons: string[] = [];
  const sha = (() => {
    try {
      return mandateDigest(m);
    } catch {
      return "";
    }
  })();

  if (m.schema !== MANDATE_SCHEMA) reasons.push(`unknown mandate schema "${String(m.schema)}"`);
  if (!m.id || !m.issuer || !m.agent_id || !m.role) reasons.push("mandate is missing required identity fields");

  const nowMs = (opts.now ?? new Date()).getTime();
  const expMs = Date.parse(m.expires_at);
  const issMs = Date.parse(m.issued_at);
  if (!Number.isFinite(expMs) || !Number.isFinite(issMs)) {
    reasons.push("mandate has invalid issued_at/expires_at timestamp");
  } else {
    if (expMs <= nowMs) reasons.push(`mandate expired at ${m.expires_at}`);
    if (issMs > nowMs + 60_000) reasons.push(`mandate issued_at is in the future (${m.issued_at})`);
  }

  if (opts.revokedIds?.has(m.id)) {
    reasons.push(`mandate "${m.id}" is revoked`);
  }

  const bytes = canonicalMandateBytes(m);
  if (m.alg === "ed25519") {
    if (!opts.publicKeyPem) {
      reasons.push("missing Ed25519 public key for signature verification");
    } else {
      try {
        const ok = cryptoVerify(null, bytes, opts.publicKeyPem, Buffer.from(m.signature, "base64url"));
        if (!ok) reasons.push("invalid Ed25519 signature");
      } catch (err) {
        reasons.push(`Ed25519 verification error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } else if (m.alg === "hmac-sha256") {
    if (!opts.hmacSecret) {
      reasons.push("missing HMAC secret for signature verification");
    } else {
      const expected = createHmac("sha256", opts.hmacSecret).update(bytes).digest();
      const got = Buffer.from(m.signature, "base64url");
      if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
        reasons.push("invalid HMAC-SHA256 signature");
      }
    }
  } else {
    reasons.push(`unsupported mandate algorithm "${String(m.alg)}"`);
  }

  return { valid: reasons.length === 0, mandate_id: m.id, mandate_sha256: sha, reasons };
}

function pathMatchesPrefix(target: string, allowed: string): boolean {
  const normT = target.replace(/\\/g, "/").replace(/^\.\//, "");
  const normA = allowed.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/?\*\*?$/, "").replace(/\/+$/, "");
  if (!normA) return true;
  return normT === normA || normT.startsWith(`${normA}/`);
}

/** Fail-closed evaluation of a single tool/path call against a mandate. */
export function evaluateMandateCall(
  m: SignedMandate,
  call: { tool?: string; path?: string; role?: string },
  opts: { publicKeyPem?: string; hmacSecret?: string; now?: Date; revokedIds?: ReadonlySet<string> } = {}
): MandateCallCheck {
  const vr = verifyMandate(m, opts);
  if (!vr.valid) {
    return {
      allowed: false,
      mandate_id: vr.mandate_id,
      mandate_sha256: vr.mandate_sha256,
      reason: vr.reasons.join("; "),
    };
  }
  if (call.role && m.role !== "*" && m.role !== call.role) {
    return {
      allowed: false,
      mandate_id: vr.mandate_id,
      mandate_sha256: vr.mandate_sha256,
      reason: `mandate "${m.id}" is scoped to role "${m.role}", not "${call.role}"`,
    };
  }
  if (call.tool && m.allowed_tools && m.allowed_tools.length > 0 && !m.allowed_tools.includes(call.tool) && !m.allowed_tools.includes("*")) {
    return {
      allowed: false,
      mandate_id: vr.mandate_id,
      mandate_sha256: vr.mandate_sha256,
      reason: `mandate "${m.id}" does not permit tool "${call.tool}"`,
    };
  }
  if (call.path && m.allowed_paths && m.allowed_paths.length > 0 && !m.allowed_paths.some((p) => pathMatchesPrefix(call.path!, p))) {
    return {
      allowed: false,
      mandate_id: vr.mandate_id,
      mandate_sha256: vr.mandate_sha256,
      reason: `mandate "${m.id}" does not permit path "${call.path}"`,
    };
  }
  return { allowed: true, mandate_id: vr.mandate_id, mandate_sha256: vr.mandate_sha256 };
}

export function mandatesDir(root: string): string {
  return join(root, ".gnomon", "mandates");
}

export function revokedFile(root: string): string {
  return join(mandatesDir(root), "revoked.json");
}

/** Load revoked mandate IDs from `.gnomon/mandates/revoked.json`. */
export function loadRevocations(root: string): RevocationRecord[] {
  const file = revokedFile(root);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? (parsed as RevocationRecord[]) : [];
  } catch {
    return [];
  }
}

/** Record a mandate revocation (local kill-switch). */
export function revokeMandate(root: string, id: string, reason = "revoked by operator", now = new Date()): RevocationRecord {
  const dir = mandatesDir(root);
  mkdirSync(dir, { recursive: true });
  const list = loadRevocations(root).filter((r) => r.id !== id);
  const entry: RevocationRecord = { id, revoked_at: now.toISOString(), reason };
  list.push(entry);
  writeFileSync(revokedFile(root), `${JSON.stringify(list, null, 2)}\n`, "utf8");
  return entry;
}

/** List signed mandates stored in `.gnomon/mandates/*.json` (excluding revoked.json). */
export function listMandates(root: string): { mandates: SignedMandate[]; revokedIds: Set<string> } {
  const dir = mandatesDir(root);
  const revokedIds = new Set(loadRevocations(root).map((r) => r.id));
  if (!existsSync(dir)) return { mandates: [], revokedIds };
  const mandates: SignedMandate[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json") || name === "revoked.json") continue;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as SignedMandate;
      if (parsed && parsed.schema === MANDATE_SCHEMA) mandates.push(parsed);
    } catch {
      // Ignore unreadable or malformed mandate files during listing.
    }
  }
  return { mandates, revokedIds };
}
