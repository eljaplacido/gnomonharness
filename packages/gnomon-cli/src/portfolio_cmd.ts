/**
 * gnomon-cli: command entry points for `gnomon scan` and `gnomon harden`.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  PORTFOLIO_EXIT,
  applyHardening,
  formatHarden,
  formatPortfolio,
  planHardening,
  scanPortfolio,
} from "./portfolio.js";

function parseFlags(argv: string[]): { flags: Record<string, string>; positional: string[] } {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--") && key !== "json" && key !== "dry-run" && key !== "apply" && key !== "external" && key !== "no-write" && key !== "help") {
        flags[key] = next;
        i++;
      } else {
        flags[key] = "true";
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

export async function cmdScan(argv: string[], out: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const { flags, positional } = parseFlags(argv);
  if (flags.help === "true") {
    out("Usage: gnomon scan [--json] [--roots <dir1,dir2>] [--depth <n>] [roots...]");
    return 0;
  }
  const rootsFlag = flags.roots && flags.roots !== "true" ? flags.roots.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const roots = [...positional, ...rootsFlag];
  const depthRaw = flags.depth ? Number(flags.depth) : 2;
  const maxDepth = Number.isInteger(depthRaw) && depthRaw >= 0 && depthRaw <= 6 ? depthRaw : 2;
  try {
    const report = scanPortfolio(roots.length > 0 ? roots : [process.cwd()], { maxDepth });
    if (flags.json === "true") out(JSON.stringify(report, null, 2));
    else for (const l of formatPortfolio(report)) out(l);
    return PORTFOLIO_EXIT.clean;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (flags.json === "true") out(JSON.stringify({ schema: "gnomon.portfolio/1", error: msg, exit: PORTFOLIO_EXIT.couldNotRun }));
    else console.error(`gnomon scan failed: ${msg}`);
    return PORTFOLIO_EXIT.couldNotRun;
  }
}

export async function cmdHarden(argv: string[], out: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const { flags, positional } = parseFlags(argv);
  if (flags.help === "true") {
    out("Usage: gnomon harden [--dir <path>] [--dry-run|--apply] [--external] [--region <code>] [--no-write] [--json]");
    return 0;
  }
  const dir = resolve(flags.dir && flags.dir !== "true" ? flags.dir : (positional[0] ?? process.cwd()));
  if (!existsSync(dir)) {
    const msg = `Directory does not exist: ${dir}`;
    if (flags.json === "true") out(JSON.stringify({ schema: "gnomon.harden_proposal/1", error: msg, exit: PORTFOLIO_EXIT.couldNotRun }));
    else console.error(`gnomon harden: ${msg}`);
    return PORTFOLIO_EXIT.couldNotRun;
  }
  const apply = flags.apply === "true";
  const external = flags.external === "true";
  const region = flags.region && flags.region !== "true" ? flags.region : "eu";
  const noWrite = flags["no-write"] === "true";
  try {
    const result = apply
      ? applyHardening(dir, { external, region })
      : planHardening(dir, { external, region, noWrite });
    if (flags.json === "true") out(JSON.stringify(result, null, 2));
    else for (const l of formatHarden(result)) out(l);
    if (result.validation_error) return PORTFOLIO_EXIT.findings;
    return PORTFOLIO_EXIT.clean;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (flags.json === "true") out(JSON.stringify({ schema: "gnomon.harden_proposal/1", error: msg, exit: PORTFOLIO_EXIT.couldNotRun }));
    else console.error(`gnomon harden failed: ${msg}`);
    return PORTFOLIO_EXIT.couldNotRun;
  }
}
