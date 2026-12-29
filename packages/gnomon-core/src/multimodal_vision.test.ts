import { describe, it, expect, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectMcp, MAX_MCP_IMAGE_BYTES, parseMcpCallResult, type ImageAttachment } from "./mcp.js";
import { IMAGE_TOKENS_ESTIMATE, messageTokens } from "./message_tokens.js";
import { DEFAULT_MAX_VISION_FRAMES, maskObservations, pruneVisionFrames, type ObservationMeta } from "./context_hygiene.js";
import { buildResponsesPayload } from "./openai_responses.js";
import { callEndpoint, readVisionRefusal, type ChatMessage } from "./prompt_loop.js";
import { createSpillSink } from "./tools.js";
import type { RouteTarget } from "./config.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const TINY_PNG_B64 = TINY_PNG.toString("base64");
const TINY_PNG_SHA = createHash("sha256").update(TINY_PNG).digest("hex");

function makeImg(tag = "1", spillPath?: string): ImageAttachment {
  const bytes = Buffer.from(`img-${tag}`);
  return {
    mimeType: "image/png",
    data: bytes.toString("base64"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.byteLength,
    ...(spillPath ? { spillPath } : {}),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MCP image pass-through & validation", () => {
  it("preserves valid images with sha256, refuses invalid MIME and oversized payloads, and omits images for text-only", () => {
    const textOnly = parseMcpCallResult({ content: [{ type: "text", text: "hello" }], isError: false });
    expect(textOnly).toEqual({ content: "hello", isError: false });
    expect("images" in textOnly).toBe(false);

    const mixed = parseMcpCallResult({
      content: [
        { type: "text", text: "captured" },
        { type: "image", data: TINY_PNG_B64, mimeType: "image/png" },
        { type: "image", data: Buffer.from("<svg/>").toString("base64"), mimeType: "image/svg+xml" },
        { type: "image", data: Buffer.alloc(MAX_MCP_IMAGE_BYTES + 1).toString("base64"), mimeType: "image/png" },
      ],
    });
    expect(mixed.images).toHaveLength(1);
    expect(mixed.images![0]).toEqual({
      mimeType: "image/png",
      data: TINY_PNG_B64,
      sha256: TINY_PNG_SHA,
      bytes: TINY_PNG.byteLength,
    });
    expect(mixed.content).toContain(`sha256=${TINY_PNG_SHA.slice(0, 12)}`);
    expect(mixed.content).toContain('unsupported mimeType "image/svg+xml"');
    expect(mixed.content).toContain("invalid or oversized");
  });

  it("round-trips ImageContent over both stdio and Streamable HTTP MCP transports", async () => {
    const mockScript = [
      "let buf = '';",
      "process.stdin.on('data', (d) => {",
      "  buf += d.toString();",
      "  let nl;",
      "  while ((nl = buf.indexOf('\\n')) >= 0) {",
      "    const raw = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (!raw) continue;",
      "    const m = JSON.parse(raw);",
      "    if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2024-11-05', capabilities: {} } }) + '\\n');",
      "    else if (m.method === 'tools/list') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'shot', inputSchema: { type: 'object', properties: {} } }] } }) + '\\n');",
      `    else if (m.method === 'tools/call') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'ok' }, { type: 'image', data: '${TINY_PNG_B64}', mimeType: 'image/png' }] } }) + '\\n');`,
      "  }",
      "});",
    ].join("\n");

    const stdioReg = await connectMcp({
      pw: { command: process.execPath, args: ["-e", mockScript] },
    });
    try {
      const r = await stdioReg.call("mcp__pw__shot", {});
      expect(r.isError).toBe(false);
      expect(r.images).toHaveLength(1);
      expect(r.images![0]!.sha256).toBe(TINY_PNG_SHA);
    } finally {
      stdioReg.close();
    }

    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const m = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        if (m.method === "initialize") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }));
        } else if (m.method === "tools/list") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "shot", inputSchema: { type: "object", properties: {} } }] } }));
        } else {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: m.id,
              result: { content: [{ type: "image", data: TINY_PNG_B64, mimeType: "image/png" }] },
            })
          );
        }
      });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const port = (srv.address() as { port: number }).port;
    const httpReg = await connectMcp({
      pw: { transport: "http", url: `http://127.0.0.1:${port}/mcp` },
    });
    try {
      const r = await httpReg.call("mcp__pw__shot", {});
      expect(r.isError).toBe(false);
      expect(r.images?.[0]?.sha256).toBe(TINY_PNG_SHA);
    } finally {
      httpReg.close();
      await new Promise<void>((ok) => srv.close(() => ok()));
    }
  });
});

describe("vision frame hygiene, token accounting, and binary spill", () => {
  it("charges IMAGE_TOKENS_ESTIMATE per image, prunes oldest frames with provenance, and drops images on mask", () => {
    const img1 = makeImg("1", ".gnomon-out/s/001-shot.png");
    const img2 = makeImg("2", ".gnomon-out/s/002-shot.png");
    const img3 = makeImg("3", ".gnomon-out/s/003-shot.png");

    expect(messageTokens({ content: "abcd" })).toBe(1);
    expect(messageTokens({ content: "abcd", images: [img1, img2] })).toBe(1 + 2 * IMAGE_TOKENS_ESTIMATE);

    const working: ChatMessage[] = [
      { role: "tool", content: "shot 1", images: [img1], tool_call_id: "c1", tool_name: "shot" },
      { role: "tool", content: "shot 2", images: [img2], tool_call_id: "c2", tool_name: "shot" },
      { role: "tool", content: "shot 3", images: [img3], tool_call_id: "c3", tool_name: "shot" },
    ];
    expect(DEFAULT_MAX_VISION_FRAMES).toBe(2);
    const pruned = pruneVisionFrames(working, 2);
    expect(pruned).toEqual({ evicted: 1, tokens_saved: IMAGE_TOKENS_ESTIMATE });
    expect(working[0]!.images).toBeUndefined();
    expect(working[0]!.content).toContain(img1.sha256.slice(0, 12));
    expect(working[0]!.content).toContain(".gnomon-out/s/001-shot.png");
    expect(working[1]!.images).toEqual([img2]);
    expect(working[2]!.images).toEqual([img3]);

    // maskObservations reclaims image token weight and strips images from masked placeholders
    const meta = new WeakMap<ChatMessage, ObservationMeta>();
    meta.set(working[1]!, { tool: "shot", describe: "shot 2", digest: "aaaaaaaa", status: "ok", bytes: 6, failed: false, seq: 2 });
    const batch = maskObservations(
      working,
      meta,
      { at_fill: 0.1, keep_last: 1, batch: 1 },
      1000,
      0
    );
    expect(batch).not.toBeNull();
    expect(batch!.tokens_saved).toBeGreaterThanOrEqual(IMAGE_TOKENS_ESTIMATE - 50);
    expect(working[1]!.images).toBeUndefined();
    expect(working[1]!.content).toContain("[gnomon masked]");
  });

  it("writes binary vision frames safely under .gnomon-out via SpillSink.writeBinary", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-spill-bin-"));
    try {
      const sink = createSpillSink(root, "sess-1");
      const rel = sink.writeBinary!(TINY_PNG, "mcp__pw__shot", "PNG");
      expect(rel).toMatch(/^\.gnomon-out\/sess-1\/001-mcp__pw__shot\.png$/);
      const abs = join(root, rel!);
      expect(existsSync(abs)).toBe(true);
      expect(readFileSync(abs).equals(TINY_PNG)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("multimodal wire payloads & vision_unsupported degradation", () => {
  it("encodes /v1/responses input_image blocks and omits them when vision=false", () => {
    const img = makeImg("r");
    const target: RouteTarget = {
      model: "gpt-4o",
      temperature: 0.2,
      top_p: 0.9,
      url: "https://api.example.com/v1/responses",
      kind: "openai",
    };
    const msgs: ChatMessage[] = [
      { role: "user", content: "inspect", images: [img] },
      { role: "tool", content: "shot", tool_call_id: "call_1", images: [img] },
    ];
    const p = buildResponsesPayload(target, msgs, [], false, `${target.url}|${target.model}`) as {
      input: Array<{ content?: unknown; output?: unknown }>;
    };
    expect(Array.isArray(p.input[0]!.content)).toBe(true);
    expect((p.input[0]!.content as Array<{ type: string }>)[1]!.type).toBe("input_image");
    expect(Array.isArray(p.input[1]!.output)).toBe(true);
    expect((p.input[1]!.output as Array<{ type: string }>)[1]!.type).toBe("input_image");

    const pOff = buildResponsesPayload({ ...target, vision: false }, msgs, [], false, `${target.url}|${target.model}`) as {
      input: Array<{ content?: unknown; output?: unknown }>;
    };
    expect(pOff.input[0]!.content).toBe("inspect");
    expect(pOff.input[1]!.output).toBe("shot");
  });

  it("keeps OpenAI tool runs contiguous, sends Ollama images[], and degrades on HTTP 400 vision refusal", async () => {
    const img = makeImg("w");
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const openaiTarget: RouteTarget = {
      model: "qwen-vl",
      temperature: 0.2,
      top_p: 0.9,
      url: "https://api.example.com/v1/chat/completions",
      kind: "openai",
      stream: false,
    };
    await callEndpoint(
      openaiTarget,
      [
        { role: "user", content: "check ui" },
        { role: "assistant", content: "", tool_calls: [{ id: "t1", type: "function", function: { name: "a", arguments: "{}" } }, { id: "t2", type: "function", function: { name: "b", arguments: "{}" } }] },
        { role: "tool", content: "first", tool_call_id: "t1", tool_name: "a", images: [img] },
        { role: "tool", content: "second", tool_call_id: "t2", tool_name: "b" },
      ],
      [],
      5000
    );
    const sent = bodies[0]!.messages as Array<{ role: string; content: unknown; tool_call_id?: string }>;
    // Contiguous tool run preserved: assistant -> tool(t1) -> tool(t2) -> synthetic user(image_url)
    expect(sent.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "user"]);
    expect(sent[2]!.content).toBe("first");
    expect(sent[3]!.content).toBe("second");
    expect(Array.isArray(sent[4]!.content)).toBe(true);
    expect((sent[4]!.content as Array<{ type: string }>)[1]!.type).toBe("image_url");

    // Ollama uses native message.images array of raw base64 strings
    const ollamaBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        ollamaBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ message: { content: "ok" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );
    await callEndpoint(
      { model: "qwen3-vl", temperature: 0.2, top_p: 0.9, url: "http://127.0.0.1:11434/api/chat", kind: "ollama" },
      [{ role: "user", content: "see", images: [img] }],
      [],
      5000
    );
    expect((ollamaBodies[0]!.messages as Array<{ images?: string[] }>)[0]!.images).toEqual([img.data]);

    // Vision refusal detection & single retry without images
    expect(readVisionRefusal(400, "model does not support image_url inputs")).toBe(true);
    expect(readVisionRefusal(500, "model does not support image_url inputs")).toBe(false);
    let attempts = 0;
    const retryBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        attempts++;
        retryBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (attempts === 1) {
          return new Response(JSON.stringify({ error: "multimodal image_url is not supported by this model" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: "fallback-ok" }, finish_reason: "stop" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );
    const res = await callEndpoint(
      {
        model: "text-only-model-unique",
        temperature: 0.2,
        top_p: 0.9,
        url: "https://api.example.com/v1/chat/completions",
        kind: "openai",
        stream: false,
      },
      [{ role: "user", content: "hi", images: [img] }],
      [],
      5000
    );
    expect(res.code).toBe(0);
    expect(res.visionRefused).toBe(true);
    expect(attempts).toBe(2);
    expect(Array.isArray((retryBodies[0]!.messages as Array<{ content: unknown }>)[0]!.content)).toBe(true);
    expect((retryBodies[1]!.messages as Array<{ content: unknown }>)[0]!.content).toBe("hi");
  });
});
