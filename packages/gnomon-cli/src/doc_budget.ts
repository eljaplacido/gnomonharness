/**
 * Doc size budget & ratchet checker (adapted from Blood Pattern 5).
 *
 * Enforces hard UTF-8 byte ratchets on core instruction/reference docs while
 * surfacing grandfathered monoliths that exceed their target cap.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

export type DocBudgetStatus = "missing" | "over_ratchet" | "over_cap" | "ok";

export interface DocBudgetEntry {
  path: string;
  target_cap_bytes: number;
  ratchet_bytes: number;
  role: string;
}

export interface DocBudgetConfig {
  version: number;
  docs: DocBudgetEntry[];
}

export interface DocBudgetMeasurement {
  path: string;
  role: string;
  target_cap_bytes: number;
  ratchet_bytes: number;
  bytes: number | null;
  lines: number | null;
  status: DocBudgetStatus;
  over_cap_bytes: number;
  over_ratchet_bytes: number;
}

export interface DocBudgetReport {
  ok: boolean;
  strictTarget: boolean;
  root: string;
  budgetPath: string;
  totalDocs: number;
  entries: DocBudgetMeasurement[];
  missing: DocBudgetMeasurement[];
  overRatchet: DocBudgetMeasurement[];
  overCap: DocBudgetMeasurement[];
  okEntries: DocBudgetMeasurement[];
}

function countLines(buf: Buffer): number {
  if (buf.byteLength === 0) return 0;
  const text = buf.toString("utf-8");
  const parts = text.split(/\r?\n/);
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

export function checkDocBudgets(
  root: string,
  budgetPath?: string,
  opts: { strictTarget?: boolean } = {}
): DocBudgetReport {
  const resolvedRoot = resolve(root);
  const resolvedBudgetPath = budgetPath
    ? isAbsolute(budgetPath)
      ? budgetPath
      : resolve(resolvedRoot, budgetPath)
    : join(resolvedRoot, "docs", "docs-budget.json");

  const raw = readFileSync(resolvedBudgetPath, "utf-8");
  const parsed = JSON.parse(raw) as Partial<DocBudgetConfig>;
  if (!Array.isArray(parsed.docs)) {
    throw new Error(`Invalid doc budget file ${resolvedBudgetPath}: missing "docs" array`);
  }

  const strictTarget = Boolean(opts.strictTarget);
  const entries: DocBudgetMeasurement[] = [];
  const missing: DocBudgetMeasurement[] = [];
  const overRatchet: DocBudgetMeasurement[] = [];
  const overCap: DocBudgetMeasurement[] = [];
  const okEntries: DocBudgetMeasurement[] = [];

  for (const doc of parsed.docs) {
    const filePath = resolve(resolvedRoot, doc.path);
    if (!existsSync(filePath)) {
      const m: DocBudgetMeasurement = {
        path: doc.path,
        role: doc.role,
        target_cap_bytes: doc.target_cap_bytes,
        ratchet_bytes: doc.ratchet_bytes,
        bytes: null,
        lines: null,
        status: "missing",
        over_cap_bytes: 0,
        over_ratchet_bytes: 0,
      };
      entries.push(m);
      missing.push(m);
      continue;
    }

    const buf = readFileSync(filePath);
    const bytes = buf.byteLength;
    const lines = countLines(buf);
    const overCapBytes = Math.max(0, bytes - doc.target_cap_bytes);
    const overRatchetBytes = Math.max(0, bytes - doc.ratchet_bytes);

    let status: DocBudgetStatus;
    if (bytes > doc.ratchet_bytes) {
      status = "over_ratchet";
    } else if (bytes > doc.target_cap_bytes) {
      status = "over_cap";
    } else {
      status = "ok";
    }

    const m: DocBudgetMeasurement = {
      path: doc.path,
      role: doc.role,
      target_cap_bytes: doc.target_cap_bytes,
      ratchet_bytes: doc.ratchet_bytes,
      bytes,
      lines,
      status,
      over_cap_bytes: overCapBytes,
      over_ratchet_bytes: overRatchetBytes,
    };

    entries.push(m);
    if (status === "over_ratchet") {
      overRatchet.push(m);
    }
    if (bytes > doc.target_cap_bytes) {
      overCap.push(m);
    }
    if (status === "ok") {
      okEntries.push(m);
    }
  }

  const ok =
    missing.length === 0 &&
    overRatchet.length === 0 &&
    (!strictTarget || overCap.length === 0);

  return {
    ok,
    strictTarget,
    root: resolvedRoot,
    budgetPath: resolvedBudgetPath,
    totalDocs: entries.length,
    entries,
    missing,
    overRatchet,
    overCap,
    okEntries,
  };
}
