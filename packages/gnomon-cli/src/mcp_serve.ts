/**
 * gnomon-cli: `gnomon mcp serve` — unified zero-dependency JSON-RPC 2.0 stdio
 * MCP server exposing Gnomon's shared project brain (team board, cross-harness
 * handoffs, and governed memory) to Claude Code, Cursor, OpenCode, Codex,
 * Goose, Hermes, Antigravity, and Copilot.
 */

import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  GUARD_HARNESSES,
  decideForeign,
  evaluateMandateCall,
  listMandates,
  listRoles,
  loadConfig,
  mandatesDir,
  recomputeManifest,
  resolveCheckRole,
  readTeamState,
  postTeamTask,
  claimTeamTask,
  updateTeamTask,
  postTeamMessage,
  buildCrossHarnessHandoff,
  type SignedMandate,
} from "gnomon-core";

export interface McpRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const GNOMON_MCP_TOOLS = [
  {
    name: "gnomon_team_status",
    description: "Read the live shared multi-agent task board, worker states, and recent peer messages.",
    inputSchema: { type: "object", properties: { board: { type: "string" } } },
  },
  {
    name: "gnomon_team_post",
    description: "Post a new task to the shared Gnomon team board.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        board: { type: "string" },
        title: { type: "string" },
        detail: { type: "string" },
        files: { type: "array", items: { type: "string" } },
        author: { type: "string" },
        harness: { type: "string" },
      },
    },
  },
  {
    name: "gnomon_team_claim",
    description: "Atomically claim an open task on the shared Gnomon team board.",
    inputSchema: {
      type: "object",
      required: ["task_id", "worker"],
      properties: {
        board: { type: "string" },
        task_id: { type: "string" },
        worker: { type: "string" },
        harness: { type: "string" },
      },
    },
  },
  {
    name: "gnomon_team_update",
    description: "Update a task status (open, blocked, done) with an optional note.",
    inputSchema: {
      type: "object",
      required: ["task_id", "status", "worker"],
      properties: {
        board: { type: "string" },
        task_id: { type: "string" },
        status: { type: "string", enum: ["open", "blocked", "done"] },
        worker: { type: "string" },
        harness: { type: "string" },
        note: { type: "string" },
      },
    },
  },
  {
    name: "gnomon_team_message",
    description: "Post a message to a teammate or 'all' on the shared Gnomon mailbox.",
    inputSchema: {
      type: "object",
      required: ["from", "body"],
      properties: {
        board: { type: "string" },
        from: { type: "string" },
        harness: { type: "string" },
        to: { type: "string" },
        body: { type: "string" },
      },
    },
  },
  {
    name: "gnomon_handoff_export",
    description: "Export a failing-check-first cross-harness handoff packet for another agent.",
    inputSchema: {
      type: "object",
      properties: { board: { type: "string" }, failing_check: { type: "string" } },
    },
  },
  {
    name: "gnomon_memory_list",
    description: "List governed project memory notes stored under .gnomon/memory/.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "gnomon_memory_read",
    description: "Read one governed project memory note by name.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: { name: { type: "string" } },
    },
  },
  {
    name: "gnomon_vault_search",
    description: "Read-only search over Obsidian-native wiki/ notes by #tag, [[wikilink]], or frontmatter key/value.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string" },
        wikilink: { type: "string" },
        frontmatter_key: { type: "string" },
        frontmatter_value: { type: "string" },
      },
    },
  },
  {
    name: "gnomon_policy_check",
    description: "Dry-run evaluate a proposed tool call against the committed .gnomon/policy.toml rules.",
    inputSchema: {
      type: "object",
      required: ["tool"],
      properties: {
        agent: { type: "string" },
        tool: { type: "string" },
        target: { type: "string" },
        command: { type: "string" },
      },
    },
  },
  {
    name: "gnomon_agent_card",
    description: "Return this repository's signed-content A2A-compatible Gnomon capability card (zero secrets or machine paths).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "gnomon_mcp_verify_pins",
    description: "Compute and verify deterministic SHA-256 hashes over declared tool/MCP schemas in .gnomon/tools.toml.",
    inputSchema: {
      type: "object",
      properties: {
        expected: { type: "object", description: "Optional map of tool/server name -> expected sha256 hex digest." },
      },
    },
  },
];

function searchVaultWiki(root: string, query: { tag?: string; wikilink?: string; key?: string; value?: string }): Array<{ file: string; tags: string[]; title: string }> {
  const wikiDir = join(root, "wiki");
  if (!existsSync(wikiDir)) return [];
  const hits: Array<{ file: string; tags: string[]; title: string }> = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      if (entry === ".obsidian" || entry === ".git") continue;
      const p = join(d, entry);
      try {
        const sub = readdirSync(p);
        if (sub) { walk(p); continue; }
      } catch {
        // file
      }
      if (!entry.endsWith(".md")) continue;
      const text = readFileSync(p, "utf-8");
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
      const fm = fmMatch?.[1] ?? "";
      const titleMatch = /^title:\s*["']?([^"'\r\n]+)["']?/m.exec(fm);
      const tags: string[] = [];
      const inlineTags = /^tags:\s*\[([^\]]*)\]/m.exec(fm);
      if (inlineTags) tags.push(...inlineTags[1]!.split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean));
      for (const tm of text.matchAll(/(?:^|\s)#([A-Za-z0-9_/-]+)/g)) tags.push(tm[1]!);
      if (query.tag && !tags.some((t) => t.toLowerCase() === query.tag!.replace(/^#/, "").toLowerCase())) continue;
      if (query.wikilink && !text.toLowerCase().includes(`[[${query.wikilink.toLowerCase()}`)) continue;
      if (query.key) {
        const re = new RegExp(`^${query.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*["']?([^"'\\r\\n]+)["']?`, "mi");
        const m = re.exec(fm);
        if (!m) continue;
        if (query.value && m[1]!.trim().toLowerCase() !== query.value.toLowerCase()) continue;
      }
      hits.push({ file: p.slice(root.length + 1).replace(/\\/g, "/"), tags: [...new Set(tags)].sort(), title: titleMatch?.[1] ?? entry });
    }
  };
  walk(wikiDir);
  return hits.sort((a, b) => a.file.localeCompare(b.file));
}

export const POLICY_ONLY_MCP_TOOLS = new Set([
  "gnomon_policy_check",
  "gnomon_agent_card",
  "gnomon_mcp_verify_pins",
  "gnomon_memory_list",
  "gnomon_memory_read",
  "gnomon_handoff_export",
  "gnomon_team_status",
]);

function toolsTomlDigest(root: string): { sha256: string; present: boolean; bytes: number } {
  const f = join(root, ".gnomon", "tools.toml");
  if (!existsSync(f)) return { sha256: createHash("sha256").update("").digest("hex"), present: false, bytes: 0 };
  const raw = readFileSync(f, "utf-8");
  const normalized = raw.replace(/\r\n/g, "\n");
  return { sha256: createHash("sha256").update(normalized).digest("hex"), present: true, bytes: Buffer.byteLength(normalized, "utf-8") };
}

function buildAgentCard(root: string): Record<string, unknown> {
  const gdir = join(root, ".gnomon");
  const manifest = existsSync(gdir) ? recomputeManifest(gdir) : null;
  let roles: string[] = [];
  try {
    if (existsSync(gdir)) roles = listRoles(loadConfig(root)).sort();
  } catch {
    roles = [];
  }
  const toolsPin = toolsTomlDigest(root);
  return {
    schema: "gnomon.agent_card/1",
    surface_hash: manifest?.surface_hash ?? null,
    roles,
    supported_guard_hosts: GUARD_HARNESSES.filter((h) => h !== "generic"),
    tool_schema_sha256: toolsPin.sha256,
    tools_toml_present: toolsPin.present,
  };
}

function listMemoryNotes(root: string): string[] {
  const dir = join(root, ".gnomon", "memory");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
}

function readMemoryNote(root: string, name: string): string | null {
  const clean = name.replace(/^.*[\\/]/, "").trim();
  if (!clean || clean === "." || clean === ".." || clean.includes("..")) return null;
  const memDir = join(root, ".gnomon", "memory");
  if (!existsSync(memDir)) return null;
  const file = join(memDir, clean.endsWith(".md") ? clean : `${clean}.md`);
  if (!existsSync(file)) return null;
  try {
    const realBase = realpathSync(memDir);
    const realFile = realpathSync(file);
    if (!realFile.startsWith(realBase + sep)) return null;
    return readFileSync(realFile, "utf-8");
  } catch {
    return null;
  }
}

/** Pure JSON-RPC 2.0 handler so tests and stdio share identical logic. */
export function handleMcpRequest(
  req: McpRequest,
  root: string,
  defaultBoard = "default",
  opts: { policyOnly?: boolean; mandatePath?: string } = {}
): McpResponse | null {
  const id = req.id ?? null;
  if (req.method === "notifications/initialized") return null;
  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "gnomon-mcp", version: "1.0.0" },
      },
    };
  }
  if (req.method === "tools/list") {
    const tools = opts.policyOnly ? GNOMON_MCP_TOOLS.filter((t) => POLICY_ONLY_MCP_TOOLS.has(t.name)) : GNOMON_MCP_TOOLS;
    return { jsonrpc: "2.0", id, result: { tools } };
  }
  if (req.method === "tools/call") {
    const params = req.params ?? {};
    const name = String(params.name ?? "");
    const a = (params.arguments ?? {}) as Record<string, unknown>;
    const board = typeof a.board === "string" && a.board.trim() ? a.board.trim() : defaultBoard;
    const textResult = (obj: unknown, isError = false): McpResponse => ({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
        ...(isError ? { isError: true } : {}),
      },
    });
    if (opts.policyOnly && !POLICY_ONLY_MCP_TOOLS.has(name)) {
      return textResult({ error: `tool "${name}" is disabled in --policy-only mode` }, true);
    }
    const mandateFile = opts.mandatePath ?? process.env.GNOMON_MANDATE;
    if (mandateFile) {
      try {
        const m = JSON.parse(readFileSync(resolve(root, mandateFile), "utf-8")) as SignedMandate;
        const { revokedIds } = listMandates(root);
        const pubPath = join(mandatesDir(root), "signing.pub");
        const publicKeyPem = existsSync(pubPath) ? readFileSync(pubPath, "utf-8") : undefined;
        const check = evaluateMandateCall(m, { tool: name }, { publicKeyPem, revokedIds });
        if (!check.allowed) {
          return textResult({ error: `mandate denied (${check.mandate_id}): ${check.reason}` }, true);
        }
      } catch (err) {
        return textResult({ error: `mandate verification failed: ${(err as Error).message}` }, true);
      }
    }
    try {
      switch (name) {
        case "gnomon_team_status":
          return textResult(readTeamState(root, board));
        case "gnomon_team_post":
          return textResult(postTeamTask(root, board, {
            title: String(a.title ?? ""),
            detail: typeof a.detail === "string" ? a.detail : undefined,
            files: Array.isArray(a.files) ? a.files.map(String) : undefined,
            author: typeof a.author === "string" ? a.author : undefined,
            harness: typeof a.harness === "string" ? a.harness : undefined,
          }));
        case "gnomon_team_claim": {
          const r = claimTeamTask(root, board, String(a.task_id ?? ""), String(a.worker ?? ""), String(a.harness ?? "external"));
          return r.ok ? textResult(r.task) : textResult({ error: r.error }, true);
        }
        case "gnomon_team_update": {
          const rawSt = String(a.status ?? "").trim();
          if (rawSt !== "open" && rawSt !== "blocked" && rawSt !== "done") {
            return textResult({ error: `invalid status "${rawSt}" (expected: open, blocked, done)` }, true);
          }
          const r = updateTeamTask(root, board, String(a.task_id ?? ""), rawSt, String(a.worker ?? ""), String(a.harness ?? "external"), typeof a.note === "string" ? a.note : undefined);
          return r.ok ? textResult(r.task) : textResult({ error: r.error }, true);
        }
        case "gnomon_team_message":
          return textResult(postTeamMessage(root, board, {
            from: String(a.from ?? ""),
            harness: typeof a.harness === "string" ? a.harness : "external",
            to: typeof a.to === "string" ? a.to : "all",
            body: String(a.body ?? ""),
          }));
        case "gnomon_handoff_export":
          return textResult(buildCrossHarnessHandoff(root, board, typeof a.failing_check === "string" ? a.failing_check : undefined));
        case "gnomon_memory_list":
          return textResult({ notes: listMemoryNotes(root) });
        case "gnomon_memory_read": {
          const content = readMemoryNote(root, String(a.name ?? ""));
          return content !== null ? textResult(content) : textResult({ error: "memory note not found" }, true);
        }
        case "gnomon_vault_search": {
          const results = searchVaultWiki(root, {
            tag: typeof a.tag === "string" ? a.tag : undefined,
            wikilink: typeof a.wikilink === "string" ? a.wikilink : undefined,
            key: typeof a.frontmatter_key === "string" ? a.frontmatter_key : undefined,
            value: typeof a.frontmatter_value === "string" ? a.frontmatter_value : undefined,
          });
          return textResult({ results });
        }
        case "gnomon_policy_check": {
          const tool = String(a.tool ?? "");
          const input: Record<string, unknown> = {};
          if (typeof a.command === "string") input.command = a.command;
          if (typeof a.target === "string") {
            if (tool === "webfetch") input.url = a.target;
            else if (tool === "bash") input.command = input.command ?? a.target;
            else input.path = a.target;
          }
          const cfg = loadConfig(root);
          const picked = resolveCheckRole(cfg, {
            ...(typeof a.role === "string" ? { role: a.role } : {}),
            ...(typeof a.agent === "string" ? { agent: a.agent } : {}),
          });
          if ("error" in picked) return textResult({ decision: "ask", rule: "error", reason: picked.error });
          const dec = decideForeign(cfg, picked.role, { project: root }, { tool, input });
          return textResult({ role: picked.role, ...dec });
        }
        case "gnomon_agent_card":
          return textResult(buildAgentCard(root));
        case "gnomon_mcp_verify_pins": {
          const pin = toolsTomlDigest(root);
          const expected = (a.expected && typeof a.expected === "object" && !Array.isArray(a.expected))
            ? (a.expected as Record<string, string>)
            : null;
          const mismatches: string[] = [];
          if (expected && typeof expected["tools.toml"] === "string" && expected["tools.toml"] !== pin.sha256) {
            mismatches.push(`tools.toml: expected ${expected["tools.toml"]}, got ${pin.sha256}`);
          }
          return textResult({ ok: mismatches.length === 0, tool_schema_sha256: pin.sha256, tools_toml_present: pin.present, bytes: pin.bytes, mismatches }, mismatches.length > 0);
        }
        default:
          return { jsonrpc: "2.0", id, error: { code: -32601, message: `unknown tool "${name}"` } };
      }
    } catch (err) {
      return textResult({ error: (err as Error).message }, true);
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${req.method}` } };
}

export function mcpHelp(): string {
  return [
    "gnomon mcp serve [--board <name>] [--dir <path>] [--policy-only]",
    "",
    "  Run Gnomon's zero-dependency stdio MCP server so Claude Code, Cursor,",
    "  OpenCode, Codex, Qwen Code, Antigravity, Mistral Vibe, Grok, and Copilot",
    "  share one live project task board, peer mailbox, handoff packet, governed",
    "  memory, policy dry-run check, A2A agent card, and schema pin verifier.",
    "  --policy-only disables mutating team tools (read-only governance mode).",
  ].join("\n");
}

export async function cmdMcp(argv: string[], cwd = process.cwd()): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(mcpHelp());
    return 0;
  }
  if (sub !== "serve") {
    console.error(`gnomon mcp: unknown subcommand "${sub}" (expected: serve)`);
    return 1;
  }
  const rest = argv.slice(1);
  const flag = (k: string) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
  const dir = resolve(cwd, flag("--dir") ?? ".");
  const board = flag("--board") ?? "default";
  const policyOnly = rest.includes("--policy-only");
  const mandatePath = flag("--mandate");
  const rl = createInterface({ input: process.stdin });
  const MAX_MCP_LINE_BYTES = 262_144;
  for await (const line of rl) {
    if (!line.trim()) continue;
    if (Buffer.byteLength(line, "utf-8") > MAX_MCP_LINE_BYTES) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "JSON-RPC frame exceeds 256 KB cap" } }) + "\n");
      continue;
    }
    try {
      const req = JSON.parse(line) as McpRequest;
      const resp = handleMcpRequest(req, dir, board, { policyOnly, mandatePath });
      if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    } catch (err) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: (err as Error).message } }) + "\n");
    }
  }
  return 0;
}
