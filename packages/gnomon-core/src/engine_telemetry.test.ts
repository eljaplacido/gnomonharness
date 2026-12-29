import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditSurface,
  loadConfig,
  resolveCompactOnKvPct,
} from "./config.js";
import {
  extractEngineTelemetry,
  readKvUsedPct,
  readKvStatus,
  readQueueDepth,
  readChatStream,
  runTask,
} from "./prompt_loop.js";

describe("generic engine telemetry & KV-pressure compaction", () => {
  const dirs: string[] = [];
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("extractEngineTelemetry returns undefined when no engine telemetry is present", () => {
    expect(extractEngineTelemetry({ "content-type": "application/json" }, { id: "1" })).toBeUndefined();
    expect(extractEngineTelemetry(undefined, undefined)).toBeUndefined();
  });

  it("extractEngineTelemetry captures generic headers and SSE/JSON telemetry payloads", () => {
    const t = extractEngineTelemetry(
      {
        "X-Augur-Session-Id": "aug-99",
        "X-Augur-Kv-Used-Pct": "82.5",
        "X-Augur-Moe-Slots": "768",
        "X-KV-Cache-Hit": "0.91",
      },
      {
        augur_telemetry: { decode_tps: 41.72, dc_per_step: 209.32, mode: "v5_gnomon" },
        timings: { predicted_per_second: 41.7 },
      }
    );
    expect(t).toEqual({
      "x-augur-session-id": "aug-99",
      "x-augur-kv-used-pct": 82.5,
      "x-augur-moe-slots": 768,
      "x-kv-cache-hit": 0.91,
      "timings.predicted_per_second": 41.7,
      "augur_telemetry.decode_tps": 41.72,
      "augur_telemetry.dc_per_step": 209.32,
      "augur_telemetry.mode": "v5_gnomon",
    });
  });

  it("readKvUsedPct reads numeric and percent-formatted KV metrics across header and payload keys", () => {
    expect(readKvUsedPct(undefined)).toBeUndefined();
    expect(readKvUsedPct({ "x-augur-kv-used-pct": 84.2 })).toBe(84.2);
    expect(readKvUsedPct({ "x-kv-cache-used-pct": "91.5%" })).toBe(91.5);
    expect(readKvUsedPct({ "engine_telemetry.kv_used_pct": 77 })).toBe(77);
    expect(readQueueDepth({ "x-augur-queue-depth": 3 })).toBe(3);
    expect(readQueueDepth({ "augur_telemetry.queue_depth": 4, "x-augur-queue-depth": 1 })).toBe(4);
    expect(readQueueDepth({})).toBeUndefined();
    expect(readKvStatus({ "x-augur-kv-status": "pressure" })).toBe("pressure");
    expect(readKvStatus({ "augur_telemetry.kv_status": "critical", "x-augur-kv-status": "ok" })).toBe("critical");
    expect(readKvStatus({})).toBeUndefined();
    expect(readKvUsedPct({ "x-augur-kv-used-pct": 12.0, "augur_telemetry.kv_used_pct": 88.5 })).toBe(88.5);
    expect(readKvUsedPct({ "x-augur-kv-used-pct": 150 })).toBeUndefined();
  });

  it("readChatStream consumes keep-alive comments and extracts augur_telemetry chunks", async () => {
    const encoder = new TextEncoder();
    const sse = [
      ": keep-alive\n\n",
      `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [], augur_telemetry: { kv_used_pct: 88.5, decode_tps: 42.1 } })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
      "data: [DONE]\n\n",
    ];
    async function* gen() {
      for (const s of sse) yield encoder.encode(s);
    }
    const res = await readChatStream(gen());
    expect(res.complete).toBe(true);
    expect(res.content).toBe("ok");
    expect(res.engineTelemetry).toEqual({
      augur_telemetry: { kv_used_pct: 88.5, decode_tps: 42.1 },
    });
  });

  it("validates [context] compact_on_kv_pct in config.ts", () => {
    const make = (ctxBlock: string) => {
      const root = mkdtempSync(join(tmpdir(), "gnomon-kv-cfg-"));
      dirs.push(root);
      mkdirSync(join(root, ".gnomon"), { recursive: true });
      writeFileSync(
        join(root, ".gnomon", "config.toml"),
        `[defaults]\nmodel = "m"\n\n[context]\n${ctxBlock}\n`
      );
      writeFileSync(
        join(root, ".gnomon", "roles.toml"),
        `[roles.implement]\nmodel = "m"\ntools = ["read"]\nmax_steps = 4\n`
      );
      writeFileSync(join(root, ".gnomon", "tools.toml"), `[[tools]]\nname = "read"\ndescription = "read"\n`);
      writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
      writeFileSync(join(root, ".gnomon", "system.md"), "You are helpful.\n");
      return loadConfig(root);
    };

    const good = make("compact_on_kv_pct = 80");
    expect(resolveCompactOnKvPct(good)).toBe(80);
    expect(auditSurface(good).filter((p) => p.where.includes("compact_on_kv_pct"))).toEqual([]);

    const bad = make("compact_on_kv_pct = 100");
    expect(resolveCompactOnKvPct(bad)).toBeUndefined();
    expect(auditSurface(bad).some((p) => p.where.includes("compact_on_kv_pct") && p.fatal)).toBe(true);
  });

  it("captures SSE engine telemetry into model_calls/audit, sends x-session-id on local endpoints, and compacts on KV pressure", async () => {
    const seenSessionHeaders: Array<string | undefined> = [];
    const seenClientSessionIds: Array<string | undefined> = [];
    const deletedSessions: string[] = [];
    let callIdx = 0;

    const server = http.createServer((req, res) => {
      if (req.method === "DELETE" && req.url?.startsWith("/v1/sessions/")) {
        deletedSessions.push(req.url);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      seenSessionHeaders.push(req.headers["x-augur-session-id"] as string | undefined);
      seenClientSessionIds.push(req.headers["x-session-id"] as string | undefined);
      req.resume();
      req.on("end", () => {
        callIdx++;
        const isLast = callIdx >= 3;
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "x-augur-session-id": "aug-sess-77",
          "x-augur-kv-used-pct": callIdx === 2 ? "86.0" : "42.0",
          "x-augur-moe-slots": "768",
        });
        res.write(": keep-alive\n\n");
        if (!isLast) {
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: `call_${callIdx}`,
                        type: "function",
                        function: { name: "read", arguments: JSON.stringify({ path: "big.txt" }) },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`
          );
          res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`);
        } else {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "All done." } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
        }
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            usage: { prompt_tokens: 1000 * callIdx, completion_tokens: 50 },
            augur_telemetry: { decode_tps: 41.5, dc_per_step: 209.3 },
          })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-kv-live-"));
    dirs.push(root);
    writeFileSync(join(root, "big.txt"), "line of context ".repeat(400) + "\n");
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      [
        `[endpoints.local]`,
        `url = "http://127.0.0.1:${port}/v1/chat/completions"`,
        `kind = "openai"`,
        `stream = true`,
        `[context]`,
        `max_context_tokens = 16000`,
        `compact_on_kv_pct = 80`,
        `[audit]`,
        `enabled = true`,
      ].join("\n") + "\n"
    );
    writeFileSync(
      join(root, ".gnomon", "roles.toml"),
      `[roles.implement]\nendpoint = "local"\nmodel = "qwen4"\ntools = ["read"]\nmax_steps = 8\nmax_steps_total = 8\n`
    );
    writeFileSync(join(root, ".gnomon", "tools.toml"), `[[tools]]\nname = "read"\ndescription = "read file"\n`);
    writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
    writeFileSync(join(root, ".gnomon", "system.md"), "You are helpful.\n");

    const config = loadConfig(root);
    const rec = await runTask(config, "read big.txt twice then finish", {
      role: "implement",
      trust: true,
      yes: true,
    });
    expect(rec.code).toBe(0);
    expect(rec.output).toContain("All done.");
    // Local endpoints send a consistent x-session-id from call 1; calls 2 and 3 also echo x-augur-session-id.
    expect(seenClientSessionIds[0]).toBeTruthy();
    expect(seenClientSessionIds).toEqual([seenClientSessionIds[0], seenClientSessionIds[0], seenClientSessionIds[0]]);
    expect(seenSessionHeaders).toEqual([undefined, "aug-sess-77", "aug-sess-77"]);
    expect(deletedSessions).toEqual(["/v1/sessions/aug-sess-77"]);
    // Telemetry persisted on model_calls received records.
    const recv = rec.volatile?.model_calls;
    expect(recv?.calls[0]?.engine_telemetry?.["x-augur-session-id"]).toBe("aug-sess-77");
    expect(recv?.calls[1]?.engine_telemetry?.["x-augur-kv-used-pct"]).toBe(86);
    expect(recv?.calls[0]?.engine_telemetry?.["augur_telemetry.decode_tps"]).toBe(41.5);
    // KV-pressure compaction fired before call 3 (after call 2 reported 86% >= 80%).
    expect(rec.counters?.model_calls?.trims.kv_pressure).toBe(1);
    expect(rec.counters?.model_calls?.calls[2]?.trim?.why).toBe("kv_pressure");
  });

  it("enforces KV-pressure compaction cooldown so sustained 90% KV on a shared GPU does not trim every step", async () => {
    let call = 0;
    const msgCounts: number[] = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        call++;
        try {
          const parsed = JSON.parse(body);
          if (Array.isArray(parsed.messages)) msgCounts.push(parsed.messages.length);
        } catch {}
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "x-augur-kv-used-pct": "90.00",
          "x-augur-kv-status": "pressure",
        });
        if (call <= 9) {
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: `c${call}`,
                        type: "function",
                        function: { name: "read", arguments: JSON.stringify({ path: `f${call}.txt` }) },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`
          );
        } else {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Done." }, finish_reason: "stop" }] })}\n\n`);
        }
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            augur_telemetry: { kv_used_pct: 90.0, kv_status: "pressure" },
            usage: { prompt_tokens: 1500, completion_tokens: 20 },
          })}\n\n`
        );
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-kv-cool-"));
    dirs.push(root);
    for (let i = 1; i <= 9; i++) writeFileSync(join(root, `f${i}.txt`), `file ${i}\n`.repeat(120));
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.local]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nkind = "openai"\nstream = true\n[context]\nmax_context_tokens = 16000\ncompact_on_kv_pct = 80\n[audit]\nenabled = true\n`
    );
    writeFileSync(
      join(root, ".gnomon", "roles.toml"),
      `[roles.implement]\nendpoint = "local"\nmodel = "qwen4"\ntools = ["read"]\nmax_steps = 12\nmax_steps_total = 12\n`
    );
    writeFileSync(join(root, ".gnomon", "tools.toml"), `[[tools]]\nname = "read"\ndescription = "read file"\n`);
    writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
    writeFileSync(join(root, ".gnomon", "system.md"), "You are helpful.\n");

    const rec = await runTask(loadConfig(root), "read f1..f9 then finish", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    // With 4-step cooldown + growth guard, 10 calls at sustained 90% KV compact at most twice (never 9/10).
    expect(rec.counters?.model_calls?.trims.kv_pressure ?? 0).toBeLessThanOrEqual(2);
    expect(Math.max(...msgCounts)).toBeGreaterThanOrEqual(8);
  });

  it("spillTailToolOutputsForKv preserves the prefix half byte-for-byte while compacting tail tool bloat", async () => {
    const { spillTailToolOutputsForKv } = await import("./prompt_loop.js");
    const big = "A".repeat(4000);
    const msgs: any[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "task" },
      { role: "assistant", content: "step 1" },
      { role: "tool", content: "EARLY_TOOL_" + big }, // index 3 < floor(8/2)=4 -> MUST stay untouched!
      { role: "assistant", content: "step 2" },
      { role: "tool", content: "TAIL_TOOL_" + big }, // index 5 -> compacted!
      { role: "assistant", content: "step 3" },
      { role: "tool", content: "LATEST_TOOL_" + big }, // index 7 (last) -> MUST stay untouched!
    ];
    const beforePrefix = msgs.slice(0, 4).map((m) => m.content);
    const res = spillTailToolOutputsForKv(msgs);
    expect(res.spilled).toBe(1);
    expect(res.firstModifiedIndex).toBe(5);
    expect(res.charsSaved).toBeGreaterThan(3000);
    expect(msgs.slice(0, 4).map((m) => m.content)).toEqual(beforePrefix);
    expect(msgs[5].content).toContain("[gnomon: compacted ");
    expect(msgs[7].content).toBe("LATEST_TOOL_" + big);
  });

  it("readSpecAcceptRate and readMeanEntropy parse Augur headers and telemetry payloads", async () => {
    const { readSpecAcceptRate, readMeanEntropy } = await import("./prompt_loop.js");
    expect(readSpecAcceptRate({ "x-augur-spec-accept": "0.62" })).toBeCloseTo(0.62);
    expect(readSpecAcceptRate({ "augur_telemetry.spec_accept_rate": 0.45 })).toBeCloseTo(0.45);
    expect(readSpecAcceptRate({ "x-augur-spec-accept": "1.5" })).toBeUndefined();
    expect(readMeanEntropy({ "x-augur-mean-entropy": "1.37" })).toBeCloseTo(1.37);
    expect(readMeanEntropy({ "augur_telemetry.mean_entropy": 0.42 })).toBeCloseTo(0.42);
    expect(readMeanEntropy({ "x-augur-mean-entropy": "-0.1" })).toBeUndefined();
  });

  it("chooseAdaptiveEffort allocates low effort on clean read-only exploration and restores deep effort on failures/edits", async () => {
    const { chooseAdaptiveEffort } = await import("./prompt_loop.js");
    expect(chooseAdaptiveEffort("high", [])).toBe("high");
    expect(chooseAdaptiveEffort("high", [{ name: "read", failed: false }, { name: "grep", failed: false }])).toBe("low");
    expect(chooseAdaptiveEffort("xhigh", [{ name: "glob", failed: false }])).toBe("low");
    expect(chooseAdaptiveEffort("high", [{ name: "read", failed: true }])).toBe("high");
    expect(chooseAdaptiveEffort("high", [{ name: "read", failed: false }, { name: "bash", failed: false }])).toBe("high");
    expect(chooseAdaptiveEffort("high", [{ name: "edit", failed: false }])).toBe("high");
    expect(chooseAdaptiveEffort("none", [{ name: "read", failed: false }])).toBe("none");
  });

  it("extractEngineTelemetry supports vendor-neutral engine/proxy/relay prefixes, negative deltas, custom prefixes, and denies credential headers", () => {
    const t = extractEngineTelemetry(
      {
        "x-engine-mode": "radix",
        "x-proxy-action": "rewritten",
        "x-proxy-tokens-saved": "-1197",
        "x-relay-enclave-pcr0": "abc123",
        "x-gateway-tier": "warm",
        "x-proxy-api-key": "MUST_NOT_CAPTURE",
        "x-relay-secret": "MUST_NOT_CAPTURE",
        authorization: "Bearer MUST_NOT_CAPTURE",
      },
      undefined,
      ["x-gateway-"]
    );
    expect(t).toEqual({
      "x-engine-mode": "radix",
      "x-proxy-action": "rewritten",
      "x-proxy-tokens-saved": -1197,
      "x-relay-enclave-pcr0": "abc123",
      "x-gateway-tier": "warm",
    });
  });

  it("sends configured session_header, echoes server session id, captures custom telemetry_prefixes, and validates endpoint gateway keys", async () => {
    const seenSessionHdrs: Array<string | undefined> = [];
    let call = 0;
    const server = http.createServer((req, res) => {
      seenSessionHdrs.push(req.headers["session-id"] as string | undefined);
      req.resume();
      req.on("end", () => {
        call++;
        res.writeHead(200, {
          "Content-Type": "application/json",
          "x-proxy-tokens-saved": call === 1 ? "-512" : "1024",
          "x-gateway-cache": "hit",
          "x-proxy-secret": "nope",
        });
        res.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: call === 1 ? "" : "done", ...(call === 1 ? { tool_calls: [{ id: "t1", type: "function", function: { name: "read", arguments: '{"path":"a.txt"}' } }] } : {}) }, finish_reason: call === 1 ? "tool_calls" : "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 10 },
        }));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-gw-seam-"));
    dirs.push(root);
    writeFileSync(join(root, "a.txt"), "hello\n");
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.gw]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nkind = "openai"\nstream = false\nsession_header = "session-id"\ntelemetry_prefixes = ["x-gateway-"]\n`
    );
    writeFileSync(join(root, ".gnomon", "roles.toml"), `[roles.implement]\nendpoint = "gw"\nmodel = "m"\ntools = ["read"]\nmax_steps = 4\n`);
    writeFileSync(join(root, ".gnomon", "tools.toml"), `[[tools]]\nname = "read"\ndescription = "read"\n`);
    writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
    writeFileSync(join(root, ".gnomon", "system.md"), "Be brief.\n");

    const cfg = loadConfig(root);
    expect(auditSurface(cfg).filter((p) => p.fatal)).toEqual([]);
    const rec = await runTask(cfg, "read a.txt", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect(seenSessionHdrs).toHaveLength(2);
    expect(seenSessionHdrs[0]).toBeTruthy();
    expect(seenSessionHdrs[1]).toBe(seenSessionHdrs[0]);
    const tele0 = rec.volatile?.model_calls?.calls[0]?.engine_telemetry;
    expect(tele0?.["x-proxy-tokens-saved"]).toBe(-512);
    expect(tele0?.["x-gateway-cache"]).toBe("hit");
    expect(tele0?.["x-proxy-secret"]).toBeUndefined();

    // Malformed / reserved gateway keys are fatal in auditSurface
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.bad]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nsession_header = "Authorization"\ntelemetry_prefixes = ["x-proxy-secret-"]\nproxy = "yes"\n`
    );
    const badProblems = auditSurface(loadConfig(root)).filter((p) => p.fatal && p.where.includes("[endpoints.bad]"));
    expect(badProblems.length).toBeGreaterThanOrEqual(3);
  });

  it("spillTailToolOutputsForKv uses keep-scoring to preserve failing traces and todo/note/task outputs", async () => {
    const { spillTailToolOutputsForKv } = await import("./prompt_loop.js");
    const pad = "ok line output\n".repeat(260);
    const failTrace = "exit: 1\nstdout:\n" + "noise\n".repeat(220) + "AssertionError: expected 42 got 41\n";
    const msgs: any[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "task" },
      { role: "assistant", content: "step 1" },
      { role: "tool", tool_name: "read", content: "EARLY_" + pad },
      { role: "tool", tool_name: "todo", content: "TODO_" + pad },
      { role: "tool", tool_name: "read", content: "PASS_READ_" + pad },
      { role: "tool", tool_name: "bash", content: failTrace },
      { role: "tool", tool_name: "read", content: "LATEST_" + pad },
    ];
    const res = spillTailToolOutputsForKv(msgs);
    expect(res.spilled).toBe(1);
    expect(res.protectedFailures).toBe(1);
    expect(msgs[4].content).toContain("TODO_");
    expect(msgs[5].content).toContain("[gnomon: compacted ");
    expect(msgs[6].content).toContain("AssertionError: expected 42 got 41");
    expect(msgs[7].content).toContain("LATEST_");
  });

  it("ETP v1 readers accept x-engine-* aliases and computeEngineSignalFrame reports Levels 0/1/2", async () => {
    const { computeEngineSignalFrame, inferAgentPhase } = await import("./prompt_loop.js");
    const tele = {
      "x-engine-kv-used-pct": "84.5",
      "x-engine-kv-status": "pressure",
      "x-engine-queue-depth": "2",
      "x-engine-queue-ms": "140",
      "x-engine-spec-accept-rate": "0.68",
      "x-engine-mean-entropy": "0.73",
    };
    const f2 = computeEngineSignalFrame({ telemetry: tele, promptTokens: 1000, cachedTokens: 800, editRetries: 1, verifyFailed: true });
    expect(f2).toMatchObject({
      telemetry_level: 2,
      kv_used_pct: 84.5,
      kv_status: "pressure",
      queue_depth: 2,
      queue_ms: 140,
      spec_accept_rate: 0.68,
      mean_entropy: 0.73,
      effective_cache_hit: 0.8,
      uncached_prefill_tokens: 200,
      edit_retries: 1,
      verify_failed: true,
    });
    const f1 = computeEngineSignalFrame({ promptTokens: 500, cachedTokens: 250 });
    expect(f1.telemetry_level).toBe(1);
    const f0 = computeEngineSignalFrame({ editRetries: 2 });
    expect(f0.telemetry_level).toBe(0);
    expect(inferAgentPhase("implement", [])).toBe("explore");
    expect(inferAgentPhase("implement", [{ name: "edit", failed: false }])).toBe("edit");
    expect(inferAgentPhase("implement", [{ name: "bash", failed: true }])).toBe("verify");
    expect(inferAgentPhase("verifier", [])).toBe("verify");
  });

  it("sends x-gnomon-cache-priority and x-gnomon-phase to local endpoints", async () => {
    const seen: Array<{ pri?: string; phase?: string }> = [];
    const server = http.createServer((req, res) => {
      seen.push({
        pri: req.headers["x-gnomon-cache-priority"] as string | undefined,
        phase: req.headers["x-gnomon-phase"] as string | undefined,
      });
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 50, completion_tokens: 5 },
        }));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-phase-"));
    dirs.push(root);
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(join(root, ".gnomon", "config.toml"), `[endpoints.local]\nurl = "http://127.0.0.1:${port}/v1/chat/completions"\nkind = "openai"\nstream = false\n`);
    writeFileSync(join(root, ".gnomon", "roles.toml"), `[roles.implement]\nendpoint = "local"\nmodel = "m"\ntools = []\nmax_steps = 2\n`);
    writeFileSync(join(root, ".gnomon", "tools.toml"), "");
    writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
    writeFileSync(join(root, ".gnomon", "system.md"), "Be brief.\n");

    const rec = await runTask(loadConfig(root), "hi", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect(seen).toEqual([{ pri: "pin", phase: "explore" }]);
  });
});
