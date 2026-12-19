import { describe, expect, it } from "vitest";
import { LIVE_SCHEMA, startLiveTerminalBridge, stripAnsi } from "./live_bridge.js";

describe("LiveTerminalBridge (gnomon.live/1)", () => {
  it("enforces bearer auth, replays events, and routes remote prompts, approvals, and aborts", async () => {
    const prompts: string[] = [];
    const approvals: string[] = [];
    let aborted = 0;

    const bridge = await startLiveTerminalBridge(
      { role: "implement", model: "qwen3.6:35b", repo: "/tmp/demo", branch: "master", busy: false },
      {
        onPrompt: (t) => prompts.push(t),
        onApprove: (d) => {
          approvals.push(d);
          return true;
        },
        onAbort: () => {
          aborted++;
        },
      }
    );

    try {
      // Unauthenticated requests are rejected with 401
      const unauth = await fetch(`${bridge.url}/state`);
      expect(unauth.status).toBe(401);

      const authHeaders = {
        Authorization: `Bearer ${bridge.token}`,
        "Content-Type": "application/json",
      };

      bridge.emit({ type: "user", text: "Check auth tests", source: "terminal", role: "implement" });
      bridge.emit({ type: "trace", text: "\x1b[32m⚙ bash\x1b[0m pnpm test" });

      const stateRes = await fetch(`${bridge.url}/state`, { headers: authHeaders });
      expect(stateRes.status).toBe(200);
      const state = (await stateRes.json()) as { schema: string; events: Array<{ type: string; text?: string }> };
      expect(state.schema).toBe(LIVE_SCHEMA);
      expect(state.events).toHaveLength(2);
      expect(state.events[1]!.text).toBe("⚙ bash pnpm test");
      expect(stripAnsi("\x1b[31mhi\x1b[0m")).toBe("hi");

      // Remote prompt injection
      const pRes = await fetch(`${bridge.url}/prompt`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "Run /fleet" }),
      });
      expect(pRes.status).toBe(202);
      expect(prompts).toEqual(["Run /fleet"]);

      // Approval returns 409 when nothing is pending, then 200 when pending
      const noPending = await fetch(`${bridge.url}/approve`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ decision: "y" }),
      });
      expect(noPending.status).toBe(409);

      bridge.setPendingApproval({
        tool: "bash",
        summary: "pnpm test",
        preview: ["$ pnpm test"],
        ts: new Date().toISOString(),
      });
      const okApp = await fetch(`${bridge.url}/approve`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ decision: "y" }),
      });
      expect(okApp.status).toBe(200);
      expect(approvals).toEqual(["y"]);

      // Remote abort
      const abRes = await fetch(`${bridge.url}/abort`, { method: "POST", headers: authHeaders });
      expect(abRes.status).toBe(200);
      expect(aborted).toBe(1);
    } finally {
      await bridge.close();
    }
  });
});
