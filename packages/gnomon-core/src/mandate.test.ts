import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMandate,
  evaluateMandateCall,
  generateMandateKeyPair,
  listMandates,
  mandateDigest,
  revokeMandate,
  verifyMandate,
} from "./mandate.js";

describe("mandate (gnomon.mandate/1)", () => {
  it("signs, verifies, and rejects tampered Ed25519 mandates", () => {
    const { publicKeyPem, privateKeyPem } = generateMandateKeyPair();
    const now = new Date("2026-12-31T10:00:00Z");
    const m = createMandate(
      {
        id: "mnd_test_1",
        issuer: "security-lead",
        agent_id: "claude-code-ci",
        role: "implement",
        allowed_tools: ["read", "edit"],
        allowed_paths: ["src/"],
        ttl_seconds: 3600,
        now,
      },
      privateKeyPem
    );
    expect(mandateDigest(m)).toMatch(/^[a-f0-9]{64}$/);
    const ok = verifyMandate(m, { publicKeyPem, now: new Date("2026-12-31T10:30:00Z") });
    expect(ok.valid).toBe(true);

    const tampered = { ...m, role: "admin" };
    expect(verifyMandate(tampered, { publicKeyPem, now }).valid).toBe(false);

    const expired = verifyMandate(m, { publicKeyPem, now: new Date("2026-12-31T12:00:00Z") });
    expect(expired.valid).toBe(false);
    expect(expired.reasons.some((r) => /expired/.test(r))).toBe(true);
  });

  it("enforces tool/path narrowing and revocation kill-switch", () => {
    const { publicKeyPem, privateKeyPem } = generateMandateKeyPair();
    const now = new Date("2026-12-31T10:00:00Z");
    const m = createMandate(
      {
        id: "mnd_scope_1",
        issuer: "ops",
        agent_id: "bot-1",
        role: "implement",
        allowed_tools: ["read", "edit"],
        allowed_paths: ["packages/app"],
        ttl_seconds: 600,
        now,
      },
      privateKeyPem
    );

    expect(evaluateMandateCall(m, { role: "implement", tool: "edit", path: "packages/app/a.ts" }, { publicKeyPem, now }).allowed).toBe(true);
    expect(evaluateMandateCall(m, { role: "implement", tool: "bash" }, { publicKeyPem, now }).allowed).toBe(false);
    expect(evaluateMandateCall(m, { role: "implement", tool: "edit", path: "infra/prod.tf" }, { publicKeyPem, now }).allowed).toBe(false);

    const root = mkdtempSync(join(tmpdir(), "gnomon-mnd-"));
    try {
      revokeMandate(root, "mnd_scope_1", "incident", now);
      const { revokedIds } = listMandates(root);
      const rev = evaluateMandateCall(m, { role: "implement", tool: "read" }, { publicKeyPem, now, revokedIds });
      expect(rev.allowed).toBe(false);
      expect(rev.reason).toMatch(/revoked/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports HMAC-SHA256 mandates", () => {
    const now = new Date("2026-12-31T10:00:00Z");
    const m = createMandate({ issuer: "ops", agent_id: "a1", role: "review", alg: "hmac-sha256", now }, "super-secret");
    expect(verifyMandate(m, { hmacSecret: "super-secret", now }).valid).toBe(true);
    expect(verifyMandate(m, { hmacSecret: "wrong-secret", now }).valid).toBe(false);
  });
});
