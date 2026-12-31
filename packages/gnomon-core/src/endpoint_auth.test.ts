/**
 * gnomon-core: tests for api_key_cmd, auth_header, auth_scheme, and AWS SigV4 wiring.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
});
