/**
 * gnomon-cli: `gnomon adapter` — first-class integration recipes & helpers for
 * external orchestrators (T3 Code via ACP, StablyAI Orca / VirtusLab Orca via
 * `gnomon guard` + `gnomon check`).
 *
 * Keeps Gnomon zero-dependency and lightweight (~71 MB idle RSS) while letting
 * users run Gnomon's #1 coding engine inside T3 Code's GUI or govern Orca's
 * multi-agent fleets with Gnomon's kernel sandbox and SHA-256 audit chain.
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export type AdapterTarget = "t3" | "orca";

export interface AdapterSpec {
  id: AdapterTarget;
  name: string;
  mode: "acp-engine" | "guard-overlay";
  summary: string;
  commands: string[];
  snippet: string;
}

export function adapterHelp(): string {
  return [
    "gnomon adapter <t3|orca|list> [options]",
    "",
    "  Print or apply zero-dependency adapters connecting Gnomon with external",
    "  orchestrators (T3 Code, StablyAI Orca, VirtusLab Orca).",
    "",
    "  Subcommands:",
    "    list                         List supported orchestrator adapters",
    "    t3 [--thorough] [--json]     Emit T3 Code ACP config pointing at `gnomon acp`",
    "    orca [--write] [--json]      Emit (or install with --write) `gnomon guard` hooks for Orca fleets",
    "",
    "  Options:",
    "    --dir <path>                 Target repository root (default: cwd)",
    "    --thorough                   Include `--preset thorough` setup guidance (t3)",
    "    --write                      Install claude-code and opencode guard hooks in --dir (orca)",
    "    --json                       Machine-readable JSON output",
  ].join("\n");
}

export function buildAdapterSpec(
  id: AdapterTarget,
  opts: { dir: string; thorough?: boolean }
): AdapterSpec {
  if (id === "t3") {
    const initCmd = opts.thorough ? "gnomon init --preset thorough" : "gnomon init";
    const acpConfig = {
      name: opts.thorough ? "gnomon (thorough)" : "gnomon",
      transport: "stdio",
      command: "gnomon",
      args: ["acp"],
      env: {},
    };
    return {
      id: "t3",
      name: "T3 Code (ACP Engine)",
      mode: "acp-engine",
      summary:
        "Plug Gnomon's coding loop straight into T3 Code's desktop/web/iOS/Android GUI over ACP stdio JSON-RPC 2.0.",
      commands: [initCmd, "gnomon acp"],
      snippet: JSON.stringify(acpConfig, null, 2),
    };
  }

  return {
    id: "orca",
    name: "StablyAI Orca & VirtusLab Orca (Governance Overlay)",
    mode: "guard-overlay",
    summary:
      "Layer Gnomon's fail-closed OS sandbox, secret guard, OWASP containment, and SHA-256 audit chain under Orca's wrapped agents.",
    commands: [
      `gnomon init --dir ${opts.dir}`,
      `gnomon guard install claude-code --dir ${opts.dir} --write`,
      `gnomon guard install opencode --dir ${opts.dir} --write`,
      `gnomon security test --host all --dir ${opts.dir}`,
    ],
    snippet: [
      "# Run inside any repository managed by StablyAI Orca or VirtusLab Orca:",
      `gnomon init --dir ${opts.dir}`,
      `gnomon guard install claude-code --dir ${opts.dir} --write`,
      `gnomon guard install opencode --dir ${opts.dir} --write`,
      "# Verify in CI / before merge:",
      `gnomon check --dir ${opts.dir}`,
    ].join("\n"),
  };
}

export interface AdapterRunner {
  runGnomon(argv: string[], cwd: string): { status: number; stdout: string; stderr: string };
}

function defaultRunner(): AdapterRunner {
  return {
    runGnomon(argv, cwd) {
      try {
        const stdout = execFileSync(process.execPath, [process.argv[1]!, ...argv], {
          cwd,
          encoding: "utf8",
          timeout: 30_000,
          stdio: ["ignore", "pipe", "pipe"],
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string; message?: string };
        return {
          status: e.status ?? 1,
          stdout: String(e.stdout ?? ""),
          stderr: String(e.stderr ?? e.message ?? ""),
        };
      }
    },
  };
}

function readFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

export async function cmdAdapter(
  argv: string[],
  cwd = process.cwd(),
  runner: AdapterRunner = defaultRunner()
): Promise<number> {
  const sub = (argv[0] ?? "list").toLowerCase();
  if (sub === "--help" || sub === "-h" || sub === "help") {
    console.log(adapterHelp());
    return 0;
  }
  const asJson = argv.includes("--json");
  const thorough = argv.includes("--thorough");
  const write = argv.includes("--write");
  const dir = resolve(cwd, readFlag(argv, "--dir") ?? ".");

  if (sub === "list") {
    const specs = [buildAdapterSpec("t3", { dir, thorough }), buildAdapterSpec("orca", { dir })];
    if (asJson) {
      console.log(JSON.stringify({ schema: "gnomon.adapter/1", adapters: specs }, null, 2));
    } else {
      console.log("Gnomon orchestrator adapters:");
      for (const s of specs) {
        console.log(`  ${s.id.padEnd(6)} ${s.name} [${s.mode}]`);
        console.log(`         ${s.summary}`);
      }
    }
    return 0;
  }

  if (sub !== "t3" && sub !== "orca") {
    console.error(`gnomon adapter: unknown target "${sub}" (expected: list, t3, orca)`);
    return 1;
  }

  const spec = buildAdapterSpec(sub, { dir, thorough });
  let installed: Array<{ host: string; status: number }> | undefined;
  if (sub === "orca" && write) {
    installed = [];
    for (const host of ["claude-code", "opencode"]) {
      const r = runner.runGnomon(["guard", "install", host, "--dir", dir, "--write"], dir);
      installed.push({ host, status: r.status });
      if (r.status !== 0 && !asJson) {
        console.error(`gnomon adapter orca: failed to install ${host} guard (${r.stderr.trim() || r.status})`);
      }
    }
  }

  if (asJson) {
    console.log(JSON.stringify({ schema: "gnomon.adapter/1", adapter: spec, ...(installed ? { installed } : {}) }, null, 2));
  } else {
    console.log(`${spec.name} [${spec.mode}]`);
    console.log(spec.summary);
    console.log("");
    console.log(spec.snippet);
    if (installed) {
      console.log("");
      for (const item of installed) {
        console.log(`  ${item.status === 0 ? "✓" : "✗"} gnomon guard install ${item.host} --write (exit ${item.status})`);
      }
    }
  }
  return installed && installed.some((i) => i.status !== 0) ? 1 : 0;
}
