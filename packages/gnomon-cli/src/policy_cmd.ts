/**
 * gnomon-cli: `gnomon policy impact <candidate.toml>` — blast-radius preview
 * replaying historical `.gnomon-audit/*.jsonl` decisions against current vs
 * candidate policy before enforcement.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { computePolicyImpact, loadReplayableAuditCalls, parsePolicyToml } from "gnomon-core";

function parseFlags(argv: string[]): { sub?: string; positional: string[]; flags: Record<string, string> } {
  const out: { sub?: string; positional: string[]; flags: Record<string, string> } = { positional: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        out.flags[k] = next;
        i++;
      } else out.flags[k] = "true";
    } else if (!out.sub) {
      out.sub = a;
    } else {
      out.positional.push(a);
    }
  }
  return out;
}

export function policyHelp(): string {
  return [
    "Usage: gnomon policy impact <candidate.toml> [--dir <path>] [--audit-dir <path>] [--slice <prefix>] [--harness <host>] [--role <role>] [--tool <tool>] [--top <n>] [--json]",
    "",
    "Replay historical .gnomon-audit/*.jsonl decisions against current vs",
    "candidate policy.toml to preview blast radius before tightening rules.",
    "Use --slice, --harness, --role, or --tool to shadow-audit a single section.",
  ].join("\n");
}

export async function cmdPolicy(argv: string[], cwd = process.cwd()): Promise<number> {
  const args = parseFlags(argv);
  if (!args.sub || args.sub === "--help" || args.sub === "-h" || args.flags.help === "true") {
    console.log(policyHelp());
    return 0;
  }
  if (args.sub !== "impact") {
    console.error(`Unknown policy subcommand: ${args.sub}\n\n${policyHelp()}`);
    return 2;
  }
  const candFile = args.positional[0];
  if (!candFile || !existsSync(resolve(candFile))) {
    console.error("gnomon policy impact requires an existing <candidate.toml> file");
    return 2;
  }
  const dir = resolve(args.flags.dir ?? cwd);
  const currentFile = join(dir, ".gnomon", "policy.toml");
  const currentPolicy = existsSync(currentFile) ? parsePolicyToml(readFileSync(currentFile, "utf8")) : {};
  const candidatePolicy = parsePolicyToml(readFileSync(resolve(candFile), "utf8"));
  const auditDir = args.flags["audit-dir"] ? resolve(args.flags["audit-dir"]) : join(dir, ".gnomon-audit");
  const topN = args.flags.top ? Math.max(1, Math.min(100, Number(args.flags.top) || 10)) : 10;
  const calls = loadReplayableAuditCalls(auditDir);
  const filter = {
    ...(args.flags.slice ? { slice: args.flags.slice } : {}),
    ...(args.flags.harness ? { harness: args.flags.harness } : {}),
    ...(args.flags.role ? { role: args.flags.role } : {}),
    ...(args.flags.tool ? { tool: args.flags.tool } : {}),
  };
  const report = computePolicyImpact(currentPolicy, candidatePolicy, calls, topN, { filter, repoRoot: dir });

  if (args.flags.json === "true") {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  const filterParts = Object.entries(report.filter ?? {}).map(([k, v]) => `${k}=${v}`);
  const filterLabel = filterParts.length > 0 ? ` [filter: ${filterParts.join(", ")}]` : "";
  console.log(`Policy impact preview (${report.total_replayed} recorded call(s) replayed)${filterLabel}`);
  console.log(`  unchanged: ${report.unchanged}`);
  console.log(`  tightened: ${report.tightened}`);
  console.log(`  loosened:  ${report.loosened}`);
  const slices = Object.entries(report.by_slice);
  if (slices.length > 0) {
    console.log("\nBy slice:");
    for (const [s, stats] of slices) {
      console.log(`  ${s.padEnd(20)} tightened=${stats.tightened} loosened=${stats.loosened} unchanged=${stats.unchanged}`);
    }
  }
  const harnesses = Object.entries(report.by_harness);
  if (harnesses.length > 0) {
    console.log("\nBy harness:");
    for (const [h, s] of harnesses) {
      console.log(`  ${h.padEnd(16)} tightened=${s.tightened} loosened=${s.loosened} unchanged=${s.unchanged}`);
    }
  }
  if (report.top_affected.length > 0) {
    console.log("\nTop affected calls:");
    for (const d of report.top_affected) {
      console.log(`  [${d.direction}] ${d.harness} ${d.tool} (${d.slice}): ${d.before} -> ${d.after} (${d.reason}) ${d.subject}`);
    }
  }
  return 0;
}
