/**
 * gnomon-core: tests for api_key_cmd, auth_header, auth_scheme, and AWS SigV4 wiring.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  applyEndpointAuthHeaders,
  clearApiKeyCmdCache,
  resolveApiKeyCmd,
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
});
