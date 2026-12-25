/**
 * gnomon-core: a minimal MCP (Model Context Protocol) client.
 *
 * MCP lets a pinned external server hand the model tools gnomon does not
 * implement itself. This build speaks the **stdio** transport only: it spawns
 * the server, exchanges newline-delimited JSON-RPC, discovers its tools with
 * `tools/list`, and forwards the model's calls with `tools/call`.
 *
 * The tension with gnomon's determinism is deliberate and bounded: the surface
 * pins the server's *invocation* (command/args), not its behaviour. So the
 * client's job is to be loud — report which servers connected, which protocol
 * revision each one answered with, and what tools they offered — and never to
 * crash the loop when a server is missing or slow. A server that will not
 * connect is skipped and named, not fatal.
 *
 * No dependencies: the protocol is a few JSON-RPC messages over a pipe.
 */

import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep, win32 as win32Path } from "node:path";
import { resolveMcpSandbox, type McpServerDef } from "./config.js";
import { recordDegradation, type DegradationSink } from "./degradation.js";
import {
  AGENT_SESSION_ENV,
  OS_SANDBOX_SCRUBBED_ENV,
  gnomonInstallReadRoots,
  loadOsSandboxProbe,
  osSandboxForbid,
  type OsSandboxProbe,
} from "./tools.js";

/**
 * The revision this client ASKS for. Left pinned at the one these message
 * shapes were written against: every later revision only adds things this
 * client does not use over stdio (batching removal, elicitation, an HTTP
 * header), so asking for a newer one would be a wire change with nothing here
 * able to test it. Not verified against any real server -- the only servers
 * exercised for this change are the mocks in mcp.test.ts.
 *
 * What changed is the other half of the handshake: the server's answer is now
 * read instead of discarded.
 */
const PROTOCOL_VERSION = "2024-11-05";

/**
 * The revisions this build recognises in an `initialize` result.
 *
 * The failure that produced this list: the client sent `protocolVersion` and
 * never looked at what came back, so a server answering a revision we had never
 * heard of produced a connection line identical to one answering ours. Measured
 * against the mock servers in mcp.test.ts: before this change, servers replying
 * 2024-11-05, 2099-01-01, and no version at all were indistinguishable in the
 * report -- a mismatch could only surface later, as some other call failing.
 *
 * This list is what the build knew when it shipped and WILL go stale. That is
 * exactly why an unrecognised version is printed rather than treated as fatal;
 * see the decision recorded in connect() below.
 */
const KNOWN_PROTOCOL_VERSIONS = new Set(["2024-11-05", "2025-03-26", "2025-06-18"]);

const CONNECT_TIMEOUT_MS = 8000;
const CALL_TIMEOUT_MS = 60_000;

/** A discovered tool, named for the model as `mcp__<server>__<tool>`. */
export interface McpToolInfo {
  /** The offered name: `mcp__<server>__<tool>`. */
  name: string;
  /** The server it came from. */
  server: string;
  /** The bare tool name on the server. */
  tool: string;
  description?: string;
  /** JSON Schema for the arguments, straight from the server. */
  inputSchema: Record<string, unknown>;
}

/** What the loop holds: the discovered tools, a call router, and a shutdown. */
export interface McpRegistry {
  tools(): McpToolInfo[];
  /** Route an `mcp__…` call to its server. */
  call(name: string, args: Record<string, unknown>): Promise<{ content: string; isError: boolean }>;
  /**
   * What each connected server answered with in `initialize`. Recorded on the
   * registry so the negotiated revision can be reported after connect time too
   * -- the connection line scrolls away, a stale session does not.
   */
  protocols(): Array<{ server: string; version: string | null; known: boolean }>;
  close(): void;
}

/** The `mcp__server__tool` name for a discovered tool. */
export function mcpToolName(server: string, tool: string): string {
  return `mcp__${server}__${tool}`;
}

/** One line of JSON-RPC. */
interface RpcMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

/** Plan for launching one stdio MCP server, either directly, sandboxed, or refused (fail closed). */
export type McpSandboxPlan =
  | { kind: "direct" }
  | { kind: "refusal"; reason: string }
  | { kind: "sandbox"; file: string; args: string[]; env: Record<string, string>; sandboxRoot: string; tmp: string };

function expandMcpPath(p: string, base: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return resolve(homedir(), p.slice(2));
  return isAbsolute(p) ? resolve(p) : resolve(base, p);
}

/**
 * Compute the `gnomon-exec sandbox` launch plan for a declared stdio MCP server.
 *
 * Fails closed (`kind: "refusal"`) whenever `[mcp_servers.<name>.sandbox]`
 * requests OS sandboxing that cannot be enforced on this host or is configured
 * inconsistently — never silently falling back to an unsandboxed spawn.
 *
 * Note on env isolation: `opts.env` is already the allowlisted environment built
 * by `McpConnection.connect()` (minimal runtime vars + declared `def.env`).
 * We delete only `OS_SANDBOX_SCRUBBED_ENV` keys and set `TMPDIR`/`TMP`/`TEMP`
 * to `tmp`, rather than calling `osSandboxEnv()` which would strip `def.env`.
 */
export function mcpSandboxPlan(
  name: string,
  def: McpServerDef,
  opts: {
    projectRoot?: string;
    env: Record<string, string>;
    probe?: OsSandboxProbe;
    installRoots?: (bin: string) => string[];
  }
): McpSandboxPlan {
  const sbx = resolveMcpSandbox(def);
  if (sbx === null) return { kind: "direct" };
  if (sbx.invalid) {
    return { kind: "refusal", reason: `[mcp_servers.${name}.sandbox] ${sbx.invalid}` };
  }
  if (sbx.exec === "off") return { kind: "direct" };

  if (process.platform === "win32") {
    return {
      kind: "refusal",
      reason: `[mcp_servers.${name}.sandbox] exec = "os" is unsupported on Windows (use WSL2, or set exec = "off")`,
    };
  }

  if (sbx.filesystem === "none" && sbx.reads === "all") {
    return {
      kind: "refusal",
      reason: `[mcp_servers.${name}.sandbox] filesystem = "none" requires reads = "scoped" (reads = "all" would leave the project readable)`,
    };
  }

  if (sbx.filesystem === "read_write" && (!opts.projectRoot || !existsSync(opts.projectRoot))) {
    return {
      kind: "refusal",
      reason: `[mcp_servers.${name}.sandbox] filesystem = "read_write" requires an existing projectRoot`,
    };
  }

  const base = opts.projectRoot ? resolve(opts.projectRoot) : process.cwd();
  const resolvedReadRoots = sbx.read_roots.map((r) => expandMcpPath(r, base));
  const resolvedWriteRoots = sbx.filesystem === "none" ? [] : sbx.write_roots.map((r) => expandMcpPath(r, base));

  const tmpBase = (() => {
    try {
      return realpathSync(tmpdir());
    } catch {
      return resolve(tmpdir());
    }
  })();

  const writableCheckRoots = [
    ...(sbx.filesystem === "read_write" && opts.projectRoot ? [opts.projectRoot] : []),
    ...resolvedWriteRoots,
  ];
  for (const r of writableCheckRoots) {
    let real: string;
    try {
      real = realpathSync(r);
    } catch {
      continue;
    }
    if (tmpBase === real || tmpBase.startsWith(real.endsWith(sep) ? real : real + sep)) {
      return {
        kind: "refusal",
        reason: `[mcp_servers.${name}.sandbox] writable root ${r} contains the temp directory (${tmpBase})`,
      };
    }
  }

  const denyLoopback = sbx.loopback === "deny";
  if (denyLoopback && sbx.network) {
    return {
      kind: "refusal",
      reason: `[mcp_servers.${name}.sandbox] loopback = "deny" requires network = false`,
    };
  }

  const tmp = mkdtempSync(join(tmpBase, "gnomon-mcp-sbx-"));
  const sandboxRoot = join(tmp, "root");
  mkdirSync(sandboxRoot);

  const fail = (reason: string): McpSandboxPlan => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
    return { kind: "refusal", reason };
  };

  if (!opts.probe) {
    return fail(`[mcp_servers.${name}.sandbox] gnomon-exec probe was not loaded`);
  }

  const forbid =
    sbx.filesystem === "read_write" && opts.projectRoot
      ? osSandboxForbid(opts.projectRoot, [tmp, ...resolvedWriteRoots])
      : osSandboxForbid(sandboxRoot, [tmp, ...resolvedWriteRoots]);

  const sb = opts.probe(forbid);
  if ("error" in sb) {
    return fail(`[mcp_servers.${name}.sandbox] gnomon-exec unavailable: ${sb.error}`);
  }
  if (!sb.probe.supported) {
    return fail(`[mcp_servers.${name}.sandbox] OS sandbox unsupported: ${sb.probe.reason ?? "unsupported"}`);
  }
  if (sbx.reads === "scoped" && sb.probe.reads_scoped_supported !== true) {
    return fail(
      sb.probe.reads_scoped_supported === false
        ? `[mcp_servers.${name}.sandbox] reads = "scoped" is unsupported on ${sb.probe.platform} (Landlock on Linux only)`
        : `[mcp_servers.${name}.sandbox] ${sb.bin} predates reads = "scoped"`
    );
  }
  if (denyLoopback && (!sb.probe.network_supported || sb.probe.mechanism !== "landlock+seccomp")) {
    return fail(
      `[mcp_servers.${name}.sandbox] loopback = "deny" cannot be enforced here (mechanism: ${sb.probe.mechanism ?? "none"})`
    );
  }
  if (!sbx.network && !sb.probe.network_supported) {
    return fail(
      `[mcp_servers.${name}.sandbox] network = false cannot be enforced here: ${sb.probe.reason ?? "unsupported"}`
    );
  }

  const rootDir = sbx.filesystem === "read_write" ? opts.projectRoot! : sandboxRoot;
  const writeGrants = resolvedWriteRoots.filter((r) => {
    try {
      return statSync(r).isDirectory();
    } catch {
      return false;
    }
  });

  const installFn = opts.installRoots ?? gnomonInstallReadRoots;
  const readGrants: string[] = [];
  if (sbx.reads === "scoped") {
    if (sbx.filesystem === "read_only" && opts.projectRoot && existsSync(opts.projectRoot)) {
      readGrants.push(opts.projectRoot);
    }
    for (const r of resolvedReadRoots) {
      if (existsSync(r)) readGrants.push(r);
    }
    for (const r of installFn(sb.bin)) {
      readGrants.push(r);
    }
  }
  const uniqueReadGrants = [...new Set(readGrants)];
  const readArgs =
    sbx.reads === "scoped"
      ? ["--reads", "scoped", ...uniqueReadGrants.flatMap((r) => ["--read", r])]
      : ["--reads", "all"];

  const readonlyArgs =
    sbx.filesystem === "read_only" &&
    sb.probe.readonly_enforced === true &&
    opts.projectRoot &&
    existsSync(opts.projectRoot)
      ? ["--readonly", opts.projectRoot]
      : [];

  const netFlag = sbx.network ? "on" : denyLoopback ? "none" : "off";
  const args = [
    "sandbox",
    "--root",
    rootDir,
    "--write",
    tmp,
    ...writeGrants.flatMap((w) => ["--write", w]),
    "--network",
    netFlag,
    ...readArgs,
    ...readonlyArgs,
  ];

  const env: Record<string, string> = { ...opts.env };
  for (const k of OS_SANDBOX_SCRUBBED_ENV) {
    delete env[k];
  }
  env.TMPDIR = tmp;
  env.TMP = tmp;
  env.TEMP = tmp;

  return { kind: "sandbox", file: sb.bin, args, env, sandboxRoot, tmp };
}

/** A single spawned stdio server, mid-protocol. */
class McpConnection {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private sandboxTmp: string | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (m: RpcMessage) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buf = "";
  tools: McpToolInfo[] = [];
  /**
   * What the server answered with in `initialize`, or null when it omitted the
   * field. The spec requires the field, so null is itself worth printing rather
   * than smoothing over.
   */
  protocolVersion: string | null = null;
  /** Whether that answer is one of KNOWN_PROTOCOL_VERSIONS. */
  protocolKnown = false;

  constructor(
    public readonly name: string,
    private readonly def: McpServerDef,
    private readonly cwd?: string,
    private readonly projectRoot?: string,
    private readonly sandboxProbe?: OsSandboxProbe
  ) {}

  /** Spawn, initialize, and list tools. Throws on any failure; caller skips. */
  async connect(): Promise<void> {
    if ((this.def.transport ?? "stdio") !== "stdio") {
      throw new Error(`transport "${this.def.transport}" is not wired by this build (stdio only)`);
    }
    if (!this.def.command) throw new Error("no command to spawn");

    // Do NOT hand a third-party server the full process environment: it would
    // inherit every provider key and every secret applyCredentials() loaded
    // into process.env. The `env` list is a filter, not an add-on — forward
    // only the names the surface declared, over a minimal base the child needs
    // to find its own runtime (spawn defaults to the full env when unset, so
    // this object must be passed explicitly below to take effect).
    const env: Record<string, string> = {};
    for (const k of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL",
                     "SystemRoot", "PATHEXT", "APPDATA", "LOCALAPPDATA",
                     // Windows: npx and most Node CLIs resolve their cache and
                     // config through these; without them `npx` fails before
                     // the server starts.
                     "USERPROFILE", "ComSpec", "SystemDrive", "ProgramData",
                     "HOMEDRIVE", "HOMEPATH", "ProgramFiles", "ProgramFiles(x86)", "windir"]) {
      const v = process.env[k];
      if (v !== undefined) env[k] = v;
    }
    for (const varName of this.def.env ?? []) {
      const v = process.env[varName];
      if (v !== undefined) env[varName] = v;
    }
    // The agent-session marker (tools.ts, AGENT_SESSION_ENV): an MCP server is
    // a tool's subprocess too, and anything it starts must not pass for a
    // person at the CLI. Carries no secret.
    env[AGENT_SESSION_ENV] = process.env[AGENT_SESSION_ENV] ?? `pid-${process.pid}`;

    const plan =
      process.platform === "win32"
        ? windowsSpawnPlan(this.def.command, this.def.args ?? [], env, existsSync)
        : { file: this.def.command, args: this.def.args ?? [], verbatim: false };

    const sbx = mcpSandboxPlan(this.name, this.def, {
      projectRoot: this.projectRoot,
      env,
      probe: this.sandboxProbe,
    });
    if (sbx.kind === "refusal") {
      throw new Error(sbx.reason);
    }

    let spawnFile = plan.file;
    let spawnArgs = plan.args;
    let spawnEnv = env;
    let spawnVerbatim = plan.verbatim;
    let spawnCwd = this.cwd;
    if (sbx.kind === "sandbox") {
      this.sandboxTmp = sbx.tmp;
      spawnFile = sbx.file;
      spawnArgs = [...sbx.args, "--", plan.file, ...plan.args];
      spawnEnv = sbx.env;
      spawnVerbatim = false;
      if (!spawnCwd) {
        const resolved = resolveMcpSandbox(this.def);
        if (resolved?.filesystem === "none") spawnCwd = sbx.sandboxRoot;
      }
    }

    const proc = spawn(spawnFile, spawnArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      env: spawnEnv,
      ...(spawnCwd ? { cwd: spawnCwd } : {}),
      windowsVerbatimArguments: spawnVerbatim,
    }) as ChildProcessWithoutNullStreams;
    this.proc = proc;
    proc.on("error", (err) => this.failAll(err));
    proc.on("exit", () => this.failAll(new Error(`${this.name} exited`)));
    proc.stdout.setEncoding("utf-8");
    proc.stdout.on("data", (chunk: string) => this.onData(chunk));
    // The server's own logging goes to stderr; keep it out of the protocol.
    proc.stderr.resume();

    const init = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "gnomon", version: "0.1.0" },
    });
    // A JSON-RPC error on initialize was not checked at all. Measured against a
    // mock that refuses initialize and then goes quiet: the client went on to
    // send tools/list and hung there past the test's 5s cap, on its way to the
    // 8s CONNECT_TIMEOUT_MS -- so the operator waited 8s to be told the wrong
    // call had timed out, with the refused handshake never mentioned. Name the
    // refusal and the version we asked for; a rejected version is the likeliest
    // cause, though the server's message is the only evidence of which it was.
    if (init.error) {
      throw new Error(
        `initialize refused (asked for protocol ${PROTOCOL_VERSION}): ${init.error.message}`
      );
    }
    const initResult = init.result as { protocolVersion?: unknown } | undefined;
    this.protocolVersion =
      typeof initResult?.protocolVersion === "string" ? initResult.protocolVersion : null;
    this.protocolKnown =
      this.protocolVersion !== null && KNOWN_PROTOCOL_VERSIONS.has(this.protocolVersion);

    // DECISION: an unrecognised (or missing) version is reported, not skipped.
    // Reasoning, not measurement -- no server answering an unknown version was
    // available to test against. Skipping would cost the whole server on a
    // string comparison against a list that goes stale by design, and the three
    // messages this client actually sends (initialize, tools/list, tools/call)
    // have kept their shapes across every published revision. Proceeding fails
    // visibly if the guess is wrong -- tools/list returns nothing, or a call
    // comes back isError -- whereas skipping fails silently and permanently.
    // The report line below is what makes the guess auditable; without it this
    // would be exactly the silent degradation the pinned version already was.
    this.notify("notifications/initialized", {});

    const listed = (await this.request("tools/list", {})).result as
      | { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> }
      | undefined;
    this.tools = (listed?.tools ?? []).map((t) => ({
      name: mcpToolName(this.name, t.name),
      server: this.name,
      tool: t.name,
      description: t.description,
      inputSchema: t.inputSchema ?? { type: "object", properties: {} },
    }));
  }

  /**
   * The protocol phrase for the connection line. Loud in exactly the two cases
   * an operator needs to see -- an answer this build does not know, and no
   * answer at all -- and quiet when the server agreed with what we asked for.
   */
  protocolNote(): string {
    if (this.protocolVersion === null) {
      return `protocol UNREPORTED by the server (asked ${PROTOCOL_VERSION}), proceeding`;
    }
    if (!this.protocolKnown) {
      return `protocol ${this.protocolVersion} UNKNOWN to this build (asked ${PROTOCOL_VERSION}), proceeding`;
    }
    if (this.protocolVersion !== PROTOCOL_VERSION) {
      return `protocol ${this.protocolVersion} (asked ${PROTOCOL_VERSION})`;
    }
    return `protocol ${this.protocolVersion}`;
  }

  async callTool(tool: string, args: Record<string, unknown>): Promise<{ content: string; isError: boolean }> {
    const m = await this.request("tools/call", { name: tool, arguments: args }, CALL_TIMEOUT_MS);
    if (m.error) return { content: `MCP error: ${m.error.message}`, isError: true };
    const res = m.result as { content?: Array<{ type: string; text?: string }>; isError?: boolean } | undefined;
    const text = (res?.content ?? [])
      .map((c) => (c.type === "text" ? c.text ?? "" : `[${c.type}]`))
      .join("\n");
    return { content: text || "(no content)", isError: Boolean(res?.isError) };
  }

  close(): void {
    this.failAll(new Error("closed"));
    const proc = this.proc;
    this.proc = null;
    if (proc) {
      try {
        // Killing the child is not enough to let node exit. Its three pipes are
        // live libuv handles and the stdout listener holds a reference, so the
        // event loop stays alive with nothing to run. Measured: `gnomon prompt`
        // on a surface declaring one MCP server never returned from /quit -- the
        // loop had exited, the terminal was simply hung -- while the same
        // surface without the server exited immediately.
        //
        // This is the same shape as the bash tool's releasePipes(): end stdin so
        // a well-behaved server can leave on EOF, drop the listeners, destroy
        // the streams, then signal and unref whatever is left.
        proc.stdout?.removeAllListeners();
        proc.stderr?.removeAllListeners();
        proc.stdin?.end();
        proc.stdout?.destroy();
        proc.stderr?.destroy();
        proc.stdin?.destroy();
        proc.kill();
        proc.unref();
      } catch {
        /* already gone */
      }
    }
    const tmp = this.sandboxTmp;
    this.sandboxTmp = null;
    if (tmp) {
      try {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        /* best-effort cleanup */
      }
    }
  }

  private request(method: string, params: unknown, timeoutMs = CONNECT_TIMEOUT_MS): Promise<RpcMessage> {
    const id = this.nextId++;
    const line = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    return new Promise<RpcMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.proc?.stdin.write(line);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private notify(method: string, params: unknown): void {
    try {
      this.proc?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    } catch {
      /* the exit handler will fail the pending requests */
    }
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const raw = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!raw) continue;
      let msg: RpcMessage;
      try {
        msg = JSON.parse(raw) as RpcMessage;
      } catch {
        continue; // not a JSON-RPC line (stray server output on stdout)
      }
      if (typeof msg.id === "number" && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg);
      }
      // Server-initiated requests/notifications are ignored: this client
      // declares no capabilities, so there is nothing for it to answer.
    }
  }

  private failAll(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Validate a Streamable HTTP MCP endpoint URL:
 * - remote endpoints MUST use `https://` so bearer tokens never cross plaintext HTTP;
 * - loopback endpoints (`127.0.0.1`, `localhost`, `[::1]`) may use `http://` for local emulators like Floci.
 */
export function validateHttpMcpUrl(raw: string): URL {
  const parsed = new URL(raw);
  if (parsed.protocol === "https:") return parsed;
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return parsed;
  throw new Error(`HTTP MCP url "${raw}" must use https:// (plaintext http:// is allowed only for loopback)`);
}

function parseSseJsonRpc(body: string, expectedId?: number): RpcMessage | null {
  let last: RpcMessage | null = null;
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const msg = JSON.parse(data) as RpcMessage;
      last = msg;
      if (expectedId !== undefined && msg.id === expectedId) return msg;
    } catch {
      continue;
    }
  }
  return last;
}

/** A single Streamable HTTP MCP server (`transport = "http"` or `"streamable-http"`). */
class HttpMcpConnection {
  private nextId = 1;
  private sessionId: string | null = null;
  private endpoint: URL | null = null;
  tools: McpToolInfo[] = [];
  protocolVersion: string | null = null;
  protocolKnown = false;

  constructor(
    public readonly name: string,
    private readonly def: McpServerDef
  ) {}

  async connect(): Promise<void> {
    if (!this.def.url) throw new Error("no url declared for HTTP MCP server");
    this.endpoint = validateHttpMcpUrl(this.def.url);

    const init = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "gnomon", version: "0.1.0" },
    }, CONNECT_TIMEOUT_MS);
    if (init.error) {
      throw new Error(
        `initialize refused (asked for protocol ${PROTOCOL_VERSION}): ${init.error.message}`
      );
    }
    const initResult = init.result as { protocolVersion?: unknown } | undefined;
    this.protocolVersion =
      typeof initResult?.protocolVersion === "string" ? initResult.protocolVersion : null;
    this.protocolKnown =
      this.protocolVersion !== null && KNOWN_PROTOCOL_VERSIONS.has(this.protocolVersion);

    await this.notify("notifications/initialized", {});
    const listed = (await this.request("tools/list", {}, CONNECT_TIMEOUT_MS)).result as
      | { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> }
      | undefined;
    this.tools = (listed?.tools ?? []).map((t) => ({
      name: mcpToolName(this.name, t.name),
      server: this.name,
      tool: t.name,
      description: t.description,
      inputSchema: t.inputSchema ?? { type: "object", properties: {} },
    }));
  }

  protocolNote(): string {
    if (this.protocolVersion === null) {
      return `protocol UNREPORTED by the server (asked ${PROTOCOL_VERSION}), proceeding`;
    }
    if (!this.protocolKnown) {
      return `protocol ${this.protocolVersion} UNKNOWN to this build (asked ${PROTOCOL_VERSION}), proceeding`;
    }
    if (this.protocolVersion !== PROTOCOL_VERSION) {
      return `protocol ${this.protocolVersion} (asked ${PROTOCOL_VERSION})`;
    }
    return `protocol ${this.protocolVersion}`;
  }

  async callTool(tool: string, args: Record<string, unknown>): Promise<{ content: string; isError: boolean }> {
    const m = await this.request("tools/call", { name: tool, arguments: args }, CALL_TIMEOUT_MS);
    if (m.error) return { content: `MCP error: ${m.error.message}`, isError: true };
    const res = m.result as { content?: Array<{ type: string; text?: string }>; isError?: boolean } | undefined;
    const text = (res?.content ?? [])
      .map((c) => (c.type === "text" ? c.text ?? "" : `[${c.type}]`))
      .join("\n");
    return { content: text || "(no content)", isError: Boolean(res?.isError) };
  }

  close(): void {
    this.sessionId = null;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      ...(this.def.headers ?? {}),
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
    };
    if (this.def.api_key_env && process.env[this.def.api_key_env]) {
      h["Authorization"] = `Bearer ${process.env[this.def.api_key_env]}`;
    }
    if (this.sessionId) h["Mcp-Session-Id"] = this.sessionId;
    return h;
  }

  private async request(method: string, params: unknown, timeoutMs: number): Promise<RpcMessage> {
    if (!this.endpoint) throw new Error("HTTP MCP server not initialized");
    const id = this.nextId++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(this.endpoint.toString(), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: ctrl.signal,
      });
      const sid = resp.headers.get("mcp-session-id");
      if (sid) this.sessionId = sid;
      if (!resp.ok) {
        const detail = (await resp.text()).slice(0, 200);
        throw new Error(`HTTP ${resp.status}${detail ? `: ${detail}` : ""}`);
      }
      const ctype = (resp.headers.get("content-type") ?? "").toLowerCase();
      const raw = await resp.text();
      if (ctype.includes("text/event-stream") || raw.trimStart().startsWith("event:") || raw.trimStart().startsWith("data:")) {
        const msg = parseSseJsonRpc(raw, id);
        if (!msg) throw new Error(`no JSON-RPC payload in SSE response for ${method}`);
        return msg;
      }
      return JSON.parse(raw) as RpcMessage;
    } finally {
      clearTimeout(timer);
    }
  }

  private async notify(method: string, params: unknown): Promise<void> {
    if (!this.endpoint) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CONNECT_TIMEOUT_MS);
    try {
      await fetch(this.endpoint.toString(), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: "2.0", method, params }),
        signal: ctrl.signal,
      });
    } catch {
      /* notifications are best-effort */
    } finally {
      clearTimeout(timer);
    }
  }
}

interface AnyMcpConnection {
  readonly name: string;
  tools: McpToolInfo[];
  protocolVersion: string | null;
  protocolKnown: boolean;
  connect(): Promise<void>;
  protocolNote(): string;
  callTool(tool: string, args: Record<string, unknown>): Promise<{ content: string; isError: boolean }>;
  close(): void;
}

/**
 * Connect every declared MCP server, skipping (and reporting) any that fail.
 * Returns a registry the loop routes calls through. `report` is called once per
 * server with the outcome, so a missing server is visible, never silent.
 */
export async function connectMcp(
  defs: Record<string, McpServerDef> | undefined,
  report: (line: string) => void = () => {},
  // Recorded as well as reported. A server that fails to connect costs the
  // session every tool it would have offered, and until 2026-09-05 that fact
  // reached the terminal and nothing else -- so a scripted run came back with a
  // smaller tool set than the surface declares and the trail said nothing.
  audit?: DegradationSink,
  /**
   * Where the FAILURE is announced, when that must not be silenceable. A server
   * that does not connect costs the session every tool it declares, and on the
   * scripted path `report` is gated on --json. Defaults to `report`.
   */
  warn?: (line: string) => void,
  /**
   * The servers' working directory. Default: this process's. Under a
   * contained role the caller passes one outside the project (trust.ts
   * mcpSpawnDir): `npx` resolves `node_modules/.bin` and `python -m` puts the
   * cwd on sys.path, so a server started in the root ran code the container
   * wrote, on the host (sixth review).
   */
  opts: { cwd?: string; projectRoot?: string; sandboxProbe?: OsSandboxProbe } = {}
): Promise<McpRegistry> {
  const entries = Object.entries(defs ?? {});
  let sandboxProbe = opts.sandboxProbe;
  if (
    !sandboxProbe &&
    entries.some(([, def]) => {
      const tr = (def.transport ?? "stdio").toLowerCase();
      return tr !== "http" && tr !== "streamable-http" && resolveMcpSandbox(def)?.exec === "os";
    })
  ) {
    sandboxProbe = await loadOsSandboxProbe();
  }

  const conns: AnyMcpConnection[] = [];
  const byTool = new Map<string, AnyMcpConnection>();

  for (const [name, def] of entries) {
    const tr = (def.transport ?? "stdio").toLowerCase();
    const conn: AnyMcpConnection =
      tr === "http" || tr === "streamable-http"
        ? new HttpMcpConnection(name, def)
        : new McpConnection(name, def, opts.cwd, opts.projectRoot, sandboxProbe);
    try {
      await conn.connect();
      conns.push(conn);
      for (const t of conn.tools) byTool.set(t.name, conn);
      report(
        `  mcp: ${name} connected — ${conn.protocolNote()} — ${conn.tools.length} tool(s): ` +
          `${conn.tools.map((t) => t.tool).join(", ") || "(none)"}`
      );
    } catch (err) {
      conn.close();
      const why = err instanceof Error ? err.message : String(err);
      (warn ?? report)(`  mcp: ${name} unavailable — ${why}`);
      recordDegradation(audit, {
        id: "mcp_server_unreachable",
        declared:
          tr === "http" || tr === "streamable-http"
            ? `[mcp_servers.${name}] ${tr} ${def.url ?? ""}`.trim()
            : `[mcp_servers.${name}] ${def.command} ${(def.args ?? []).join(" ")}`.trim(),
        actual: `did not connect (${why}); its tools are absent from this session`,
        detail: { server: name },
      });
    }
  }

  return {
    tools: () => conns.flatMap((c) => c.tools),
    protocols: () =>
      conns.map((c) => ({ server: c.name, version: c.protocolVersion, known: c.protocolKnown })),
    async call(name, args) {
      const conn = byTool.get(name);
      if (!conn) return { content: `MCP tool "${name}" is not connected.`, isError: true };
      const bare = conn.tools.find((t) => t.name === name)?.tool ?? name;
      try {
        return await conn.callTool(bare, args);
      } catch (err) {
        return { content: `MCP call failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    },
    close() {
      for (const c of conns) c.close();
    },
  };
}

// cmd.exe metacharacters, escaped with ^ (the cross-spawn rule set).
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

function cmdArg(arg: string, doubleEscape: boolean): string {
  let a = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  a = `"${a}"`.replace(CMD_META, "^$1");
  return doubleEscape ? a.replace(CMD_META, "^$1") : a;
}

/**
 * How to start an MCP server on Windows.
 *
 * `npx`, `pnpm`, `uvx` and every npm-installed CLI are `.cmd` shims there, and
 * spawn without a shell cannot run a `.cmd` -- ENOENT, for the scaffold's own
 * example (`command = "npx"`). Resolve the command through PATH and PATHEXT;
 * a real .exe runs directly, and a .cmd/.bat runs under `cmd.exe /d /s /c`
 * with every argument quoted and ^-escaped, so an argument containing `&` or
 * `|` stays one argument instead of becoming a second command.
 */
export function windowsSpawnPlan(
  command: string,
  args: string[],
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean
): { file: string; args: string[]; verbatim: boolean } {
  const w = win32Path;
  const exts = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const hasExt = /\.[A-Za-z0-9]+$/.test(command);
  const candidates = (dir: string) =>
    hasExt ? [w.join(dir, command)] : exts.map((e) => w.join(dir, command + e.toLowerCase()));
  let resolved: string | undefined;
  if (/[\\/]/.test(command)) {
    resolved = hasExt ? command : exts.map((e) => command + e.toLowerCase()).find(exists);
  } else {
    for (const dir of (env.PATH ?? env.Path ?? "").split(";").filter(Boolean)) {
      resolved = candidates(dir).find(exists);
      if (resolved) break;
    }
  }
  if (!resolved || !/\.(cmd|bat)$/i.test(resolved)) {
    return { file: resolved ?? command, args, verbatim: false };
  }
  const shim = /node_modules[\\/]\.bin[\\/]/i.test(resolved);
  const line = [resolved.replace(CMD_META, "^$1"), ...args.map((a) => cmdArg(a, shim))].join(" ");
  return { file: env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}
