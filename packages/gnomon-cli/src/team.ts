/**
 * gnomon-cli: `gnomon team` — dynamic multi-agent task board, peer mailbox,
 * and cross-harness handoff export.
 */

import { resolve } from "node:path";
import {
  readTeamState,
  postTeamTask,
  claimTeamTask,
  updateTeamTask,
  postTeamMessage,
  buildCrossHarnessHandoff,
} from "gnomon-core";

export function teamHelp(): string {
  return [
    "gnomon team <subcommand> [options]",
    "",
    "  Shared append-only task board & peer mailbox under .gnomon-team/ so native",
    "  Gnomon roles and governed external harnesses (Claude Code, OpenCode, Codex,",
    "  Cursor, Goose, Hermes, Antigravity, Copilot) coordinate in real time.",
    "",
    "  Subcommands:",
    "    status [--board <name>] [--dir <path>] [--json]",
    "    post \"<title>\" [--detail <d>] [--files a,b] [--worker <w>] [--harness <h>]",
    "    claim <task-id> --worker <w> [--harness <h>] [--board <name>]",
    "    done <task-id> [--worker <w>] [--note <n>] [--board <name>]",
    "    block <task-id> [--worker <w>] [--note <n>] [--board <name>]",
    "    msg \"<body>\" --worker <w> [--to <target|all>] [--harness <h>]",
    "    handoff [--failing-check <text>] [--board <name>] [--json]",
  ].join("\n");
}

function readFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

function posArgs(args: string[], valFlags: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (valFlags.has(a)) { i++; continue; }
    if (a.startsWith("-")) continue;
    out.push(a);
  }
  return out;
}

export async function cmdTeam(argv: string[], cwd = process.cwd()): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(teamHelp());
    return 0;
  }
  const rest = argv.slice(1);
  const valFlags = new Set(["--dir", "--board", "--worker", "--harness", "--detail", "--files", "--note", "--to", "--failing-check"]);
  const dir = resolve(cwd, readFlag(rest, "--dir") ?? ".");
  const board = readFlag(rest, "--board") ?? "default";
  const worker = readFlag(rest, "--worker") ?? "coordinator";
  const harness = readFlag(rest, "--harness") ?? "gnomon";
  const asJson = rest.includes("--json");
  const pos = posArgs(rest, valFlags);

  if (sub === "status") {
    const st = readTeamState(dir, board);
    if (asJson) console.log(JSON.stringify(st, null, 2));
    else {
      console.log(`Team board "${st.board}" · ${st.tasks.length} task(s) · ${st.workers.length} worker(s) · ${st.messages.length} message(s)`);
      for (const t of st.tasks) {
        console.log(`  ${t.id}  [${t.status}]${t.assignee ? ` (${t.assignee}/${t.assigneeHarness})` : ""}  ${t.title}`);
      }
      if (st.messages.length) {
        console.log("\nRecent messages:");
        for (const m of st.messages.slice(-5)) console.log(`  #${m.seq} ${m.from}(${m.harness}) -> ${m.to}: ${m.body}`);
      }
    }
    return 0;
  }

  if (sub === "post") {
    const title = pos.join(" ").trim();
    if (!title) { console.error("gnomon team post: missing task title"); return 1; }
    const filesRaw = readFlag(rest, "--files") ?? "";
    const files = filesRaw ? filesRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const t = postTeamTask(dir, board, { title, detail: readFlag(rest, "--detail"), files, author: worker, harness });
    if (asJson) console.log(JSON.stringify(t, null, 2));
    else console.log(`Posted ${t.id} to board "${board}": ${t.title}`);
    return 0;
  }

  if (sub === "claim") {
    const id = pos[0];
    if (!id) { console.error("gnomon team claim: missing <task-id>"); return 1; }
    const res = claimTeamTask(dir, board, id, worker, harness);
    if (!res.ok) { console.error(`gnomon team claim: ${res.error}`); return 1; }
    if (asJson) console.log(JSON.stringify(res.task, null, 2));
    else console.log(`Claimed ${id} as ${worker} (${harness}).`);
    return 0;
  }

  if (sub === "done" || sub === "block") {
    const id = pos[0];
    if (!id) { console.error(`gnomon team ${sub}: missing <task-id>`); return 1; }
    const status = sub === "done" ? "done" : "blocked";
    const res = updateTeamTask(dir, board, id, status, worker, harness, readFlag(rest, "--note"));
    if (!res.ok) { console.error(`gnomon team ${sub}: ${res.error}`); return 1; }
    if (asJson) console.log(JSON.stringify(res.task, null, 2));
    else console.log(`Updated ${id} -> ${status}.`);
    return 0;
  }

  if (sub === "msg") {
    const body = pos.join(" ").trim();
    if (!body) { console.error("gnomon team msg: missing message text"); return 1; }
    const m = postTeamMessage(dir, board, { from: worker, harness, to: readFlag(rest, "--to") ?? "all", body });
    if (asJson) console.log(JSON.stringify(m, null, 2));
    else console.log(`Posted message #${m.seq} (${m.from} -> ${m.to}).`);
    return 0;
  }

  if (sub === "handoff") {
    const h = buildCrossHarnessHandoff(dir, board, readFlag(rest, "--failing-check"));
    if (asJson) console.log(JSON.stringify(h, null, 2));
    else console.log(h.markdown);
    return 0;
  }

  console.error(`gnomon team: unknown subcommand "${sub}"`);
  console.error(teamHelp());
  return 1;
}
