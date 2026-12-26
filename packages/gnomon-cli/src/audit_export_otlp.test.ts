import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordHash, type AuditRecord } from "gnomon-core";
import { prepareAuditExport } from "./audit_export_core.js";
import { renderAuditOtlp } from "./audit_export_otlp.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function folder(): string { const dir = mkdtempSync(join(tmpdir(), "gnomon-audit-otlp-")); dirs.push(dir); return dir; }
const SURFACE = "a".repeat(64), CANARY = "MAGENTA_PRIVATE_CONTENT_271";
const HARNESS = "gnomon/0.6.21+v0.6.21-c881abf";
function fixture(dir: string, session: string, items: Array<Record<string, unknown>>): AuditRecord[] {
  let prev: string | null = null;
  const records = items.map((item, seq) => {
    const record = { seq, ts: new Date(1766400000000 + seq * 1000).toISOString(), prev, ...item } as AuditRecord;
    record.hash = recordHash(record); prev = record.hash; return record;
  });
  writeFileSync(join(dir, `${session}.jsonl`), records.map(r => JSON.stringify(r)).join("\n") + "\n");
  return records;
}
const start = { kind: "session_start", harness: HARNESS, surface_hash: SURFACE, record: "full", cwd: `/secret/${CANARY}`, prompt: CANARY };
const call = { kind: "model_call", model: CANARY, endpoint: `https://${CANARY}/endpoint`, role: CANARY, code: 0, ms: 125,
  i: 1, prompt_tokens: 17, completion_tokens: 3, cached_tokens: 9, first_byte_ms: 20, estimate: "chars4", finish: "stop",
  prompt: CANARY, response: CANARY, command: CANARY, engine_telemetry: { unknown: CANARY }, ratio: 1.25 };
const end = { kind: "session_end", outcome: CANARY };
interface Attr {key:string;value:{stringValue?:string;intValue?:string;boolValue?:boolean;doubleValue?:number}}
interface Event {name:string;timeUnixNano:string;attributes:Attr[]}
interface Span {traceId:string;spanId:string;parentSpanId?:string;name:string;kind:number;startTimeUnixNano:string;endTimeUnixNano:string;attributes:Attr[];events?:Event[];status?:unknown}
function read(body: string): Span[] {
  const parsed = JSON.parse(body) as {resourceSpans:Array<{scopeSpans:Array<{spans:Span[]}>}>};
  return parsed.resourceSpans.flatMap(r => r.scopeSpans.flatMap(s => s.spans));
}
const attrs = (as: Attr[]): Record<string,Attr["value"]> => Object.fromEntries(as.map(a => [a.key,a.value]));

describe("audit export OTLP projection", () => {
  it("exports deterministic trace IDs with a root per run and unique model-call children, no synthesized success", () => {
    const dir = folder(); fixture(dir,"z",[start,call,{...call,i:2,code:13},end]); fixture(dir,"a",[start,call,end]);
    const first = renderAuditOtlp(prepareAuditExport(dir));
    expect(first).toBe(renderAuditOtlp(prepareAuditExport(dir)));
    expect(first.endsWith("\n")).toBe(true);
    const all = read(first), roots = all.filter(s => !s.parentSpanId), children = all.filter(s => s.parentSpanId);
    expect(roots).toHaveLength(2); expect(children).toHaveLength(3);
    expect(new Set(all.map(s=>s.spanId)).size).toBe(all.length);
    expect(new Set(roots.map(s=>s.traceId)).size).toBe(2);
    for (const ch of children) {
      const p = roots.find(s=>s.spanId===ch.parentSpanId)!;
      expect(ch.traceId).toBe(p.traceId); expect(ch.traceId).toMatch(/^[a-f0-9]{32}$/); expect(ch.spanId).toMatch(/^[a-f0-9]{16}$/);
      expect(BigInt(ch.endTimeUnixNano)-BigInt(ch.startTimeUnixNano)).toBe(125_000_000n);
      expect(BigInt(ch.startTimeUnixNano)>=BigInt(p.startTimeUnixNano)).toBe(true);
      expect(BigInt(ch.endTimeUnixNano)<=BigInt(p.endTimeUnixNano)).toBe(true);
      expect(ch.status).toBeUndefined();
      const a = attrs(ch.attributes);expect(a["gnomon.model_call.prompt_tokens"]).toEqual({intValue:"17"});
      expect(a["gnomon.model_call.first_byte_ms"]).toEqual({intValue:"20"});expect(a["gnomon.model_call.ratio"]).toEqual({doubleValue:1.25});
      expect(a["gnomon.model_call.estimate"]).toEqual({stringValue:"chars4"});
    }
    expect(roots.every(s=>s.status===undefined)).toBe(true);
  });
  it("projects complete chain proof events for precisely the selected suffix; empty cursor emits no traces", () => {
    const dir = folder(); const recs=fixture(dir,"run",[start,call,{kind:"check",checks:[{finding:CANARY}]},call,end]);
    const all=read(renderAuditOtlp(prepareAuditExport(dir))), suffix=read(renderAuditOtlp(prepareAuditExport(dir,"run:2")));
    expect(suffix.map(s=>s.spanId)).toEqual([all[0]!.spanId,all[2]!.spanId]);
    expect(suffix[0]!.traceId).toBe(all[0]!.traceId);
    expect(suffix[0]!.startTimeUnixNano).toBe(all[0]!.startTimeUnixNano);
    expect(suffix[0]!.endTimeUnixNano).toBe(all[0]!.endTimeUnixNano);
    expect(suffix[0]!.events).toEqual(all[0]!.events!.slice(3));
    for (const [i,e] of all[0]!.events!.entries()) {
      const a=attrs(e.attributes);expect(a["gnomon.seq"]).toEqual({intValue:String(i)});expect(a["gnomon.hash"]).toEqual({stringValue:recs[i]!.hash});
      expect(a["gnomon.prev_present"]).toEqual({boolValue:i>0});
      if(i)expect(a["gnomon.prev"]).toEqual({stringValue:recs[i]!.prev});else expect(a["gnomon.prev"]).toBeUndefined();
      expect(a["gnomon.surface_hash"]).toEqual({stringValue:SURFACE});expect(a["gnomon.harness"]).toEqual({stringValue:HARNESS});
    }
    expect(read(renderAuditOtlp(prepareAuditExport(dir,"run:4")))).toEqual([]);
  });
  it("withholds full-record content, arbitrary labels, paths, and unknown nested data", () => {
    const dir=folder();fixture(dir,CANARY,[{...start,harness:CANARY,surface_hash:CANARY},{...call,estimate:CANARY,finish:CANARY,unknown:CANARY},
      {kind:"tool_call",arguments:{secret:CANARY},command:CANARY,error:CANARY},{kind:"check",checks:[{finding:CANARY}]},end]);
    const body=renderAuditOtlp(prepareAuditExport(dir));expect(body).not.toContain(CANARY);expect(body).not.toContain(dir);
    const ch=read(body).find(s=>s.parentSpanId)!;const a=attrs(ch.attributes);
    for(const k of ["model","role","endpoint"])expect(a[`gnomon.model_call.${k}_sha256`]?.stringValue).toMatch(/^[a-f0-9]{64}$/);
    expect(a["gnomon.model_call.estimate"]).toBeUndefined();expect(a["gnomon.model_call.finish"]).toBeUndefined();
  });
  it("maps missing timing/metadata to explicit event-only timing, without invented duration or status", () => {
    const dir=folder();fixture(dir,"minimal",[{kind:"session_start"},{kind:"model_call",model:"mock"},{kind:"session_end"}]);
    const [root,ch]=read(renderAuditOtlp(prepareAuditExport(dir)));expect(ch!.parentSpanId).toBe(root!.spanId);
    expect(ch!.startTimeUnixNano).toBe(ch!.endTimeUnixNano);
    expect(attrs(ch!.attributes)["gnomon.duration_measured"]).toEqual({boolValue:false});expect(ch!.status).toBeUndefined();
  });
  it("rejects timestamp normalization rather than fabricating a time", () => {
    const dir=folder();fixture(dir,"bad",[start,{...call,ts:"2026-02-31T12:00:00.000Z"},end]);
    expect(()=>renderAuditOtlp(prepareAuditExport(dir))).toThrow(/invalid timestamp/);
  });
});
