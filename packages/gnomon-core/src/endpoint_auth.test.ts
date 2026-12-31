/**
 * gnomon-core: tests for api_key_cmd, auth_header, auth_scheme, and AWS SigV4 wiring.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, probeEndpointAuth, routeRole } from "./config.js";
import {
  applyEndpointAuthHeaders,
  clearApiKeyCmdCache,
  resolveApiKeyCmd,
  resolveEndpointAuthWithRenewal,
  runApiKeyRefreshCmd,
  splitCmdArgv,
} from "./endpoint_auth.js";

describe("endpoint_auth", () => {
  beforeEach(() => {
    clearApiKeyCmdCache();
  });

  it("splits argv without shell expansion", () => {
    expect(splitCmdArgv('echo "hello world"')).toEqual(["echo", "hello world"]);
    expect(splitCmdArgv("node -e 'process.stdout.write(\"tok\")'")).toEqual([
      "node",
      "-e",
      'process.stdout.write("tok")',
    ]);
    expect(
      splitCmdArgv('C:\\hostedtoolcache\\windows\\node\\node.exe -e "hi \\"there\\""', "win32")
    ).toEqual(["C:\\hostedtoolcache\\windows\\node\\node.exe", "-e", 'hi "there"']);
    expect(() => splitCmdArgv('echo "unterminated')).toThrow(/unterminated/);
  });

  it("caches api_key_cmd output within TTL and refreshes on demand", () => {
    const cmd = `${process.execPath} -e "process.stdout.write(String(Math.random()))"`;
    const first = resolveApiKeyCmd(cmd, { ttlMs: 60_000, now: 1_000 });
    const second = resolveApiKeyCmd(cmd, { ttlMs: 60_000, now: 30_000 });
    expect(second).toBe(first);

    const refreshed = resolveApiKeyCmd(cmd, { forceRefresh: true, ttlMs: 60_000, now: 31_000 });
    expect(refreshed).not.toBe(first);

    const expired = resolveApiKeyCmd(cmd, { ttlMs: 60_000, now: 100_000 });
    expect(expired).not.toBe(refreshed);
  });

  it("supports bearer, raw custom header (Azure api-key), and AWS SigV4", () => {
    const bearer = applyEndpointAuthHeaders(
      { "Content-Type": "application/json" },
      { url: "https://example.invalid/v1/chat/completions" },
      "POST",
      "{}",
      { apiKeyOverride: "tok-1" }
    );
    expect(bearer.ok).toBe(true);
    if (bearer.ok) expect(bearer.headers.Authorization).toBe("Bearer tok-1");

    const azure = applyEndpointAuthHeaders(
      { "Content-Type": "application/json" },
      { url: "https://res.openai.azure.com/openai/v1/responses", authHeader: "api-key" },
      "POST",
      "{}",
      { apiKeyOverride: "az-key-2" }
    );
    expect(azure.ok).toBe(true);
    if (azure.ok) {
      expect(azure.headers["api-key"]).toBe("az-key-2");
      expect(azure.headers.Authorization).toBeUndefined();
    }

    const prevId = process.env.AWS_ACCESS_KEY_ID;
    const prevSec = process.env.AWS_SECRET_ACCESS_KEY;
    try {
      process.env.AWS_ACCESS_KEY_ID = "AKIDTEST";
      process.env.AWS_SECRET_ACCESS_KEY = "SECRETTEST";
      const sigv4 = applyEndpointAuthHeaders(
        { "Content-Type": "application/json" },
        {
          endpoint: "bedrock",
          url: "https://bedrock-runtime.us-east-1.amazonaws.com/model/m/invoke",
          authScheme: "aws-sigv4",
          awsRegion: "us-east-1",
          awsService: "bedrock",
        },
        "POST",
        '{"a":1}',
        { now: new Date("2026-12-22T00:00:00Z") }
      );
      expect(sigv4.ok).toBe(true);
      if (sigv4.ok) {
        expect(sigv4.headers.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDTEST\/20261222\/us-east-1\/bedrock\/aws4_request/);
        expect(sigv4.headers["X-Amz-Date"]).toBe("20261222T000000Z");
      }
    } finally {
      if (prevId === undefined) delete process.env.AWS_ACCESS_KEY_ID;
      else process.env.AWS_ACCESS_KEY_ID = prevId;
      if (prevSec === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = prevSec;
    }
  });

  it("renews expired api_key_cmd via single-flight api_key_refresh_cmd and preserves errors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-auth-renew-"));
    try {
      const stateFile = join(dir, "state.json");
      const countFile = join(dir, "refresh-count.txt");
      const helper = join(dir, "helper.mjs");
      writeFileSync(stateFile, JSON.stringify({ token: "expired", valid: false }), "utf8");
      writeFileSync(countFile, "0", "utf8");
      writeFileSync(
        helper,
        `import { readFileSync, writeFileSync } from "node:fs";
const mode = process.argv[2];
if (mode === "token") {
  const s = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, "utf8"));
  if (!s.valid) { process.stderr.write("near expiry"); process.exit(1); }
  process.stdout.write(s.token);
} else if (mode === "ensure") {
  setTimeout(() => {
    const c = Number(readFileSync(${JSON.stringify(countFile)}, "utf8")) + 1;
    writeFileSync(${JSON.stringify(countFile)}, String(c), "utf8");
    writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ token: "fresh-tok-" + c, valid: true }), "utf8");
  }, 40);
} else if (mode === "fail") {
  process.stderr.write("relogin required");
  process.exit(1);
}
`,
        "utf8"
      );

      const target = {
        endpoint: "sub",
        url: "https://example.invalid/v1/responses",
        apiKeyCmd: `${process.execPath} ${JSON.stringify(helper)} token`,
        apiKeyRefreshCmd: `${process.execPath} ${JSON.stringify(helper)} ensure`,
      };

      const [r1, r2] = await Promise.all([
        resolveEndpointAuthWithRenewal({}, target, "POST", "{}"),
        resolveEndpointAuthWithRenewal({}, target, "POST", "{}"),
      ]);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      if (r1.ok) expect(r1.headers.Authorization).toBe("Bearer fresh-tok-1");
      if (r2.ok) expect(r2.headers.Authorization).toBe("Bearer fresh-tok-1");
      expect(readFileSync(countFile, "utf8")).toBe("1");

      // Refresh failure returns actionable message without leaking bearer tokens.
      clearApiKeyCmdCache();
      writeFileSync(stateFile, JSON.stringify({ token: "none", valid: false }), "utf8");
      const failed = await resolveEndpointAuthWithRenewal(
        {},
        { ...target, apiKeyRefreshCmd: `${process.execPath} ${JSON.stringify(helper)} fail` },
        "POST",
        "{}"
      );
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.error).toMatch(/api_key_refresh_cmd failed/);
        expect(failed.error).toMatch(/will not be replayed/);
      }

      // Direct single-flight helper shares one Promise across callers.
      await Promise.all([
        runApiKeyRefreshCmd(target.apiKeyRefreshCmd),
        runApiKeyRefreshCmd(target.apiKeyRefreshCmd),
      ]);
      expect(readFileSync(countFile, "utf8")).toBe("2");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("routeRole propagates full auth fields to fallback and escalate", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-route-auth-"));
    try {
      mkdirSync(join(root, ".gnomon"), { recursive: true });
      writeFileSync(
        join(root, ".gnomon", "config.toml"),
        [
          "[defaults]",
          'endpoint = "primary"',
          "[endpoints.primary]",
          'url = "http://127.0.0.1:11434/api/chat"',
          'kind = "ollama"',
          "[endpoints.azure_fb]",
          'url = "https://example.openai.azure.com/openai/v1/responses"',
          'kind = "openai"',
          'api_key_env = "AZURE_OPENAI_API_KEY"',
          'auth_header = "api-key"',
          'auth_scheme = "raw"',
          "[endpoints.bedrock_esc]",
          'url = "https://bedrock-mantle.eu-north-1.api.aws/v1/chat/completions"',
          'kind = "openai"',
          'auth_scheme = "aws-sigv4"',
          'aws_region = "eu-north-1"',
          'aws_service = "bedrock"',
          'api_key_cmd = "helper get"',
          'api_key_refresh_cmd = "helper refresh"',
          "api_key_cmd_timeout_ms = 5000",
          "",
        ].join("\n"),
        "utf8"
      );
      writeFileSync(
        join(root, ".gnomon", "roles.toml"),
        [
          "[roles.implement]",
          'model = "local-m"',
          'endpoint = "primary"',
          "[roles.implement.fallback]",
          'model = "gpt-5"',
          'endpoint = "azure_fb"',
          "[roles.implement.escalate]",
          'model = "claude-sonnet"',
          'endpoint = "bedrock_esc"',
          'on = ["stall"]',
          "",
        ].join("\n"),
        "utf8"
      );
      const r = routeRole(loadConfig(root), "implement");
      expect(r.fallback?.authHeader).toBe("api-key");
      expect(r.fallback?.authScheme).toBe("raw");
      expect(r.escalate?.authScheme).toBe("aws-sigv4");
      expect(r.escalate?.awsRegion).toBe("eu-north-1");
      expect(r.escalate?.awsService).toBe("bedrock");
      expect(r.escalate?.apiKeyCmd).toBe("helper get");
      expect(r.escalate?.apiKeyRefreshCmd).toBe("helper refresh");
      expect(r.escalate?.apiKeyCmdTimeoutMs).toBe(5000);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("probeEndpointAuth sends Azure raw api-key and retries once on 401 with api_key_refresh_cmd", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-probe-auth-"));
    const stateFile = join(dir, "state.json");
    const helper = join(dir, "helper.cjs");
    writeFileSync(stateFile, JSON.stringify({ token: "stale-tok" }), "utf8");
    writeFileSync(
      helper,
      `const fs = require('fs');
const mode = process.argv[2];
if (mode === 'refresh') { fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ token: 'fresh-tok' })); process.exit(0); }
process.stdout.write(JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8')).token);`,
      "utf8"
    );
    const seenHeaders: Array<Record<string, string | string[] | undefined>> = [];
    const server = createServer((req, res) => {
      seenHeaders.push(req.headers);
      if (req.headers["api-key"] === "azure-secret" || req.headers.authorization === "Bearer fresh-tok") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "ok" }));
      } else {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "expired" }));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const prevKey = process.env.TEST_AZURE_KEY;
    process.env.TEST_AZURE_KEY = "azure-secret";
    try {
      const azure = await probeEndpointAuth(
        {
          url: `http://127.0.0.1:${port}/v1/chat/completions`,
          kind: "openai",
          api_key_env: "TEST_AZURE_KEY",
          auth_header: "api-key",
        },
        "gpt-test",
        3000
      );
      expect(azure.ok).toBe(true);
      expect(seenHeaders[0]?.["api-key"]).toBe("azure-secret");

      clearApiKeyCmdCache();
      const refreshed = await probeEndpointAuth(
        {
          url: `http://127.0.0.1:${port}/v1/chat/completions`,
          kind: "openai",
          api_key_cmd: `${process.execPath} ${JSON.stringify(helper)} get`,
          api_key_refresh_cmd: `${process.execPath} ${JSON.stringify(helper)} refresh`,
        },
        "gpt-test",
        3000
      );
      expect(refreshed.ok).toBe(true);
      expect(seenHeaders.some((h) => h.authorization === "Bearer stale-tok")).toBe(true);
      expect(seenHeaders.some((h) => h.authorization === "Bearer fresh-tok")).toBe(true);
    } finally {
      if (prevKey === undefined) delete process.env.TEST_AZURE_KEY;
      else process.env.TEST_AZURE_KEY = prevKey;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("probeEndpointAuth signs requests with AWS SigV4 when auth_scheme = aws-sigv4", async () => {
    let seenAuth = "";
    const server = createServer((req, res) => {
      seenAuth = String(req.headers.authorization ?? "");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "ok" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const prevId = process.env.AWS_ACCESS_KEY_ID;
    const prevSecret = process.env.AWS_SECRET_ACCESS_KEY;
    process.env.AWS_ACCESS_KEY_ID = "AKIAEXAMPLE";
    process.env.AWS_SECRET_ACCESS_KEY = "secretEXAMPLE";
    try {
      const res = await probeEndpointAuth(
        {
          url: `http://127.0.0.1:${port}/v1/chat/completions`,
          kind: "openai",
          auth_scheme: "aws-sigv4",
          aws_region: "eu-north-1",
          aws_service: "bedrock",
        },
        "anthropic.claude",
        3000
      );
      expect(res.ok).toBe(true);
      expect(seenAuth).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/.*\/eu-north-1\/bedrock\/aws4_request/);
    } finally {
      if (prevId === undefined) delete process.env.AWS_ACCESS_KEY_ID;
      else process.env.AWS_ACCESS_KEY_ID = prevId;
      if (prevSecret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = prevSecret;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
