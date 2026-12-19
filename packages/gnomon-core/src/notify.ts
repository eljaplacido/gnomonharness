/**
 * gnomon-core: async ChatOps webhook notifications (Slack, Discord, Telegram,
 * generic HTTPS) and signed human-approval receipts (`gnomon.approval_receipt/1`).
 *
 * Zero third-party dependencies. Webhook secrets are read exclusively from the
 * operator's environment / OS key store (`url_env` / `token_env`) — never stored
 * in plaintext inside `.gnomon/`.
 */

import { createHash, timingSafeEqual } from "node:crypto";

export type NotifyKind = "slack" | "discord" | "telegram" | "generic";
export type NotifyEventType = "job_finished" | "verify_failed" | "approval_needed" | "team_blocked";

export interface NotifyPayload {
  event: NotifyEventType;
  project: string;
  title: string;
  summary: string;
  remoteUrl?: string;
  surfaceHash?: string;
}

export interface NotifyTarget {
  kind: NotifyKind;
  /** Resolved secret URL (or Telegram API URL). Must be https:// (loopback http allowed for tests). */
  url: string;
  chatId?: string;
}

function isBlockedMetadataHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "metadata.google.internal" ||
    h === "metadata.goog" ||
    h === "0.0.0.0" ||
    h === "::" ||
    h.startsWith("169.254.") ||
    h.startsWith("fe80:") ||
    h.startsWith("fd00:ec2::") ||
    h.startsWith("::ffff:169.254.")
  );
}

export function isAllowedWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.username || u.password) return false;
    if (isBlockedMetadataHost(u.hostname)) return false;
    if (u.protocol === "https:") return true;
    const h = u.hostname.replace(/^\[|\]$/g, "");
    if (u.protocol === "http:" && (h === "127.0.0.1" || h === "localhost" || h === "::1")) return true;
    return false;
  } catch {
    return false;
  }
}

export function formatWebhookBody(kind: NotifyKind, p: NotifyPayload, chatId?: string): Record<string, unknown> {
  const headline = `[gnomon · ${p.event}] ${p.project}: ${p.title}`;
  const linkLine = p.remoteUrl ? `\nRemote control: ${p.remoteUrl}` : "";
  const text = `${headline}\n${p.summary}${linkLine}`;
  if (kind === "slack") return { text };
  if (kind === "discord") return { content: text };
  if (kind === "telegram") return { chat_id: chatId ?? "", text, disable_web_page_preview: true };
  return {
    schema: "gnomon.notify/1",
    ...p,
    at: new Date().toISOString(),
  };
}

export async function sendNotification(
  target: NotifyTarget,
  payload: NotifyPayload,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!isAllowedWebhookUrl(target.url)) {
    return { ok: false, status: 0, error: "webhook URL must use https:// (or loopback http:// for local tests)" };
  }
  const body = formatWebhookBody(target.kind, payload, target.chatId);
  try {
    const res = await fetchImpl(target.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "gnomon-notify/1" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    return { ok: res.ok, status: res.status, ...(res.ok ? {} : { error: `HTTP ${res.status}` }) };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  }
}

// ── Signed Human-Approval Receipts (enterprise audit evidence) ──────────────

export const APPROVAL_RECEIPT_SCHEMA = "gnomon.approval_receipt/1";

export interface ApprovalReceiptInput {
  actor: string;
  channel: "local" | "remote" | "oidc";
  decision: "allow" | "deny";
  tool: string;
  rule: string;
  surfaceHash: string;
  at?: string;
}

export interface ApprovalReceipt extends ApprovalReceiptInput {
  schema: typeof APPROVAL_RECEIPT_SCHEMA;
  at: string;
  digest: string;
}

function receiptCanonical(r: Omit<ApprovalReceipt, "digest">): string {
  return JSON.stringify([r.schema, r.actor, r.channel, r.decision, r.tool, r.rule, r.surfaceHash, r.at]);
}

export function createApprovalReceipt(input: ApprovalReceiptInput): ApprovalReceipt {
  const base: Omit<ApprovalReceipt, "digest"> = {
    schema: APPROVAL_RECEIPT_SCHEMA,
    actor: input.actor.trim() || "operator",
    channel: input.channel,
    decision: input.decision,
    tool: input.tool,
    rule: input.rule,
    surfaceHash: input.surfaceHash,
    at: input.at ?? new Date().toISOString(),
  };
  const digest = createHash("sha256").update(receiptCanonical(base)).digest("hex");
  return { ...base, digest };
}

export function verifyApprovalReceipt(receipt: ApprovalReceipt): boolean {
  if (receipt.schema !== APPROVAL_RECEIPT_SCHEMA || typeof receipt.digest !== "string") return false;
  const { digest, ...rest } = receipt;
  const want = createHash("sha256").update(receiptCanonical(rest)).digest("hex");
  const a = Buffer.from(digest, "utf-8");
  const b = Buffer.from(want, "utf-8");
  return a.length === b.length && timingSafeEqual(a, b);
}
