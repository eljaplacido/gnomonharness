import { describe, expect, it, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kindFromUrl, loadConfig, probeEndpointAuth } from "./config.js";
import { buildResponsesPayload, classifyStreamBody, isReasoningByDefaultModel, isResponsesUrl, openAiModelsUrl, parseOpenAiModelIds, parseResponsesObject, readResponsesStream } from "./openai_responses.js";
import { runTask } from "./prompt_loop.js";

const servers: Server[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((res) => s.close(() => res()))));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("openai_responses", () => {
  it("recognizes /responses URLs as openai endpoints", () => {
    expect(isResponsesUrl("https://api.openai.com/v1/responses")).toBe(true);
    expect(isResponsesUrl("https://opencode.ai/zen/go/v1/responses?foo=1")).toBe(true);
    expect(isResponsesUrl("https://api.openai.com/v1/chat/completions")).toBe(false);
    expect(isResponsesUrl("http://127.0.0.1:11434/api/chat")).toBe(false);
    expect(kindFromUrl("https://api.openai.com/v1/responses")).toBe("openai");
    expect(kindFromUrl("https://opencode.ai/zen/go/v1/responses")).toBe("openai");
  });

  it("builds /v1/responses payloads with reasoning, origin-scoped replay, and omits sampling when reasoning is active", () => {
    const self = "https://api.openai.com/v1/responses|gpt-6-luna";
    const payload = buildResponsesPayload(
      {
        model: "gpt-6-luna",
        url: "https://api.openai.com/v1/responses",
        kind: "openai",
        reasoningEffort: "high",
        maxTokens: 32768,
        temperature: 0.2,
        top_p: 0.9,
      } as any,
      [
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
        {
          role: "assistant",
          content: "",
          origin: self,
          responses_reasoning: [{ type: "reasoning", id: "rs_1", summary: [], encrypted_content: "ENC1" }],
          tool_calls: [{ id: "call_1", type: "function", function: { name: "read", arguments: '{"path":"a.txt"}' } }],
        },
        {
          role: "assistant",
          content: "other origin",
          origin: "https://other/v1/responses|other",
          responses_reasoning: [{ type: "reasoning", id: "rs_2", encrypted_content: "DROP_ME" }],
        },
        { role: "tool", content: "hello", tool_call_id: "call_1" },
      ],
      [{ type: "function", function: { name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } } }],
      true,
      self
    );

    expect(payload.model).toBe("gpt-6-luna");
    expect(payload.reasoning).toEqual({ effort: "high" });
    expect(payload.max_output_tokens).toBe(32768);
    expect(payload.temperature).toBeUndefined();
    expect(payload.top_p).toBeUndefined();
    expect(payload.include).toEqual(["reasoning.encrypted_content"]);
    expect(payload.store).toBe(false);
    expect(payload.stream).toBe(true);
    expect(payload.tools).toEqual([
      { type: "function", name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } }, strict: false },
    ]);
    const input = payload.input as Array<Record<string, unknown>>;
    expect(input.map((i) => i.type ?? i.role)).toEqual([
      "developer",
      "user",
      "reasoning",
      "function_call",
      "message",
      "function_call_output",
    ]);
    expect(input[2]).toEqual({ type: "reasoning", id: "rs_1", summary: [], encrypted_content: "ENC1" });
    expect(JSON.stringify(payload)).not.toContain("DROP_ME");
  });

  it("parses completed response objects including reasoning items, tool calls, and usage detail", () => {
    const parsed = parseResponsesObject(
      {
        id: "resp_1",
        output: [
          { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "checking file" }], encrypted_content: "ENC" },
          { type: "function_call", call_id: "call_99", name: "read", arguments: '{"path":"x.txt"}' },
        ],
        usage: {
          input_tokens: 1200,
          output_tokens: 50,
          input_tokens_details: { cached_tokens: 1000, cache_write_tokens: 190 },
          output_tokens_details: { reasoning_tokens: 30 },
        },
      },
      { url: "https://api.openai.com/v1/responses", model: "gpt-6-luna" },
      (raw) => raw.map((r: any) => ({ id: r.id, name: r.function.name, args: JSON.parse(r.function.arguments) }))
    );

    expect(parsed.finishReason).toBe("tool_calls");
    expect(parsed.reasoning).toBe("checking file");
    expect(parsed.responsesReasoning).toEqual([{ type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "checking file" }], encrypted_content: "ENC" }]);
    expect(parsed.origin).toBe("https://api.openai.com/v1/responses|gpt-6-luna");
    expect(parsed.usage).toEqual({ input: 1200, output: 50 });
    expect(parsed.usageDetail).toEqual({ cached: 1000, cacheWrite: 190, reasoning: 30 });
    expect(parsed.rawToolCalls).toHaveLength(1);
  });

  it("reads SSE streams and maps mid-stream rate_limit_exceeded to status 429", async () => {
    const enc = new TextEncoder();
    const okStream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(enc.encode('data: {"type":"response.output_text.delta","delta":"O"}\n\n'));
        ctrl.enqueue(enc.encode('data: {"type":"response.completed","response":{"id":"r1","output":[{"type":"message","content":[{"type":"output_text","text":"OK"}]}]}}\n\n'));
        ctrl.close();
      },
    });
    let firstTokens = 0;
    let chunks = 0;
    const ok = await readResponsesStream(okStream, () => { chunks++; }, () => { firstTokens++; });
    expect(ok.complete).toBe(true);
    expect(ok.response?.id).toBe("r1");
    expect(chunks).toBeGreaterThanOrEqual(2);
    expect(firstTokens).toBe(1);

    const rlStream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(enc.encode('data: {"type":"error","error":{"type":"requests","code":"rate_limit_exceeded","message":"Rate limit reached"}}\n\n'));
        ctrl.close();
      },
    });
    const rl = await readResponsesStream(rlStream, () => {});
    expect(rl.complete).toBe(true);
    expect(rl.error?.status).toBe(429);
  });

  it("runs a 2-turn tool loop against a mock /v1/responses server and replays encrypted reasoning on turn 2", async () => {
    const seen: Array<Record<string, any>> = [];
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const j = JSON.parse(body);
        seen.push(j);
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (seen.length === 1) {
          res.write('data: {"type":"response.function_call_arguments.delta","delta":"{"}\n\n');
          res.end(
            `data: ${JSON.stringify({
              type: "response.completed",
              response: {
                id: "r1",
                output: [
                  { type: "reasoning", id: "rs_turn1", summary: [], encrypted_content: "ENCRYPTED_BLOB_1" },
                  { type: "function_call", call_id: "call_abc", name: "read", arguments: '{"path":"a.txt"}' },
                ],
                usage: {
                  input_tokens: 100,
                  output_tokens: 20,
                  input_tokens_details: { cached_tokens: 0, cache_write_tokens: 95 },
                  output_tokens_details: { reasoning_tokens: 12 },
                },
              },
            })}\n\n`
          );
        } else {
          res.write('data: {"type":"response.output_text.delta","delta":"HELLO"}\n\n');
          res.end(
            `data: ${JSON.stringify({
              type: "response.completed",
              response: {
                id: "r2",
                output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "HELLO_FILE" }] }],
                usage: {
                  input_tokens: 150,
                  output_tokens: 15,
                  input_tokens_details: { cached_tokens: 95, cache_write_tokens: 50 },
                  output_tokens_details: { reasoning_tokens: 8 },
                },
              },
            })}\n\n`
          );
        }
      });
    });
    servers.push(srv);
    await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
    const port = (srv.address() as any).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-resp-"));
    dirs.push(root);
    writeFileSync(join(root, "a.txt"), "HELLO_FILE\n");
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[defaults]\nmax_tokens = 4096\nmax_context_tokens = 128000\nstream = true\n\n` +
        `[endpoints.target]\nurl = "http://127.0.0.1:${port}/v1/responses"\nkind = "openai"\nstream = true\n`
    );
    writeFileSync(
      join(root, ".gnomon", "roles.toml"),
      `[roles.implement]\nmodel = "gpt-6-luna"\nendpoint = "target"\nreasoning_effort = "high"\ntools = ["read"]\nmax_steps = 4\n`
    );
    writeFileSync(join(root, ".gnomon", "system.md"), "be brief\n");
    writeFileSync(join(root, ".gnomon", "tools.toml"), `[[tools]]\nname = "read"\ndescription = "Read a file."\nenabled = true\n`);

    const config = loadConfig(root);
    const out = await runTask(config, "Read a.txt", { role: "implement", yes: true });

    expect(out.code).toBe(0);
    expect(out.output).toContain("HELLO_FILE");
    expect(seen).toHaveLength(2);
    expect(seen[0]!.temperature).toBeUndefined();
    expect(seen[0]!.reasoning).toEqual({ effort: "high" });
    const turn2Input = seen[1]!.input as Array<Record<string, unknown>>;
    expect(turn2Input.some((i) => i.type === "reasoning" && i.encrypted_content === "ENCRYPTED_BLOB_1")).toBe(true);
    expect(turn2Input.some((i) => i.type === "function_call_output" && i.call_id === "call_abc")).toBe(true);
    const measured = (out as unknown as { volatile: { model_calls: Record<string, any> } }).volatile.model_calls;
    expect(measured.cached_tokens).toBe(95);
    expect(measured.cache_write_tokens).toBe(145);
    expect(measured.reasoning_tokens).toBe(20);
  });

  it("streams /v1/responses SSE even when a gateway omits or mislabels Content-Type, and keeps JSON fallback intact", async () => {
    const enc = new TextEncoder();
    const makeStream = (text: string) =>
      new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(enc.encode(text));
          ctrl.close();
        },
      });

    // Unit-level classification: missing or text/plain Content-Type with SSE payload -> isSse=true with full replay
    const sseNoHeader = await classifyStreamBody(makeStream("event: response.created\ndata: {\"id\":\"r1\"}\n\n"), "");
    expect(sseNoHeader.isSse).toBe(true);
    expect(await new Response(sseNoHeader.body).text()).toContain("event: response.created");

    const sseOctet = await classifyStreamBody(makeStream("data: {\"type\":\"response.completed\"}\n\n"), "application/octet-stream");
    expect(sseOctet.isSse).toBe(true);

    const jsonNoHeader = await classifyStreamBody(makeStream('{"id":"r2","output":[]}'), "");
    expect(jsonNoHeader.isSse).toBe(false);
    expect(JSON.parse(await new Response(jsonNoHeader.body).text())).toEqual({ id: "r2", output: [] });

    // End-to-end mock /v1/responses server that omits Content-Type on a streamed SSE reply
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.statusCode = 200;
        res.removeHeader("Content-Type");
        res.write('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"ASTRA"}\n\n');
        res.end(
          `data: ${JSON.stringify({
            type: "response.completed",
            response: {
              id: "r_noct",
              output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ASTRA_OK" }] }],
              usage: { input_tokens: 40, output_tokens: 5 },
            },
          })}\n\n`
        );
      });
    });
    servers.push(srv);
    await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
    const port = (srv.address() as any).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-resp-noct-"));
    dirs.push(root);
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[defaults]\nmax_tokens = 4096\nmax_context_tokens = 128000\nstream = true\n\n` +
        `[endpoints.target]\nurl = "http://127.0.0.1:${port}/backend-api/codex/responses"\nkind = "openai"\nstream = true\n`
    );
    writeFileSync(
      join(root, ".gnomon", "roles.toml"),
      `[roles.implement]\nmodel = "gpt-6.3-astra"\nendpoint = "target"\ntools = []\nmax_steps = 2\n`
    );
    writeFileSync(join(root, ".gnomon", "system.md"), "be brief\n");
    writeFileSync(join(root, ".gnomon", "tools.toml"), "");

    const out = await runTask(loadConfig(root), "Say hi", { role: "implement", yes: true });
    expect(out.code).toBe(0);
    expect(out.output).toContain("ASTRA_OK");
  });

  it("derives /models and probeEndpointAuth payload correctly for /v1/responses endpoints", async () => {
    expect(openAiModelsUrl("https://api.openai.com/v1/responses")).toBe("https://api.openai.com/v1/models");
    expect(openAiModelsUrl("https://api.openai.com/v1/chat/completions")).toBe("https://api.openai.com/v1/models");

    let captured: Record<string, unknown> | null = null;
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        captured = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "r_probe", output: [] }));
      });
    });
    servers.push(srv);
    await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
    const port = (srv.address() as any).port;

    const probe = await probeEndpointAuth({ url: `http://127.0.0.1:${port}/v1/responses`, kind: "openai" }, "gpt-6.3-astra");
    expect(probe.ok).toBe(true);
    expect(captured).toMatchObject({ model: "gpt-6.3-astra", input: "hi", max_output_tokens: 16, store: false, stream: true });
    expect((captured as Record<string, unknown> | null)?.messages).toBeUndefined();
  });

  it("omits temperature/top_p on reasoning-by-default models when reasoning_effort is unset, and parses SIWC models[].slug", () => {
    expect(isReasoningByDefaultModel("gpt-6.3-astra")).toBe(true);
    expect(isReasoningByDefaultModel("o3-mini")).toBe(true);
    expect(isReasoningByDefaultModel("gpt-4.1")).toBe(false);

    // Default reviewer role (temperature=0.2, top_p=0.9, no reasoning_effort) on gpt-6.3-astra: must omit sampling
    const astra = buildResponsesPayload(
      { model: "gpt-6.3-astra", url: "https://api.openai.com/v1/responses", kind: "openai", maxTokens: 4096, temperature: 0.2, top_p: 0.9 } as any,
      [{ role: "user", content: "review" }],
      [],
      true,
      "self"
    );
    expect(astra.temperature).toBeUndefined();
    expect(astra.top_p).toBeUndefined();
    expect(astra.store).toBe(false);
    expect(astra.stream).toBe(true);

    // Explicit reasoning_effort = "none" allows sampling; non-reasoning model allows sampling
    const astraNone = buildResponsesPayload(
      { model: "gpt-6.3-astra", url: "https://api.openai.com/v1/responses", kind: "openai", reasoningEffort: "none", temperature: 0.2, top_p: 0.9 } as any,
      [{ role: "user", content: "review" }],
      [],
      true,
      "self"
    );
    expect(astraNone.reasoning).toEqual({ effort: "none" });
    expect(astraNone.temperature).toBe(0.2);
    expect(astraNone.top_p).toBe(0.9);

    // SIWC /v1/models discovery format alongside Platform data[].id and Ollama models[].name
    expect(
      parseOpenAiModelIds({
        models: [
          { slug: "gpt-6.3-astra", display_name: "GPT-6.3 Astra", visibility: "list" },
          { slug: "internal-hidden", visibility: "hide" },
        ],
      })
    ).toEqual(["gpt-6.3-astra"]);
    expect(parseOpenAiModelIds({ data: [{ id: "gpt-6-luna" }] })).toEqual(["gpt-6-luna"]);
  });

  it("sets prompt_cache_key when supplied and omits it when promptCache is false", () => {
    const withKey = buildResponsesPayload(
      { model: "gpt-6-luna", url: "https://api.openai.com/v1/responses", kind: "openai", maxTokens: 4096 } as any,
      [{ role: "user", content: "hello" }],
      [],
      true,
      "self",
      "sess_abc123"
    );
    expect(withKey.prompt_cache_key).toBe("sess_abc123");

    const disabled = buildResponsesPayload(
      { model: "gpt-6-luna", url: "https://api.openai.com/v1/responses", kind: "openai", maxTokens: 4096, promptCache: false } as any,
      [{ role: "user", content: "hello" }],
      [],
      true,
      "self",
      "sess_abc123"
    );
    expect(disabled.prompt_cache_key).toBeUndefined();
  });

  it("recovers once from HTTP 400 prompt_cache_key refusal and increments counters.prompt_cache_refused", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const parsed = JSON.parse(body || "{}") as Record<string, unknown>;
        seen.push(parsed);
        if (seen.length === 1) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Unknown parameter: 'prompt_cache_key'." } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: "resp_ok",
          output: [{ type: "message", content: [{ type: "output_text", text: "recovered" }] }],
          usage: { input_tokens: 20, output_tokens: 4 },
        }));
      });
    });
    servers.push(srv);
    await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
    const port = (srv.address() as any).port;

    const root = mkdtempSync(join(tmpdir(), "gnomon-resp-pck-"));
    dirs.push(root);
    mkdirSync(join(root, ".gnomon"), { recursive: true });
    writeFileSync(
      join(root, ".gnomon", "config.toml"),
      `[endpoints.r]\nurl = "http://127.0.0.1:${port}/v1/responses"\nkind = "openai"\nstream = false\n`
    );
    writeFileSync(join(root, ".gnomon", "roles.toml"), `[roles.implement]\nendpoint = "r"\nmodel = "strict-resp-model"\ntools = []\nmax_steps = 2\n`);
    writeFileSync(join(root, ".gnomon", "tools.toml"), "");
    writeFileSync(join(root, ".gnomon", "policy.toml"), `[approval]\ngate = "never"\n`);
    writeFileSync(join(root, ".gnomon", "system.md"), "Be brief.\n");

    const rec = await runTask(loadConfig(root), "hi", { role: "implement", trust: true, yes: true });
    expect(rec.code).toBe(0);
    expect(rec.output).toContain("recovered");
    expect(seen).toHaveLength(2);
    expect(typeof seen[0]!.prompt_cache_key).toBe("string");
    expect(seen[1]!.prompt_cache_key).toBeUndefined();
    expect(rec.counters?.prompt_cache_refused).toBe(1);
  });
});
