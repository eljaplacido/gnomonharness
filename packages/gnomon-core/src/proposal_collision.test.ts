/** A proposal ID is an identity, not a replaceable filename. */
import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { runImprove, MAX_CANDIDATES_PER_RUN } from "./improve.js";
import { listProposals, proposeMemory, writeProposal, PROPOSAL_ID, ProposalIdConflict } from "./proposals.js";

const state = vi.hoisted(() => ({ suffixes: [] as string[], used: [] as string[], race: false, failCleanup: false }));
// Inject only the proposal suffix, preserving all other real randomness.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomBytes: (...args: any[]) => {
    if (args[0] === 2 && args.length === 1 && state.suffixes.length) {
      const suffix = state.suffixes.shift()!;
      state.used.push(suffix);
      return Buffer.from(suffix, "hex");
    }
    return (actual.randomBytes as any)(...args);
  } };
});
// Simulate cleanup failing after the final hard link was successfully published.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, unlinkSync: (path: Parameters<typeof actual.unlinkSync>[0]) => {
    if (state.failCleanup && String(path).includes(".gnomon-proposals") && String(path).endsWith(".tmp")) {
      state.failCleanup = false;
      throw Object.assign(new Error("injected cleanup failure"), { code: "EACCES" });
    }
    return actual.unlinkSync(path);
  } };
});
// Simulate a competing creator winning between allocation and publication.
vi.mock("./root_fs.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./root_fs.js")>();
  return { ...actual, createFileIfAbsentIn: (root: string, file: string, data: string | Uint8Array, mode?: number) => {
    if (state.race && file.endsWith(".json") && file.includes(".gnomon-proposals")) {
      state.race = false;
      if (!actual.createFileIfAbsentIn(root, file, "competing record\n", mode)) throw new Error("test race target already existed");
    }
    return actual.createFileIfAbsentIn(root, file, data, mode);
  } };
});
const roots: string[] = [];
const now = new Date("2026-12-30T00:00:00.000Z");
const prefix = "20261230T000000000Z-";
afterEach(() => {
  state.suffixes = []; state.used = []; state.race = false; state.failCleanup = false;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function project() {
  const root = mkdtempSync(join(tmpdir(), "gnomon-proposal-collision-"));
  roots.push(root);
  const surface = join(root, ".gnomon");
  mkdirSync(surface);
  writeFileSync(join(surface, "config.toml"), '[defaults]\napproval = "on_write"\n\n[endpoints.local]\nurl = "http://127.0.0.1:9/api/chat"\nkind = "ollama"\n');
  writeFileSync(join(surface, "roles.toml"), '[roles.implement]\nmodel = "dull"\nendpoint = "local"\ntools = ["read", "write"]\n');
  writeFileSync(join(surface, "tools.toml"), '[[tools]]\nname = "read"\nenabled = true\n\n[[tools]]\nname = "write"\nenabled = true\n');
  writeFileSync(join(surface, "policy.toml"), '[approval]\ngate = "on_write"\n');
  writeFileSync(join(surface, "system.md"), "under test\n");
  const config = loadConfig(root);
  const dir = join(root, ".gnomon-proposals");
  mkdirSync(dir, { recursive: true });
  return { root, config, dir };
}
const harness = (title: string) => ({ kind: "harness" as const, title, source: "cli" as const, diff: [{ path: "system.md", after: title }] });
function file(dir: string, suffix: string): string { return join(dir, prefix + suffix + ".json"); }

describe("proposal identity collisions", () => {
  it("keeps all six planned and published proposals when a same-run suffix repeats", async () => {
    const { root, config, dir } = project();
    const audit = join(root, ".gnomon-audit");
    mkdirSync(audit);
    for (let session = 1; session <= 3; session++) {
      const rows = Array.from({ length: MAX_CANDIDATES_PER_RUN + 2 }, (_, i) => ({
        seq: i, ts: "2026-11-20T10:00:00.000Z", prev: null, kind: "tool_call", role: "implement",
        tool: "bash", target: `pat${i}x`, gated: false, code: 3, bucket: "refusal",
        summary: `bash — denied by bash_deny (pat${i}x)`, started_at: "x", duration_ms: 1,
      }));
      writeFileSync(join(audit, `s${session}.jsonl`), rows.map(x => JSON.stringify(x)).join("\n") + "\n");
    }
    state.suffixes = ["0001","0002","0003","0004","0005","0001","0006"];
    const r = await runImprove(config, { run: true, now });
    const disk = listProposals(config).proposals;
    expect(state.used).toEqual(["0001","0002","0003","0004","0005","0001","0006"]);
    expect(r.proposals).toHaveLength(6);
    expect(disk).toHaveLength(6);
    expect(readdirSync(dir).filter(x=>x.endsWith(".json"))).toHaveLength(6);
    expect(r.problems).toEqual([]);
    expect(r.candidates.filter(x=>x.action==="deferred")).toHaveLength(2);
    expect(disk.map(x=>x.improve?.signature).sort()).toEqual(r.candidates.filter(x=>x.action==="propose").map(x=>x.signature).sort());
    expect(new Set(r.proposals.map(x=>x.id)).size).toBe(6);
    expect(r.proposals.every(x=>PROPOSAL_ID.test(x.id))).toBe(true);
  });

  it("refuses an explicit duplicate, including a non-proposal file, preserving bytes", () => {
    const { config, dir } = project();
    const id = prefix + "0001";
    const p = writeProposal(config, { ...harness("first"), id }, now);
    const before = readFileSync(file(dir,"0001"));
    expect(() => writeProposal(config, { ...harness("second"), id }, now)).toThrow(ProposalIdConflict);
    expect(readFileSync(file(dir,"0001"))).toEqual(before);
    expect(listProposals(config).proposals.map(x=>x.id)).toEqual([p.id]);
    writeFileSync(file(dir,"0002"), "malformed\n");
    expect(() => writeProposal(config, { ...harness("third"), id:prefix+"0002" }, now)).toThrow(ProposalIdConflict);
    expect(readFileSync(file(dir,"0002"),"utf8")).toBe("malformed\n");
  });

  it("allocates around existing names and retries a competing publisher without overwriting", () => {
    const { config, dir } = project();
    writeFileSync(file(dir,"0001"), "occupied\n");
    state.suffixes=["0001","0002","0003"];
    state.race=true;
    const p=writeProposal(config,harness("fresh"),now);
    expect(p.id).toBe(prefix+"0003");
    expect(readFileSync(file(dir,"0001"),"utf8")).toBe("occupied\n");
    expect(readFileSync(file(dir,"0002"),"utf8")).toBe("competing record\n");
    expect(JSON.parse(readFileSync(file(dir,"0003"),"utf8")).title).toBe("fresh");
  });

  it("rebuilds memory provenance when publication races with another creator", () => {
    const { config, dir }=project();
    state.suffixes=["0001","0002"]; state.race=true;
    const p=proposeMemory(config,{ name:"Build command", description:"How to build", body:"Run the build." },now);
    expect(p.id).toBe(prefix+"0002");
    expect(p.diff[0]?.after).toContain(p.id);
    expect(p.diff[0]?.after).not.toContain(prefix+"0001");
    expect(readFileSync(file(dir,"0001"),"utf8")).toBe("competing record\n");
  });

  it("reports a completed publication even if temporary-alias cleanup fails", () => {
    const { config, dir } = project();
    state.suffixes=["0001"]; state.failCleanup=true;
    const p=writeProposal(config,harness("committed"),now);
    expect(p.id).toBe(prefix+"0001");
    expect(state.used).toEqual(["0001"]);
    expect(listProposals(config).proposals.map(x=>x.id)).toEqual([p.id]);
    expect(JSON.parse(readFileSync(file(dir,"0001"),"utf8")).title).toBe("committed");
    expect(readdirSync(dir).filter(x=>x.endsWith(".tmp"))).toHaveLength(1);
  });

  it("fails closed after bounded repeated occupied IDs", () => {
    const { config, dir }=project();
    writeFileSync(file(dir,"0001"), "keep\n");
    state.suffixes=Array(32).fill("0001");
    expect(() => writeProposal(config,harness("fresh"),now)).toThrow(/unique proposal id after 32 attempts/);
    expect(state.used).toHaveLength(32);
    expect(readFileSync(file(dir,"0001"),"utf8")).toBe("keep\n");
    expect(readdirSync(dir)).toEqual([prefix+"0001.json"]);
  });
});
