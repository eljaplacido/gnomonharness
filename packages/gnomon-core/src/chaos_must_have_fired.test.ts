/**
 * Pattern 4 ('Must-Have-Fired' assertions) for `gnomon chaos` (chaos_suite.ts).
 */

import { describe, it, expect } from "vitest";
import { assertChaosGuardsFired, runChaosSuite, type ChaosCaseRow } from "./chaos_suite.js";

function makeRow(over: Partial<ChaosCaseRow>): ChaosCaseRow {
  return {
    id: "error/single",
    fault: "error",
    schedule: "single",
    task: "answer",
    stream: false,
    fired: true,
    injected: 1,
    requests: 2,
    announced: true,
    named: true,
    channels: ["trace"],
    recovered: true,
    silent: false,
    exit: 0,
    stop_reason: "answered",
    degradations: [],
    new_lines: 1,
    tokens: { billed: 100, baseline: 50, wasted: 50, counted: 100, zombie: 0 },
    leaked: 0,
    ...over,
  };
}

describe("must-have-fired: chaos_suite", () => {
  it("positive: live runChaosSuite passes on error, rate_limit, and length_mid_tool_call", async () => {
    const card = await runChaosSuite({
      seed: 1,
      faults: ["error", "rate_limit", "length_mid_tool_call"],
      schedules: ["single"],
    });
    expect(card.apparatus.ok).toBe(true);
    expect(card.apparatus.problems).toEqual([]);
    expect(card.exit).toBe(0);
    expect(assertChaosGuardsFired(card.cases)).toEqual([]);
  }, 60_000);

  it("positive: knownSilent (slow_throttle) is exempted while named/retried faults pass", () => {
    const rows: ChaosCaseRow[] = [
      makeRow({ id: "error/single", fault: "error", schedule: "single", requests: 2, named: true }),
      makeRow({ id: "rate_limit/burst", fault: "rate_limit", schedule: "burst", requests: 4, named: true }),
      makeRow({
        id: "length_mid_tool_call/single",
        fault: "length_mid_tool_call",
        schedule: "single",
        task: "read",
        named: true,
        degradations: ["model_output_truncated"],
      }),
      makeRow({
        id: "slow_throttle/persistent",
        fault: "slow_throttle",
        schedule: "persistent",
        stream: true,
        requests: 1,
        announced: false,
        named: false,
        channels: [],
        silent: true,
      }),
    ];
    expect(assertChaosGuardsFired(rows)).toEqual([]);
  });

  it("negative: fails when length_mid_tool_call is announced only via exit with no named guard or degradation", () => {
    const rows: ChaosCaseRow[] = [
      makeRow({
        id: "length_mid_tool_call/persistent",
        fault: "length_mid_tool_call",
        schedule: "persistent",
        task: "read",
        requests: 4,
        announced: true,
        named: false,
        channels: ["exit"],
        degradations: [],
        recovered: false,
        exit: 2,
      }),
    ];
    const problems = assertChaosGuardsFired(rows);
    expect(problems.length).toBeGreaterThanOrEqual(1);
    expect(problems.join("\n")).toMatch(/length_mid_tool_call/);
    expect(problems.join("\n")).toMatch(/model_output_truncated/);
  });

  it("negative: fails when rate_limit or error has requests === 1 under single or burst (retries disabled)", () => {
    const rows: ChaosCaseRow[] = [
      makeRow({ id: "rate_limit/single", fault: "rate_limit", schedule: "single", requests: 1, named: true }),
      makeRow({ id: "error/burst", fault: "error", schedule: "burst", requests: 1, named: true }),
    ];
    const problems = assertChaosGuardsFired(rows);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/rate_limit\/single.*retry/i);
    expect(problems[1]).toMatch(/error\/burst.*retry/i);
  });

  it("negative: fails when a non-knownSilent fault announces via exit/stop_reason with named=false", () => {
    const rows: ChaosCaseRow[] = [
      makeRow({
        id: "corrupt.content/single",
        fault: "corrupt.content",
        schedule: "single",
        announced: true,
        named: false,
        channels: ["exit", "stop_reason"],
      }),
    ];
    const problems = assertChaosGuardsFired(rows);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/corrupt\.content/);
    expect(problems[0]).toMatch(/named=true/);
  });
});
