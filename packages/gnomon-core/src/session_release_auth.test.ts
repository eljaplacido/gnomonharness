import { afterEach, describe, expect, it, vi } from "vitest";
import { localReleaseAuthHeaders, releaseEngineSessions } from "./prompt_loop.js";

describe("releaseEngineSessions auth pass-through for enforcing local relays", () => {
  const origEnv = process.env.TEST_RELAY_KEY;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (origEnv === undefined) delete process.env.TEST_RELAY_KEY;
    else process.env.TEST_RELAY_KEY = origEnv;
  });

  it("resolves Authorization Bearer header for local endpoints and refuses remote endpoints", () => {
    process.env.TEST_RELAY_KEY = "rly_secret_123";
    expect(
      localReleaseAuthHeaders({
        url: "http://127.0.0.1:8080/v1/chat/completions",
        apiKeyEnv: "TEST_RELAY_KEY",
      })
    ).toEqual({ Authorization: "Bearer rly_secret_123" });

    expect(
      localReleaseAuthHeaders({
        url: "http://127.0.0.1:8080/v1/chat/completions",
        apiKeyEnv: "TEST_RELAY_KEY",
        authHeader: "x-api-key",
      })
    ).toEqual({ "x-api-key": "rly_secret_123" });

    // Never emit credentials for remote endpoints.
    expect(
      localReleaseAuthHeaders({
        url: "https://api.example.com/v1/chat/completions",
        apiKeyEnv: "TEST_RELAY_KEY",
      })
    ).toBeUndefined();
  });

  it("attaches headersByUrl on DELETE /v1/sessions/{id}", async () => {
    const seen: Array<{ url: string; method?: string; headers?: HeadersInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        seen.push({ url: String(url), method: init?.method, headers: init?.headers });
        return new Response(JSON.stringify({ released: true }), { status: 200 });
      })
    );

    const epUrl = "http://127.0.0.1:30255/v1/chat/completions";
    const state = {
      engineSessionIds: new Map([[epUrl, { header: "x-augur-session-id", value: "sess-abc" }]]),
    };
    const count = await releaseEngineSessions(state, {
      headersByUrl: new Map([[epUrl, { Authorization: "Bearer rly_tok" }]]),
    });
    expect(count).toBe(1);
    expect(seen).toEqual([
      {
        url: "http://127.0.0.1:30255/v1/sessions/sess-abc",
        method: "DELETE",
        headers: { Authorization: "Bearer rly_tok" },
      },
    ]);
  });
});
