/**
 * Lazy-loaded CLI handler for `gnomon audit routing` — offline $0 replay
 * simulation of 5-tier (T0 -> T4) conformal routing over `.gnomon-audit/`.
 */

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { formatRoutingSimulation, loadConfig, resolveAudit, simulateRoutingFromAudit } from "gnomon-core";

export interface AuditRoutingArgs {
  dir?: string;
  flags: Record<string, string>;
  json?: boolean;
}

export async function cmdAuditRouting(args: AuditRoutingArgs): Promise<number> {
  const fromFlag = args.flags["from-audit"];
  let auditDir: string;
  if (fromFlag && fromFlag.trim() !== "") {
    auditDir = resolve(fromFlag.trim());
  } else {
    const projectDir = resolve(args.dir ?? process.cwd());
    try {
      const cfg = loadConfig(projectDir, args.flags["profile"]);
      auditDir = resolveAudit(cfg).dir;
    } catch {
      auditDir = join(projectDir, ".gnomon-audit");
    }
  }

  if (!existsSync(auditDir)) {
    const msg = `audit directory does not exist: ${auditDir}`;
    if (args.json) console.log(JSON.stringify({ ok: false, error: msg }));
    else console.error(`gnomon audit routing: ${msg}`);
    return 10;
  }

  const alphaRaw = args.flags["alpha"];
  const alpha = alphaRaw !== undefined ? Number(alphaRaw) : 0.05;
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    const msg = `--alpha must be between 0 and 1 (got ${String(alphaRaw)})`;
    if (args.json) console.log(JSON.stringify({ ok: false, error: msg }));
    else console.error(`gnomon audit routing: ${msg}`);
    return 10;
  }

  const report = simulateRoutingFromAudit({ auditDir, alpha });
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const line of formatRoutingSimulation(report)) console.log(line);
  }
  return 0;
}
