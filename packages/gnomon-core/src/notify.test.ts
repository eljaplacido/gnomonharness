import { describe, it, expect } from "vitest";
import {
  formatWebhookBody,
  isAllowedWebhookUrl,
  sendNotification,
  createApprovalReceipt,
  verifyApprovalReceipt,
} from "./notify.js";

describe("async ChatOps webhooks & signed human-approval receipts", () => {
  it("enforces HTTPS webhook URLs and formats Slack/Discord/Telegram/generic payloads", async () => {
    expect(isAllowedWebhookUrl("https://hooks.slack.com/services/T/B/X")).toBe(true);
    expect(isAllowedWebhookUrl("http://127.0.0.1:9000/hook")).toBe(true);
    expect(isAllowedWebhookUrl("http://evil.example.com/hook")).toBe(false);

    const slack = formatWebhookBody("slack", {
      event: "approval_needed",
      project: "gnomon",
      title: "Approve write to src/auth.ts",
      summary: "Overnight job paused on on_write gate",
      remoteUrl: "https://gx10.ts.net/#k=abc",
    });
    expect(String(slack.text)).toContain("https://gx10.ts.net/#k=abc");

    let sentUrl = "";
    const fakeFetch = (async (url: unknown) => {
      sentUrl = String(url);
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    const res = await sendNotification(
      { kind: "discord", url: "https://discord.com/api/webhooks/1/abc" },
      { event: "job_finished", project: "gnomon", title: "Done", summary: "All checks green" },
      fakeFetch
    );
    expect(res.ok).toBe(true);
    expect(sentUrl).toContain("discord.com");

    const refused = await sendNotification(
      { kind: "generic", url: "http://insecure.example.com/hook" },
      { event: "job_finished", project: "gnomon", title: "Done", summary: "ok" },
      fakeFetch
    );
    expect(refused.ok).toBe(false);
  });

  it("creates and verifies tamper-evident human-approval receipts", () => {
    const r = createApprovalReceipt({
      actor: "elja@company.com",
      channel: "remote",
      decision: "allow",
      tool: "write",
      rule: "approval:on_write",
      surfaceHash: "abc123def456",
    });
    expect(verifyApprovalReceipt(r)).toBe(true);
    expect(verifyApprovalReceipt({ ...r, decision: "deny" })).toBe(false);
  });
});
