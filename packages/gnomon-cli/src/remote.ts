/**
 * gnomon-cli: `gnomon remote` — zero-dependency one-link remote control over
 * `gnomon dashboard`.
 *
 * Security model:
 *   - The dashboard HTTP server STILL binds strictly to 127.0.0.1:<port>.
 *   - Only when the operator runs `gnomon remote` does it spawn an explicitly
 *     consented encrypted tunnel (`tailscale serve`, `tailscale funnel`, or
 *     `cloudflared tunnel --url`) and whitelist that single HTTPS hostname.
 *   - Sign-in still uses a one-use 192-bit `#k=` URL fragment (never sent to
 *     any server in HTTP requests; exchanged once via POST /auth).
 *   - Zero third-party runtime dependencies, including a compact pure-TS QR
 *     code renderer (Byte-mode ECC-L, versions 2–6) for phone camera scanning.
 */

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { hostname, userInfo } from "node:os";
import { knownProjects } from "./dashboard_data.js";
import { normalizeAllowedMobileOrigin, startDashboard } from "./dashboard_server.js";
import { selfLauncher } from "./self_launcher.js";
import { cliEntryFor } from "./dashboard.js";
import { resolve } from "node:path";

export type RemoteProvider = "auto" | "tailscale" | "funnel" | "cloudflared" | "ssh";

export interface RemoteArgs {
  via: RemoteProvider;
  port: number;
  httpsPort?: number;
  dir: string;
  host?: string;
  allowMobileOrigins: string[];
  json: boolean;
  dryRun: boolean;
  noQr: boolean;
  help: boolean;
}

const VALID_VIA = new Set<RemoteProvider>(["auto", "tailscale", "funnel", "cloudflared", "ssh"]);

export function parseRemoteArgs(argv: string[], cwd = process.cwd()): RemoteArgs | { error: string } {
  const out: RemoteArgs = {
    via: "auto",
    port: 0,
    dir: cwd,
    allowMobileOrigins: [],
    json: false,
    dryRun: false,
    noQr: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") {
      out.help = true;
      continue;
    }
    if (a === "--json") {
      out.json = true;
      continue;
    }
    if (a === "--dry-run") {
      out.dryRun = true;
      continue;
    }
    if (a === "--no-qr") {
      out.noQr = true;
      continue;
    }
    if (a === "--via" && argv[i + 1]) {
      const v = argv[++i]! as RemoteProvider;
      if (!VALID_VIA.has(v)) return { error: `unknown --via "${v}" (expected: auto, tailscale, funnel, cloudflared, ssh)` };
      out.via = v;
      continue;
    }
    if (a === "--port" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 0 || n > 65535) return { error: `bad --port "${argv[i]}"` };
      out.port = n;
      continue;
    }
    if (a === "--https-port" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 65535) return { error: `bad --https-port "${argv[i]}"` };
      out.httpsPort = n;
      continue;
    }
    if (a === "--dir" && argv[i + 1]) {
      out.dir = resolve(cwd, argv[++i]!);
      continue;
    }
    if (a === "--host" && argv[i + 1]) {
      const raw = argv[++i]!.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (!raw || /\s/.test(raw)) return { error: `bad --host "${raw}"` };
      out.host = raw;
      continue;
    }
    if (a === "--allow-mobile-origin" && argv[i + 1]) {
      const norm = normalizeAllowedMobileOrigin(argv[++i]!);
      if (!norm) return { error: `bad --allow-mobile-origin "${argv[i]}" (expected exact https://<host>[:port] origin, no wildcards/paths)` };
      if (!out.allowMobileOrigins.includes(norm)) out.allowMobileOrigins.push(norm);
      continue;
    }
    return { error: `unknown argument: ${a}` };
  }
  return out;
}

export function remoteHelp(): string {
  return [
    "gnomon remote [--via auto|tailscale|funnel|cloudflared|ssh] [--port <n>]",
    "              [--https-port <n>] [--host <https-host>] [--dir <path>]",
    "              [--no-qr] [--dry-run] [--json]",
    "",
    "  Share a one-use HTTPS link + QR code to control `gnomon dashboard` from",
    "  your phone, tablet, or remote browser. The dashboard server still binds",
    "  strictly to 127.0.0.1 and whitelists only the single tunnel hostname.",
    "",
    "  Providers (--via):",
    "    auto         Tailscale (tailnet-private) -> cloudflared -> ssh hint",
    "    tailscale    `tailscale serve` (private to your tailnet, auto-picks free HTTPS port)",
    "    funnel       `tailscale funnel` (public HTTPS on 443/8443/10000 with one-use #k= gate)",
    "    cloudflared  `cloudflared tunnel --url http://127.0.0.1:<port>`",
    "    ssh          Print the exact `ssh -L` tunnel command + local link",
    "",
    "  Options:",
    "    --https-port <n>  Tailscale HTTPS listener port (auto-skips busy ports like :443)",
    "    --host <h>   Whitelist an external HTTPS reverse-proxy hostname",
    "    --allow-mobile-origin <origin>  Opt-in exact HTTPS origin for cross-origin Mobile PWA access (repeatable)",
    "    --dry-run    Inspect detected provider & command without starting",
    "    --no-qr      Skip printing the terminal QR code",
    "    --json       Emit machine-readable status JSON",
  ].join("\n");
}

export interface DetectedTunnel {
  provider: Exclude<RemoteProvider, "auto">;
  tailscaleDns?: string;
  available: { tailscale: boolean; cloudflared: boolean };
}

export function probeTailscaleDns(): string | undefined {
  try {
    const raw = execFileSync("tailscale", ["status", "--json"], {
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).toString("utf-8");
    const parsed = JSON.parse(raw) as { Self?: { DNSName?: string; Online?: boolean } };
    const dns = parsed?.Self?.DNSName?.replace(/\.$/, "");
    if (dns && parsed?.Self?.Online !== false) return dns;
  } catch {
    // tailscale not installed or daemon stopped
  }
  return undefined;
}

function hasBinary(name: string): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [name], {
      timeout: 2000,
      stdio: ["ignore", "ignore", "ignore"],
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function detectRemoteProvider(requested: RemoteProvider = "auto"): DetectedTunnel {
  const tailscaleDns = probeTailscaleDns();
  const hasTs = Boolean(tailscaleDns);
  const hasCf = hasBinary("cloudflared");
  const available = { tailscale: hasTs, cloudflared: hasCf };
  if (requested !== "auto") {
    return { provider: requested, tailscaleDns, available };
  }
  if (hasTs) return { provider: "tailscale", tailscaleDns, available };
  if (hasCf) return { provider: "cloudflared", tailscaleDns, available };
  return { provider: "ssh", tailscaleDns, available };
}

/** Extract a tunnel HTTPS origin from cloudflared / tailscale output. */
export function extractHttpsOrigin(text: string): string | null {
  const m = text.match(/https:\/\/[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d+)?/);
  if (!m) return null;
  try {
    return new URL(m[0]).origin;
  } catch {
    return null;
  }
}

export function buildSshTunnelHint(port: number): string {
  let user = "user";
  try {
    user = userInfo().username || "user";
  } catch {
    // ignore
  }
  const host = hostname() || "remote-host";
  return `ssh -L ${port}:127.0.0.1:${port} ${user}@${host}`;
}

// ── Compact pure-TypeScript QR Code encoder (Byte mode, ECC-L, versions 2–6) ──
// Zero external dependencies; produces a standards-compliant scannable matrix
// rendered with Unicode half-blocks (▀ ▄ █ ' ') for terminal display.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function rsRemainder(data: number[], ecLen: number): number[] {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j]!;
      next[j + 1] ^= gen[j] === 0 ? 0 : GF_EXP[GF_LOG[gen[j]!]! + GF_LOG[factor]!]!;
    }
    gen = next;
  }
  const rem = new Array<number>(ecLen).fill(0);
  for (const b of data) {
    const f = b ^ rem.shift()!;
    rem.push(0);
    if (f !== 0) {
      for (let i = 0; i < ecLen; i++) {
        rem[i] ^= gen[i + 1] === 0 ? 0 : GF_EXP[GF_LOG[gen[i + 1]!]! + GF_LOG[f]!]!;
      }
    }
  }
  return rem;
}

interface QrVersionSpec {
  v: number;
  size: number;
  dataBytes: number;
  ecBytes: number;
  blocks: number;
  align: number[];
}

// ECC Level L specifications for versions 2–7 (covers URLs up to 154 bytes).
const QR_SPECS: QrVersionSpec[] = [
  { v: 2, size: 25, dataBytes: 34, ecBytes: 10, blocks: 1, align: [6, 18] },
  { v: 3, size: 29, dataBytes: 55, ecBytes: 15, blocks: 1, align: [6, 22] },
  { v: 4, size: 33, dataBytes: 80, ecBytes: 20, blocks: 1, align: [6, 26] },
  { v: 5, size: 37, dataBytes: 108, ecBytes: 26, blocks: 1, align: [6, 30] },
  { v: 6, size: 41, dataBytes: 136, ecBytes: 18, blocks: 2, align: [6, 34] },
  { v: 7, size: 45, dataBytes: 156, ecBytes: 20, blocks: 2, align: [6, 22, 38] },
];

export function encodeQrMatrix(text: string): boolean[][] | null {
  const bytes = [...Buffer.from(text, "utf-8")];
  // Byte mode overhead: 4-bit mode (0100) + 8-bit length + 4-bit terminator = 2 bytes.
  const spec = QR_SPECS.find((s) => bytes.length + 2 <= s.dataBytes);
  if (!spec) return null;

  // Build bit stream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const capBits = spec.dataBytes * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]!;
    codewords.push(v);
  }
  const pads = [0xec, 0x11];
  for (let p = 0; codewords.length < spec.dataBytes; p++) codewords.push(pads[p % 2]!);

  // Split into RS blocks and interleave
  const blockDataLen = Math.floor(spec.dataBytes / spec.blocks);
  const dBlocks: number[][] = [];
  const eBlocks: number[][] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = codewords.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dBlocks.push(slice);
    eBlocks.push(rsRemainder(slice, spec.ecBytes));
  }
  const finalBytes: number[] = [];
  for (let i = 0; i < blockDataLen; i++) for (const blk of dBlocks) finalBytes.push(blk[i]!);
  for (let i = 0; i < spec.ecBytes; i++) for (const blk of eBlocks) finalBytes.push(blk[i]!);

  const n = spec.size;
  const mod: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const func: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const set = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      mod[r]![c] = dark;
      func[r]![c] = true;
    }
  };

  // Finder patterns + separators
  for (const [fr, fc] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const in7 = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = in7 && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        set(fr + dr, fc + dc, dark);
      }
    }
  }
  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if (func[ar]![ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          set(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }
  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (!func[8]![i]) set(8, i, false);
    if (!func[i]![8]) set(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    set(8, n - 1 - i, false);
    set(n - 1 - i, 8, false);
  }
  set(n - 8, 8, true);

  // Version 7 version-info bits (0x07C94)
  if (spec.v === 7) {
    const vbits = 0x07c94;
    for (let i = 0; i < 18; i++) {
      const bit = ((vbits >>> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = n - 11 + (i % 3);
      set(r, c, bit);
      set(c, r, bit);
    }
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  let bitIdx = 0;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (func[r]![c]) continue;
        const byteVal = finalBytes[bitIdx >>> 3] ?? 0;
        const rawBit = ((byteVal >>> (7 - (bitIdx & 7))) & 1) === 1;
        mod[r]![c] = ((r + c) % 2 === 0) ? !rawBit : rawBit;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  // Format info for ECC-L (01) + Mask 0 (000) => precomputed 15-bit BCH(15,5) masked value 0x77C4
  const fmt = 0x77c4;
  const fbit = (i: number) => ((fmt >>> i) & 1) === 1;
  const fCoords1: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = fCoords1[i]!;
    mod[r]![c] = fbit(14 - i);
  }
  for (let i = 0; i < 7; i++) mod[n - 1 - i]![8] = fbit(14 - i);
  for (let i = 0; i < 8; i++) mod[8]![n - 8 + i] = fbit(7 - i);

  return mod;
}

/** Render a scannable QR code in half-block Unicode (quiet zone = 2 modules). */
export function renderTerminalQr(text: string): string {
  const mat = encodeQrMatrix(text);
  if (!mat) return "";
  const n = mat.length;
  const pad = 2;
  const total = n + pad * 2;
  const darkAt = (r: number, c: number): boolean => {
    const mr = r - pad;
    const mc = c - pad;
    return mr >= 0 && mr < n && mc >= 0 && mc < n ? Boolean(mat[mr]![mc]) : false;
  };
  const lines: string[] = [];
  for (let r = 0; r < total; r += 2) {
    let line = "  ";
    for (let c = 0; c < total; c++) {
      // Invert for dark terminals so white quiet zone surrounds black modules
      const topWhite = !darkAt(r, c);
      const botWhite = r + 1 < total ? !darkAt(r + 1, c) : true;
      line += topWhite && botWhite ? "█" : topWhite ? "▀" : botWhite ? "▄" : " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

export function defaultCliEntry(): string | undefined {
  return selfLauncher(import.meta.url) ?? cliEntryFor(process.argv[1]);
}

function outputTail(buf: string, maxChars = 300): string {
  const lines = buf
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  const joined = lines.slice(-6).join(" | ");
  return joined.length > maxChars ? joined.slice(-maxChars) : joined;
}

async function startCloudflaredTunnel(port: number): Promise<{ child: ChildProcess; origin: string }> {
  return new Promise((ok, bad) => {
    const child = spawn("cloudflared", ["tunnel", "--url", `http://127.0.0.1:${port}`], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let buf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGTERM");
        const tail = outputTail(buf);
        bad(new Error(`cloudflared did not print a tunnel URL within 20 seconds${tail ? `: ${tail}` : ""}`));
      }
    }, 20_000);
    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf-8");
      const origin = extractHttpsOrigin(buf);
      if (origin && /trycloudflare\.com$/i.test(new URL(origin).hostname) && !settled) {
        settled = true;
        clearTimeout(timer);
        ok({ child, origin });
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        bad(err);
      }
    });
    child.once("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const tail = outputTail(buf);
        bad(new Error(`cloudflared exited ${code ?? "unexpectedly"} before printing a URL${tail ? `: ${tail}` : ""}`));
      }
    });
  });
}

export function probeTailscaleBusyPorts(): Set<number> {
  const busy = new Set<number>();
  try {
    const raw = execFileSync("tailscale", ["serve", "status", "--json"], {
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).toString("utf-8");
    const parsed = JSON.parse(raw) as {
      TCP?: Record<string, unknown>;
      Web?: Record<string, unknown>;
    };
    for (const k of Object.keys(parsed?.TCP ?? {})) {
      const n = Number(k);
      if (Number.isInteger(n) && n > 0) busy.add(n);
    }
    for (const k of Object.keys(parsed?.Web ?? {})) {
      const m = k.match(/:(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isInteger(n) && n > 0) busy.add(n);
      }
    }
  } catch {
    // ignore: tailscale serve status unavailable or empty
  }
  return busy;
}

const TAILSCALE_SERVE_CANDIDATE_PORTS = [443, 8443, 8444, 8445, 9443, 10443, 11443, 12443, 13443, 14443];
const TAILSCALE_FUNNEL_CANDIDATE_PORTS = [443, 8443, 10000];

export function pickTailscaleHttpsPorts(
  funnel: boolean,
  busyPorts: ReadonlySet<number>,
  requestedPort?: number
): number[] {
  if (requestedPort !== undefined) return [requestedPort];
  const base = funnel ? TAILSCALE_FUNNEL_CANDIDATE_PORTS : TAILSCALE_SERVE_CANDIDATE_PORTS;
  const free = base.filter((p) => !busyPorts.has(p));
  return free.length > 0 ? free : [...base];
}

export function classifyTailscaleOutput(output: string): "ready" | "error" | "pending" {
  // Check error patterns before URLs: Tailscale prints https://login.tailscale.com/f/serve?... when disabled.
  if (
    /(?:not enabled on your tailnet|access denied|permission denied|must be run as root|operator|listener already exists|already in use|port.*already|failed to|error:)/i.test(
      output
    )
  ) {
    return "error";
  }
  if (/(?:Available within your tailnet|Available on the internet)/i.test(output)) {
    return "ready";
  }
  return "pending";
}

function trySingleTailscalePort(
  port: number,
  dns: string,
  funnel: boolean,
  httpsPort: number
): Promise<{ child: ChildProcess; origin: string; httpsPort: number }> {
  const sub = funnel ? "funnel" : "serve";
  const child = spawn("tailscale", [sub, `--https=${httpsPort}`, `http://127.0.0.1:${port}`], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const origin = httpsPort === 443 ? `https://${dns}` : `https://${dns}:${httpsPort}`;
  return new Promise((ok, bad) => {
    let outBuf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ok({ child, origin, httpsPort });
      }
    }, 3500);
    const onData = (d: Buffer) => {
      outBuf += d.toString("utf-8");
      if (settled) return;
      const state = classifyTailscaleOutput(outBuf);
      if (state === "error") {
        settled = true;
        clearTimeout(timer);
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        bad(new Error(`tailscale ${sub} (--https=${httpsPort}): ${outBuf.trim().slice(0, 300)}`));
      } else if (state === "ready") {
        settled = true;
        clearTimeout(timer);
        ok({ child, origin, httpsPort });
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        bad(err);
      }
    });
    child.once("exit", (code) => {
      if (!settled && code !== 0) {
        settled = true;
        clearTimeout(timer);
        bad(new Error(`tailscale ${sub} (--https=${httpsPort}) exited ${code}: ${outBuf.trim().slice(0, 300) || "check tailscale permissions"}`));
      }
    });
  });
}

async function startTailscaleTunnel(
  port: number,
  dns: string,
  funnel: boolean,
  requestedHttpsPort?: number
): Promise<{ child: ChildProcess; origin: string; httpsPort: number }> {
  const busy = probeTailscaleBusyPorts();
  const candidates = pickTailscaleHttpsPorts(funnel, busy, requestedHttpsPort);
  let lastErr: Error | null = null;
  for (const httpsPort of candidates) {
    try {
      return await trySingleTailscalePort(port, dns, funnel, httpsPort);
    } catch (err) {
      lastErr = err as Error;
      const msg = lastErr.message || "";
      if (!/listener already exists|already in use|port.*already/i.test(msg)) {
        throw lastErr;
      }
    }
  }
  throw lastErr ?? new Error("no free Tailscale HTTPS listener port available (specify --https-port <n>)");
}

export async function cmdRemote(argv: string[], cwd = process.cwd()): Promise<number> {
  const parsed = parseRemoteArgs(argv, cwd);
  if ("error" in parsed) {
    console.error(`gnomon remote: ${parsed.error}`);
    console.error(remoteHelp());
    return 1;
  }
  if (parsed.help) {
    console.log(remoteHelp());
    return 0;
  }

  const detected = detectRemoteProvider(parsed.via);
  if (parsed.dryRun) {
    const info = {
      schema: "gnomon.remote/1",
      dry_run: true,
      requested_via: parsed.via,
      provider: parsed.host ? "custom-host" : detected.provider,
      host: parsed.host ?? detected.tailscaleDns ?? null,
      allow_mobile_origins: parsed.allowMobileOrigins,
      available: detected.available,
      dir: parsed.dir,
      ssh_hint: buildSshTunnelHint(parsed.port || 4173),
    };
    if (parsed.json) console.log(JSON.stringify(info, null, 2));
    else {
      console.log(`gnomon remote (dry-run): provider=${info.provider}${info.host ? ` host=${info.host}` : ""}`);
      console.log(`  available: tailscale=${detected.available.tailscale}, cloudflared=${detected.available.cloudflared}`);
      console.log(`  ssh fallback: ${info.ssh_hint}`);
    }
    return 0;
  }

  const projects = knownProjects({ cwd: parsed.dir, dir: parsed.dir });
  let srv;
  try {
    srv = await startDashboard({
      projects,
      port: parsed.port,
      cliEntry: defaultCliEntry(),
      extraHosts: parsed.host ? [parsed.host] : undefined,
      allowMobileOrigins: parsed.allowMobileOrigins.length > 0 ? parsed.allowMobileOrigins : undefined,
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EADDRINUSE" || code === "EACCES" || code === "EADDRNOTAVAIL") {
      console.error(`gnomon remote: cannot listen on 127.0.0.1:${parsed.port} (${code}). Leave --port off to pick a free port.`);
      return 4;
    }
    console.error(`gnomon remote: could not start dashboard: ${err instanceof Error ? err.message : String(err)}`);
    return 10;
  }

  let tunnelChild: ChildProcess | null = null;
  let remoteOrigin: string | null = parsed.host ? `https://${parsed.host}` : null;
  let activeProvider: string = parsed.host ? "custom-host" : detected.provider;

  try {
    if (!remoteOrigin) {
      if (detected.provider === "tailscale" || detected.provider === "funnel") {
        if (!detected.tailscaleDns) {
          throw new Error("tailscale is not logged in or online; run `tailscale up` or use `--via cloudflared` / `--via ssh`");
        }
        try {
          const t = await startTailscaleTunnel(srv.port, detected.tailscaleDns, detected.provider === "funnel", parsed.httpsPort);
          tunnelChild = t.child;
          remoteOrigin = t.origin;
        } catch (tsErr) {
          if (parsed.via !== "auto") throw tsErr;
          if (detected.available.cloudflared) {
            console.error(`gnomon remote: ${(tsErr as Error).message}; falling back to cloudflared…`);
            const t = await startCloudflaredTunnel(srv.port);
            tunnelChild = t.child;
            remoteOrigin = t.origin;
            activeProvider = "cloudflared";
          } else {
            console.error(`gnomon remote: ${(tsErr as Error).message}; falling back to ssh tunnel hint.`);
            activeProvider = "ssh";
          }
        }
      } else if (detected.provider === "cloudflared") {
        const t = await startCloudflaredTunnel(srv.port);
        tunnelChild = t.child;
        remoteOrigin = t.origin;
      }
    }
  } catch (err) {
    await srv.close();
    console.error(`gnomon remote: ${(err as Error).message}`);
    return 10;
  }

  const mintUrl = (): string => (remoteOrigin ? srv.remoteSignInUrl(remoteOrigin) : srv.signInUrl());
  const firstUrl = mintUrl();

  if (parsed.json) {
    console.log(JSON.stringify({
      schema: "gnomon.remote/1",
      provider: activeProvider,
      local_port: srv.port,
      url: firstUrl,
      ssh_hint: activeProvider === "ssh" ? buildSshTunnelHint(srv.port) : undefined,
    }));
  } else {
    console.log(`gnomon remote · provider=${activeProvider} · loopback=127.0.0.1:${srv.port}`);
    if (activeProvider === "ssh") {
      console.log(`\n  No tailscale or cloudflared found. Forward from your laptop with:`);
      console.log(`    ${buildSshTunnelHint(srv.port)}`);
      console.log(`\n  Then open this one-use sign-in link:`);
    } else {
      console.log(`\n  One-use remote control link (phone, tablet, or browser):`);
    }
    console.log(`\n    ${firstUrl}\n`);
    if (!parsed.noQr) {
      const qr = renderTerminalQr(firstUrl);
      if (qr) console.log(`${qr}\n`);
    }
    console.log("  Press Enter for a fresh one-use link. Ctrl-C stops both tunnel and dashboard.");
  }

  return new Promise<number>((done) => {
    const shutdown = async () => {
      if (tunnelChild) {
        try { tunnelChild.kill("SIGINT"); } catch { /* ignore */ }
      }
      await srv.close();
      done(0);
    };
    process.once("SIGINT", () => void shutdown());
    process.once("SIGTERM", () => void shutdown());
    if (process.stdin.isTTY && !parsed.json) {
      const rl = createInterface({ input: process.stdin });
      rl.on("line", () => {
        const nextUrl = mintUrl();
        console.log(`\n  Fresh one-use link:\n    ${nextUrl}\n`);
      });
    }
  });
}
