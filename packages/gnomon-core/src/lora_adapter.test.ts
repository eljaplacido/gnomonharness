/**
 * gnomon-core: governed LoRA adapter tests (CONTRACTS §65).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  ADAPTER_SHA256_RE,
  ADAPTER_WEIGHT_FILENAME,
  auditSurface,
  loadConfig,
  resolveAdapterWeightFile,
  routeRole,
  sha256FileHex,
} from "./config.js";
import { resolvedTargetRecord, runTask } from "./prompt_loop.js";

const FIXTURE = JSON.parse(
  readFileSync(resolve(__dirname, "../../../conformance/lora_adapter.json"), "utf-8")
);

let root: string;
let servers: Server[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gnomon-lora-"));
});

afterEach(async () => {
  for (const s of servers) {
    await new Promise<void>((res) => s.close(() => res()));
  }
  servers = [];
  rmSync(root, { recursive: true, force: true });
});

function writeSurface(opts: {
  endpointUrl?: string;
  endpointKind?: string;
  roleExtra?: string;
}) {
  const gdir = join(root, ".gnomon");
  mkdirSync(gdir, { recursive: true });
  writeFileSync(
    join(gdir, "config.toml"),
    `[defaults]\nmax_tokens = 1024\n\n[endpoints.sglang]\nurl = "${opts.endpointUrl ?? "http://127.0.0.1:30000/v1/chat/completions"}"\nkind = "${opts.endpointKind ?? "openai"}"\n\n[audit]\nenabled = true\n`,
    "utf-8"
  );
  writeFileSync(
    join(gdir, "roles.toml"),
    `[roles.implement]\nmodel = "Qwen/Qwen2.5-Coder-14B-Instruct"\nendpoint = "sglang"\ntools = ["read"]\nmax_steps = 4\n${opts.roleExtra ?? ""}`,
    "utf-8"
  );
  writeFileSync(
    join(gdir, "tools.toml"),
    `[[tools]]\nname = "read"\ndescription = "Read a file"\nenabled = true\n`,
    "utf-8"
  );
  writeFileSync(
    join(gdir, "policy.toml"),
    `[approval]\ngate = "never"\n[sandbox]\nlevel = "off"\n`,
    "utf-8"
  );
  writeFileSync(join(gdir, "system.md"), "You are a test agent.\n", "utf-8");
}

async function mockOpenAI(): Promise<{ url: string; seenModels: string[] }> {
  const seenModels: string[] = [];
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
        if (typeof body.model === "string") seenModels.push(body.model);
      } catch {
        // ignore
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "cmpl-1",
          object: "chat.completion",
          model: seenModels[seenModels.length - 1] ?? "mock",
          choices: [{ index: 0, message: { role: "assistant", content: "done" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        })
      );
    });
  });
  servers.push(srv);
  await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { url: `http://127.0.0.1:${port}/v1/chat/completions`, seenModels };
}

describe("governed LoRA adapters (CONTRACTS §65)", () => {
  it("matches conformance/lora_adapter.json constants", () => {
    expect(ADAPTER_WEIGHT_FILENAME).toBe(FIXTURE.default_weight_filename);
    expect(ADAPTER_SHA256_RE.source).toBe(FIXTURE.sha256_regex);
    expect(FIXTURE.role_keys).toEqual(["adapter", "adapter_path", "adapter_sha256"]);
    expect(FIXTURE.session_start_keys).toEqual(["adapter", "base_model", "adapter_sha256"]);
  });

  it("is opt-in and emits zero adapter fields when undeclared", () => {
    writeSurface({});
    const cfg = loadConfig(root);
    expect(auditSurface(cfg).filter((p) => p.fatal)).toEqual([]);
    const route = routeRole(cfg, "implement");
    expect(route.target.model).toBe("Qwen/Qwen2.5-Coder-14B-Instruct");
    expect(route.target.adapter).toBeUndefined();
    expect(route.target.baseModel).toBeUndefined();
    expect(route.target.adapterSha256).toBeUndefined();
    const rec = resolvedTargetRecord(cfg, route.target);
    expect("adapter" in rec).toBe(false);
    expect("base_model" in rec).toBe(false);
    expect("adapter_sha256" in rec).toBe(false);
  });

  it("verifies local adapter_model.safetensors SHA-256 and fails closed on 1-byte tamper", () => {
    const adapterDir = join(root, "adapters", "impl-v1");
    mkdirSync(adapterDir, { recursive: true });
    const weights = join(adapterDir, ADAPTER_WEIGHT_FILENAME);
    const bytes = Buffer.from("fake-safetensors-weights-v1");
    writeFileSync(weights, bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    expect(sha256FileHex(weights)).toBe(sha);
    expect(resolveAdapterWeightFile(root, "adapters/impl-v1")).toBe(weights);

    writeSurface({
      roleExtra: `adapter = "gnomon-impl-r16"\nadapter_path = "adapters/impl-v1"\nadapter_sha256 = "${sha}"\n`,
    });
    const okCfg = loadConfig(root);
    expect(auditSurface(okCfg).filter((p) => p.fatal)).toEqual([]);

    // Flip 1 byte -> must fail closed (fatal = true)
    writeFileSync(weights, Buffer.from("fake-safetensors-weights-v2"));
    const tampered = auditSurface(loadConfig(root)).filter((p) => p.fatal);
    expect(tampered.length).toBeGreaterThan(0);
    expect(tampered.some((p) => p.problem.includes("adapter_sha256 mismatch"))).toBe(true);
  });

  it("rejects missing adapter_path, malformed sha256, and orphan adapter_sha256; warns on Ollama", () => {
    writeSurface({ roleExtra: `adapter_sha256 = "${"a".repeat(64)}"\n` });
    expect(auditSurface(loadConfig(root)).some((p) => p.fatal && p.problem.includes("requires `adapter`"))).toBe(true);

    writeSurface({ roleExtra: `adapter = "x"\nadapter_sha256 = "not-hex"\n` });
    expect(auditSurface(loadConfig(root)).some((p) => p.fatal && p.problem.includes("64-character hex"))).toBe(true);

    writeSurface({ roleExtra: `adapter = "x"\nadapter_path = "adapters/missing"\n` });
    expect(auditSurface(loadConfig(root)).some((p) => p.fatal && p.problem.includes("not found"))).toBe(true);

    writeSurface({
      endpointUrl: "http://127.0.0.1:11434/api/chat",
      endpointKind: "ollama",
      roleExtra: `adapter = "gnomon-impl-r16"\n`,
    });
    const ollCfg = loadConfig(root);
    const ollProblems = auditSurface(ollCfg);
    expect(ollProblems.some((p) => !p.fatal && p.problem.includes("Ollama"))).toBe(true);
    expect(routeRole(ollCfg, "implement").target.model).toBe("Qwen/Qwen2.5-Coder-14B-Instruct");
  });

  it("routes wire model = adapter on OpenAI server and records provenance in session_start", async () => {
    const { url, seenModels } = await mockOpenAI();
    const sha = "b".repeat(64);
    writeSurface({
      endpointUrl: url,
      roleExtra: `adapter = "gnomon-impl-r16"\nadapter_sha256 = "${sha}"\n`,
    });
    const cfg = loadConfig(root);
    const route = routeRole(cfg, "implement");
    expect(route.target.model).toBe("gnomon-impl-r16");
    expect(route.target.baseModel).toBe("Qwen/Qwen2.5-Coder-14B-Instruct");
    expect(resolvedTargetRecord(cfg, route.target)).toMatchObject({
      model: "gnomon-impl-r16",
      adapter: "gnomon-impl-r16",
      base_model: "Qwen/Qwen2.5-Coder-14B-Instruct",
      adapter_sha256: sha,
    });

    const prevCwd = process.cwd();
    process.chdir(root);
    try {
      const res = await runTask(cfg, "say done", { role: "implement", yes: true, trust: true });
      expect(res.stop_reason).toBe("answered");
      expect(seenModels).toEqual(["gnomon-impl-r16"]);
    } finally {
      process.chdir(prevCwd);
    }
  });
});
