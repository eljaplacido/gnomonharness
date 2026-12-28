/**
 * gnomon-core: Self-Improvement Memory (SIM) ledger for continual,
 * cross-model harness optimization (`gnomon improve` & `gnomon eval --ablate`).
 *
 * Inspired by Google DeepMind / Penn State's "Self-Improvement Memory Enables
 * Continual Recursive Self-Improvement" (2026): carrying forward an
 * engineering notebook alongside the surface — grouped by root cause, logging
 * predicted vs. observed outcomes, and keeping receipts even when an edit
 * regresses or is rejected — prevents a model upgrade from resetting the
 * optimizer to square one or repeating failed workarounds.
 *
 * Rule-1 safe: stored under `.gnomon-proposals/sim.jsonl`, outside `.gnomon/`,
 * so recording rejected or regressed experiments never perturbs the
 * content-hashed surface. Zero third-party runtime dependencies.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SIM_SCHEMA = "gnomon.sim/1";
export const SIM_LEDGER_REL = ".gnomon-proposals/sim.jsonl";

export const SIM_SOURCES = ["improve", "ablate"] as const;
export type SimSource = (typeof SIM_SOURCES)[number];

export const SIM_VERDICTS = [
  "accepted",
  "rejected",
  "reverted",
  "regressed",
  "improved",
  "neutral",
  "inconclusive",
  "unprobed",
] as const;
export type SimVerdict = (typeof SIM_VERDICTS)[number];

export interface SimPredicted {
  pass_delta?: number | null;
  token_delta?: number | null;
  rationale: string;
}

export interface SimObserved {
  status: "probed" | "unprobed" | "failed" | "skipped" | "measured";
  pass_delta: number | null;
  token_delta: number | null;
  regressed: boolean;
  improved: boolean;
  mcnemar_p?: number | null;
}

export interface SimEntry {
  schema: typeof SIM_SCHEMA;
  ts: string;
  run: string;
  source: SimSource;
  /** Signal / failure class (improve) or component id (ablate). */
  root_cause: string;
  /** Candidate family (skill, memory, harness, retire, composed, system_section, ...). */
  family: string;
  /** Deduplication / grouping key matching ProposalImprove.signature or ablation id. */
  signature: string;
  title: string;
  paths: string[];
  /** Normalized model family the experiment was measured against (e.g. "claude", "gemini", "deepseek"). */
  model_family: string;
  predicted: SimPredicted;
  observed: SimObserved;
  verdict: SimVerdict;
  proposal_id?: string;
}

export function simLedgerPath(projectRoot: string): string {
  return join(projectRoot, ...SIM_LEDGER_REL.split("/"));
}

/**
 * Append one structured receipt to `.gnomon-proposals/sim.jsonl`. Creates the
 * parent directory if needed and keeps mode 0600 on the ledger file.
 */
export function appendSimEntry(
  projectRoot: string,
  entry: Omit<SimEntry, "schema">
): SimEntry {
  const full: SimEntry = { schema: SIM_SCHEMA, ...entry };
  const file = simLedgerPath(projectRoot);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(full)}\n`, { encoding: "utf-8", mode: 0o600 });
  return full;
}

/**
 * Read all valid `gnomon.sim/1` entries from `.gnomon-proposals/sim.jsonl`.
 * Empty or malformed lines are skipped so a partial crash write never wedges
 * future optimization runs.
 */
export function readSimLedger(projectRoot: string): SimEntry[] {
  const file = simLedgerPath(projectRoot);
  if (!existsSync(file)) return [];
  let raw = "";
  try {
    raw = readFileSync(file, "utf-8");
  } catch {
    return [];
  }
  const out: SimEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<SimEntry>;
      if (
        parsed &&
        parsed.schema === SIM_SCHEMA &&
        typeof parsed.root_cause === "string" &&
        typeof parsed.model_family === "string" &&
        typeof parsed.title === "string" &&
        typeof parsed.verdict === "string" &&
        parsed.observed &&
        parsed.predicted
      ) {
        out.push(parsed as SimEntry);
      }
    } catch {
      // Ignore malformed line.
    }
  }
  return out;
}

/** Group SIM entries by `root_cause`, preserving chronological order within each group. */
export function groupSimByRootCause(
  entries: ReadonlyArray<SimEntry>
): Map<string, SimEntry[]> {
  const map = new Map<string, SimEntry[]>();
  for (const e of entries) {
    const list = map.get(e.root_cause);
    if (list) list.push(e);
    else map.set(e.root_cause, [e]);
  }
  return map;
}

const fmtDelta = (v: number | null | undefined, asPct = false): string => {
  if (typeof v !== "number" || !Number.isFinite(v)) return "n/a";
  if (asPct) return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
  return `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
};

const isNegativeVerdict = (v: SimVerdict): boolean =>
  v === "regressed" || v === "reverted" || v === "rejected";

export interface RenderSimOptions {
  rootCause?: string;
  targetModelFamily?: string;
  maxEntries?: number;
  maxChars?: number;
}

/**
 * Render a deterministic, compact engineering notebook from SIM entries for
 * injection into `gnomon improve`'s drafting prompt.
 *
 * Ordering:
 *   1. Entries matching `rootCause` first, then regressed/reverted/rejected
 *      receipts (to prevent repeating failures), then newest first.
 *   2. Marks entries measured on a different model family with `[CROSS-MODEL]`.
 *
 * Returns `""` when `entries` is empty so callers leave prompts byte-identical
 * for projects with no SIM history.
 */
export function renderSimContext(
  entries: ReadonlyArray<SimEntry>,
  opts: RenderSimOptions = {}
): string {
  if (entries.length === 0) return "";
  const maxEntries = Math.max(1, opts.maxEntries ?? 12);
  const maxChars = Math.max(120, opts.maxChars ?? 2400);
  const target = opts.targetModelFamily?.trim().toLowerCase();

  const scored = [...entries].sort((a, b) => {
    const aMatch = opts.rootCause && a.root_cause === opts.rootCause ? 1 : 0;
    const bMatch = opts.rootCause && b.root_cause === opts.rootCause ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    const aNeg = isNegativeVerdict(a.verdict) ? 1 : 0;
    const bNeg = isNegativeVerdict(b.verdict) ? 1 : 0;
    if (aNeg !== bNeg) return bNeg - aNeg;
    return b.ts.localeCompare(a.ts);
  });

  const picked = scored.slice(0, maxEntries);
  const grouped = groupSimByRootCause(picked);
  const lines: string[] = [];
  let used = 0;

  for (const [rc, group] of grouped) {
    const header = `Root cause: ${rc}`;
    if (lines.length > 0 && used + header.length + 1 > maxChars) break;
    lines.push(header);
    used += header.length + 1;
    for (const e of group) {
      const fam = e.model_family.trim().toLowerCase();
      const cross = target && fam !== target ? " [CROSS-MODEL]" : "";
      const predParts: string[] = [];
      if (typeof e.predicted.pass_delta === "number") predParts.push(`pass ${fmtDelta(e.predicted.pass_delta)}`);
      if (typeof e.predicted.token_delta === "number") predParts.push(`tok ${fmtDelta(e.predicted.token_delta, true)}`);
      const pred = predParts.length > 0 ? predParts.join(", ") : e.predicted.rationale.slice(0, 80).replace(/\s+/g, " ");
      const obs = `pass ${fmtDelta(e.observed.pass_delta)}, tok ${fmtDelta(e.observed.token_delta, true)}`;
      const row = `  - [${e.verdict}] (${e.source}/${e.family}, model=${e.model_family}${cross}) "${e.title}" | pred: ${pred} | obs: ${obs}`;
      if (used + row.length + 1 > maxChars) return lines.join("\n").slice(0, maxChars);
      lines.push(row);
      used += row.length + 1;
    }
  }
  return lines.join("\n");
}

export interface RetargetRank {
  id: string;
  priority: number;
  priorFamilies: string[];
  reason: string;
}

/**
 * Rank ablation arms for cross-model retargeting (`gnomon eval --ablate --retarget`):
 * components with SIM receipts from OTHER model families are tested first
 * (higher priority if previously regressed/reverted or token-expensive).
 * Ties preserve the original arm order.
 */
export function rankRetargetComponents(
  entries: ReadonlyArray<SimEntry>,
  arms: ReadonlyArray<{ id: string; files: string[] }>,
  targetModelFamily: string
): RetargetRank[] {
  const target = targetModelFamily.trim().toLowerCase();
  const ranked = arms.map((arm, index) => {
    const fileSet = new Set(arm.files);
    const matching = entries.filter(
      (e) =>
        e.root_cause === arm.id ||
        e.signature === `ablate:${arm.id}` ||
        e.paths.some((p) => fileSet.has(p))
    );
    const other = matching.filter((e) => e.model_family.trim().toLowerCase() !== target);
    const priorFamilies = [...new Set(other.map((e) => e.model_family.trim().toLowerCase()))].sort();

    let priority = 0;
    const reasons: string[] = [];
    if (other.length > 0) {
      priority += 10;
      reasons.push(`prior receipts on ${priorFamilies.join(", ")} (not ${target})`);
      if (other.some((e) => isNegativeVerdict(e.verdict) || e.observed.regressed)) {
        priority += 5;
        reasons.push("regressed/rejected history");
      }
      if (other.some((e) => typeof e.observed.token_delta === "number" && e.observed.token_delta > 0)) {
        priority += 2;
        reasons.push("token overhead observed");
      }
    } else if (matching.some((e) => isNegativeVerdict(e.verdict) || e.observed.regressed)) {
      priority += 3;
      reasons.push(`regressed/rejected on ${target}`);
    } else if (matching.length > 0) {
      priority += 1;
      reasons.push(`previously tested on ${target}`);
    } else {
      reasons.push("no SIM receipts yet");
    }

    return { id: arm.id, priority, priorFamilies, reason: reasons.join("; "), index };
  });

  ranked.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.index - b.index));
  return ranked.map(({ id, priority, priorFamilies, reason }) => ({ id, priority, priorFamilies, reason }));
}

export const SIM_ROUTING_SCHEMA = "gnomon.sim_routing/1";
export const SIM_ROUTING_REL = ".gnomon-proposals/routing_receipts.jsonl";

export interface SimRoutingReceipt {
  schema: typeof SIM_ROUTING_SCHEMA;
  ts: string;
  op_kind: string;
  tier: string;
  model: string;
  succeeded: boolean;
  uncached_prefill_tokens?: number;
  effective_cache_hit?: number;
  side_op_bytes_saved?: number;
}

export function simRoutingLedgerPath(projectRoot: string): string {
  return join(projectRoot, ...SIM_ROUTING_REL.split("/"));
}

export function appendSimRoutingReceipt(
  projectRoot: string,
  entry: Omit<SimRoutingReceipt, "schema">
): SimRoutingReceipt {
  const full: SimRoutingReceipt = { schema: SIM_ROUTING_SCHEMA, ...entry };
  const file = simRoutingLedgerPath(projectRoot);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(full)}\n`, { encoding: "utf-8", mode: 0o600 });
  return full;
}

export function readSimRoutingReceipts(projectRoot: string): SimRoutingReceipt[] {
  const file = simRoutingLedgerPath(projectRoot);
  if (!existsSync(file)) return [];
  let raw = "";
  try {
    raw = readFileSync(file, "utf-8");
  } catch {
    return [];
  }
  const out: SimRoutingReceipt[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<SimRoutingReceipt>;
      if (
        parsed &&
        parsed.schema === SIM_ROUTING_SCHEMA &&
        typeof parsed.op_kind === "string" &&
        typeof parsed.tier === "string" &&
        typeof parsed.succeeded === "boolean"
      ) {
        out.push(parsed as SimRoutingReceipt);
      }
    } catch {
      // Skip malformed partial line.
    }
  }
  return out;
}
