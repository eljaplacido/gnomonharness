/**
 * gnomon-cli: `gnomon network` — unified live monitor for every agent,
 * subagent, durable 4-24h job, multi-agent team worker, and peer machine
 * across your agent network.
 */

import { resolve } from "node:path";
import {
  collectLocalNetworkSnapshot,
  fetchPeerNetworkSnapshots,
  formatNetworkTable,
  mergeNetworkSnapshots,
  type NetworkSnapshot,
} from "gnomon-core";
import { knownProjects } from "./dashboard_data.js";

export interface NetworkArgs {
  dir: string;
  all: boolean;
  watch: boolean;
  intervalSec: number;
  nodes: string[];
  json: boolean;
  help: boolean;
}

export function parseNetworkArgs(argv: string[], cwd = process.cwd()): NetworkArgs | { error: string } {
  const out: NetworkArgs = {
    dir: cwd,
    all: true,
    watch: false,
    intervalSec: 3,
    nodes: [],
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--json") out.json = true;
    else if (a === "--watch" || a === "-w") out.watch = true;
    else if (a === "--local-only") out.all = false;
    else if (a === "--all") out.all = true;
    else if (a === "--dir" && argv[i + 1]) out.dir = resolve(cwd, argv[++i]!);
    else if (a === "--interval" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n < 1 || n > 300) return { error: `bad --interval "${argv[i]}" (expected 1..300 seconds)` };
      out.intervalSec = n;
    } else if (a === "--nodes" && argv[i + 1]) {
      out.nodes.push(...argv[++i]!.split(",").map((s) => s.trim()).filter(Boolean));
    } else if (a.startsWith("-")) {
      return { error: `unknown option "${a}"` };
    }
  }
  return out;
}

export function collectRootsForNetwork(dir: string, includeTrusted: boolean): string[] {
  const roots = new Set<string>([resolve(dir)]);
  if (includeTrusted) {
    for (const p of knownProjects({ cwd: dir, dir })) roots.add(resolve(p.root));
  }
  return Array.from(roots);
}

export async function gatherNetworkSnapshot(opts: {
  dir: string;
  all: boolean;
  nodes?: string[];
}): Promise<NetworkSnapshot> {
  const roots = collectRootsForNetwork(opts.dir, opts.all);
  const local = collectLocalNetworkSnapshot({ projectRoots: roots });
  if (!opts.nodes || opts.nodes.length === 0) return local;
  const peers = await fetchPeerNetworkSnapshots(opts.nodes);
  return mergeNetworkSnapshots(local, peers);
}

export async function cmdNetwork(argv: string[]): Promise<number> {
  const parsed = parseNetworkArgs(argv);
  if ("error" in parsed) {
    console.error(`gnomon network: ${parsed.error}`);
    return 1;
  }
  if (parsed.help) {
    console.log(`Usage: gnomon network [--watch] [--interval <sec>] [--nodes <url,...>] [--dir <path>] [--local-only] [--json]

Unified live monitor across all trusted projects on this machine (and optional
peer Gnomon nodes over Tailscale/LAN): durable 4-24h jobs, multi-agent team
workers, active agents/subagents, and external guarded harnesses.`);
    return 0;
  }

  const renderOnce = async () => {
    const snap = await gatherNetworkSnapshot({
      dir: parsed.dir,
      all: parsed.all,
      nodes: parsed.nodes,
    });
    if (parsed.json) {
      console.log(JSON.stringify(snap, null, 2));
    } else {
      if (parsed.watch) process.stdout.write("\x1b[2J\x1b[H");
      console.log(formatNetworkTable(snap));
      if (parsed.watch) {
        console.log(`\nRefreshing every ${parsed.intervalSec}s · Ctrl-C to stop`);
      }
    }
  };

  await renderOnce();
  if (!parsed.watch) return 0;

  return new Promise<number>((resolveExit) => {
    const timer = setInterval(() => {
      void renderOnce();
    }, parsed.intervalSec * 1000);
    const stop = () => {
      clearInterval(timer);
      resolveExit(0);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}
