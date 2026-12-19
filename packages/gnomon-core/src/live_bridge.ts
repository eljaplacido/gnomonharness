/**
 * gnomon-core: loopback-only Live Terminal Bridge (`gnomon.live/1`).
 *
 * Connects a running interactive `gnomon launch` / `gnomon prompt` terminal
 * session to `gnomon remote` / `gnomon dashboard` so a phone, tablet, or remote
 * browser sees the live terminal conversation in real time, approves pending
 * tool confirmations with one tap, aborts runaway turns, and steers the running
 * terminal directly — all under the same `.gnomon/` surface, sandbox, verify
 * loop, and audit trail.
 *
 * Security:
 *   - Strictly binds to 127.0.0.1:<ephemeral-port>.
 *   - Every request requires a per-process 192-bit Bearer token passed ONLY
 *     via environment variable to the spawned `gnomon remote` child (never
 *     written to disk or inside `.gnomon/`).
 *   - Zero third-party runtime dependencies.
 */

import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";

export const LIVE_SCHEMA = "gnomon.live/1";

export interface LiveApprovalState {
  tool: string;
  summary: string;
  preview: string[];
  escalated?: string;
  ts: string;
}

export interface LiveSessionStatus {
  attached: true;
  role: string;
  model: string;
  repo: string;
  branch?: string;
  surfaceHash?: string;
  busy: boolean;
  pendingApproval: LiveApprovalState | null;
}

export type LiveEventPayload =
  | { type: "user"; text: string; source: "terminal" | "remote"; role?: string }
  | { type: "trace"; text: string }
  | {
      type: "assistant";
      role: string;
      model?: string;
      text: string;
      reasoning?: string;
      tokens?: { prompt?: number; completion?: number };
      elapsedMs?: number;
      tools?: Array<{ name: string; ok?: boolean }>;
    }
  | { type: "notice"; text: string }
  | { type: "approval_request"; tool: string; summary: string; preview: string[]; escalated?: string }
  | { type: "approval_resolved"; decision: string }
  | { type: "status"; status: LiveSessionStatus };

export type LiveTerminalEvent = LiveEventPayload & {
  seq: number;
  ts: string;
};

export interface LiveBridgeCallbacks {
  onPrompt: (text: string) => void;
  onApprove: (decision: "y" | "n" | "a" | "s") => boolean;
  onAbort: () => void;
}

export interface LiveTerminalBridge {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  emit(payload: LiveEventPayload): LiveTerminalEvent;
  updateStatus(patch: Partial<Omit<LiveSessionStatus, "attached">>): void;
  setPendingApproval(approval: LiveApprovalState | null): void;
  getState(): { schema: typeof LIVE_SCHEMA; status: LiveSessionStatus; events: LiveTerminalEvent[] };
  close(): Promise<void>;
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

/** Strip ANSI escape sequences so browser clients receive clean text. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function readJsonBody(req: IncomingMessage, maxBytes = 65_536): Promise<Record<string, unknown>> {
  return new Promise((ok, bad) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      total += c.length;
      if (total > maxBytes) {
        bad(new Error("request body too large"));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf-8").trim();
        ok(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        bad(new Error("invalid JSON body"));
      }
    });
    req.on("error", bad);
  });
}

const MAX_EVENTS = 500;
const VALID_DECISIONS = new Set<"y" | "n" | "a" | "s">(["y", "n", "a", "s"]);

export async function startLiveTerminalBridge(
  initialStatus: Omit<LiveSessionStatus, "attached" | "pendingApproval">,
  callbacks: LiveBridgeCallbacks
): Promise<LiveTerminalBridge> {
  const { createServer } = await import("node:http");
  const token = randomBytes(24).toString("base64url");
  const events: LiveTerminalEvent[] = [];
  const sseClients = new Set<ServerResponse>();
  let seq = 0;

  const status: LiveSessionStatus = {
    attached: true,
    ...initialStatus,
    pendingApproval: null,
  };

  const broadcast = (eventName: string, data: unknown): void => {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const emit = (payload: LiveEventPayload): LiveTerminalEvent => {
    const cleanPayload: LiveEventPayload =
      payload.type === "trace" || payload.type === "notice"
        ? { ...payload, text: stripAnsi(payload.text) }
        : payload;
    const ev: LiveTerminalEvent = {
      ...cleanPayload,
      seq: ++seq,
      ts: new Date().toISOString(),
    };
    events.push(ev);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    broadcast("live", ev);
    return ev;
  };

  const getState = () => ({
    schema: LIVE_SCHEMA as typeof LIVE_SCHEMA,
    status: { ...status, pendingApproval: status.pendingApproval ? { ...status.pendingApproval } : null },
    events: [...events],
  });

  const updateStatus = (patch: Partial<Omit<LiveSessionStatus, "attached">>): void => {
    Object.assign(status, patch);
    broadcast("status", { ...status });
  };

  const setPendingApproval = (approval: LiveApprovalState | null): void => {
    status.pendingApproval = approval;
    broadcast("status", { ...status });
  };

  const keepalive = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(": keepalive\n\n");
      } catch {
        sseClients.delete(res);
      }
    }
  }, 15_000);
  keepalive.unref();

  const server: Server = createServer(async (req, res) => {
    const auth = req.headers.authorization ?? "";
    const m = /^Bearer ([A-Za-z0-9_-]{20,120})$/.exec(auth);
    if (!m || !sameToken(m[1]!, token)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";

    if (req.method === "GET" && urlPath === "/state") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(getState()));
      return;
    }

    if (req.method === "GET" && urlPath === "/stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify(getState())}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (req.method === "POST" && urlPath === "/prompt") {
      try {
        const body = await readJsonBody(req);
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "prompt text is required" }));
          return;
        }
        callbacks.onPrompt(text);
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: (err as Error).message }));
      }
      return;
    }

    if (req.method === "POST" && urlPath === "/approve") {
      try {
        const body = await readJsonBody(req);
        const decision = String(body.decision ?? "").trim().toLowerCase() as "y" | "n" | "a" | "s";
        if (!VALID_DECISIONS.has(decision)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "decision must be one of y, n, a, s" }));
          return;
        }
        if (!status.pendingApproval) {
          res.writeHead(409, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "no approval prompt is currently pending" }));
          return;
        }
        const applied = callbacks.onApprove(decision);
        res.writeHead(applied ? 200 : 409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: applied }));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: (err as Error).message }));
      }
      return;
    }

    if (req.method === "POST" && urlPath === "/abort") {
      callbacks.onAbort();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise<void>((ok, bad) => {
    server.once("error", bad);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", bad);
      ok();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}`;

  return {
    url,
    port,
    token,
    emit,
    updateStatus,
    setPendingApproval,
    getState,
    close: () =>
      new Promise<void>((done) => {
        clearInterval(keepalive);
        for (const res of sseClients) {
          try { res.end(); } catch {}
        }
        sseClients.clear();
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  };
}
