import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditTrail, recordHash, verifyTrail, type AuditRecord, type ResolvedAudit } from "gnomon-core";
import { prepareAuditExport, renderAuditJsonl } from "./audit_export_core.js";

const dirs: string[] = [];
function dir(): string {
  const d = mkdtempSync(join(tmpdir(), "gnomon-audit-export-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const start = { kind: "session_start", surface_hash: "surface-a", harness: "gnomon/fixture" };
const stop = { kind: "session_end" };
function chain(items: Array<Record<string, unknown>>): AuditRecord[] {
  let prev: string | null = null;
  return items.map((item, seq) => {
    const record = { ts: "2026-12-22T13:00:00.000Z", seq, prev, ...item } as AuditRecord;
    record.hash = recordHash(record);
    prev = record.hash;
    return record;
  });
}
function put(d: string, session: string, records: unknown[]): void {
  writeFileSync(join(d, session + ".jsonl"), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

describe("audit export snapshot", () => {
  it("exports all files in lexical session and record sequence order; pure deterministic JSONL", () => {
    const d = dir();
    const records = chain([start, { kind: "guard", decision: "allow", target: "original text" }, stop]);
    put(d, "z", records);
    put(d, "a", chain([start, stop]));
    const one = prepareAuditExport(d);
    const two = prepareAuditExport(d);
    expect(one.map((t) => t.session)).toEqual(["a", "z"]);
    expect(renderAuditJsonl(one)).toBe(renderAuditJsonl(two));
    const data = renderAuditJsonl(one).trim().split("\n").map((line) => JSON.parse(line));
    expect(data.map((e) => [e.session, e.seq])).toEqual([["a", 0], ["a", 1], ["z", 0], ["z", 1], ["z", 2]]);
    expect(data[3]).toMatchObject({
      schema: "gnomon.audit_export/1", session: "z", seq: 1,
      surface_hash: "surface-a", harness: "gnomon/fixture",
      hash: records[1]!.hash, prev: records[1]!.prev, record: records[1],
    });
    expect(one[1]!.head).toEqual({ seq: 2, hash: records[2]!.hash });
  });

  it("exclusive cursor selects one trail, retains preceding context across resumption, head gives empty body", () => {
    const d = dir();
    const records = chain([start, stop, { kind: "session_resume", surface_hash: "surface-b" }, { kind: "check" }, stop]);
    put(d, "guard-lab", records);
    put(d, "other", chain([start, stop]));
    const [trail] = prepareAuditExport(d, "guard-lab:2");
    expect(trail!.records).toEqual(records);
    expect(trail!.entries.map((e) => [e.seq, e.surface_hash, e.harness])).toEqual([
      [3, "surface-b", "gnomon/fixture"], [4, "surface-b", "gnomon/fixture"],
    ]);
    const atHead = prepareAuditExport(d, "guard-lab:4");
    expect(atHead[0]!.head).toEqual(trail!.head);
    expect(atHead[0]!.cursor).toBe(4);
    expect(renderAuditJsonl(atHead)).toBe("");
  });

  it("exports a newly discovered trail from seq 0 even when another trail is unsealed", () => {
    const d = dir();
    put(d, "active", chain([start, { kind: "guard" }]));
    const records = chain([start, { kind: "model_call" }, stop]);
    put(d, "new", records);
    expect(() => prepareAuditExport(d)).toThrow(/active.*unsealed/);
    expect(() => prepareAuditExport(d, undefined, "active")).toThrow(/active.*unsealed/);
    const [selected] = prepareAuditExport(d, undefined, "new");
    expect(selected!.cursor).toBeNull();
    expect(selected!.entries.map(e => e.record)).toEqual(records);
    expect(prepareAuditExport(d, "new:1")[0]!.entries.map(e => e.seq)).toEqual([2]);
    expect(() => prepareAuditExport(d, "new:0", "new")).toThrow(/mutually exclusive/);
    expect(() => prepareAuditExport(d, undefined, "../new")).toThrow(/invalid audit export trail/);
    expect(() => prepareAuditExport(d, undefined, "missing")).toThrow(/selected trail does not exist/);
  });

  it.each(["../a:0", "sub/a:0", "a:-1", "a:01", "a:2.5", "a:9007199254740992", "a", "a:0:1", "a\\b:0", "a:1\n"])("rejects malformed or unsafe cursor %j", (cursor) => {
    const d = dir();
    put(d, "a", chain([start, stop]));
    expect(() => prepareAuditExport(d, cursor)).toThrow(/invalid audit export cursor/);
  });
  it("rejects missing cursor trail and out of range cursor", () => {
    const d = dir();
    put(d, "a", chain([start, stop]));
    expect(() => prepareAuditExport(d, "b:0")).toThrow(/cursor trail does not exist/);
    expect(() => prepareAuditExport(d, "a:2")).toThrow(/a seq 2: cursor/);
  });

  it("preflights all selected files, including old prefix before an incremental cursor", () => {
    const d = dir();
    put(d, "a", chain([start, stop]));
    const bad = chain([start, { kind: "guard", decision: "allow" }, stop]);
    bad[1]!.decision = "deny";
    put(d, "z", bad);
    expect(() => prepareAuditExport(d)).toThrow(/z seq 1: record hash mismatch/);
    expect(() => prepareAuditExport(d, "z:2")).toThrow(/z seq 1: record hash mismatch/);
    expect(prepareAuditExport(d, "a:0")).toHaveLength(1);
  });

  it("rejects rehashed gap, even if cryptographic links themselves hold", () => {
    const d = dir();
    put(d, "a", chain([start, { kind: "guard", seq: 2 }, { kind: "session_end", seq: 3 }]));
    expect(() => prepareAuditExport(d)).toThrow(/a seq 1: non-contiguous/);
  });

  it("rejects unchained prefix and malformed records", () => {
    const d = dir();
    const rows = chain([start, stop]);
    delete rows[0]!.hash;
    put(d, "a", rows);
    expect(() => prepareAuditExport(d)).toThrow(/a seq 0: missing or invalid record hash/);
    writeFileSync(join(d, "a.jsonl"), "{not JSON}\n");
    expect(() => prepareAuditExport(d)).toThrow(/a seq 0: invalid JSON/);
  });

  it.each([
    { rows: [{ kind: "guard" }, stop], pattern: /initial record/ },
    { rows: [start, { kind: "guard" }], pattern: /unsealed/ },
    { rows: [start, stop, { kind: "guard" }, stop], pattern: /after seal/ },
    { rows: [start, start, stop], pattern: /duplicate session_start/ },
  ])("rejects invalid session boundaries", ({ rows, pattern }) => {
    const d = dir();
    put(d, "a", chain(rows));
    expect(() => prepareAuditExport(d)).toThrow(pattern);
  });

  it("accepts native resumed session and recovery of a previously unsealed prefix", () => {
    const d = dir();
    const settings: ResolvedAudit = { enabled: true, dir: d, record: "metadata", redact: [], chain: true, invalid_redact: [] };
    // Exercise the real writer in the order used by runPromptLoop's resumed
    // session; this is a writer-level regression, not a live interactive TUI.
    const native = new AuditTrail(settings, "native");
    native.write("session_start", { surface_hash: "surface-a", harness: "gnomon/fixture" });
    native.write("bootstrap", {});
    native.write("session_resume", { surface_hash: "surface-b" });
    native.write("session_end", {});
    native.close();
    const prefix = new AuditTrail(settings, "recover");
    prefix.write("session_start", { surface_hash: "surface-a", harness: "gnomon/fixture" });
    prefix.write("guard", { decision: "allow" });
    prefix.close();
    const recovery = new AuditTrail(settings, "recover", { append: true });
    recovery.write("session_resume", { surface_hash: "surface-b" });
    recovery.write("guard", { decision: "deny" });
    recovery.write("session_end", {});
    recovery.close();
    for (const trail of [native, recovery]) {
      expect(verifyTrail(trail.path!)).toMatchObject({ ok: true, sealed: true });
    }
    const trails = prepareAuditExport(d);
    expect(trails.map((t) => t.records.length)).toEqual([4, 5]);
    expect(trails[0]!.entries[3]!.surface_hash).toBe("surface-b");
  });

  it("does not render a file that changes after snapshot verification", () => {
    const d = dir();
    put(d, "a", chain([start, stop]));
    const trails = prepareAuditExport(d);
    const captured = renderAuditJsonl(trails);
    writeFileSync(join(d, "a.jsonl"), "tampered after snapshot\n");
    expect(renderAuditJsonl(trails)).toBe(captured);
    expect(() => prepareAuditExport(d)).toThrow(/invalid JSON/);
  });

  it("rejects no trails or nonregular trail objects instead of silently omitting them", () => {
    const d = dir();
    expect(() => prepareAuditExport(d)).toThrow(/no audit trails/);
    mkdirSync(join(d, "folder.jsonl"));
    expect(() => prepareAuditExport(d)).toThrow(/not a regular file/);
  });

  it.skipIf(process.platform === "win32")("rejects symbolic links instead of reading their target", () => {
    const d = dir();
    const elsewhere = dir();
    put(elsewhere, "target", chain([start, stop]));
    symlinkSync(join(elsewhere, "target.jsonl"), join(d, "linked.jsonl"));
    expect(() => prepareAuditExport(d)).toThrow(/not a regular file/);
    symlinkSync(elsewhere, join(d, "linked-dir"));
    expect(() => prepareAuditExport(join(d, "linked-dir"))).toThrow(/not a regular directory/);
  });
});
