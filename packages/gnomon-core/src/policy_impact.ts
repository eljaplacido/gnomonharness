/**
 * gnomon-core: Policy blast-radius / impact preview (`gnomon policy impact`).
 *
 * Replays historical `.gnomon-audit/*.jsonl` tool/guard decision records
 * against both the current `.gnomon/policy.toml` and a candidate policy file
 * so operators see which agents, tools, and calls would tighten or loosen
 * before enforcing a change. Zero model calls, zero third-party deps.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseToml, type Policy } from "./config.js";

export type DecisionKind = "allow" | "ask" | "deny";

export interface PolicyImpactFilter {
  slice?: string;
  harness?: string;
  role?: string;
  tool?: string;
}

export interface ReplayableCall {
  trail: string;
  seq?: number;
  harness: string;
  role: string;
  tool: string;
  subject: string;
  slice?: string;
  recordedDecision: DecisionKind;
}

export interface PolicyImpactDelta {
  trail: string;
  harness: string;
  role: string;
  tool: string;
  slice: string;
  subject: string;
  before: DecisionKind;
  after: DecisionKind;
  direction: "tightened" | "loosened";
  reason: string;
}

export interface PolicyImpactReport {
  schema: "gnomon.policy_impact/1";
  total_replayed: number;
  unchanged: number;
  tightened: number;
  loosened: number;
  filter?: PolicyImpactFilter;
  by_harness: Record<string, { tightened: number; loosened: number; unchanged: number }>;
  by_tool: Record<string, { tightened: number; loosened: number; unchanged: number }>;
  by_slice: Record<string, { tightened: number; loosened: number; unchanged: number }>;
  top_affected: PolicyImpactDelta[];
}

const SLICE_CONTAINERS = new Set(["packages", "services", "apps", "crates", "libs", "modules"]);

/** Derive a stable monorepo slice / section label from a recorded tool call. */
export function deriveCallSlice(call: ReplayableCall, repoRoot?: string): string {
  if (call.slice && call.slice.trim()) return call.slice.trim().replace(/\\/g, "/");
  const raw = String(call.subject ?? "").trim().replace(/\\/g, "/");
  if (
    call.tool === "webfetch" ||
    call.tool === "websearch" ||
    /^https?:\/\//i.test(raw)
  ) {
    return "(network)";
  }

  let target = raw;
  if (call.tool === "bash") {
    const tokens = raw.split(/\s+/).filter(Boolean);
    const pathToken = tokens.find(
      (tok) =>
        !tok.startsWith("-") &&
        !/^https?:\/\//i.test(tok) &&
        !tok.startsWith("/dev/") &&
        tok.includes("/")
    );
    if (!pathToken) return "(shell)";
    target = pathToken.replace(/^['"]+|['"]+$/g, "");
  }

  if (repoRoot) {
    const normRoot = repoRoot.replace(/\\/g, "/").replace(/\/+$/, "");
    if (normRoot && target.toLowerCase().startsWith(normRoot.toLowerCase() + "/")) {
      target = target.slice(normRoot.length + 1);
    }
  }
  target = target.replace(/^\.\//, "").replace(/^\/+/, "");
  const parts = target.split("/").filter(Boolean);
  if (parts.length <= 1) return "(root)";
  if (SLICE_CONTAINERS.has(parts[0]!.toLowerCase()) && parts.length >= 3) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0]!;
}

/** Filter replayable calls to a specific slice, harness, role, or tool. */
export function filterReplayableCalls(
  calls: ReplayableCall[],
  filter?: PolicyImpactFilter,
  repoRoot?: string
): ReplayableCall[] {
  if (!filter) return calls;
  const fSlice = filter.slice?.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "").toLowerCase();
  const fHarness = filter.harness?.trim().toLowerCase();
  const fRole = filter.role?.trim().toLowerCase();
  const fTool = filter.tool?.trim().toLowerCase();
  return calls.filter((call) => {
    if (fHarness && call.harness.toLowerCase() !== fHarness) return false;
    if (fRole && call.role.toLowerCase() !== fRole) return false;
    if (fTool && call.tool.toLowerCase() !== fTool) return false;
    if (fSlice) {
      const slice = deriveCallSlice(call, repoRoot).toLowerCase();
      let normSubj = String(call.subject ?? "").trim().replace(/\\/g, "/").toLowerCase();
      if (repoRoot) {
        const normRoot = repoRoot.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        if (normRoot && normSubj.startsWith(normRoot + "/")) {
          normSubj = normSubj.slice(normRoot.length + 1);
        }
      }
      normSubj = normSubj.replace(/^\.\//, "").replace(/^\/+/, "");
      const sliceMatch = slice === fSlice || slice.startsWith(fSlice + "/") || slice.startsWith(fSlice);
      const subjMatch = normSubj.startsWith(fSlice) || normSubj.includes("/" + fSlice) || normSubj.includes(fSlice);
      if (!sliceMatch && !subjMatch) return false;
    }
    return true;
  });
}

const RANK: Record<DecisionKind, number> = { allow: 0, ask: 1, deny: 2 };

function toDecision(v: unknown): DecisionKind | null {
  if (v === "allow" || v === "ask" || v === "deny") return v;
  return null;
}

function asStringList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String(x).trim()).filter(Boolean);
}

/** Simple deterministic policy evaluator over recorded tool/subject metadata. */
function evalPolicyOnCall(policy: Policy, call: ReplayableCall): { decision: DecisionKind; reason: string } {
  const gov = (policy.governance ?? {}) as Record<string, unknown>;
  const approvalDefault = toDecision(policy.approval?.default) ?? "ask";
  const bashObj = ((policy as Record<string, unknown>).bash ?? {}) as Record<string, unknown>;
  const denyList = asStringList(bashObj.deny);
  const allowList = asStringList(bashObj.allow);

  const family =
    call.tool === "bash"
      ? "bash"
      : call.tool === "write" || call.tool === "edit" || call.tool === "patch"
        ? "write"
        : call.tool === "webfetch" || call.tool === "websearch"
          ? "network"
          : "default";

  // Check sandbox network = false
  if (family === "network" && policy.sandbox?.network === false) {
    return { decision: "deny", reason: "sandbox.network = false" };
  }

  // Check explicit bash deny / allow patterns
  if (family === "bash" && call.subject) {
    for (const pat of denyList) {
      if (pat && call.subject.includes(pat)) {
        return { decision: "deny", reason: `bash.deny matched "${pat}"` };
      }
    }
    if (allowList.length > 0 && allowList.some((p) => call.subject.includes(p))) {
      return { decision: "allow", reason: "bash.allow match" };
    }
  }

  // Check governance family level
  const lvl = gov[family];
  if (lvl === "enforce" || lvl === "prevent") {
    if (family === "write" || family === "bash") {
      return { decision: "ask", reason: `governance.${family} = "${lvl}"` };
    }
    return { decision: "deny", reason: `governance.${family} = "${lvl}"` };
  }
  if (lvl === "observe" || lvl === "advise") {
    return { decision: "allow", reason: `governance.${family} = "${lvl}"` };
  }

  // Fallback to approval.default for mutating/exec tools
  if (family === "write" || family === "bash") {
    return { decision: approvalDefault, reason: `approval.default = "${approvalDefault}"` };
  }
  return { decision: call.recordedDecision, reason: "unchanged baseline" };
}

/** Extract replayable guard/tool calls from `.gnomon-audit/*.jsonl`. */
export function loadReplayableAuditCalls(auditDir: string, maxCalls = 5000): ReplayableCall[] {
  if (!existsSync(auditDir)) return [];
  const files = readdirSync(auditDir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort()
    .reverse();
  const out: ReplayableCall[] = [];
  for (const name of files) {
    let raw = "";
    try {
      raw = readFileSync(join(auditDir, name), "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line) as Record<string, unknown>;
        const kind = String(rec.kind ?? "");
        if (kind !== "guard_decision" && kind !== "tool_call" && kind !== "tool_decision") continue;
        const tool = String(rec.tool ?? rec.name ?? "");
        if (!tool) continue;
        const recorded = toDecision(rec.decision) ?? toDecision(rec.verdict) ?? "allow";
        const subject = String(rec.command ?? rec.path ?? rec.subject ?? rec.target ?? "");
        out.push({
          trail: name.replace(/\.jsonl$/, ""),
          seq: typeof rec.seq === "number" ? rec.seq : undefined,
          harness: String(rec.host ?? rec.harness ?? "gnomon"),
          role: String(rec.role ?? "default"),
          tool,
          subject,
          recordedDecision: recorded,
        });
        if (out.length >= maxCalls) return out;
      } catch {
        // Ignore non-JSON lines.
      }
    }
  }
  return out;
}

/** Compare current policy TOML text vs candidate policy TOML text across recorded calls. */
export function computePolicyImpact(
  currentPolicy: Policy,
  candidatePolicy: Policy,
  calls: ReplayableCall[],
  topN = 10,
  options?: { filter?: PolicyImpactFilter; repoRoot?: string }
): PolicyImpactReport {
  const activeFilter = options?.filter;
  const hasFilter = Boolean(
    activeFilter && (activeFilter.slice || activeFilter.harness || activeFilter.role || activeFilter.tool)
  );
  const filteredCalls = hasFilter ? filterReplayableCalls(calls, activeFilter, options?.repoRoot) : calls;
  let unchanged = 0;
  let tightened = 0;
  let loosened = 0;
  const byHarness: Record<string, { tightened: number; loosened: number; unchanged: number }> = {};
  const byTool: Record<string, { tightened: number; loosened: number; unchanged: number }> = {};
  const bySlice: Record<string, { tightened: number; loosened: number; unchanged: number }> = {};
  const affected: PolicyImpactDelta[] = [];

  for (const call of filteredCalls) {
    const slice = deriveCallSlice(call, options?.repoRoot);
    const before = evalPolicyOnCall(currentPolicy, call);
    const after = evalPolicyOnCall(candidatePolicy, call);
    const h = (byHarness[call.harness] ??= { tightened: 0, loosened: 0, unchanged: 0 });
    const t = (byTool[call.tool] ??= { tightened: 0, loosened: 0, unchanged: 0 });
    const s = (bySlice[slice] ??= { tightened: 0, loosened: 0, unchanged: 0 });
    if (before.decision === after.decision) {
      unchanged++;
      h.unchanged++;
      t.unchanged++;
      s.unchanged++;
      continue;
    }
    const direction = RANK[after.decision] > RANK[before.decision] ? "tightened" : "loosened";
    if (direction === "tightened") {
      tightened++;
      h.tightened++;
      t.tightened++;
      s.tightened++;
    } else {
      loosened++;
      h.loosened++;
      t.loosened++;
      s.loosened++;
    }
    if (affected.length < topN) {
      affected.push({
        trail: call.trail,
        harness: call.harness,
        role: call.role,
        tool: call.tool,
        slice,
        subject: call.subject.slice(0, 140),
        before: before.decision,
        after: after.decision,
        direction,
        reason: after.reason,
      });
    }
  }

  return {
    schema: "gnomon.policy_impact/1",
    total_replayed: filteredCalls.length,
    unchanged,
    tightened,
    loosened,
    ...(hasFilter ? { filter: activeFilter } : {}),
    by_harness: byHarness,
    by_tool: byTool,
    by_slice: bySlice,
    top_affected: affected,
  };
}

/** Parse a TOML policy string using Gnomon's own zero-dep parser. */
export function parsePolicyToml(tomlText: string): Policy {
  return parseToml(tomlText) as unknown as Policy;
}
