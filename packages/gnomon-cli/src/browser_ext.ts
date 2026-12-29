/**
 * gnomon-cli: `gnomon browser` — unified zero-dependency Native Messaging host,
 * loopback rendezvous broker, and stdio MCP server bridging the Gnomon
 * Chrome/Firefox MV3 WebExtension to the active `.gnomon/` project surface.
 *
 * Security model:
 *   - Zero policy lives in the extension. Every command flows through an
 *     attached project session whose `.gnomon/` surface is the sole authority.
 *   - Browser webpages cannot call the loopback broker (`Origin` and
 *     `Sec-Fetch-Site` headers are refused with 403; Bearer tokens are checked
 *     with `timingSafeEqual` and are never sent to the browser extension).
 *   - Native Messaging frames are capped at 1 MiB (32-bit LE length prefix).
 */

import { execFileSync } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";

// `node:http` is loaded lazily when a broker/relay runs, not at import: in a
// bundle every static import is hoisted to startup, and on Node 22 `node:http`
// alone pulls in tls, http2, zlib and undici (startup_budget.test.ts).
const loadHttp = (): typeof import("node:http") =>
  createRequire(import.meta.url)("node:http") as typeof import("node:http");
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { gnomonDataDir, loadConfig, recomputeManifest, resolveBrowserPolicy } from "gnomon-core";

// ---------------------------------------------------------------------------
// Constants & deterministic extension identities
// ---------------------------------------------------------------------------

export const NATIVE_HOST_NAME = "com.gnomonharness.browser";
export const DEFAULT_FIREFOX_EXT_ID = "browser-bridge@gnomonharness.com";
/** 2048-bit RSA SPKI public key (public half only) pinning the unpacked Chrome extension ID. */
export const CHROME_MANIFEST_PUBLIC_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvy26yFAWTfSRn/eS2f846ib6yxmeshonMvh1UHvru7ybyZGdEz0Vss7uiA6mie6s1hXhNU5+HdtMAnNzerFJDGFly6Yv2jcM2qpPxt6cAcOpgSCib3QuLQmCgb1kcRDdMx4DZXnZi0evhXKhO0HQkKVMvBk0NBd6D9FeIv6kLJTI/OHoXCwiXwRie8gjcTmDmiZaknQ9fFSPzLClSYgTYbs49EFC8Th/tV4gq6bf4FBMiTnEdonZiAqq7/T78ZkyKuizNoruSHeccyG2Zd1f+mwGTLvqWFxdPFGRoMoTZ9IPgy/9nic+stajQ+yNOe+3CK7XJcNc4Z1JDxlJTInVDwIDAQAB";
export const DEFAULT_CHROME_EXT_ID = "pcpnfahgbfgjpjbccdobkmhhkdmppefd";

/** Chrome Native Messaging host-to-extension frame cap (1 MiB). */
export const MAX_NATIVE_FRAME_BYTES = 1024 * 1024;
const DEFAULT_POLL_WAIT_MS = 5000;
const MAX_POLL_WAIT_MS = 20_000;
const DEFAULT_CMD_TIMEOUT_MS = 30_000;

/**
 * Derive Chromium's 32-character `[a-p]` extension ID from a base64 SPKI DER
 * public key (first 16 bytes of SHA-256, nibbles mapped `0..15 -> a..p`).
 */
export function computeChromeExtensionIdFromPublicKey(spkiBase64: string): string {
  const der = Buffer.from(spkiBase64.replace(/\s+/g, ""), "base64");
  const digest = createHash("sha256").update(der).digest().subarray(0, 16);
  let id = "";
  for (const byte of digest) {
    id += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}

// ---------------------------------------------------------------------------
// Native Messaging binary framing (uint32 LE length + UTF-8 JSON)
// ---------------------------------------------------------------------------

export function encodeNativeMessage(msg: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(msg), "utf-8");
  if (body.byteLength === 0 || body.byteLength > MAX_NATIVE_FRAME_BYTES) {
    throw new Error(`native message size ${body.byteLength} out of bounds (1..${MAX_NATIVE_FRAME_BYTES})`);
  }
  const frame = Buffer.allocUnsafe(4 + body.byteLength);
  frame.writeUInt32LE(body.byteLength, 0);
  body.copy(frame, 4);
  return frame;
}

export class NativeMessageDecoder {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Buffer | Uint8Array): unknown[] {
    if (chunk.byteLength === 0) return [];
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buf = this.buf.byteLength === 0 ? incoming : Buffer.concat([this.buf, incoming]);
    const messages: unknown[] = [];

    while (this.buf.byteLength >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len === 0 || len > MAX_NATIVE_FRAME_BYTES) {
        this.buf = Buffer.alloc(0);
        throw new Error(`native message frame length ${len} out of bounds (1..${MAX_NATIVE_FRAME_BYTES})`);
      }
      if (this.buf.byteLength < 4 + len) break;
      const slice = this.buf.subarray(4, 4 + len).toString("utf-8");
      this.buf = this.buf.subarray(4 + len);
      messages.push(JSON.parse(slice));
    }
    return messages;
  }
}

// ---------------------------------------------------------------------------
// Native host manifests & cross-platform installer
// ---------------------------------------------------------------------------

export interface NativeHostPathSet {
  chromeManifests: string[];
  firefoxManifests: string[];
  wrapperPath: string;
  registryKeys: Array<{ key: string; target: string }>;
}

export function nativeHostPaths(
  platform: NodeJS.Platform = process.platform,
  homeDir: string = homedir(),
  dataDir: string = gnomonDataDir()
): NativeHostPathSet {
  const file = `${NATIVE_HOST_NAME}.json`;
  const hostDir = join(dataDir, "native-host");
  if (platform === "win32") {
    const chromeManifest = join(hostDir, `${NATIVE_HOST_NAME}.chrome.json`);
    const firefoxManifest = join(hostDir, `${NATIVE_HOST_NAME}.firefox.json`);
    return {
      chromeManifests: [chromeManifest],
      firefoxManifests: [firefoxManifest],
      wrapperPath: join(hostDir, "gnomon-browser-host.cmd"),
      registryKeys: [
        { key: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, target: chromeManifest },
        { key: `HKCU\\Software\\Chromium\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, target: chromeManifest },
        { key: `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, target: chromeManifest },
        { key: `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, target: chromeManifest },
        { key: `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, target: firefoxManifest },
      ],
    };
  }
  if (platform === "darwin") {
    const base = join(homeDir, "Library", "Application Support");
    return {
      chromeManifests: [
        join(base, "Google", "Chrome", "NativeMessagingHosts", file),
        join(base, "Chromium", "NativeMessagingHosts", file),
        join(base, "BraveSoftware", "Brave-Browser", "NativeMessagingHosts", file),
        join(base, "Microsoft Edge", "NativeMessagingHosts", file),
      ],
      firefoxManifests: [join(base, "Mozilla", "NativeMessagingHosts", file)],
      wrapperPath: join(hostDir, "gnomon-browser-host.sh"),
      registryKeys: [],
    };
  }
  return {
    chromeManifests: [
      join(homeDir, ".config", "google-chrome", "NativeMessagingHosts", file),
      join(homeDir, ".config", "chromium", "NativeMessagingHosts", file),
      join(homeDir, ".config", "BraveSoftware", "Brave-Browser", "NativeMessagingHosts", file),
      join(homeDir, ".config", "microsoft-edge", "NativeMessagingHosts", file),
    ],
    firefoxManifests: [join(homeDir, ".mozilla", "native-messaging-hosts", file)],
    wrapperPath: join(hostDir, "gnomon-browser-host.sh"),
    registryKeys: [],
  };
}

export interface InstallHostOptions {
  platform?: NodeJS.Platform;
  homeDir?: string;
  dataDir?: string;
  nodePath?: string;
  cliScriptPath?: string;
  chromeIds?: string[];
  firefoxId?: string;
  skipRegistry?: boolean;
  regRunner?: (args: string[]) => void;
}

export interface InstallHostResult {
  hostName: string;
  wrapperPath: string;
  written: string[];
  registryKeys: string[];
  chromeIds: string[];
  firefoxId: string;
}

const defaultCliScript = (): string => {
  const here = dirname(fileURLToPath(import.meta.url));
  const distIndex = join(here, "index.js");
  if (existsSync(distIndex)) return distIndex;
  return join(here, "index.ts");
};

const defaultRegRunner = (args: string[]): void => {
  execFileSync("reg", args, { stdio: "ignore" });
};

function writeWrapper(wrapperPath: string, platform: NodeJS.Platform, nodePath: string, cliScriptPath: string): void {
  mkdirSync(dirname(wrapperPath), { recursive: true });
  if (platform === "win32") {
    const body = `@echo off\r\n"${nodePath}" "${cliScriptPath}" browser native-host %*\r\n`;
    writeFileSync(wrapperPath, body, "utf-8");
  } else {
    const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
    const body = `#!/usr/bin/env sh\nexec ${q(nodePath)} ${q(cliScriptPath)} browser native-host "$@"\n`;
    writeFileSync(wrapperPath, body, "utf-8");
    chmodSync(wrapperPath, 0o755);
  }
}

export function installBrowserHost(opts: InstallHostOptions = {}): InstallHostResult {
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const dataDir = opts.dataDir ?? gnomonDataDir();
  const nodePath = opts.nodePath ?? process.execPath;
  const cliScriptPath = opts.cliScriptPath ?? defaultCliScript();
  const chromeIds = (opts.chromeIds && opts.chromeIds.length > 0 ? opts.chromeIds : [DEFAULT_CHROME_EXT_ID]).map((id) =>
    id.trim()
  );
  const firefoxId = (opts.firefoxId ?? DEFAULT_FIREFOX_EXT_ID).trim();

  const paths = nativeHostPaths(platform, homeDir, dataDir);
  writeWrapper(paths.wrapperPath, platform, nodePath, cliScriptPath);

  const chromeManifest = JSON.stringify(
    {
      name: NATIVE_HOST_NAME,
      description: "Gnomon governed browser bridge",
      path: paths.wrapperPath,
      type: "stdio",
      allowed_origins: chromeIds.map((id) => `chrome-extension://${id}/`),
    },
    null,
    2
  ) + "\n";

  const firefoxManifest = JSON.stringify(
    {
      name: NATIVE_HOST_NAME,
      description: "Gnomon governed browser bridge",
      path: paths.wrapperPath,
      type: "stdio",
      allowed_extensions: [firefoxId],
    },
    null,
    2
  ) + "\n";

  const written: string[] = [paths.wrapperPath];
  for (const p of paths.chromeManifests) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, chromeManifest, "utf-8");
    written.push(p);
  }
  for (const p of paths.firefoxManifests) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, firefoxManifest, "utf-8");
    written.push(p);
  }

  const registryKeys: string[] = [];
  if (platform === "win32" && !opts.skipRegistry && paths.registryKeys.length > 0) {
    const run = opts.regRunner ?? defaultRegRunner;
    for (const r of paths.registryKeys) {
      run(["add", r.key, "/ve", "/t", "REG_SZ", "/d", r.target, "/f"]);
      registryKeys.push(r.key);
    }
  }

  return {
    hostName: NATIVE_HOST_NAME,
    wrapperPath: paths.wrapperPath,
    written,
    registryKeys,
    chromeIds,
    firefoxId,
  };
}

export function uninstallBrowserHost(opts: Omit<InstallHostOptions, "nodePath" | "cliScriptPath" | "chromeIds" | "firefoxId"> = {}): {
  removed: string[];
  registryKeys: string[];
} {
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const dataDir = opts.dataDir ?? gnomonDataDir();
  const paths = nativeHostPaths(platform, homeDir, dataDir);

  const removed: string[] = [];
  for (const p of [paths.wrapperPath, ...paths.chromeManifests, ...paths.firefoxManifests]) {
    if (existsSync(p)) {
      rmSync(p, { force: true });
      removed.push(p);
    }
  }
  const registryKeys: string[] = [];
  if (platform === "win32" && !opts.skipRegistry && paths.registryKeys.length > 0) {
    const run = opts.regRunner ?? defaultRegRunner;
    for (const r of paths.registryKeys) {
      try {
        run(["delete", r.key, "/f"]);
        registryKeys.push(r.key);
      } catch {
        /* absent key */
      }
    }
  }
  return { removed, registryKeys };
}

export interface BrowserHostStatus {
  hostName: string;
  wrapperExists: boolean;
  wrapperPath: string;
  chromeManifests: Array<{ path: string; exists: boolean }>;
  firefoxManifests: Array<{ path: string; exists: boolean }>;
  activeSessions: Array<{ sessionId: string; projectRoot: string; surfaceHash: string; pid: number; startedAt: string }>;
}

export function browserHostStatus(opts: { platform?: NodeJS.Platform; homeDir?: string; dataDir?: string } = {}): BrowserHostStatus {
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const dataDir = opts.dataDir ?? gnomonDataDir();
  const paths = nativeHostPaths(platform, homeDir, dataDir);
  const sessions = listBridgeSessions(dataDir).map((s) => ({
    sessionId: s.sessionId,
    projectRoot: s.projectRoot,
    surfaceHash: s.surfaceHash,
    pid: s.pid,
    startedAt: s.startedAt,
  }));
  return {
    hostName: NATIVE_HOST_NAME,
    wrapperExists: existsSync(paths.wrapperPath),
    wrapperPath: paths.wrapperPath,
    chromeManifests: paths.chromeManifests.map((p) => ({ path: p, exists: existsSync(p) })),
    firefoxManifests: paths.firefoxManifests.map((p) => ({ path: p, exists: existsSync(p) })),
    activeSessions: sessions,
  };
}

const SHARED_EXT_FILES = [
  "background.js",
  "content.js",
  "ext-api.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "icon.svg",
] as const;

export function findBrowserExtensionSource(explicit?: string): string | null {
  if (explicit && existsSync(join(explicit, "manifest.chrome.json"))) return resolve(explicit);
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = join(cur, "packages", "gnomon-browser-ext");
    if (existsSync(join(candidate, "manifest.chrome.json"))) return candidate;
    const sibling = join(cur, "gnomon-browser-ext");
    if (existsSync(join(sibling, "manifest.chrome.json"))) return sibling;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export function unpackBrowserExtension(targetDir: string, extSrcDir?: string): { chromeDir: string; firefoxDir: string } {
  const src = findBrowserExtensionSource(extSrcDir);
  if (!src) {
    throw new Error("Could not locate packages/gnomon-browser-ext source directory.");
  }
  const chromeDir = resolve(targetDir, "chrome");
  const firefoxDir = resolve(targetDir, "firefox");
  mkdirSync(chromeDir, { recursive: true });
  mkdirSync(firefoxDir, { recursive: true });

  cpSync(join(src, "manifest.chrome.json"), join(chromeDir, "manifest.json"));
  cpSync(join(src, "manifest.firefox.json"), join(firefoxDir, "manifest.json"));
  for (const file of SHARED_EXT_FILES) {
    cpSync(join(src, file), join(chromeDir, file));
    cpSync(join(src, file), join(firefoxDir, file));
  }
  return { chromeDir, firefoxDir };
}

// ---------------------------------------------------------------------------
// Loopback rendezvous broker & MCP tool definitions
// ---------------------------------------------------------------------------

export interface BridgeSessionRecord {
  sessionId: string;
  pid: number;
  port: number;
  token: string;
  projectRoot: string;
  surfaceHash: string;
  startedAt: string;
}

export function bridgeDir(dataDir: string = gnomonDataDir()): string {
  return join(dataDir, "browser-bridge");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

export function listBridgeSessions(dataDir: string = gnomonDataDir()): BridgeSessionRecord[] {
  const dir = bridgeDir(dataDir);
  if (!existsSync(dir)) return [];
  const out: BridgeSessionRecord[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    const file = join(dir, entry);
    try {
      const rec = JSON.parse(readFileSync(file, "utf-8")) as BridgeSessionRecord;
      if (!rec?.sessionId || !rec?.token || typeof rec.port !== "number" || !isPidAlive(rec.pid)) {
        rmSync(file, { force: true });
        continue;
      }
      out.push(rec);
    } catch {
      try {
        rmSync(file, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

export const BROWSER_EXT_MCP_TOOLS = [
  {
    name: "browser_snapshot",
    description: "Capture a compact accessibility/DOM snapshot with @eN element refs and WebMCP tools from the shared Tab Group.",
    inputSchema: { type: "object", properties: { tabId: { type: "number" } } },
  },
  {
    name: "browser_screenshot",
    description: "Capture a PNG screenshot of the active tab inside the shared Tab Group.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "browser_navigate",
    description: "Navigate the active shared tab (or open a tab inside the shared Tab Group) to an allowed URL.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: { url: { type: "string" }, newTab: { type: "boolean" } },
    },
  },
  {
    name: "browser_click",
    description: "Click an element by @eN ref or CSS selector inside the shared Tab Group.",
    inputSchema: {
      type: "object",
      properties: { ref: { type: "string" }, selector: { type: "string" }, expectedObservationHash: { type: "string" } },
    },
  },
  {
    name: "browser_type",
    description: "Type text into a non-password input by @eN ref or CSS selector.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        ref: { type: "string" },
        selector: { type: "string" },
        text: { type: "string" },
        submit: { type: "boolean" },
        expectedObservationHash: { type: "string" },
      },
    },
  },
  {
    name: "browser_select",
    description: "Select an option value on a <select> element by @eN ref or CSS selector.",
    inputSchema: {
      type: "object",
      required: ["value"],
      properties: {
        ref: { type: "string" },
        selector: { type: "string" },
        value: { type: "string" },
        expectedObservationHash: { type: "string" },
      },
    },
  },
  {
    name: "browser_scroll",
    description: "Scroll the active shared tab vertically by deltaY pixels.",
    inputSchema: {
      type: "object",
      properties: { deltaY: { type: "number" }, expectedObservationHash: { type: "string" } },
    },
  },
  {
    name: "browser_console",
    description: "Read ring-buffered console messages captured from the active shared tab.",
    inputSchema: { type: "object", properties: { clear: { type: "boolean" } } },
  },
  {
    name: "browser_network",
    description: "Read ring-buffered fetch/XHR network entries captured from the active shared tab.",
    inputSchema: { type: "object", properties: { clear: { type: "boolean" } } },
  },
  {
    name: "browser_evaluate",
    description: "Invoke a declared WebMCP tool on the page (never arbitrary eval).",
    inputSchema: {
      type: "object",
      required: ["tool"],
      properties: {
        tool: { type: "string" },
        arguments: { type: "object" },
        expectedObservationHash: { type: "string" },
      },
    },
  },
] as const;

export interface McpJsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

interface PendingCommand {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  resolve: (r: { content: string; images?: Array<{ mimeType: string; data: string }>; isError: boolean }) => void;
  timer: NodeJS.Timeout;
}

export interface BrowserBrokerHandle {
  sessionId: string;
  port: number;
  token: string;
  projectRoot: string;
  surfaceHash: string;
  sessionFile: string;
  handleMcpJsonRpc(req: McpJsonRpcRequest): Promise<McpJsonRpcResponse | null>;
  close(): Promise<void>;
}

function readJsonBody(req: IncomingMessage, maxBytes = MAX_NATIVE_FRAME_BYTES): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (c: Buffer) => {
      total += c.byteLength;
      if (total > maxBytes) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf-8").trim();
        resolveBody(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function bearerMatches(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const actual = Buffer.from(authHeader.slice(7).trim(), "utf-8");
  const expected = Buffer.from(expectedToken, "utf-8");
  if (actual.byteLength !== expected.byteLength) return false;
  return timingSafeEqual(actual, expected);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(payload);
}

export async function startBrowserMcpBroker(opts: {
  projectRoot: string;
  dataDir?: string;
  commandTimeoutMs?: number;
}): Promise<BrowserBrokerHandle> {
  const projectRoot = resolve(opts.projectRoot);
  const dataDir = opts.dataDir ?? gnomonDataDir();
  const cmdTimeoutMs = opts.commandTimeoutMs ?? DEFAULT_CMD_TIMEOUT_MS;
  const cfg = loadConfig(projectRoot);
  const surfaceHash = recomputeManifest(cfg.gnomonDir).surface_hash;
  const browserPolicy = resolveBrowserPolicy(cfg);
  const policySummary = {
    enabled: browserPolicy?.enabled ?? false,
    mode: browserPolicy?.mode ?? "ephemeral",
    allowOrigins: browserPolicy?.allowOrigins ?? [],
    approval: browserPolicy?.approval ?? "always",
  };

  const sessionId = randomBytes(12).toString("hex");
  const token = randomBytes(32).toString("hex");
  const startedAt = new Date().toISOString();

  let attached = false;
  let browserName: string | null = null;
  let sharedGroupId: string | number | null = null;
  let tabCount = 0;

  const queue: PendingCommand[] = [];
  const inFlight = new Map<string, PendingCommand>();
  const waiters: Array<{ res: ServerResponse; timer: NodeJS.Timeout }> = [];
  let closed = false;

  const failPending = (reason: string) => {
    while (queue.length > 0) {
      const cmd = queue.shift()!;
      clearTimeout(cmd.timer);
      cmd.resolve({ content: reason, isError: true });
    }
    for (const [id, cmd] of inFlight) {
      clearTimeout(cmd.timer);
      inFlight.delete(id);
      cmd.resolve({ content: reason, isError: true });
    }
  };

  const wakeWaiter = () => {
    while (waiters.length > 0 && queue.length > 0) {
      const waiter = waiters.shift()!;
      clearTimeout(waiter.timer);
      const cmd = queue.shift()!;
      inFlight.set(cmd.callId, cmd);
      sendJson(waiter.res, 200, { idle: false, callId: cmd.callId, tool: cmd.tool, args: cmd.args });
    }
  };

  const server = loadHttp().createServer(async (req, res) => {
    // Reject any browser webpage / DNS-rebinding origin immediately.
    if (req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined) {
      sendJson(res, 403, { error: "browser origins forbidden on local bridge broker" });
      return;
    }
    if (!bearerMatches(req.headers.authorization, token)) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    try {
      if (req.method === "GET" && url.pathname === "/status") {
        sendJson(res, 200, {
          sessionId,
          projectRoot,
          surfaceHash,
          policy: policySummary,
          attached,
          browser: browserName,
          sharedGroupId,
          tabCount,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/attach") {
        const body = await readJsonBody(req);
        attached = true;
        browserName = typeof body.browser === "string" ? body.browser : "unknown";
        sharedGroupId =
          typeof body.sharedGroupId === "string" || typeof body.sharedGroupId === "number" ? body.sharedGroupId : null;
        tabCount = Array.isArray(body.tabs) ? body.tabs.length : 0;
        sendJson(res, 200, {
          sessionId,
          projectRoot,
          surfaceHash,
          policy: policySummary,
          attached: true,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/detach") {
        attached = false;
        browserName = null;
        sharedGroupId = null;
        tabCount = 0;
        failPending("detached by user");
        sendJson(res, 200, { detached: true });
        return;
      }

      if (req.method === "GET" && url.pathname === "/poll") {
        if (queue.length > 0) {
          const cmd = queue.shift()!;
          inFlight.set(cmd.callId, cmd);
          sendJson(res, 200, { idle: false, callId: cmd.callId, tool: cmd.tool, args: cmd.args });
          return;
        }
        const rawWait = Number(url.searchParams.get("waitMs") ?? DEFAULT_POLL_WAIT_MS);
        const waitMs = Number.isFinite(rawWait) ? Math.max(0, Math.min(rawWait, MAX_POLL_WAIT_MS)) : DEFAULT_POLL_WAIT_MS;
        if (waitMs === 0 || closed) {
          sendJson(res, 200, { idle: true });
          return;
        }
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.res === res);
          if (idx >= 0) waiters.splice(idx, 1);
          if (!res.writableEnded) sendJson(res, 200, { idle: true });
        }, waitMs);
        waiters.push({ res, timer });
        res.on("close", () => {
          const idx = waiters.findIndex((w) => w.res === res);
          if (idx >= 0) {
            clearTimeout(waiters[idx]!.timer);
            waiters.splice(idx, 1);
          }
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/result") {
        const body = await readJsonBody(req);
        const callId = String(body.callId ?? "");
        const cmd = inFlight.get(callId);
        if (!cmd) {
          sendJson(res, 404, { error: "unknown callId" });
          return;
        }
        inFlight.delete(callId);
        clearTimeout(cmd.timer);
        const images = Array.isArray(body.images)
          ? body.images.filter(
              (i): i is { mimeType: string; data: string } =>
                Boolean(i) &&
                typeof i === "object" &&
                typeof (i as { mimeType?: unknown }).mimeType === "string" &&
                typeof (i as { data?: unknown }).data === "string"
            )
          : undefined;
        cmd.resolve({
          content: typeof body.content === "string" ? body.content : JSON.stringify(body.content ?? ""),
          ...(images && images.length > 0 ? { images } : {}),
          isError: Boolean(body.isError),
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      sendJson(res, 404, { error: "not found" });
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
  });

  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;

  const dir = bridgeDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sessionFile = join(dir, `${sessionId}.json`);
  const record: BridgeSessionRecord = { sessionId, pid: process.pid, port, token, projectRoot, surfaceHash, startedAt };
  writeFileSync(sessionFile, JSON.stringify(record, null, 2), { encoding: "utf-8", mode: 0o600 });

  const dispatchCommand = (tool: string, args: Record<string, unknown>) =>
    new Promise<{ content: string; images?: Array<{ mimeType: string; data: string }>; isError: boolean }>((resolveCmd) => {
      const callId = randomBytes(8).toString("hex");
      const timer = setTimeout(() => {
        const qi = queue.findIndex((c) => c.callId === callId);
        if (qi >= 0) queue.splice(qi, 1);
        inFlight.delete(callId);
        resolveCmd({ content: `browser tool "${tool}" timed out after ${cmdTimeoutMs}ms`, isError: true });
      }, cmdTimeoutMs);
      queue.push({ callId, tool, args, resolve: resolveCmd, timer });
      wakeWaiter();
    });

  const handleMcpJsonRpc = async (req: McpJsonRpcRequest): Promise<McpJsonRpcResponse | null> => {
    const id = req.id ?? null;
    if (req.method === "notifications/initialized") return null;
    if (req.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "gnomon-browser", version: "1.0.0" },
        },
      };
    }
    if (req.method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: BROWSER_EXT_MCP_TOOLS } };
    }
    if (req.method === "tools/call") {
      const params = req.params ?? {};
      const tool = String(params.name ?? "");
      if (!BROWSER_EXT_MCP_TOOLS.some((t) => t.name === tool)) {
        return { jsonrpc: "2.0", id, error: { code: -32601, message: `unknown tool "${tool}"` } };
      }
      if (!attached) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text:
                  `No browser Tab Group is attached to ${projectRoot} (surface ${surfaceHash.slice(0, 12)}). ` +
                  `Open the Gnomon Browser Extension in Chrome or Firefox and click "Share Tab Group".`,
              },
            ],
            isError: true,
          },
        };
      }
      const args = (params.arguments && typeof params.arguments === "object"
        ? params.arguments
        : {}) as Record<string, unknown>;
      const r = await dispatchCommand(tool, args);
      const content: Array<Record<string, unknown>> = [{ type: "text", text: r.content }];
      for (const img of r.images ?? []) {
        content.push({ type: "image", mimeType: img.mimeType, data: img.data });
      }
      return {
        jsonrpc: "2.0",
        id,
        result: { content, ...(r.isError ? { isError: true } : {}) },
      };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${req.method}` } };
  };

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    failPending("browser bridge closed");
    for (const w of waiters.splice(0)) {
      clearTimeout(w.timer);
      if (!w.res.writableEnded) sendJson(w.res, 200, { idle: true });
    }
    try {
      unlinkSync(sessionFile);
    } catch {
      /* already removed */
    }
    await new Promise<void>((ok) => server.close(() => ok()));
  };

  return { sessionId, port, token, projectRoot, surfaceHash, sessionFile, handleMcpJsonRpc, close };
}

// ---------------------------------------------------------------------------
// Native Messaging host relay (never exposes broker token or port to browser)
// ---------------------------------------------------------------------------

function brokerRequest(
  session: BridgeSessionRecord,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  timeoutMs = 10_000
): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolveReq, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = loadHttp().request(
      {
        hostname: "127.0.0.1",
        port: session.port,
        path,
        method,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${session.token}`,
          ...(payload !== undefined
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          try {
            const raw = Buffer.concat(chunks).toString("utf-8").trim();
            resolveReq({ status: res.statusCode ?? 0, data: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("broker request timed out"));
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

export async function runNativeHostSession(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  opts: { dataDir?: string; pollWaitMs?: number } = {}
): Promise<void> {
  const dataDir = opts.dataDir ?? gnomonDataDir();
  const pollWaitMs = opts.pollWaitMs ?? 2000;
  const decoder = new NativeMessageDecoder();
  const activePolls = new Map<string, { stop: boolean; session: BridgeSessionRecord }>();
  let ended = false;

  const send = (msg: unknown) => {
    if (ended) return;
    try {
      output.write(encodeNativeMessage(msg));
    } catch {
      /* output closed */
    }
  };

  const findSession = (sessionId: string): BridgeSessionRecord | undefined =>
    listBridgeSessions(dataDir).find((s) => s.sessionId === sessionId);

  const startPoll = (session: BridgeSessionRecord) => {
    const existing = activePolls.get(session.sessionId);
    if (existing) existing.stop = true;
    const state = { stop: false, session };
    activePolls.set(session.sessionId, state);
    void (async () => {
      while (!state.stop && !ended) {
        try {
          const r = await brokerRequest(
            session,
            "GET",
            `/poll?waitMs=${pollWaitMs}`,
            undefined,
            pollWaitMs + 5000
          );
          if (state.stop || ended) break;
          if (r.status === 401 || r.status === 0) {
            state.stop = true;
            send({ type: "detached", sessionId: session.sessionId });
            break;
          }
          if (r.data.idle === false && typeof r.data.callId === "string") {
            send({
              type: "command",
              sessionId: session.sessionId,
              callId: r.data.callId,
              tool: r.data.tool,
              args: r.data.args ?? {},
            });
          }
        } catch {
          if (!state.stop && !ended) {
            state.stop = true;
            send({ type: "detached", sessionId: session.sessionId });
          }
          break;
        }
      }
      if (activePolls.get(session.sessionId) === state) activePolls.delete(session.sessionId);
    })();
  };

  const handleMessage = async (msg: Record<string, unknown>) => {
    const type = String(msg.type ?? "");
    if (type === "ping") {
      send({ type: "pong" });
      return;
    }
    if (type === "list_sessions") {
      const sessions = listBridgeSessions(dataDir).map((s) => ({
        sessionId: s.sessionId,
        projectRoot: s.projectRoot,
        surfaceHash: s.surfaceHash,
      }));
      send({ type: "sessions", sessions });
      return;
    }
    if (type === "attach") {
      const sessionId = String(msg.sessionId ?? "");
      const session = findSession(sessionId);
      if (!session) {
        send({ type: "error", error: `session "${sessionId}" not found` });
        return;
      }
      const r = await brokerRequest(session, "POST", "/attach", {
        browser: msg.browser,
        sharedGroupId: msg.sharedGroupId,
        tabs: msg.tabs,
      });
      if (r.status !== 200) {
        send({ type: "error", error: `attach failed (${r.status})` });
        return;
      }
      send({
        type: "attached",
        sessionId: session.sessionId,
        projectRoot: session.projectRoot,
        surfaceHash: session.surfaceHash,
        policy: r.data.policy,
      });
      startPoll(session);
      return;
    }
    if (type === "tool_result") {
      const sessionId = String(msg.sessionId ?? "");
      const session = activePolls.get(sessionId)?.session ?? findSession(sessionId);
      if (!session) {
        send({ type: "error", error: `session "${sessionId}" not found` });
        return;
      }
      await brokerRequest(session, "POST", "/result", {
        callId: msg.callId,
        content: msg.content,
        images: msg.images,
        isError: Boolean(msg.isError),
      });
      send({ type: "ack", callId: msg.callId });
      return;
    }
    if (type === "detach") {
      const sessionId = String(msg.sessionId ?? "");
      const poll = activePolls.get(sessionId);
      const session = poll?.session ?? findSession(sessionId);
      if (poll) {
        poll.stop = true;
        activePolls.delete(sessionId);
      }
      if (session) {
        await brokerRequest(session, "POST", "/detach").catch(() => {});
      }
      send({ type: "detached", sessionId });
      return;
    }
    send({ type: "error", error: `unknown native message type "${type}"` });
  };

  let chain = Promise.resolve();
  await new Promise<void>((resolveDone) => {
    input.on("data", (chunk: Buffer) => {
      let decoded: unknown[];
      try {
        decoded = decoder.push(chunk);
      } catch (err) {
        send({ type: "error", error: (err as Error).message });
        return;
      }
      for (const m of decoded) {
        if (m && typeof m === "object") {
          chain = chain.then(() => handleMessage(m as Record<string, unknown>)).catch((err) => {
            send({ type: "error", error: (err as Error).message });
          });
        }
      }
    });
    const finish = () => {
      ended = true;
      for (const p of activePolls.values()) {
        p.stop = true;
        void brokerRequest(p.session, "POST", "/detach").catch(() => {});
      }
      activePolls.clear();
      void chain.finally(() => resolveDone());
    };
    input.on("end", finish);
    input.on("close", finish);
    input.on("error", finish);
  });
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------

export function browserHelp(): string {
  return [
    "gnomon browser [install|status|mcp|native-host|uninstall] [--chrome-id <id>] [--firefox-id <id>] [--unpack <dir>] [--no-registry] [--dir <path>] [--json]",
    "",
    "  Bridge Gnomon's thin MV3 Chrome/Firefox WebExtension to a project's",
    "  .gnomon/ surface over Native Messaging. Zero policy lives in the browser;",
    "  only user-shared Tab Groups are reachable.",
  ].join("\n");
}

function flagValue(argv: string[], key: string): string | undefined {
  const i = argv.indexOf(key);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function cmdBrowser(argv: string[], cwd = process.cwd()): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(browserHelp());
    return 0;
  }
  const rest = argv.slice(1);
  const json = rest.includes("--json");

  if (sub === "install") {
    const chromeId = flagValue(rest, "--chrome-id");
    const firefoxId = flagValue(rest, "--firefox-id");
    const unpackDir = flagValue(rest, "--unpack");
    const skipRegistry = rest.includes("--no-registry");
    const res = installBrowserHost({
      ...(chromeId ? { chromeIds: [chromeId] } : {}),
      ...(firefoxId ? { firefoxId } : {}),
      skipRegistry,
    });
    const unpacked = unpackDir ? unpackBrowserExtension(resolve(cwd, unpackDir)) : undefined;
    if (json) {
      console.log(JSON.stringify({ ...res, ...(unpacked ? { unpacked } : {}) }, null, 2));
    } else {
      console.log(`Installed Native Messaging host ${res.hostName}`);
      console.log(`  wrapper: ${res.wrapperPath}`);
      console.log(`  manifests: ${res.written.length - 1}`);
      if (unpacked) {
        console.log(`  unpacked Chrome:  ${unpacked.chromeDir}`);
        console.log(`  unpacked Firefox: ${unpacked.firefoxDir}`);
      }
    }
    return 0;
  }

  if (sub === "uninstall") {
    const skipRegistry = rest.includes("--no-registry");
    const res = uninstallBrowserHost({ skipRegistry });
    if (json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Removed ${res.removed.length} file(s) and ${res.registryKeys.length} registry key(s).`);
    }
    return 0;
  }

  if (sub === "status") {
    const st = browserHostStatus();
    if (json) {
      console.log(JSON.stringify(st, null, 2));
    } else {
      console.log(`Host: ${st.hostName}`);
      console.log(`  wrapper: ${st.wrapperExists ? "installed" : "missing"} (${st.wrapperPath})`);
      console.log(`  chrome manifests:  ${st.chromeManifests.filter((m) => m.exists).length}/${st.chromeManifests.length}`);
      console.log(`  firefox manifests: ${st.firefoxManifests.filter((m) => m.exists).length}/${st.firefoxManifests.length}`);
      console.log(`  active sessions:   ${st.activeSessions.length}`);
    }
    return 0;
  }

  if (sub === "native-host") {
    await runNativeHostSession(process.stdin, process.stdout);
    return 0;
  }

  if (sub === "mcp") {
    const dir = resolve(cwd, flagValue(rest, "--dir") ?? ".");
    let broker: BrowserBrokerHandle;
    try {
      broker = await startBrowserMcpBroker({ projectRoot: dir });
    } catch (err) {
      console.error(`gnomon browser mcp: ${(err as Error).message}`);
      return 1;
    }
    const rl = createInterface({ input: process.stdin, terminal: false });
    const cleanup = () => {
      void broker.close().finally(() => process.exit(0));
    };
    process.on("SIGINT", cleanup);
    process.on("SIGTERM", cleanup);
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let req: McpJsonRpcRequest;
      try {
        req = JSON.parse(trimmed) as McpJsonRpcRequest;
      } catch {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n");
        continue;
      }
      const resp = await broker.handleMcpJsonRpc(req);
      if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
    }
    await broker.close();
    return 0;
  }

  console.error(`gnomon browser: unknown subcommand "${sub}" (expected: install, status, mcp, native-host, uninstall)`);
  return 1;
}
