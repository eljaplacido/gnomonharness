/** Native #271 end-to-end regression against the released CLI entry point.
 *
 * PR #413 separates a logical conversation ID from the per-process audit-trail
 * ID. Drive two actual CLI processes across the same saved conversation, not
 * mock records, and prove that both ledgers survive replay independently.
 * The model endpoint is scripted, loopback-only, and consumes no paid API.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyTrail } from "gnomon-core";

const GNOMON = join(dirname(fileURLToPath(import.meta.url)), "../gnomon.js");
const USER_CANARY = "SYNTHETIC_PRIVATE_ACCOUNT_NOTE_271";
const MODEL_CANARY = "SYNTHETIC_PRIVATE_MODEL_REPLY_271";
const SECOND_CANARY = "SYNTHETIC_PRIVATE_RESUMED_NOTE_271";

interface Run { code: number | null; stdout: string; stderr: string }
interface Entry {
  session: string;
  seq: number;
  hash: string;
  prev: string | null;
  surface_hash: string;
  harness: string;
  record: { kind: string; seq: number; hash: string; prev: string | null; resumed?: string };
}
interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  events?: Array<{ attributes: Array<{ key: string; value: { stringValue?: string; intValue?: string } }> }>;
}
function entries(text: string): Entry[] {
  return text.trim() ? text.trim().split("\n").map(line => JSON.parse(line) as Entry) : [];
}
function spans(text: string): Span[] {
  return JSON.parse(text).resourceSpans.flatMap((r: any) => r.scopeSpans.flatMap((s: any) => s.spans));
}

// Keep the event loop free to answer loopback requests. Kill a hung child so a
// failed assertion or unavailable endpoint never leaves a process behind.
function run(root: string, env: NodeJS.ProcessEnv, args: string[], input?: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [GNOMON, ...args, "--dir", root], {
      cwd: root, env, stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.stdout.on("data", chunk => stdout += chunk);
    child.stderr.on("data", chunk => stderr += chunk);
    child.stdin.on("error", () => { /* early child exit: diagnostics carry reason */ });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(input);
  });
}

// The learner's model outputs are known, not evaluated. This endpoint exists
// only to exercise the actual session writer and verify the exported evidence.
describe("audit export over a genuine resumed session", () => {
  it("keeps independent cursors, reconstructs the ledger, and withholds content from OTLP", async () => {
    const base = mkdtempSync(join(tmpdir(), "gnomon-export-resume-"));
    const project = join(base, "project");
    const surface = join(project, ".gnomon");
    const audit = join(project, "records");
    const sessionDir = join(project, "sessions");
    mkdirSync(surface, { recursive: true });
    const requests: string[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", chunk => body += chunk);
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        if (req.url?.includes("/models")) {
          res.end(JSON.stringify({ data: [{ id: "local-script" }] }));
        } else if (req.url?.includes("/chat/completions")) {
          requests.push(body);
          res.end(JSON.stringify({
            id: "local-script", object: "chat.completion", model: "local-script",
            choices: [{ index: 0, message: { role: "assistant", content: MODEL_CANARY }, finish_reason: "stop" }],
            usage: { prompt_tokens: 17, completion_tokens: 3, total_tokens: 20 },
          }));
        } else {
          res.statusCode = 404; res.end("{}");
        }
      });
    });
    try {
      await new Promise<void>((ok, fail) => {
        server.once("error", fail);
        server.listen(0, "127.0.0.1", ok);
      });
      const port = (server.address() as AddressInfo).port;
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        HOME: join(base, "home"), USERPROFILE: join(base, "home"),
        XDG_DATA_HOME: join(base, "xdg"), XDG_CONFIG_HOME: join(base, "config"),
        APPDATA: join(base, "appdata"), LOCALAPPDATA: join(base, "localappdata"),
        GNOMON_NO_UPDATE_CHECK: "1", NO_COLOR: "1",
        // Make an operator's endpoint override inert: only our disposable model
        // must be contacted. All declared keys and tools below are absent.
        GNOMON_MODEL_URL: `http://127.0.0.1:${port}/v1/chat/completions`,
      };
      // Do not leak CI color forcing into the child; stderr is a machine contract.
      delete env.FORCE_COLOR;
      for (const key of ["HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "APPDATA", "LOCALAPPDATA"]) mkdirSync(env[key]!, { recursive: true });
      writeFileSync(join(surface, "config.toml"),
        `[routing]\nmode = "manual"\ndefault = "implement"\n\n` +
        `[defaults]\nstream = false\nmax_context_tokens = 8192\n\n` +
        `[resilience]\nattempts = 1\nrequest_timeout_ms = 5000\ntransport_grace_ms = 0\n\n` +
        `[endpoints.local]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nkind = "openai"\nstream = false\n\n` +
        `[audit]\nenabled = true\ndir = "records"\nrecord = "full"\n\n` +
        `[session]\npersist = true\ndir = "sessions"\n\n[ui]\ncolor = false\nspinner = false\n`);
      writeFileSync(join(surface, "roles.toml"), '[roles.implement]\nmodel = "local-script"\nendpoint = "local"\ntools = []\n');
      writeFileSync(join(surface, "system.md"), "A synthetic, read-only accounting fixture.\n");
      const first = await run(project, env, ["prompt"], `${USER_CANARY}\n/quit\n`);
      expect(first.code, first.stdout + first.stderr).toBe(0);
      expect(first.stdout).toContain(MODEL_CANARY);
      const snapshotNames = readdirSync(sessionDir).filter(n => n.endsWith(".json"));
      expect(snapshotNames).toHaveLength(1);
      const snapshotPath = join(sessionDir, snapshotNames[0]!);
      const originalSession = JSON.parse(readFileSync(snapshotPath, "utf8")).id;
      expect(typeof originalSession).toBe("string");
      const trailNames = () => readdirSync(audit).filter(n => n.endsWith(".jsonl")).sort();
      const firstFiles = trailNames();
      expect(firstFiles).toHaveLength(1);
      const firstPath = join(audit, firstFiles[0]!);
      const firstBytes = readFileSync(firstPath, "utf8");
      expect(firstBytes).toContain(USER_CANARY);
      expect(verifyTrail(firstPath)).toMatchObject({ ok: true, sealed: true });

      const resumed = await run(project, env, ["prompt", "--resume", originalSession], `${SECOND_CANARY}\n/quit\n`);
      expect(resumed.code, resumed.stdout + resumed.stderr).toBe(0);
      expect(resumed.stdout).toContain(`Resumed ${originalSession}`);
      const sameSession = JSON.parse(readFileSync(snapshotPath, "utf8"));
      expect(sameSession.id).toBe(originalSession);
      expect(sameSession.exchanges).toHaveLength(2);
      const files = trailNames();
      expect(files).toHaveLength(2);
      const secondFile = files.find(f => f !== firstFiles[0])!;
      expect(secondFile).toBeTruthy();
      expect(readFileSync(firstPath, "utf8")).toBe(firstBytes);
      expect(requests).toHaveLength(2);
      expect(requests[1]).toContain(USER_CANARY); // actual resumed model input
      expect(requests[1]).toContain(SECOND_CANARY);
      expect(entries(firstBytes).length).toBeGreaterThan(0);
      const source = new Map(files.map(f => [f.slice(0, -6), readFileSync(join(audit, f), "utf8")]));
      for (const f of files) expect(verifyTrail(join(audit, f))).toMatchObject({ ok: true, sealed: true });
      const resumedRecords = source.get(secondFile.slice(0, -6))!.trim().split("\n").map(l => JSON.parse(l));
      expect(resumedRecords.find(r => r.kind === "session_resume")).toMatchObject({ resumed: originalSession });

      const all = await run(project, env, ["audit", "export"]);
      const again = await run(project, env, ["audit", "export"]);
      expect(all.code, all.stderr).toBe(0);
      expect(again).toEqual(all); // byte-identical data AND checkpoint for fixed inputs
      const ledger = entries(all.stdout);
      const summary = JSON.parse(all.stderr);
      expect(summary.trails).toHaveLength(2);
      for (const [stem, raw] of source) {
        const native = raw.trim().split("\n").map(l => JSON.parse(l));
        const exported = ledger.filter(r => r.session === stem);
        expect(exported.map(e => e.record)).toEqual(native);
        expect(exported.every(x => x.surface_hash && x.harness)).toBe(true);
        const head = native.at(-1)!;
        expect(summary.trails.find((t: any) => t.session === stem)).toMatchObject({ head: { seq: head.seq, hash: head.hash } });
        const suffix = await run(project, env, ["audit", "export", "--since", `${stem}:0`]);
        expect(suffix.code, suffix.stderr).toBe(0);
        expect(entries(suffix.stdout)).toEqual(exported.slice(1));
        const end = await run(project, env, ["audit", "export", "--since", `${stem}:${head.seq}`]);
        expect(end.code, end.stderr).toBe(0);
        expect(end.stdout).toBe("");
      }
      // A raw ledger is lossless and therefore sensitive; a telemetry export
      // is metadata-only. Assert canaries exist in the source to avoid a vacuous
      // privacy test, then independently search every serialized OTLP byte.
      expect(all.stdout).toContain(USER_CANARY);
      expect(all.stdout).toContain(MODEL_CANARY);
      expect(all.stdout).toContain(SECOND_CANARY);
      const otlp = await run(project, env, ["audit", "export", "--format", "otlp"]);
      const otlpAgain = await run(project, env, ["audit", "export", "--format", "otlp"]);
      expect(otlp.code, otlp.stderr).toBe(0); expect(otlpAgain).toEqual(otlp);
      for (const canary of [USER_CANARY, MODEL_CANARY, SECOND_CANARY, project]) expect(otlp.stdout).not.toContain(canary);
      const projected = spans(otlp.stdout);
      const roots = projected.filter(s => !s.parentSpanId);
      const children = projected.filter(s => s.parentSpanId);
      expect(roots).toHaveLength(2);
      expect(new Set(roots.map(r => r.traceId)).size).toBe(2);
      expect(children).toHaveLength(ledger.filter(r => r.record.kind === "model_call").length);
      expect(children.length).toBeGreaterThanOrEqual(2);
      for (const span of children) expect(roots.some(root => root.spanId === span.parentSpanId && root.traceId === span.traceId)).toBe(true);
      const eventHashes = roots.flatMap(root => root.events ?? []).map(event => event.attributes.find(a => a.key === "gnomon.hash")?.value.stringValue);
      expect(eventHashes.sort()).toEqual(ledger.map(e => e.hash).sort());
      // Export must not mutate historic trails; an old overwritten/tampered
      // prefix cannot be hidden behind the selected cursor.
      for (const [stem, raw] of source) expect(readFileSync(join(audit, `${stem}.jsonl`), "utf8")).toBe(raw);
      const old = firstFiles[0]!.slice(0, -6);
      const rows = firstBytes.trim().split("\n").map(l => JSON.parse(l));
      rows[0].cwd += "/simulated-tamper";
      writeFileSync(firstPath, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
      const bad = await run(project, env, ["audit", "export", "--since", `${old}:1`]);
      expect(bad.code).toBe(2);
      expect(bad.stdout).toBe("");
      expect(JSON.parse(bad.stderr).error).toMatch(/seq 0/);
      const untouched = await run(project, env, ["audit", "export", "--since", `${secondFile.slice(0, -6)}:0`]);
      expect(untouched.code, untouched.stderr).toBe(0);
      const complete = await run(project, env, ["audit", "export"]);
      expect(complete.code).toBe(2); expect(complete.stdout).toBe("");
      expect(requests).toHaveLength(2); // export/verification never invokes model
    } finally {
      server.closeAllConnections();
      await new Promise<void>(ok => server.close(() => ok()));
      rmSync(base, { recursive: true, force: true });
    }
  }, 120_000);
});
