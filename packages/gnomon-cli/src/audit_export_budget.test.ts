import { afterEach, describe, expect, it } from "vitest";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordHash, type AuditRecord } from "gnomon-core";
import { AUDIT_EXPORT_LIMITS, prepareAuditExport, readBoundedFileDescriptor } from "./audit_export_core.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "gnomon-export-budget-"));
  dirs.push(dir);
  return dir;
}
function trail(dir: string, stem: string, kinds = ["session_start", "model_call", "session_end"]): number {
  let prev: string | null = null;
  const records = kinds.map((kind, seq) => {
    const r = { kind, seq, ts: "2026-01-01T00:00:00.000Z", prev } as AuditRecord;
    r.hash = recordHash(r); prev = r.hash; return r;
  });
  const path = join(dir, `${stem}.jsonl`);
  writeFileSync(path, records.map(r => JSON.stringify(r)).join("\n") + "\n");
  return statSync(path).size;
}

describe("audit export resource budget", () => {
  it("caps the cumulative byte budget across selected trails, permitting an individual full export", () => {
    const fixture = JSON.parse(readFileSync(new URL("../../../conformance/audit_export_summary.json", import.meta.url), "utf8"));
    expect(AUDIT_EXPORT_LIMITS).toEqual({ maxBytes: fixture.limits.selected_raw_bytes, maxRecords: fixture.limits.selected_records });
    const dir = folder();
    const a = trail(dir, "a"), b = trail(dir, "b");
    expect(prepareAuditExport(dir, undefined, undefined, { maxBytes: a + b, maxRecords: 6 })).toHaveLength(2);
    expect(() => prepareAuditExport(dir, undefined, undefined, { maxBytes: a + b - 1, maxRecords: 6 })).toThrow(/b.*byte budget exceeded/);
    expect(prepareAuditExport(dir, undefined, "b", { maxBytes: b, maxRecords: 3 })[0]!.entries).toHaveLength(3);
  });

  it("caps the cumulative record budget including cursor prefixes that will not be emitted", () => {
    const dir = folder();
    const a = trail(dir, "a"), b = trail(dir, "b");
    expect(() => prepareAuditExport(dir, undefined, undefined, { maxBytes: a + b, maxRecords: 5 })).toThrow(/b seq 2: audit export record budget exceeded/);
    expect(() => prepareAuditExport(dir, "a:2", undefined, { maxBytes: a, maxRecords: 2 })).toThrow(/a seq 2: audit export record budget exceeded/);
    expect(prepareAuditExport(dir, "a:2", undefined, { maxBytes: a, maxRecords: 3 })[0]!.entries).toEqual([]);
  });

  it("bounds reads to the initial size and detects short or growing snapshots", () => {
    const path = join(folder(), "record");
    writeFileSync(path, "abc");
    const read = (initialSize: number, limit: number) => {
      const fd = openSync(path, "r");
      try { return readBoundedFileDescriptor(fd, initialSize, limit); }
      finally { closeSync(fd); }
    };
    expect(read(3, 3).toString()).toBe("abc");
    expect(() => read(3, 2)).toThrow(/byte budget exceeded/);
    expect(() => read(2, 4)).toThrow(/grew/);
    expect(() => read(4, 4)).toThrow(/shrank/);
  });
});
