import { describe, expect, it } from "vitest";
import { evaluateComputerUseCall } from "./computer_use.js";
import { isAllowedWebhookUrl, createApprovalReceipt, verifyApprovalReceipt } from "./notify.js";
import { isAllowedPeerUrl } from "./network_monitor.js";
import { createOrgPolicyBundle, verifyOrgPolicyBundle } from "./policy_bundle.js";

describe("v0.6.14 security audit regression suite (core)", () => {
  it("S2: computer_use fails closed when allowApps is set without targetApp and rejects NaN/Infinity bounds", () => {
    const policy = { enabled: true, allowApps: ["vscode"], bounds: { width: 1920, height: 1080 } };
    const missingApp = evaluateComputerUseCall({ action: "click", x: 100, y: 100 }, policy);
    expect(missingApp.decision).toBe("deny");
    expect(missingApp.rule).toBe("computer_use:app_not_allowed");

    const nanCoords = evaluateComputerUseCall({ action: "click", x: Number.NaN, y: 100, targetApp: "vscode" }, policy);
    expect(nanCoords.decision).toBe("deny");
    expect(nanCoords.rule).toBe("computer_use:out_of_bounds");

    const infCoords = evaluateComputerUseCall({ action: "click", x: 100, y: Number.POSITIVE_INFINITY, targetApp: "vscode" }, policy);
    expect(infCoords.decision).toBe("deny");
    expect(infCoords.rule).toBe("computer_use:out_of_bounds");
  });

  it("S3: notify rejects cloud metadata IPs and embedded URL credentials, verifies approval receipts safely", () => {
    expect(isAllowedWebhookUrl("https://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isAllowedWebhookUrl("https://metadata.google.internal/computeMetadata/v1/")).toBe(false);
    expect(isAllowedWebhookUrl("https://user:pass@hooks.slack.com/services/T/B/X")).toBe(false);
    expect(isAllowedWebhookUrl("https://hooks.slack.com/services/T/B/X")).toBe(true);

    const r = createApprovalReceipt({
      actor: "alice",
      channel: "remote",
      decision: "allow",
      tool: "bash",
      rule: "approval:on_write",
      surfaceHash: "abc123",
    });
    expect(verifyApprovalReceipt(r)).toBe(true);
    expect(verifyApprovalReceipt({ ...r, digest: r.digest.slice(0, -1) + (r.digest.endsWith("0") ? "1" : "0") })).toBe(false);
  });

  it("S4: network peer polling refuses loopback, link-local, metadata, HTTP, and credentialed URLs", () => {
    expect(isAllowedPeerUrl("http://127.0.0.1:8889")).toBe(false);
    expect(isAllowedPeerUrl("https://127.0.0.1:8444")).toBe(false);
    expect(isAllowedPeerUrl("https://localhost:8444")).toBe(false);
    expect(isAllowedPeerUrl("https://169.254.169.254")).toBe(false);
    expect(isAllowedPeerUrl("https://metadata.google.internal")).toBe(false);
    expect(isAllowedPeerUrl("https://user:secret@rtx5090.ts.net")).toBe(false);
    expect(isAllowedPeerUrl("https://rtx5090.tail9b2a.ts.net:8444")).toBe(true);
  });

  it("S8: policy_bundle rejects malformed non-object rules and tampered sha256 digests", () => {
    const bundle = createOrgPolicyBundle({ org: "acme", name: "baseline", version: "1.0.0", rules: { require_audit: true } });
    expect(verifyOrgPolicyBundle(bundle, bundle.sha256).ok).toBe(true);
    expect(verifyOrgPolicyBundle({ ...bundle, rules: null as unknown as typeof bundle.rules }).ok).toBe(false);
    expect(verifyOrgPolicyBundle({ ...bundle, sha256: "0".repeat(64) }).ok).toBe(false);
  });
});
