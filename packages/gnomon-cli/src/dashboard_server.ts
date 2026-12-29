/**
 * gnomon-cli: the `gnomon dashboard` HTTP server.
 *
 * `node:http` on 127.0.0.1 and nothing else: no framework, no dependency, no
 * remote asset. It serves a fixed set of files from `../dashboard/`, a JSON
 * API of reads over dashboard_data.ts, and the action table of
 * dashboard_actions.ts, each action one gnomon command. Design:
 * docs/design/SETUP-AND-COMMAND-CENTER.md, Part II (#105); contract:
 * CONTRACTS.md §17, fixture conformance/dashboard.json.
 *
 * Security, in the order a request meets it:
 *   1. `Host` must name this server on loopback (DNS rebinding).
 *   2. `Origin`, when sent, must be this server's own; an action's POST must
 *      send it (every browser does on a POST).
 *   3. API and /auth: `Sec-Fetch-Site`, when sent, must be same-origin or none.
 *      `localhost:3000` is same-SITE as this server, so same-site is refused too.
 *   4. API: `Authorization: Bearer <token>`. The token comes from a one-use
 *      bootstrap the terminal prints in the URL fragment, which no browser
 *      sends to any server; the page POSTs it once to /auth.
 *   5. An action that writes, downloads or may spend runs only with a one-use
 *      confirmation the server issued after stating what it will do.
 * No cookies, so nothing ambient for a cross-site request to ride on; no CORS
 * header on any response and no preflight answered, so a cross-site page can
 * neither set the Authorization header nor read a response.
 */

import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { harnessBuild, loadTrust, trustPath as defaultTrustPath, getItem as getInboxItem, listItems as listInboxItems, listJobCheckpoints, jobDir, INBOX_DIR, collectLocalNetworkSnapshot, fetchPeerNetworkSnapshots, mergeNetworkSnapshots, isAllowedPeerUrl } from "gnomon-core";
import { touchesTrials, TRIAL_JUDGE_WARNING, acceptProposal, rejectProposal, readProposal, renderDiff, proposalPaths, sha256Hex, SkillRefusal } from "gnomon-core";
import {
  contractsView,
  ensureProject,
  inboxView,
  proposalsView,
  configOf,
  governanceView,
  measurementsView,
  projectOverview,
  sessionsView,
  setupView,
  surfaceView,
  trailDetail,
  verifyProject,
  type DashboardProject,
} from "./dashboard_data.js";
import { buildProjectHealthReport } from "./audit_health.js";
import { lensView, lensRun } from "./dashboard_lens.js";
import { planHardening, scanPortfolio } from "./portfolio.js";
import { BrokerQueue, brokerFile, removeBrokerAdvert, sameSecret as sameBrokerSecret, view as brokerView, writeBrokerAdvert } from "./dashboard_broker.js";
import {
  CHAT_TIMEOUT_MS,
  ChatConfirmations,
  QUESTION_MAX_CHARS,
  buildBrief,
  chatMessages,
  chatStatus,
  charsOf,
  cleanHistory,
  cloudKeyRefusal,
  loadChatConfig,
  messagesDigest,
  planChat,
  recordEgress,
  sendChat,
  shapeAnswer,
} from "./dashboard_chat.js";
import {
  DASHBOARD_ACTIONS,
  ACTION_STATES,
  ACTION_CONFIRMS,
  TIMEOUT_MS,
  Confirmations,
  Jobs,
  actionNamed,
  argvFor,
  dirProblem,
  openDirProblem,
  catalogInfo,
  cloudPresets,
  commandText,
  declaredEndpointNames,
  detectHarnesses,
  GUARD_TARGETS,
  type GuardHarness,
  endpointFacts,
  jsonOf,
  keyStorePath,
  paramsKey,
  pullFacts,
  readParams,
  runCli,
  surfaceHashOf,
  type ActionParams,
  type DashboardAction,
  type Pending,
} from "./dashboard_actions.js";

// `node:http` is loaded when a server is made, not at import: in a bundle every
// static import is hoisted to startup, and on Node 22 `node:http` alone pulls
// in tls, http2, zlib and undici -- ~10 ms on every `gnomon --version` for a
// command most sessions never run (audit 2026-11-06, startup).
const loadHttp = (): typeof import("node:http") => createRequire(import.meta.url)("node:http") as typeof import("node:http");

export { DASHBOARD_ACTIONS, ACTION_STATES, ACTION_CONFIRMS };

/** Response schema of every /api answer. The page's own, not a published record (CONTRACTS §17). */
export const DASHBOARD_SCHEMA = "gnomon.dashboard/1";

/** The routes, as data: what the tests and CONTRACTS §17 hold the server to. */
export const DASHBOARD_ROUTES = {
  static: ["/", "/app.js", "/app.css", "/icon.svg", "/fonts/cinzel-wordmark.woff2", "/fonts/OFL.txt"],
  unauthenticated: ["POST /auth"],
  api: [
    "GET /api/meta",
    "GET /api/projects",
    "GET /api/portfolio",
    "GET /api/network",
    "GET /api/live",
    "GET /api/live/stream",
    "POST /api/live/prompt",
    "POST /api/live/approve",
    "POST /api/live/abort",
    "GET /api/setup",
    "GET /api/p/<id>/surface",
    "GET /api/p/<id>/sessions",
    "GET /api/p/<id>/trail?name=<trail>",
    "GET /api/p/<id>/governance",
    "GET /api/p/<id>/measurements",
    "GET /api/p/<id>/health",
    "GET /api/p/<id>/contracts",
    "GET /api/p/<id>/lens?trail=<trail>",
    "GET /api/p/<id>/lens/run?name=<trail>",
    "GET /api/p/<id>/inbox",
    "GET /api/p/<id>/proposals",
    "GET /api/p/<id>/chat",
    "POST /api/p/<id>/chat",
    "POST /api/actions/<name>",
    "POST /api/pick-folder",
    "POST /api/projects/open",
    "GET /api/jobs/<id>",
    "GET /api/broker/pending",
    "POST /api/broker/<id>/decide",
  ],
  /** Signed with the broker secret a hook reads from the dashboard's advert file, never with a session token. */
  broker: ["POST /api/broker/request", "GET /api/broker/request/<id>", "POST /api/broker/request/<id>/cancel"],
} as const;

const STATIC: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8" },
  // Dashboard v2 modules: each registers its screen or overlay with app.js.
  "/lens.js": { file: "lens.js", type: "text/javascript; charset=utf-8" },
  "/inbox.js": { file: "inbox.js", type: "text/javascript; charset=utf-8" },
  "/chat.js": { file: "chat.js", type: "text/javascript; charset=utf-8" },
  "/broker.js": { file: "broker.js", type: "text/javascript; charset=utf-8" },
  "/palette.js": { file: "palette.js", type: "text/javascript; charset=utf-8" },
  "/icon.svg": { file: "icon.svg", type: "image/svg+xml" },
  "/fonts/cinzel-wordmark.woff2": { file: "fonts/cinzel-wordmark.woff2", type: "font/woff2" },
  "/fonts/OFL.txt": { file: "fonts/OFL.txt", type: "text/plain; charset=utf-8" },
};

/**
 * No inline script or style anywhere: the page builds its DOM with
 * textContent and sets styles through the CSSOM, which CSP does not gate.
 */
export const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
  "connect-src 'self'; manifest-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

/** The commands the Setup screen asks this CLI's --help about. */
const SETUP_COMMANDS = ["doctor", "setup", "key", "endpoint", "trust", "check", "launch"] as const;

/** Actions a project without a `.gnomon/` may run: setup is how it gets one. */
const WITHOUT_SURFACE = new Set(["doctor.scan", "setup.plan", "setup.pull", "setup.speed_check", "setup.apply", "key.set", "init"]);

export function defaultAssetsDir(): string {
  return fileURLToPath(new URL("../dashboard/", import.meta.url));
}

export interface DashboardOptions {
  projects: DashboardProject[];
  /** 0 (the default) asks the OS for a free port. */
  port?: number;
  assetsDir?: string;
  /** The script that runs the CLI, for spawned actions: process.execPath + this. */
  cliEntry?: string;
  trustPath?: string;
  /** The gnomon source checkout, for Contracts; undefined = find it, null = none. */
  sourceRoot?: string | null;
  /** How long an unused bootstrap stays valid. */
  bootstrapTtlMs?: number;
  /** How long a confirmation stays valid. */
  confirmTtlMs?: number;
  /** How long the chat waits for a model to answer (default 150 s). */
  chatTimeoutMs?: number;
  /** Where to tell guard hooks how to reach the approval broker (default: beside the trust store); null = do not advertise. */
  brokerAdvertFile?: string | null;
  /** Optional additional HTTPS hostnames explicitly allowed by `gnomon remote`. Never widens default loopback mode. */
  extraHosts?: string[];
  /**
   * Optional exact browser origins (e.g. `https://gnomonharness.com`) allowed to
   * call `/auth` and Bearer-authenticated `/api/*` cross-origin from an installed
   * Mobile PWA. Empty by default: no CORS headers, no preflight, strict same-origin.
   */
  allowMobileOrigins?: string[];
  /** Optional loopback live terminal bridge (defaults to GNOMON_LIVE_SESSION_URL + GNOMON_LIVE_SESSION_TOKEN when set). */
  liveBridge?: { url: string; token: string } | null;
}

/**
 * Validate one explicitly configured Mobile PWA origin. Accepts exact
 * `https://<host>[:port]` or loopback `http://127.0.0.1[:port]` /
 * `http://localhost[:port]`. Rejects wildcards, paths, queries, fragments, and
 * embedded credentials.
 */
export function normalizeAllowedMobileOrigin(raw: string): string | null {
  const s = raw.trim();
  if (!s || s === "*" || s.includes("*")) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.pathname !== "/" || u.search || u.hash) return null;
  const isHttps = u.protocol === "https:";
  const isLoopbackHttp = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  if (!isHttps && !isLoopbackHttp) return null;
  return u.origin;
}

export interface DashboardServer {
  server: Server;
  port: number;
  /** A fresh one-use sign-in link on 127.0.0.1. */
  signInUrl(): string;
  /** Whitelist one explicit HTTPS tunnel hostname (used by `gnomon remote`). */
  allowRemoteHost(host: string): void;
  /** A fresh one-use sign-in link for an explicitly allowed HTTPS base URL. */
  remoteSignInUrl(httpsBaseUrl: string): string;
  close(): Promise<void>;
}

const b64 = (n: number): string => randomBytes(n).toString("base64url");

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The gnomon commands this CLI dispatches, read from its own --help. */
function listedCommands(help: string): Set<string> {
  const body = help.slice(help.indexOf("Commands:"));
  return new Set([...body.matchAll(/\n {2}([a-z][a-z-]*)[ [\n]/g)].map((m) => m[1]!));
}

const tail = (s: string, n: number): string => (s.length > n ? s.slice(-n) : s);

export async function startDashboard(opts: DashboardOptions): Promise<DashboardServer> {
  const assetsDir = opts.assetsDir ?? defaultAssetsDir();
  // Read once, at start: a request never touches the package directory.
  const assets = new Map<string, { body: Buffer; type: string }>();
  for (const [route, { file, type }] of Object.entries(STATIC)) {
    const path = join(assetsDir, file);
    if (!existsSync(path)) throw new Error(`dashboard asset missing: ${path}`);
    assets.set(route, { body: readFileSync(path), type });
  }
  const projects = opts.projects;
  const ttl = opts.bootstrapTtlMs ?? 5 * 60_000;
  const bootstraps = new Map<string, number>();
  const tokens: string[] = [];
  const confirms = new Confirmations(opts.confirmTtlMs);
  const jobs = new Jobs();
  const children = new Set<ChildProcess>();
  /** Projects with a spawned action running: one at a time each. */
  const busy = new Set<string>();
  /** Projects with a chat question in flight: one at a time each. */
  const chatBusy = new Set<string>();
  const chatConfirms = new ChatConfirmations(opts.confirmTtlMs);
  const broker = new BrokerQueue();
  let port = 0;
  let commands: Promise<Set<string>> | null = null;

  const remoteHosts = new Set<string>(
    (opts.extraHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean)
  );
  const mobileOrigins = new Set<string>(
    (opts.allowMobileOrigins ?? [])
      .map((o) => normalizeAllowedMobileOrigin(o))
      .filter((o): o is string => o !== null)
  );
  const resolvedLiveBridge: { url: string; token: string } | null = (() => {
    if (opts.liveBridge === null) return null;
    if (opts.liveBridge) return opts.liveBridge;
    const u = (process.env.GNOMON_LIVE_SESSION_URL ?? "").trim();
    const t = (process.env.GNOMON_LIVE_SESSION_TOKEN ?? "").trim();
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(u) && t.length >= 20) return { url: u, token: t };
    return null;
  })();
  const liveFetchJson = async (
    method: "GET" | "POST",
    bridgePath: string,
    payload?: unknown
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    if (!resolvedLiveBridge) return { status: 409, body: { error: "no live terminal session attached — run /remote-control inside gnomon launch" } };
    const resp = await fetch(`${resolvedLiveBridge.url}${bridgePath}`, {
      method,
      headers: {
        Authorization: `Bearer ${resolvedLiveBridge.token}`,
        ...(payload !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });
    const text = await resp.text();
    try {
      return { status: resp.status, body: JSON.parse(text) as Record<string, unknown> };
    } catch {
      return { status: resp.status, body: { error: text || "live bridge error" } };
    }
  };
  const allowedHosts = (): string[] => [
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    ...remoteHosts,
  ];
  const allowedOrigins = (): string[] => [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
    ...[...remoteHosts].map((h) => `https://${h}`),
  ];

  const isMobileOrigin = (origin: string | undefined): origin is string =>
    origin !== undefined && mobileOrigins.has(origin);

  const corsHeadersFor = (origin: string | undefined): Record<string, string> =>
    isMobileOrigin(origin)
      ? {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        }
      : {};

  const applyCors = (req: IncomingMessage, res: ServerResponse): void => {
    const extra = corsHeadersFor(req.headers.origin);
    for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  };

  const send = (res: ServerResponse, status: number, body: Buffer | string, type: string): void => {
    res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
    res.end(body);
  };
  const json = (res: ServerResponse, status: number, value: unknown): void =>
    send(res, status, JSON.stringify({ schema: DASHBOARD_SCHEMA, ...(value as object) }), "application/json; charset=utf-8");
  const fail = (res: ServerResponse, status: number, error: string, more: object = {}): void => json(res, status, { error, ...more });

  const readBody = (req: IncomingMessage, limit = 8192): Promise<unknown> =>
    new Promise((done, reject) => {
      let size = 0;
      const parts: Buffer[] = [];
      req.on("data", (d: Buffer) => {
        size += d.length;
        if (size > limit) {
          reject(new Error("body too large"));
          req.destroy();
        } else parts.push(d);
      });
      req.on("end", () => {
        try {
          done(parts.length ? JSON.parse(Buffer.concat(parts).toString("utf-8")) : {});
        } catch {
          // Never echo the body: it may hold a key.
          reject(new Error("body is not JSON"));
        }
      });
      req.on("error", reject);
    });

  const authorized = (req: IncomingMessage): boolean => {
    const h = req.headers.authorization ?? "";
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(h);
    return Boolean(m && tokens.some((t) => sameSecret(t, m[1]!)));
  };

  /** `.gnomon/` can appear while the server runs: setup writes one. */
  const refresh = (p: DashboardProject): DashboardProject => {
    p.hasSurface = existsSync(join(p.root, ".gnomon"));
    return p;
  };
  const projectById = (id: string): DashboardProject | undefined => {
    const p = projects.find((x) => x.id === id);
    return p ? refresh(p) : undefined;
  };

  const cliCommands = (): Promise<Set<string>> => {
    if (!commands) {
      commands = opts.cliEntry
        ? runCli(opts.cliEntry, ["--help"], process.cwd(), 20_000).then((r) => listedCommands(r.stdout))
        : Promise.resolve(new Set<string>());
    }
    return commands;
  };

  const trustFile = (): string => opts.trustPath ?? defaultTrustPath();

  /** Run one action's command and answer with its exit and output, as it printed them. */
  async function execute(
    res: ServerResponse,
    action: DashboardAction,
    p: DashboardProject,
    params: ActionParams,
    pending: Pending | null,
    secret?: string
  ): Promise<void> {
    const argv = argvFor(action, p, params, pending?.digest);
    const command = commandText(argv);
    if (action.name === "proposal.accept" || action.name === "proposal.reject") {
      // In-process, as `audit.verify` is: see the table's note. Recorded as the
      // command records itself (`proposal_decision`, or skill_accept/reject),
      // with `by: "dashboard"`.
      busy.add(p.id);
      try {
        const config = configOf(p);
        const d = action.name === "proposal.accept"
          ? acceptProposal(config, params.id!, { by: "dashboard" })
          : rejectProposal(config, params.id!, { by: "dashboard", reason: params.note });
        refresh(p);
        return json(res, 200, { action: action.name, command, exit: 0, timed_out: false, json: { schema: "gnomon.proposals/1", decision: d }, stderr: "" });
      } catch (err) {
        refresh(p);
        const message = err instanceof Error ? err.message : String(err);
        return json(res, 200, { action: action.name, command, exit: err instanceof SkillRefusal ? 3 : 1, timed_out: false, output: "", stderr: message });
      } finally {
        busy.delete(p.id);
      }
    }
    const entry = opts.cliEntry!;

    if (action.name === "setup.pull") {
      // A download outlives a request: answered at once with a job the page
      // polls, its progress the lines setup prints to stderr.
      const job = jobs.start(action.name, p.id, command, (progress) =>
        runCli(entry, argv, p.root, TIMEOUT_MS[action.name], { onStderr: progress, track: children })
      );
      return json(res, 202, { action: action.name, command, job });
    }

    busy.add(p.id);
    let r;
    try {
      r = await runCli(entry, argv, p.root, TIMEOUT_MS[action.name], {
        ...(secret !== undefined ? { stdin: secret } : {}),
        track: children,
      });
    } finally {
      busy.delete(p.id);
    }
    refresh(p);
    const doc = jsonOf(r.stdout);
    const out: Record<string, unknown> = {
      action: action.name,
      command,
      exit: r.exit,
      timed_out: r.timedOut,
      ...(doc ? { json: doc } : { output: tail(r.stdout, 8000) }),
      stderr: tail(r.stderr, 4000),
    };
    // The Setup screen reads doctor's report as `doctor`.
    if (action.name === "doctor.scan") Object.assign(out, { available: true, doctor: doc });
    // The page selects the project init just made.
    if (action.name === "init") out.project = p.id;
    if (action.name === "trust.grant" && pending?.surfaceHash) {
      // Read back what the command recorded: the surface that was confirmed,
      // and no other, is now trusted here.
      out.trusted = loadTrust(trustFile()).entries.some((e) => e.root === p.root && e.surface_hash === pending.surfaceHash);
    }
    return json(res, 200, out);
  }

  /** The first request of a confirmed action: run nothing, say what it will do. */
  async function prepare(res: ServerResponse, action: DashboardAction, p: DashboardProject, params: ActionParams): Promise<void> {
    const key = paramsKey(action.name, p.id, params);
    const ask = (details: Record<string, unknown>, effect: string[], bind: { surfaceHash?: string; digest?: string } = {}) => {
      const issued = confirms.issue({ action: action.name, key, ...bind });
      return json(res, 428, {
        action: action.name,
        confirm: { ...issued, command: commandText(argvFor(action, p, params, bind.digest ?? "<digest>")), effect },
        ...details,
      });
    };
    switch (action.name) {
      case "setup.pull": {
        const f = pullFacts(params.tag!);
        const size = f.download_gb !== null ? `~${f.download_gb} GB` : "a size the catalog does not know";
        return ask({ tag: params.tag, ...f }, [
          `Downloads ${params.tag} through Ollama on this machine: ${size}.`,
          f.disk_free.bytes !== null
            ? `Free disk where Ollama keeps models (${f.disk_free.path}): ${Math.floor(f.disk_free.bytes / 1e9)} GB.`
            : "Free disk where Ollama keeps models: gnomon could not tell.",
          "Nothing in .gnomon/ is written: the change is shown to you afterwards, and written only when you accept it.",
        ]);
      }
      case "key.set":
        return ask({ variable: params.variable, key_store: keyStorePath() }, [
          `Stores the key you paste as ${params.variable} in ${keyStorePath()} (mode 0600), by \`gnomon key set\` reading it on stdin.`,
          "The key is not put on a command line, in .gnomon/, in a log or anywhere in this dashboard. The surface holds only the name.",
        ]);
      case "setup.apply": {
        // The confirmation IS the diff: setup without --yes says what it
        // would write, and its digest is what the Accept will insist on.
        busy.add(p.id);
        let r;
        try {
          r = await runCli(opts.cliEntry!, argvFor(actionNamed("setup.plan")!, p, params), p.root, TIMEOUT_MS["setup.plan"], { track: children });
        } finally {
          busy.delete(p.id);
        }
        const report = jsonOf(r.stdout);
        const proposal = report?.proposal as { digest?: unknown } | null | undefined;
        if (!report || typeof proposal?.digest !== "string") {
          const why = typeof report?.why === "string" ? report.why : typeof report?.error === "string" ? report.error : "setup proposed no change";
          return fail(res, 422, why, { action: action.name, exit: r.exit, report, stderr: tail(r.stderr, 4000) });
        }
        return ask(
          { report },
          [
            "Writes the change below to .gnomon/ (the surface hash moves), this machine's facts to .gnomon-setup.json, and that file's name to .gitignore if it is not there.",
            "If .gnomon/ or this machine changed since this was planned, setup writes nothing and says so (exit 3).",
            "Trust is not granted: a surface that now grants more than the defaults is shown for trust at the next launch.",
          ],
          { digest: proposal.digest }
        );
      }
      case "portfolio.harden": {
        const proposal = planHardening(p.root, { noWrite: true });
        if (proposal.edits.filter((e) => e.action === "update" || e.action === "create").length === 0) {
          return fail(res, 422, proposal.notes[0] ?? "no hardening changes needed for this project", {
            action: action.name,
            proposal,
          });
        }
        return ask(
          { proposal },
          [
            `Applies hardening edits to .gnomon/ (${proposal.before_score}/100 -> projected ${proposal.projected_score}/100).`,
            ...proposal.edits.map((e) => `[${e.action}] ${e.file}: ${e.summary}`),
            "Validates with loadConfig + auditSurface after writing and rolls back on any fatal error.",
          ]
        );
      }
      case "trust.grant":
      case "trust.revoke": {
        const hash = surfaceHashOf(p);
        if (!hash) return fail(res, 409, "this .gnomon/ does not load, so there is no surface to trust");
        const trust = (surfaceView(p, { trustPath: opts.trustPath }) as { trust: Record<string, unknown> }).trust;
        const grants = (trust.grants as unknown[]) ?? [];
        const effect =
          action.name === "trust.grant"
            ? grants.length
              ? [
                  `Trusts ${p.root} at surface ${hash.slice(0, 12)} on this machine: the ${grants.length} grant${grants.length === 1 ? "" : "s"} below, beyond gnomon's defaults.`,
                  `Recorded in ${trustFile()} and, when [audit] is on, as a \`trust\` record. Never in the repository. A later change to .gnomon/ is a new surface and asks again.`,
                ]
              : [`This surface (${hash.slice(0, 12)}) grants nothing beyond gnomon's defaults: there is nothing to trust, and the command will say so.`]
            : [
                `Removes every surface trusted for ${p.root} from ${trustFile()}; the next launch asks again.`,
                "Recorded as a `trust` record when [audit] is on.",
              ];
        return ask({ surface_hash: hash, trust }, effect, { surfaceHash: hash });
      }
      case "endpoint.test": {
        const f = endpointFacts(p, params.endpoint!);
        return ask({ endpoint: params.endpoint, ...f }, [
          `Sends one completion of one token to ${params.endpoint} (${f.url})${f.model ? ` with model ${f.model}` : ""}.`,
          f.local ? "It runs on this machine: nothing is billed." : "It is a cloud endpoint: the token is billed, a fraction of a cent.",
        ]);
      }
      case "init": {
        if (p.hasSurface) return fail(res, 409, `${p.root} already has a .gnomon/: init refuses to overwrite it (gnomon init --force is for a terminal)`, { action: action.name });
        const git = existsSync(join(p.root, ".git"));
        return ask({ dir: p.root, git }, [
          `Creates ${join(p.root, ".gnomon")}/ (config, roles, tools, policy, rules, skills): a content-hashed surface, with audit on. Nothing existing is overwritten; init refuses where a .gnomon/ exists.`,
          `Models are the ones found on this machine's 127.0.0.1 servers, or the catalog's pick for this hardware. Nothing is downloaded.`,
          git
            ? "Adds .gitattributes and .gitignore lines in this repository (machine-local state is gitignored). Nothing is committed."
            : "This directory is not a git repository: init still scaffolds .gnomon/ here. Nothing is committed.",
        ]);
      }
      case "guard.install": {
        const h = params.harness as GuardHarness;
        const row = detectHarnesses(p.root).find((x) => x.harness === h)!;
        return ask({ ...row }, [
          `Writes the guard hook into ${join(p.root, GUARD_TARGETS[h].writes)}${row.present ? " (it exists: gnomon's entry is merged, the rest is kept)" : " (it does not exist yet: it is created)"}.`,
          "The hook names this machine's gnomon by absolute path and asks gnomon to decide every tool call that harness makes, under this project's rules.",
          row.detected ? `${h} was detected in this project.` : `${h} was not detected in this project: the file is created anyway; it does nothing until that harness runs here.`,
          "Nothing is committed. Add --local in a terminal to keep the hook out of git.",
        ]);
      }
      case "inbox.add": {
        const where = `${join(p.root, INBOX_DIR)}/<new id>.json`;
        return ask(
          { dir: INBOX_DIR, item: { title: params.title, detail: params.detail ?? "", target: params.target, evidence: params.evidence ?? [], scope: params.scope ?? [] } },
          [
            `Writes one file, ${where} (gitignored; never in .gnomon/ or the surface hash), holding exactly the text shown here.`,
            `Title "${params.title}", for ${params.target === "any" ? "any harness" : params.target}${params.detail ? `, ${params.detail.length} characters of detail` : ""}, ${params.evidence?.length ?? 0} evidence reference${params.evidence?.length === 1 ? "" : "s"}, ${params.scope?.length ?? 0} scope path${params.scope?.length === 1 ? "" : "s"}.`,
            "A harness working in this project reads it as information from you. It grants nothing, lifts no rule and approves no call; the harness's own rules still decide what it may do.",
            "Recorded as an inbox_item record (the id and target, never the text) when [audit] is on.",
          ]
        );
      }
      case "proposal.accept":
      case "proposal.reject": {
        const config = configOf(p);
        const prop = readProposal(config, params.id!);
        if (!prop) return fail(res, 404, "no such proposal");
        if (prop.status !== "pending") return fail(res, 409, `this proposal is already ${prop.status}`);
        const accept = action.name === "proposal.accept";
        const shownPaths = proposalPaths(prop).map((x) => `.gnomon/${x}`);
        const moved = prop.diff.filter((d) => {
          try {
            const file = join(p.root, ".gnomon", ...d.path.split("/"));
            return (existsSync(file) ? sha256Hex(readFileSync(file)) : null) !== d.before_sha256;
          } catch {
            return true;
          }
        });
        if (accept && moved.length) return fail(res, 409, `${moved.map((d) => `.gnomon/${d.path}`).join(", ")} changed since this was proposed (the surface moved): reject it and re-propose`);
        const hash = surfaceHashOf(p);
        return ask(
          { proposal: { id: prop.id, kind: prop.kind, title: prop.title, rationale: prop.rationale, source: prop.source, paths: shownPaths, evidence: prop.evidence ?? [] }, diff: renderDiff(config, prop) },
          accept
            ? [
                `Writes ${shownPaths.join(", ")} exactly as the diff below shows, and nothing else. The surface hash ${hash ? hash.slice(0, 12) : ""} changes, and the change applies from the next session.`,
                ...(touchesTrials(prop) ? [TRIAL_JUDGE_WARNING] : []),
                "Refused, and nothing written, if any of those files has changed since this was proposed, if an agent session or no person is present, or if gnomon's records were tampered with.",
                "Recorded as a proposal_decision record (a skill: skill_accept) with who decided, the paths and the surface hash before and after.",
              ]
            : [
                `Marks this proposal rejected${params.note ? ` with the note "${params.note}"` : ""}. ${shownPaths.join(", ")} stays as it is.`,
                "Recorded as a proposal_decision record (a skill: skill_reject).",
              ],
          { surfaceHash: hash ?? undefined }
        );
      }
      case "inbox.resolve": {
        const item = getInboxItem(p.root, params.id!);
        if (!item) return fail(res, 404, "no such inbox item");
        if (item.status === "resolved") return fail(res, 409, "this item is already resolved");
        return ask({ dir: INBOX_DIR, item: { id: item.id, title: item.title, status: item.status, target: item.target } }, [
          `Marks ${INBOX_DIR}/${item.id}.json resolved${params.note ? ` with the note "${params.note}"` : " with no note"}; a resolved item is not delivered to harnesses again.`,
          "Nothing else changes. Recorded as an inbox_item record (id and target) when [audit] is on.",
        ]);
      }
      default:
        return fail(res, 409, `${action.name} has no confirmation in this build`);
    }
  }

  async function act(req: IncomingMessage, res: ServerResponse, name: string): Promise<void> {
    const action = actionNamed(name);
    // Unknown: 404, and nothing runs.
    if (!action) return fail(res, 404, "no such action");
    if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return fail(res, 415, "send JSON");
    // A browser sends Origin on every POST; its absence means a client that is
    // not this page. (A foreign Origin was refused before routing.)
    if (req.headers.origin === undefined) return fail(res, 403, "an action must come from this page (no Origin)");
    let body: Record<string, unknown>;
    try {
      const b = await readBody(req);
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("body is not a JSON object");
      body = b as Record<string, unknown>;
    } catch (err) {
      return fail(res, 400, err instanceof Error ? err.message : "bad body");
    }
    if (action.state !== "enabled") return fail(res, 409, `${action.name} is planned, not in this build`);
    // `init` may name a directory that is not on the list: the one path the
    // browser sends. It is validated, stated back in the confirmation, and
    // only then does the directory join the list (for this run of the server).
    if (action.name === "init" && typeof body.dir === "string" && body.dir !== "") {
      const bad = dirProblem(body.dir);
      if (bad) return fail(res, 400, bad);
      if (body.project === undefined || body.project === null) body = { ...body, project: ensureProject(projects, body.dir).id };
      else if (projectById(String(body.project))?.root !== ensureProject(projects, body.dir).root) return fail(res, 400, '"dir" is not the project named');
      delete body.dir;
    }
    const p = projectById(typeof body.project === "string" ? body.project : "");
    if (!p || !p.exists) return fail(res, 404, "no such project");
    if (!p.hasSurface && !WITHOUT_SURFACE.has(action.name)) return fail(res, 404, "this project has no .gnomon/");
    const read = readParams(action.name, body, p);
    if ("error" in read) return fail(res, 400, read.error);

    if (action.name === "audit.verify") {
      const trail = read.params.trail;
      const r = verifyProject(p, trail);
      if (trail && (r.trails as unknown[]).length === 0) return fail(res, 404, "no such trail");
      return json(res, 200, { action: action.name, ...r });
    }

    // Everything else is the CLI's own command, so it exists exactly when the
    // CLI this dashboard belongs to has it.
    const inProcess = action.name === "proposal.accept" || action.name === "proposal.reject";
    const have = inProcess ? new Set<string>() : await cliCommands();
    if (!inProcess && (!opts.cliEntry || !have.has(action.argv[0]))) {
      if (action.name === "doctor.scan") return json(res, 200, { action: action.name, available: false, command: "gnomon doctor --json" });
      return fail(res, 409, `this gnomon build has no \`gnomon ${action.argv[0]}\``);
    }
    if (busy.has(p.id) || jobs.running(p.id)) return fail(res, 409, "another action is running in this project; wait for it to finish");

    if (action.confirm === "required") {
      const nonce = typeof body.confirm === "string" ? body.confirm : "";
      if (!nonce) {
        // The key travels once, with the confirmation, and not before.
        if (read.value !== undefined) return fail(res, 400, "send the key only with the confirmation");
        return prepare(res, action, p, read.params);
      }
      if (action.name === "key.set" && read.value === undefined) return fail(res, 400, 'key.set needs the key as "value"');
      const pending = confirms.take(nonce, action.name, paramsKey(action.name, p.id, read.params));
      if (!pending) return fail(res, 409, "this confirmation is not for this action, or it was used or has expired: review it again");
      if (pending.surfaceHash !== undefined && surfaceHashOf(p) !== pending.surfaceHash) {
        return fail(res, 409, "the surface changed since you reviewed it: review it again");
      }
      return execute(res, action, p, read.params, pending, read.value);
    }
    return execute(res, action, p, read.params, null);
  }

  /**
   * `POST /api/p/<id>/chat`: a question about the project's records, answered
   * by a model with no tools. Local unless the body ticks `cloud`, which
   * answers `sent: false` with the exact messages to be sent and sends them only with
   * the confirmation that answer carried.
   */
  async function chat(req: IncomingMessage, res: ServerResponse, p: DashboardProject): Promise<void> {
    if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return fail(res, 415, "send JSON");
    if (req.headers.origin === undefined) return fail(res, 403, "the chat must be asked from this page (no Origin)");
    let body: Record<string, unknown>;
    try {
      const b = await readBody(req, 65536);
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("body is not a JSON object");
      body = b as Record<string, unknown>;
    } catch (err) {
      return fail(res, 400, err instanceof Error ? err.message : "bad body");
    }
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question) return fail(res, 400, "ask a question");
    if (question.length > QUESTION_MAX_CHARS) return fail(res, 400, `a question is at most ${QUESTION_MAX_CHARS} characters`);
    if (body.cloud !== undefined && typeof body.cloud !== "boolean") return fail(res, 400, "cloud is true or false");
    const wantCloud = body.cloud === true;
    if (chatBusy.has(p.id)) return fail(res, 409, "a question is still being answered for this project; wait for it");

    const config = loadChatConfig(p);
    const plan = planChat(config);
    const ep = wantCloud ? plan.cloud : plan.local;
    if (!ep) {
      return fail(res, 409, wantCloud ? "this surface declares no cloud endpoint to send to" : (plan.why ?? "no local endpoint"), {
        no_endpoint: true,
        cloud: wantCloud,
      });
    }
    if (wantCloud) {
      const refusal = cloudKeyRefusal(config, ep, opts.trustPath);
      if (refusal) return fail(res, 403, refusal);
    }
    chatBusy.add(p.id);
    try {
      const brief = await buildBrief(p, { text: !wantCloud, trustPath: opts.trustPath, sourceRoot: opts.sourceRoot });
      const messages = chatMessages(brief, cleanHistory(body.history), question);
      const view = { role: ep.role, endpoint: ep.endpoint, model: ep.model, url: ep.url, local: ep.local, source: ep.source };
      if (wantCloud) {
        const key = messagesDigest(ep.endpoint + ep.url + ep.model, messages);
        const nonce = typeof body.confirm === "string" ? body.confirm : "";
        if (!nonce) {
          const issued = chatConfirms.issue(key);
          // 200, not 428 as the actions answer: this is the page's own preview,
          // and a 4xx is logged by the browser as a failed request.
          return json(res, 200, {
            ...view,
            sent: false,
            confirm: {
              ...issued,
              chars: charsOf(messages),
              effect: [
                `Sends the ${charsOf(messages)} characters below to ${ep.endpoint} (${ep.url}), model ${ep.model}${ep.local ? "" : ", a cloud endpoint: this leaves this machine and may be billed"}.`,
                "The brief is metadata only: session opening lines and refusal text are left out.",
                "The send is recorded in this project's audit trail (endpoint, model, characters sent) when [audit] is on.",
              ],
              messages: messages.map((m) => ({ role: m.role, content: m.content })),
            },
          });
        }
        if (!chatConfirms.take(nonce, key)) {
          return fail(res, 409, "this confirmation is not for this question, or it was used or has expired, or the records changed: review it again");
        }
      }
      const sent = await sendChat(ep, messages, opts.chatTimeoutMs ?? CHAT_TIMEOUT_MS);
      const egress = wantCloud ? recordEgress(p, config, ep, sent) : null;
      const egressView = wantCloud
        ? { egress: egress ? { recorded: true, trail: egress.trail, chars: sent.chars_sent } : { recorded: false, reason: "[audit] is off for this project", chars: sent.chars_sent } }
        : {};
      if (!sent.ok) return fail(res, sent.status ?? 502, sent.error ?? "the endpoint did not answer", { ...view, ms: sent.ms, ...egressView });
      return json(res, 200, {
        ...view,
        ...shapeAnswer(sent.content ?? "", brief),
        ms: sent.ms,
        brief_chars: brief.length,
        chars_sent: sent.chars_sent,
        ...egressView,
      });
    } finally {
      chatBusy.delete(p.id);
    }
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const path = url.pathname;
    const chatRoute = /^\/api\/p\/([0-9a-f]{12})\/chat$/.exec(path);
    if (chatRoute && (req.method === "GET" || req.method === "POST")) {
      const p = projectById(chatRoute[1]!);
      if (!p) return fail(res, 404, "no such project");
      if (!p.hasSurface) return fail(res, 404, "this project has no .gnomon/");
      return req.method === "GET" ? json(res, 200, chatStatus(p)) : chat(req, res, p);
    }
    if (req.method === "GET" && path === "/api/broker/pending") {
      return json(res, 200, { pending: broker.pending().map((r) => brokerView(r)) });
    }
    const decide = /^\/api\/broker\/([0-9a-f]{18})\/decide$/.exec(path);
    if (decide && req.method === "POST") {
      let body: { decision?: unknown; confirm?: unknown };
      try {
        body = (await readBody(req)) as typeof body;
      } catch (e) {
        return fail(res, 400, (e as Error).message);
      }
      const decision = body.decision === "allow" ? "allow" : body.decision === "deny" ? "deny" : null;
      if (!decision) return fail(res, 400, 'decision must be "allow" or "deny"');
      const nonce = typeof body.confirm === "string" ? body.confirm : "";
      if (!nonce) {
        const issued = broker.prepare(decide[1]!, decision);
        if (!issued) return fail(res, 404, "this call is no longer waiting for an answer");
        return json(res, 200, { confirm: issued });
      }
      if (!broker.decide(decide[1]!, decision, nonce)) {
        return fail(res, 409, "this confirmation is not for this call and answer, or it was used or has expired, or the call is no longer waiting: review it again");
      }
      return json(res, 200, { id: decide[1], state: decision === "allow" ? "approved" : "denied" });
    }
    if (req.method === "GET" && path === "/api/meta") {
      projects.forEach(refresh);
      return json(res, 200, {
        harness: harnessBuild(),
        // Which shell the Start step writes its launch command for (`cd <path> && gnomon launch`, or `gnomon launch --dir <path>` on Windows).
        platform: process.platform,
        read_only: false,
        live: Boolean(resolvedLiveBridge),
        projects: projects.map((p) => ({ id: p.id, name: p.name, root: p.root, source: p.source, hasSurface: p.hasSurface })),
        actions: DASHBOARD_ACTIONS,
      });
    }
    if (req.method === "GET" && path === "/api/live") {
      if (!resolvedLiveBridge) return json(res, 200, { attached: false, status: null, events: [] });
      try {
        const r = await liveFetchJson("GET", "/state");
        if (r.status !== 200) return fail(res, 502, String(r.body.error ?? "live terminal unavailable"));
        return json(res, 200, { attached: true, ...r.body });
      } catch {
        return json(res, 200, { attached: false, status: null, events: [], error: "live terminal disconnected" });
      }
    }
    if (req.method === "GET" && path === "/api/live/stream") {
      if (!resolvedLiveBridge) return fail(res, 409, "no live terminal session attached");
      const target = new URL(`${resolvedLiveBridge.url}/stream`);
      const upstream = loadHttp().request(
        {
          hostname: target.hostname,
          port: Number(target.port),
          path: target.pathname,
          method: "GET",
          headers: { Authorization: `Bearer ${resolvedLiveBridge.token}`, Accept: "text/event-stream" },
        },
        (upRes) => {
          res.writeHead(upRes.statusCode ?? 200, {
            ...SECURITY_HEADERS,
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          });
          upRes.on("data", (chunk: Buffer) => {
            try { res.write(chunk); } catch { upstream.destroy(); }
          });
          upRes.on("end", () => { try { res.end(); } catch {} });
        }
      );
      upstream.on("error", () => {
        if (!res.headersSent) fail(res, 502, "live terminal stream unavailable");
        else try { res.end(); } catch {}
      });
      req.on("close", () => upstream.destroy());
      upstream.end();
      return;
    }
    if (req.method === "POST" && (path === "/api/live/prompt" || path === "/api/live/approve" || path === "/api/live/abort")) {
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return fail(res, 415, "send JSON");
      if (req.headers.origin === undefined) return fail(res, 403, "live terminal actions must be asked from this page (no Origin)");
      if (!resolvedLiveBridge) return fail(res, 409, "no live terminal session attached — run /remote-control inside gnomon launch");
      let body: Record<string, unknown> = {};
      if (path !== "/api/live/abort") {
        try {
          body = (await readBody(req, 65_536)) as Record<string, unknown>;
        } catch (err) {
          return fail(res, 400, (err as Error).message);
        }
      }
      try {
        const sub = path.slice("/api/live".length);
        const r = await liveFetchJson("POST", sub, path === "/api/live/abort" ? {} : body);
        return json(res, r.status, r.body);
      } catch {
        return fail(res, 502, "live terminal disconnected");
      }
    }
    if (req.method === "GET" && path === "/api/projects") {
      projects.forEach(refresh);
      return json(res, 200, { projects: projects.map((p) => projectOverview(p, { trustPath: opts.trustPath })) });
    }
    if (req.method === "GET" && path === "/api/portfolio") {
      projects.forEach(refresh);
      const roots = projects.map((p) => p.root);
      return json(res, 200, scanPortfolio(roots.length > 0 ? roots : [process.cwd()], { maxDepth: 0 }));
    }
    if (req.method === "GET" && path === "/api/network") {
      projects.forEach(refresh);
      const local = collectLocalNetworkSnapshot({ projectRoots: projects.map((p) => p.root) });
      const rawPeers = (url.searchParams.get("nodes") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => isAllowedPeerUrl(s))
        .slice(0, 8);
      if (rawPeers.length > 0) {
        const peers = await fetchPeerNetworkSnapshots(rawPeers);
        return json(res, 200, mergeNetworkSnapshots(local, peers));
      }
      return json(res, 200, local);
    }
    if (req.method === "GET" && path === "/api/needs-you") {
      projects.forEach(refresh);
      const approvals = broker.pending().map((r) => ({
        kind: "broker_approval" as const,
        id: r.id,
        tool: r.tool,
        summary: `${r.target} (${r.reason})`,
        host: r.host,
        created: r.created,
      }));
      let liveApproval: unknown = null;
      if (resolvedLiveBridge) {
        try {
          const r = await liveFetchJson("GET", "/state");
          if (r.status === 200 && r.body.pending_approval) liveApproval = r.body.pending_approval;
        } catch {
          /* live bridge unreachable */
        }
      }
      const inbox = projects.flatMap((p) => {
        try {
          return listInboxItems(p.root)
            .items.filter((it) => it.status === "open")
            .map((it) => ({
              kind: "inbox" as const,
              project: p.id,
              id: it.id,
              title: it.title,
              detail: it.detail,
              created: it.created,
            }));
        } catch {
          return [];
        }
      });
      return json(res, 200, {
        schema: "gnomon.needs-you/1",
        count: approvals.length + inbox.length + (liveApproval ? 1 : 0),
        approvals,
        live_approval: liveApproval,
        inbox,
      });
    }
    if (req.method === "GET" && path === "/api/worktrees") {
      projects.forEach(refresh);
      const worktrees = projects.flatMap((p) =>
        listJobCheckpoints(p.root).map((cp) => {
          let diffStat = "";
          let diffPreview = "";
          const wt = cp.worktreePath;
          if (wt && existsSync(wt)) {
            const base = resolve(jobDir(p.root, cp.id));
            let safe = false;
            try {
              const realBase = realpathSync(base);
              const realWt = realpathSync(wt);
              safe = realWt === realBase || realWt.startsWith(realBase + sep);
            } catch {
              safe = false;
            }
            if (safe) {
              try {
                diffStat = execFileSync("git", ["diff", "--stat"], {
                  cwd: wt,
                  encoding: "utf8",
                  timeout: 3000,
                  stdio: ["ignore", "pipe", "ignore"],
                }).trim();
                diffPreview = execFileSync("git", ["diff", "--no-color"], {
                  cwd: wt,
                  encoding: "utf8",
                  timeout: 3000,
                  stdio: ["ignore", "pipe", "ignore"],
                }).slice(0, 4000);
              } catch {
                /* ignore git errors */
              }
            }
          }
          return {
            project: p.id,
            id: cp.id,
            goal: cp.goal,
            status: cp.status,
            alive: cp.alive,
            branch: cp.branch ?? null,
            issueUrl: cp.issueUrl ?? null,
            changedFiles: cp.changedFiles,
            diffStat,
            diffPreview,
            updatedAt: cp.updatedAt,
          };
        })
      );
      return json(res, 200, { schema: "gnomon.worktrees/1", worktrees });
    }
    if (req.method === "POST" && path === "/api/worktrees/pr") {
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return fail(res, 415, "send JSON");
      if (req.headers.origin === undefined) return fail(res, 403, "PR creation must be asked from this page (no Origin)");
      let body: { project?: unknown; id?: unknown; title?: unknown; body?: unknown };
      try {
        body = (await readBody(req, 16_384)) as typeof body;
      } catch (err) {
        return fail(res, 400, (err as Error).message);
      }
      const p = projectById(String(body.project ?? "")) ?? projects[0];
      const jobId = String(body.id ?? "").trim();
      if (!p || !/^[A-Za-z0-9-]+$/.test(jobId)) return fail(res, 400, "invalid project or job id");
      const cp = listJobCheckpoints(p.root).find((c) => c.id === jobId);
      if (!cp?.worktreePath || !existsSync(cp.worktreePath)) return fail(res, 404, "job worktree not found");
      const base = resolve(jobDir(p.root, cp.id));
      let realWt: string;
      try {
        const realBase = realpathSync(base);
        realWt = realpathSync(cp.worktreePath);
        if (realWt !== realBase && !realWt.startsWith(realBase + sep)) return fail(res, 403, "worktree escapes job dir");
      } catch {
        return fail(res, 403, "invalid worktree path");
      }
      const title = String(body.title ?? cp.goal).slice(0, 120).trim();
      const prBody = String(body.body ?? `Automated PR from gnomon job ${cp.id}.`).slice(0, 4000);
      try {
        const prUrl = execFileSync("gh", ["pr", "create", "--title", title, "--body", prBody], {
          cwd: realWt,
          encoding: "utf8",
          timeout: 30_000,
          stdio: ["ignore", "pipe", "pipe"],
        }).trim();
        return json(res, 200, { id: cp.id, url: prUrl });
      } catch (err) {
        return fail(res, 502, `gh pr create failed: ${(err as Error).message.slice(0, 240)}`);
      }
    }
    if (req.method === "GET" && path === "/api/setup") {
      const have = await cliCommands();
      projects.forEach(refresh);
      const p = projectById(url.searchParams.get("project") ?? "") ?? projects.find((x) => x.hasSurface) ?? projects[0];
      return json(res, 200, {
        commands: Object.fromEntries(SETUP_COMMANDS.map((c) => [c, have.has(c)])),
        declared: setupView(p),
        project: p?.id ?? null,
        has_surface: p?.hasSurface ?? false,
        endpoints: p ? declaredEndpointNames(p) : [],
        harnesses: p ? detectHarnesses(p.root) : [],
        catalog: catalogInfo(),
        cloud_presets: cloudPresets(),
        key_store: keyStorePath(),
      });
    }
    const m = /^\/api\/p\/([0-9a-f]{12})\/(surface|sessions|trail|governance|measurements|health|contracts|lens|lens\/run|inbox|proposals)$/.exec(path);
    if (req.method === "GET" && m) {
      const p = projectById(m[1]!);
      if (!p) return fail(res, 404, "no such project");
      if (!p.hasSurface && m[2] !== "contracts") return fail(res, 404, "this project has no .gnomon/");
      const t = { trustPath: opts.trustPath };
      switch (m[2]) {
        case "surface":
          return json(res, 200, surfaceView(p, t));
        case "sessions":
          return json(res, 200, sessionsView(p));
        case "trail": {
          const d = trailDetail(p, url.searchParams.get("name") ?? "");
          return d ? json(res, 200, d) : fail(res, 404, "no such trail");
        }
        case "governance":
          return json(res, 200, governanceView(p, t));
        case "measurements":
          return json(res, 200, measurementsView(p));
        case "health":
          return json(res, 200, buildProjectHealthReport(p.root));
        case "contracts":
          return json(res, 200, contractsView(p, { sourceRoot: opts.sourceRoot }));
        case "lens":
          return json(res, 200, lensView(p, { ...t, focus: url.searchParams.get("trail") ?? undefined }));
        case "lens/run": {
          const d = lensRun(p, url.searchParams.get("name") ?? "");
          return d ? json(res, 200, d) : fail(res, 404, "no such trail");
        }
        case "inbox":
          return json(res, 200, inboxView(p));
        case "proposals":
          return json(res, 200, proposalsView(p));
      }
    }
    const j = /^\/api\/jobs\/([A-Za-z0-9_-]{12})$/.exec(path);
    if (req.method === "GET" && j) {
      const job = jobs.get(j[1]!);
      return job ? json(res, 200, { job }) : fail(res, 404, "no such job");
    }
    const a = /^\/api\/actions\/([a-z_.]+)$/.exec(path);
    if (req.method === "POST" && a) return act(req, res, a[1]!);
    if (req.method === "POST" && path === "/api/pick-folder") {
      if (req.headers.origin === undefined) return fail(res, 403, "must come from this page (no Origin)");
      const picked = await pickFolderNative();
      if (picked.path) return json(res, 200, { ...picked, hasSurface: existsSync(join(picked.path, ".gnomon")) });
      return json(res, 200, picked);
    }
    if (req.method === "POST" && path === "/api/projects/open") {
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return fail(res, 415, "send JSON");
      if (req.headers.origin === undefined) return fail(res, 403, "must come from this page (no Origin)");
      let body: Record<string, unknown>;
      try {
        const b = await readBody(req);
        if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("body is not a JSON object");
        body = b as Record<string, unknown>;
      } catch (err) {
        return fail(res, 400, err instanceof Error ? err.message : "bad body");
      }
      const dir = typeof body.dir === "string" ? body.dir.trim() : "";
      if (!dir) return fail(res, 400, '"dir" must be a non-empty string');
      const bad = openDirProblem(dir);
      if (bad) return fail(res, 400, bad);
      const p = refresh(ensureProject(projects, dir));
      return json(res, 200, { project: p.id, name: p.name, root: p.root, hasSurface: p.hasSurface });
    }
    return fail(res, 404, "not found");
  }

  const server = loadHttp().createServer((req, res) => {
    void (async () => {
      const host = req.headers.host ?? "";
      if (!allowedHosts().includes(host)) return fail(res, 403, "Host is not this dashboard");
      const origin = req.headers.origin;
      const mobileOk = isMobileOrigin(origin);
      if (origin !== undefined && !allowedOrigins().includes(origin) && !mobileOk) return fail(res, 403, "cross-origin");
      if (mobileOk) applyCors(req, res);
      let url: URL;
      try {
        url = new URL(req.url ?? "/", `http://${host}`);
      } catch {
        return fail(res, 400, "bad URL");
      }
      const isApi = url.pathname.startsWith("/api/") || url.pathname === "/auth";
      if (isApi) {
        const site = req.headers["sec-fetch-site"];
        if (site !== undefined && site !== "same-origin" && site !== "none" && !mobileOk) return fail(res, 403, "cross-site");
      }
      // Preflight is answered ONLY for explicitly allowed Mobile PWA origins.
      if (req.method === "OPTIONS") {
        if (mobileOk && isApi) {
          res.writeHead(204, { ...SECURITY_HEADERS, ...corsHeadersFor(origin) });
          res.end();
          return;
        }
        return fail(res, 405, "no preflight");
      }

      if (url.pathname === "/auth") {
        if (req.method !== "POST") return fail(res, 405, "POST");
        let body: { bootstrap?: unknown };
        try {
          body = (await readBody(req)) as typeof body;
        } catch {
          return fail(res, 400, "bad body");
        }
        const given = typeof body?.bootstrap === "string" ? body.bootstrap : "";
        const now = Date.now();
        let ok = false;
        for (const [b, expires] of bootstraps) {
          if (expires < now) bootstraps.delete(b);
          else if (sameSecret(b, given)) {
            bootstraps.delete(b); // one use
            ok = true;
          }
        }
        if (!ok) return fail(res, 401, "this sign-in link was used or has expired; press Enter in the terminal for a new one");
        const token = b64(32);
        tokens.push(token);
        return json(res, 200, { token });
      }

      if (isApi && url.pathname.startsWith("/api/broker/request")) {
        // The guard hook's door: its own secret, and only these three routes.
        const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization ?? "");
        if (!m || !sameBrokerSecret(broker.secret, m[1]!)) return fail(res, 401, "not the broker secret");
        const one = /^\/api\/broker\/request(?:\/([0-9a-f]{18})(\/cancel)?)?$/.exec(url.pathname);
        if (!one) return fail(res, 404, "not found");
        if (req.method === "POST" && !one[1]) {
          let body: Record<string, unknown>;
          try {
            body = (await readBody(req, 16_384)) as Record<string, unknown>;
          } catch (e) {
            return fail(res, 400, (e as Error).message);
          }
          const hold = typeof body.hold_s === "number" && Number.isFinite(body.hold_s) ? body.hold_s : 60;
          const r = broker.create(body, hold);
          return r ? json(res, 200, { request: brokerView(r) }) : fail(res, 429, "too many calls are waiting for an answer");
        }
        if (req.method === "GET" && one[1] && !one[2]) {
          const r = broker.get(one[1]);
          return r ? json(res, 200, { request: brokerView(r) }) : fail(res, 404, "no such request");
        }
        if (req.method === "POST" && one[1] && one[2]) return json(res, 200, { cancelled: broker.cancel(one[1]) });
        return fail(res, 405, "not allowed");
      }

      if (isApi) {
        if (!authorized(req)) return fail(res, 401, "sign in with the link the terminal printed");
        try {
          return await api(req, res, url);
        } catch (err) {
          return fail(res, 500, err instanceof Error ? err.message : String(err));
        }
      }

      const asset = req.method === "GET" || req.method === "HEAD" ? assets.get(url.pathname) : undefined;
      if (!asset) return fail(res, 404, "not found");
      return send(res, 200, asset.body, asset.type);
    })().catch((err) => {
      if (!res.headersSent) fail(res, 500, err instanceof Error ? err.message : String(err));
    });
  });

  await new Promise<void>((ok, bad) => {
    server.once("error", bad);
    // Loopback only. There is no flag that widens this in this build.
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      server.off("error", bad);
      ok();
    });
  });
  const addr = server.address();
  port = typeof addr === "object" && addr ? addr.port : 0;
  const advertFile = opts.brokerAdvertFile === undefined ? brokerFile() : opts.brokerAdvertFile;
  if (advertFile !== null) writeBrokerAdvert({ port, secret: broker.secret, pid: process.pid }, advertFile);

  return {
    server,
    port,
    signInUrl(): string {
      const b = b64(24);
      bootstraps.set(b, Date.now() + ttl);
      return `http://127.0.0.1:${port}/#k=${b}`;
    },
    allowRemoteHost(host: string): void {
      const clean = host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (clean && !/\s/.test(clean)) remoteHosts.add(clean);
    },
    remoteSignInUrl(httpsBaseUrl: string): string {
      const u = new URL(httpsBaseUrl);
      if (u.protocol !== "https:") throw new Error("remote sign-in URL must use https://");
      remoteHosts.add(u.host.toLowerCase());
      const b = b64(24);
      bootstraps.set(b, Date.now() + ttl);
      return `${u.origin}/#k=${b}`;
    },
    close: () =>
      new Promise<void>((done) => {
        // A download or a check still running is stopped with the server.
        for (const c of children) c.kill();
        if (advertFile !== null) removeBrokerAdvert(process.pid, advertFile);
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  };
}

/**
 * Open the host OS's native folder picker dialog (macOS osascript, Windows
 * PowerShell FolderBrowserDialog, Linux zenity/kdialog). Returns `{ path }` on
 * selection, `{ cancelled: true }` when dismissed, or `{ error }` if headless
 * or no dialog helper is installed.
 */
async function pickFolderNative(): Promise<{ path?: string; cancelled?: boolean; error?: string }> {
  const run = (cmd: string, args: string[]): Promise<{ code: number | null; stdout: string; enoent?: boolean }> =>
    new Promise((resolve) => {
      execFile(cmd, args, { timeout: 120_000, windowsHide: true }, (err, stdout) => {
        if (err && (err as NodeJS.ErrnoException).code === "ENOENT") return resolve({ code: null, stdout: "", enoent: true });
        const code = err && typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : err ? 1 : 0;
        resolve({ code, stdout: String(stdout ?? "").trim() });
      });
    });

  if (process.platform === "darwin") {
    const r = await run("osascript", ["-e", 'POSIX path of (choose folder with prompt "Choose a project folder")']);
    if (r.code === 0 && r.stdout) return { path: r.stdout.replace(/\/+$/, "") || "/" };
    if (r.enoent) return { error: "osascript not found; type or paste the path instead." };
    return { cancelled: true };
  }
  if (process.platform === "win32") {
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "$d = New-Object System.Windows.Forms.FolderBrowserDialog;",
      "$d.Description = 'Choose a project folder';",
      "$d.UseDescriptionForTitle = $true;",
      "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }",
    ].join(" ");
    const r = await run("powershell.exe", ["-NoProfile", "-STA", "-Command", script]);
    if (r.code === 0 && r.stdout) return { path: r.stdout };
    if (r.enoent) return { error: "PowerShell not found; type or paste the path instead." };
    return { cancelled: true };
  }
  const zenity = await run("zenity", ["--file-selection", "--directory", "--title=Choose a project folder"]);
  if (!zenity.enoent) {
    if (zenity.code === 0 && zenity.stdout) return { path: zenity.stdout };
    return { cancelled: true };
  }
  const kdialog = await run("kdialog", ["--getexistingdirectory", process.env.HOME ?? "/", "--title", "Choose a project folder"]);
  if (!kdialog.enoent) {
    if (kdialog.code === 0 && kdialog.stdout) return { path: kdialog.stdout };
    return { cancelled: true };
  }
  return { error: "No native folder picker (zenity/kdialog) found on this Linux machine; type or paste the path instead." };
}
