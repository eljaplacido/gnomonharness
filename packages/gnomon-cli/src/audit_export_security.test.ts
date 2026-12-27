import { afterEach, describe, expect, it } from "vitest";
import { linkSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordHash, type AuditRecord } from "gnomon-core";
import { parseExportJson, prepareAuditExport } from "./audit_export_core.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-audit-export-security-"));
  dirs.push(dir);
  let prev: string | null = null;
  const records = [
    { kind: "session_start", surface_hash: "synthetic", harness: "gnomon/test" },
    { kind: "model_call", nullable: null, nested: { value: "steady" } },
    { kind: "session_end" },
  ].map((fields, seq) => {
    const r = { ...fields, seq, ts: "2026-12-22T13:00:00.000Z", prev } as AuditRecord;
    r.hash = recordHash(r); prev = r.hash; return r;
  });
  const path = join(dir, "trial.jsonl");
  const put = (changed?: string) => writeFileSync(path, records.map((r, i) => changed !== undefined && i === 1 ? changed : JSON.stringify(r)).join("\n") + "\n");
  put();
  return { dir, path, records, put };
}

describe("audit export untrusted record representation", () => {
  it("rejects number overflow that the canonical hash alone aliases to null", () => {
    const f = fixture();
    const changed = JSON.stringify(f.records[1]).replace('"nullable":null', '"nullable":1e309');
    expect(recordHash(JSON.parse(changed))).toBe(f.records[1]!.hash); // negative control
    expect(() => parseExportJson(changed)).toThrow(/non-finite/);
    f.put(changed);
    expect(() => prepareAuditExport(f.dir, "trial:1")).toThrow(/seq 1: invalid JSON/);
  });

  it("rejects a shadowed nested key, including escaped spellings, before the cursor", () => {
    const f = fixture();
    const changed = JSON.stringify(f.records[1]).replace('"value":"steady"', '"value":"changed","\\u0076alue":"steady"');
    expect(recordHash(JSON.parse(changed))).toBe(f.records[1]!.hash); // negative control
    expect(() => parseExportJson(changed)).toThrow(/duplicate JSON object key/);
    f.put(changed);
    expect(() => prepareAuditExport(f.dir, "trial:1")).toThrow(/seq 1: invalid JSON/);
  });

  it("does not mistake key-like text in a nested string or different objects for duplicate keys", () => {
    expect(parseExportJson(' { "a": [ {"x":"say \\"x\\": [a]"}, {"x":2} ], "b": { "x":3 } } '))
      .toEqual({ a: [{x:'say "x": [a]'}, {x: 2}], b: {x:3} });
  });

  it.skipIf(process.platform === "win32")("refuses multiple hard links to the same audit file", () => {
    const f = fixture();
    linkSync(f.path, join(f.dir, "alias.jsonl"));
    expect(() => prepareAuditExport(f.dir)).toThrow(/multiple hard links/);
  });

  it("rejects timestamps normalized by Date.parse rather than emitted by the writer", () => {
    const f = fixture();
    f.records[1]!.ts = "2026-02-31T12:00:00.000Z";
    f.records[1]!.hash = recordHash(f.records[1]!);
    f.records[2]!.prev = f.records[1]!.hash;
    f.records[2]!.hash = recordHash(f.records[2]!);
    f.put();
    expect(() => prepareAuditExport(f.dir)).toThrow(/invalid timestamp/);
  });
});
