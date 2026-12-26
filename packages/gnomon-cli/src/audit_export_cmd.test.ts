import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { headDigest, recordHash, resolveAnchor, statementFor, statementDigest, type AuditRecord, type GnomonConfig } from "gnomon-core";

const GNOMON = join(dirname(fileURLToPath(import.meta.url)), "../gnomon.js");
const TEMP: string[] = [];
afterEach(() => { for (const dir of TEMP.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const marker = "PRIVATE_PROMPT_MUST_NOT_LEAK";
function fixture(records?: AuditRecord[]) {
  const root = mkdtempSync(join(tmpdir(), "gnomon-export-cmd-"));
  TEMP.push(root);
  const surface = join(root, ".gnomon");
  const audit = join(root, "records");
  mkdirSync(surface); mkdirSync(audit);
  const config = join(surface, "config.toml");
  writeFileSync(config, '[audit]\nenabled = true\ndir = "records"\n');
  const trail = join(audit, "session-a.jsonl");
  const source = records ?? [
    { seq: 0, ts: "2026-01-01T00:00:00.000Z", kind: "session_start", prev: null, surface_hash: "a".repeat(64), harness: "gnomon/test" },
    { seq: 1, ts: "2026-01-01T00:00:01.000Z", kind: "model_call", prev: null, model: "test", ms: 500, code: 0, prompt: marker },
    { seq: 2, ts: "2026-01-01T00:00:02.000Z", kind: "session_end", prev: null },
  ] as AuditRecord[];
  let prev: string | null = null;
  for (const r of source) { r.prev = prev; r.hash = recordHash(r); prev = r.hash; }
  writeFileSync(trail, source.map(r => JSON.stringify(r)).join("\n") + "\n");
  const run = (...args: string[]) => spawnSync(process.execPath, [GNOMON, "audit", "export", "--dir", root, ...args], {
    cwd: root, encoding: "utf8", env: { ...process.env, HOME: root, USERPROFILE: root, XDG_DATA_HOME: join(root, "data"), GNOMON_NO_UPDATE_CHECK: "1" },
  });
  return { root, surface, audit, config, trail, source, run };
}
function summary(r: ReturnType<ReturnType<typeof fixture>["run"]>) { return JSON.parse(r.stderr.trim()); }

describe("gnomon audit export CLI", () => {
  it("uses configured directory; deterministically emits the original records and summary", () => {
    const f = fixture();
    const a = f.run(), b = f.run();
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toBe(b.stdout); expect(a.stderr).toBe(b.stderr);
    expect(a.stdout.trim().split("\n").map(l => JSON.parse(l).record)).toEqual(f.source);
    const contract = JSON.parse(readFileSync(join(dirname(GNOMON), "../../conformance/audit_export_summary.json"), "utf8"));
    expect(Object.keys(summary(a)).sort()).toEqual(contract.success_keys.sort());
    for (const l of a.stdout.trim().split("\n")) {
      const envelope = JSON.parse(l); expect(envelope.schema).toBe(contract.jsonl.schema);
      expect(Object.keys(envelope).sort()).toEqual(contract.jsonl.envelope_keys.sort());
    }
    expect(Object.keys(summary(a).trails[0]).sort()).toEqual(contract.trail_keys.sort());
    expect(Object.keys(summary(a).trails[0].head).sort()).toEqual(contract.head_keys.sort());
    for (const key of contract.proof_required_keys) expect(summary(a).trails[0].attestation).toHaveProperty(key);
    expect(summary(a)).toMatchObject({ schema: "gnomon.audit_export_summary/1", exit: 0, trails: [{
      session: "session-a", cursor: null, records: 3, head: { seq: 2, hash: f.source[2]!.hash },
      attestation: { status: "not_configured", covered_through: null }, anchor: { status: "not_configured", covered_through: null },
    }] });
  });
  it("uses an exclusive cursor, including empty incremental success", () => {
    const f = fixture();
    const r = f.run("--since", "session-a:1", "--format", "jsonl");
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout).record).toEqual(f.source[2]);
    const e = f.run("--since", "session-a:2");
    expect(e.status, e.stderr).toBe(0); expect(e.stdout).toBe("");
    expect(summary(e).trails[0].head.seq).toBe(2);
  });
  it("exports a newly discovered sealed trail even when another trail is live", () => {
    const f = fixture();
    writeFileSync(join(f.audit, "live.jsonl"), JSON.stringify(f.source[0]) + "\n");
    const all = f.run(); expect(all.status).toBe(2); expect(all.stdout).toBe("");
    const selected = f.run("--trail", "session-a");
    expect(selected.status, selected.stderr).toBe(0);
    expect(selected.stdout.trim().split("\n").map(l => JSON.parse(l).seq)).toEqual([0,1,2]);
    expect(summary(selected).trails[0].cursor).toBeNull();
    for (const flags of [["--trail", "live"], ["--trail"], ["--trail", "absent"], ["--trail", "../session-a"], ["--trail", "session-a", "--since", "session-a:1"]]) {
      const rejected = f.run(...flags); expect(rejected.status, rejected.stderr).toBe(2); expect(rejected.stdout).toBe("");
    }
  });
  it("rejects a tampered prefix before emitting any selected suffix", () => {
    const f = fixture();
    writeFileSync(f.trail, readFileSync(f.trail, "utf8").replace(marker, "changed"));
    const r = f.run("--since", "session-a:1");
    expect(r.status).toBe(2); expect(r.stdout).toBe(""); expect(summary(r).error).toMatch(/seq 1/);
  });
  it("emits metadata-only OTLP and excludes prompt text", () => {
    const f = fixture();
    const r = f.run("--format", "otlp");
    expect(r.status, r.stderr).toBe(0); const otlp = JSON.parse(r.stdout);
    const spans=otlp.resourceSpans.flatMap((x:any)=>x.scopeSpans.flatMap((s:any)=>s.spans));
    const contract = JSON.parse(readFileSync(join(dirname(GNOMON), "../../conformance/audit_export_summary.json"), "utf8"));
    expect(contract.otlp.model_call_parent).toBe("session root spanId");
    expect(spans).toHaveLength(2); expect(spans[1].parentSpanId).toBe(spans[0].spanId);
    expect(spans[1].traceId).toBe(spans[0].traceId);
    expect(r.stdout).not.toContain(marker);
  });
  it.each([["--since"], ["--format", "csv"], ["--since","../session-a:0"], ["--since","session-a:3"], ["--since", "absent:0"]])("fails without partial output on invalid selection %#", (...args) => {
    const f = fixture(); const r = f.run(...args); expect(r.status).toBe(2); expect(r.stdout).toBe(""); expect(summary(r).error).toBeTruthy();
  });
  it("uses a signed head with local public key; never runs configured signer", () => {
    const f = fixture();
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    writeFileSync(join(f.root,"pub.pem"), publicKey.export({ type: "spki", format: "pem" }));
    writeFileSync(f.config, readFileSync(f.config,"utf8") + '[audit.attest]\nsign = "touch RAN_SIGNER"\npublic_key = "pub.pem"\n');
    const head = { seq: 2, hash: f.source[2]!.hash!, records: 3, ts: f.source[2]!.ts, trail: "session-a.jsonl", algorithm: "ed25519", signature_encoding: "base64" as const, key_id: null };
    const signature = sign(null, Buffer.from(headDigest(head)), privateKey).toString("base64");
    mkdirSync(join(f.audit,"heads")); writeFileSync(join(f.audit,"heads","session-a.jsonl"), JSON.stringify({...head,signature})+"\n");
    const r = f.run(); expect(r.status,r.stderr).toBe(0);
    expect(summary(r).trails[0].attestation).toMatchObject({ status: "signed", covered_through: 2, head_verified: true });
    expect(existsSync(join(f.root,"RAN_VERIFIER"))).toBe(false); expect(existsSync(join(f.root,"RAN_SIGNER"))).toBe(false);
    const prefix = {...head, seq: 1, hash: f.source[1]!.hash!, records: 2};
    const prefixSig = sign(null, Buffer.from(headDigest(prefix)), privateKey).toString("base64");
    writeFileSync(join(f.audit,"heads","session-a.jsonl"), JSON.stringify({...prefix,signature:prefixSig})+"\n");
    const partial=f.run(); expect(partial.status,partial.stderr).toBe(0);
    expect(summary(partial).trails[0].attestation).toMatchObject({status:"signed",covered_through:1,head_verified:false});
    writeFileSync(join(f.audit,"heads","session-a.jsonl"), JSON.stringify({...head,signature: "AAAA"})+"\n");
    const invalid=f.run(); expect(invalid.status).toBe(2); expect(invalid.stdout).toBe(""); expect(summary(invalid).error).toMatch(/signed head verification failed/);
    // A genuine signature without a bound trail name cannot be a verified
    // export head, even if the native signature checker accepts its bytes.
    const { trail: _trail, ...unbound } = head;
    const unboundSig = sign(null, Buffer.from(headDigest(unbound as typeof head)), privateKey).toString("base64");
    writeFileSync(join(f.audit,"heads","session-a.jsonl"), JSON.stringify({...unbound,signature:unboundSig})+"\n");
    const missingIdentity=f.run(); expect(missingIdentity.status).toBe(2); expect(missingIdentity.stdout).toBe(""); expect(summary(missingIdentity).error).toMatch(/malformed/);
    // Native verify gives the configured command precedence over the key.
    // Export must not substitute a successful local check for that authority,
    // and must never execute the command (even if it would reject the head).
    writeFileSync(f.config, readFileSync(f.config,"utf8") + 'verify = "touch RAN_VERIFIER; exit 1"\n');
    writeFileSync(join(f.audit,"heads","session-a.jsonl"), JSON.stringify({...head,signature})+"\n");
    const offline = f.run(); expect(offline.status,offline.stderr).toBe(0);
    expect(summary(offline).trails[0].attestation).toMatchObject({status:"unverifiable",covered_through:null,head_verified:false});
    expect(existsSync(join(f.root,"RAN_VERIFIER"))).toBe(false); expect(existsSync(join(f.root,"RAN_SIGNER"))).toBe(false);
    writeFileSync(join(f.audit,"heads","session-a.jsonl"), JSON.stringify({...head,hash:"b".repeat(64),signature})+"\n");
    const conflicting = f.run(); expect(conflicting.status).toBe(2); expect(conflicting.stdout).toBe("");
    expect(summary(conflicting).error).toMatch(/local head does not match/); expect(existsSync(join(f.root,"RAN_VERIFIER"))).toBe(false);
  });
  it("reports a matching local Git cache as unchecked, and rejects a conflicting head without contacting a remote", () => {
    const f=fixture();
    writeFileSync(f.config, readFileSync(f.config,"utf8") + '[audit.anchor]\nbackend = "git"\nremote = "https://invalid.invalid/no-network"\nref = "refs/heads/anchors"\n');
    const config={gnomonDir:f.surface,config:{audit:{anchor:{backend:"git",remote:"https://invalid.invalid/no-network",ref:"refs/heads/anchors"}}}} as unknown as GnomonConfig;
    const a=resolveAnchor(config,f.audit);
    const cache=join(f.root,"data","gnomon","anchors",a.scope,"git");
    mkdirSync(cache,{recursive:true});
    const git=(args:string[], input?:string) => {
      const r=spawnSync("git",args,{cwd:cache,encoding:"utf8",input,env:{...process.env,GIT_CONFIG_GLOBAL:process.platform==="win32"?"NUL":"/dev/null",GIT_CONFIG_NOSYSTEM:"1",GIT_AUTHOR_NAME:"Fixture",GIT_AUTHOR_EMAIL:"fixture@example.invalid",GIT_COMMITTER_NAME:"Fixture",GIT_COMMITTER_EMAIL:"fixture@example.invalid"}});
      expect(r.status,r.stderr).toBe(0); return r.stdout.trim();
    };
    git(["init","--bare","-q"]);
    const statement=statementFor(a,f.trail,f.source[2]!,3);
    const publishLocal=(st:typeof statement) => {
      const blob=git(["hash-object","-w","--stdin"],JSON.stringify(st)+"\n");
      const tree=git(["mktree"],`100644 blob ${blob}\tanchors.jsonl\n`);
      const commit=git(["commit-tree",tree,"-m","fixture"]);
      git(["update-ref","refs/heads/anchors",commit]);
    };
    publishLocal(statement);
    const r=f.run(); expect(r.status,r.stderr).toBe(0);
    expect(summary(r).trails[0].anchor).toMatchObject({status:"unchecked",head_verified:false,covered_through:null,source:"local-copy"});
    publishLocal({...statement,hash:"b".repeat(64)});
    const bad=f.run();expect(bad.status).toBe(2);expect(bad.stdout).toBe("");expect(summary(bad).error).toMatch(/local anchor does not match/);
  });
  it("declared but unchecked command receipt is not independent proof and never invokes the commands", () => {
    const f = fixture();
    writeFileSync(f.config, readFileSync(f.config,"utf8") + '[audit.anchor]\nbackend = "cmd"\ncommand = "touch RAN_ANCHOR"\nverify = "touch RAN_VERIFY"\n');
    const config={gnomonDir:f.surface,config:{audit:{anchor:{backend:"cmd",command:"unused"}}}} as unknown as GnomonConfig;
    const a=resolveAnchor(config,f.audit);
    mkdirSync(a.dir);
    const statement=statementFor(a,f.trail,f.source[2]!,3);
    writeFileSync(join(a.dir,"receipts.jsonl"),JSON.stringify({backend:"cmd",statement,digest:statementDigest(statement),receipt:{output:"opaque"},delivered_at:f.source[2]!.ts})+"\n");
    const r=f.run(); expect(r.status,r.stderr).toBe(0);
    expect(summary(r).trails[0].anchor).toMatchObject({status:"unchecked",covered_through:null,source:"receipts",head_verified:false});
    expect(existsSync(join(f.root,"RAN_ANCHOR"))).toBe(false);expect(existsSync(join(f.root,"RAN_VERIFY"))).toBe(false);
    // An anchor statement is about a seal, not a model call. Even a matching
    // hash with a consistent receipt digest cannot claim a non-sealing record.
    const notSeal=statementFor(a,f.trail,f.source[1]!,2);
    writeFileSync(join(a.dir,"receipts.jsonl"),JSON.stringify({backend:"cmd",statement:notSeal,digest:statementDigest(notSeal),receipt:{},delivered_at:f.source[2]!.ts})+"\n");
    const nonSeal=f.run(); expect(nonSeal.status).toBe(2); expect(nonSeal.stdout).toBe(""); expect(summary(nonSeal).error).toMatch(/local anchor does not match/);
    const malformedStatement={...statement, records:1};
    writeFileSync(join(a.dir,"receipts.jsonl"),JSON.stringify({backend:"cmd",statement:malformedStatement,digest:statementDigest(malformedStatement),receipt:{},delivered_at:f.source[2]!.ts})+"\n");
    const invalidCount=f.run(); expect(invalidCount.status).toBe(2); expect(invalidCount.stdout).toBe(""); expect(summary(invalidCount).error).toMatch(/malformed receipt/);
    const missing = {...statement, trail:"records/vanished.jsonl"};
    writeFileSync(join(a.dir,"receipts.jsonl"),JSON.stringify({backend:"cmd",statement:missing,digest:statementDigest(missing),receipt:{},delivered_at:f.source[2]!.ts})+"\n");
    const all=f.run();expect(all.status).toBe(2); expect(all.stdout).toBe(""); expect(summary(all).error).toMatch(/missing audit trail/);
    const selected=f.run("--since","session-a:1");expect(selected.status,selected.stderr).toBe(0);
    writeFileSync(join(a.dir,"receipts.jsonl"),JSON.stringify({backend:"cmd",statement,digest:"invalid",receipt:{output:"opaque"}})+"\n");
    const invalid=f.run();expect(invalid.status).toBe(2);expect(invalid.stdout).toBe("");expect(summary(invalid).error).toMatch(/invalid local anchor/);
    writeFileSync(join(a.dir,"receipts.jsonl"),"{not-json}\n");
    const malformed=f.run(); expect(malformed.status).toBe(2); expect(malformed.stdout).toBe(""); expect(summary(malformed).error).toMatch(/malformed receipt/);
  });
});
