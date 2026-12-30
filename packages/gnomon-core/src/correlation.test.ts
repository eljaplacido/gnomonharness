/**
 * Correlation ids an orchestrator hands a run (CONTRACTS.md §71), pinned to
 * conformance/correlation.json, and end to end through runTask: the ids land in
 * the trail's session_start and reach only an endpoint that opted in.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as http from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CORRELATION_ENV,
  TRACEPARENT_ENV,
  beginCorrelation,
  correlationHeaders,
  correlationRecord,
  correlationSpanId,
  parseCorrelation,
  parseTraceparent,
  resetCorrelation,
} from "./correlation.js";
import { auditSurface, gatewayFieldsOf, loadConfig } from "./config.js";
import { runTask } from "./prompt_loop.js";
import { verifyTrail } from "./audit.js";

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, "../../../conformance/correlation.json"), "utf8")
) as {
  schema: string;
  trail: string;
  endpoint_key: string;
  headers: string[];
  cases: Array<{ name: string; env: Record<string, string>; session_start_correlation: unknown; headers: Record<string, string> }>;
};

const dirs: string[] = [];
const servers: http.Server[] = [];
const savedEnv = { ids: process.env[CORRELATION_ENV], trace: process.env[TRACEPARENT_ENV] };

afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  if (savedEnv.ids === undefined) delete process.env[CORRELATION_ENV];
  else process.env[CORRELATION_ENV] = savedEnv.ids;
  if (savedEnv.trace === undefined) delete process.env[TRACEPARENT_ENV];
  else process.env[TRACEPARENT_ENV] = savedEnv.trace;
  resetCorrelation();
});

describe("conformance/correlation.json", () => {
  it("names its schema and the endpoint key", () => {
    expect(fixture.schema).toBe("gnomon.correlation/1");
    expect(fixture.endpoint_key).toBe("correlation_headers");
    expect(fixture.headers).toEqual(["traceparent", "baggage"]);
  });

  for (const c of fixture.cases) {
    it(`case ${c.name}: the recorded value and the headers`, () => {
      const parsed = parseCorrelation(c.env);
      const record = parsed ? correlationRecord(parsed, fixture.trail) : null;
      expect(record).toEqual(c.session_start_correlation);
      expect(correlationHeaders(record)).toEqual(c.headers);
    });
  }
});

describe("parsing", () => {
  it("refuses traceparent versions, sizes and all-zero ids the W3C spec does not allow", () => {
    expect(parseTraceparent("01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")).toBeNull();
    expect(parseTraceparent("00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01")).toBeNull();
    expect(parseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01")).toBeNull();
    expect(parseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7")).toBeNull();
    expect(parseTraceparent(" 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-03 ")).toEqual({
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
      parent_span_id: "00f067aa0ba902b7",
      sampled: true,
    });
  });

  it("ignores an over-long variable whole and caps the number of pairs", () => {
    const long = parseCorrelation({ [CORRELATION_ENV]: `a=${"x".repeat(1100)}` })!;
    expect(long.ids).toEqual({});
    expect(long.rejected).toBe(1);
    const many = parseCorrelation({
      [CORRELATION_ENV]: Array.from({ length: 10 }, (_, i) => `k${i}=v${i}`).join(";"),
    })!;
    expect(Object.keys(many.ids)).toHaveLength(8);
    expect(many.rejected).toBe(2);
  });

  it("never repeats a refused value in a warning", () => {
    const parsed = parseCorrelation({ [CORRELATION_ENV]: "secret_thing=hunter2;cb.task=bad value!" })!;
    expect(parsed.warnings).toHaveLength(2);
    for (const w of parsed.warnings) {
      expect(w).not.toContain("hunter2");
      expect(w).not.toContain("bad value!");
    }
  });

  it("derives a stable span id per trail, never all zeros", () => {
    const a = correlationSpanId("4bf92f3577b34da6a3ce929d0e0e4736", "trail-a");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).not.toMatch(/^0+$/);
    expect(correlationSpanId("4bf92f3577b34da6a3ce929d0e0e4736", "trail-a")).toBe(a);
    expect(correlationSpanId("4bf92f3577b34da6a3ce929d0e0e4736", "trail-b")).not.toBe(a);
  });

  it("beginCorrelation warns, remembers, and clears when the environment is empty", () => {
    const warned: string[] = [];
    const rec = beginCorrelation("t", (l) => warned.push(l), { [CORRELATION_ENV]: "cb.task=T-1;Bad=1" });
    expect(rec).toEqual({ ids: { "cb.task": "T-1" }, rejected: 1 });
    expect(warned).toHaveLength(1);
    expect(beginCorrelation("t", (l) => warned.push(l), {})).toBeNull();
    expect(correlationHeaders(null)).toEqual({});
  });
});

describe("endpoint opt-in", () => {
  it("is on only for correlation_headers = true; anything else is a non-fatal problem", () => {
    expect(gatewayFieldsOf({ correlation_headers: true })).toEqual({ correlationHeaders: true });
    expect(gatewayFieldsOf({ correlation_headers: false })).toEqual({});
    expect(gatewayFieldsOf({ correlation_headers: "yes" })).toEqual({});

    const root = mkdtempSync(join(tmpdir(), "gnomon-corr-cfg-"));
    dirs.push(root);
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.gw]\nurl = "http://127.0.0.1:9/v1/chat/completions"\nkind = "openai"\ncorrelation_headers = "yes"\n`
    );
    const problems = auditSurface(loadConfig(root)).filter((p) => p.where.includes("[endpoints.gw]") && p.problem.includes("correlation_headers"));
    expect(problems).toHaveLength(1);
    expect(problems[0]!.fatal).toBe(false);
  });
});

function scriptedServer(seen: Array<http.IncomingHttpHeaders>): Promise<number> {
  const server = http.createServer((req, res) => {
    seen.push(req.headers);
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "done" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 2 },
        })
      );
    });
  });
  servers.push(server);
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
}

function surface(port: number, optIn: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "gnomon-corr-run-"));
  dirs.push(root);
  mkdirSync(join(root, ".gnomon"), { recursive: true });
  writeFileSync(
    join(root, ".gnomon", "config.toml"),
    `[audit]\nenabled = true\n\n[endpoints.gw]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nkind = "openai"\nstream = false\n${optIn ? "correlation_headers = true\n" : ""}`
  );
  writeFileSync(join(root, ".gnomon", "roles.toml"), `[roles.implement]\nendpoint = "gw"\nmodel = "m"\ntools = []\nmax_steps = 2\n`);
  writeFileSync(join(root, ".gnomon", "tools.toml"), "");
  writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
  writeFileSync(join(root, ".gnomon", "system.md"), "Be brief.\n");
  return root;
}

function firstRecord(root: string): Record<string, unknown> {
  const dir = join(root, ".gnomon-audit");
  const trail = readdirSync(dir).filter((f) => f.endsWith(".jsonl"))[0]!;
  expect(verifyTrail(join(dir, trail)).ok).toBe(true);
  return JSON.parse(readFileSync(join(dir, trail), "utf8").split("\n")[0]!) as Record<string, unknown>;
}

describe("runTask", () => {
  it("records the ids in session_start and sends traceparent and baggage to an opted-in endpoint", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const root = surface(await scriptedServer(seen), true);
    process.env[CORRELATION_ENV] = "cb.task=T-123;temporal.run=R-456";
    process.env[TRACEPARENT_ENV] = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

    const rec = await runTask(loadConfig(root), "say done", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);

    const start = firstRecord(root);
    expect(start.kind).toBe("session_start");
    const corr = start.correlation as { ids: Record<string, string>; trace: { span_id: string; trace_id: string } };
    expect(corr.ids).toEqual({ "cb.task": "T-123", "temporal.run": "R-456" });
    expect(corr.trace.trace_id).toBe("4bf92f3577b34da6a3ce929d0e0e4736");

    expect(seen.length).toBeGreaterThan(0);
    for (const h of seen) {
      expect(h["traceparent"]).toBe(`00-4bf92f3577b34da6a3ce929d0e0e4736-${corr.trace.span_id}-01`);
      expect(h["baggage"]).toBe("cb.task=T-123,temporal.run=R-456");
    }
  });

  it("records the ids but sends nothing to an endpoint that did not opt in", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const root = surface(await scriptedServer(seen), false);
    process.env[CORRELATION_ENV] = "cb.task=T-123";
    delete process.env[TRACEPARENT_ENV];

    const rec = await runTask(loadConfig(root), "say done", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect((firstRecord(root).correlation as { ids: unknown }).ids).toEqual({ "cb.task": "T-123" });
    expect(seen.length).toBeGreaterThan(0);
    for (const h of seen) {
      expect(h["traceparent"]).toBeUndefined();
      expect(h["baggage"]).toBeUndefined();
    }
  });

  it("writes no correlation field when neither variable is set", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const root = surface(await scriptedServer(seen), true);
    delete process.env[CORRELATION_ENV];
    delete process.env[TRACEPARENT_ENV];
    const rec = await runTask(loadConfig(root), "say done", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect("correlation" in firstRecord(root)).toBe(false);
    for (const h of seen) expect(h["traceparent"]).toBeUndefined();
  });
});
