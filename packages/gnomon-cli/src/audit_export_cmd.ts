/** A read-only audit export. Never grants trust, invokes a declared command, or
 * contacts a witness. All payload bytes are prepared before stdout is written.
 */
import { constants, closeSync, fstatSync, lstatSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  ANCHOR_FORMAT, collectAnchors, localAnchorRepo, parseToml, resolveAnchor, resolveAttest,
  resolveGnomonDir, trailName, verifyAttestation, type AnchorLog, type GnomonConfig,
  type ResolvedAnchor, type ResolvedAttest,
} from "gnomon-core";
import { isAuditTimestamp, parseExportJson, prepareAuditExport, readBoundedFileDescriptor, renderAuditJsonl, type ExportTrail } from "./audit_export_core.js";
import { renderAuditOtlp } from "./audit_export_otlp.js";

export const AUDIT_EXPORT_SUMMARY_SCHEMA = "gnomon.audit_export_summary/1";
type Proof = { status: string; covered_through: number | null; source?: string; detail?: string };
type OfflineAttest = ResolvedAttest & { externalVerifierDeclared: boolean };
type Cli = { dir?: string; positional: string[]; flags: Record<string, string>; json?: boolean };

const PROOF_FILE_LIMIT = 8 * 1024 * 1024;

function optionalRegular(path: string): string | undefined {
  let fd: number | undefined;
  try {
    let named;
    try { named = lstatSync(path); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw e; }
    if (!named.isFile() || named.isSymbolicLink()) throw new Error("not a regular file");
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const before = fstatSync(fd);
    if (!before.isFile() || before.ino !== named.ino || before.dev !== named.dev) throw new Error("file changed before read");
    const bytes = readBoundedFileDescriptor(fd, before.size, PROOF_FILE_LIMIT);
    const after = fstatSync(fd), current = lstatSync(path);
    if (!current.isFile() || before.ino !== current.ino || before.dev !== current.dev
        || before.size !== bytes.length || after.size !== current.size
        || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
        || after.mtimeMs !== current.mtimeMs || after.ctimeMs !== current.ctimeMs) throw new Error("file changed during read");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally { if (fd !== undefined) closeSync(fd); }
}

function inlineProofKey(value: unknown, root: string): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  if (value.includes("-----BEGIN")) return value;
  const bytes = optionalRegular(resolve(root, value));
  return bytes?.includes("-----BEGIN") ? bytes : undefined;
}

function readSettings(root?: string): { dir: string; attest: OfflineAttest; attestationDeclared: boolean; anchor: ResolvedAnchor } {
  const gnomonDir = resolveGnomonDir(root);
  const surfaceRoot = dirname(gnomonDir);
  // Only config.toml is needed. Loading unrelated profiles/tools or resolving
  // a workspace's named remote is not part of this read-only operation.
  const parsed = parseToml(optionalRegular(join(gnomonDir, "config.toml")) ?? "");
  const audit = (parsed.audit ?? {}) as Record<string, unknown>;
  const dir = resolve(surfaceRoot, typeof audit.dir === "string" && audit.dir ? audit.dir : ".gnomon-audit");
  const attestationDeclared = Object.hasOwn(audit, "attest");
  const attestDecl = { ...(audit.attest as Record<string, unknown> | undefined) };
  // Only a local public key is allowed, and only via a regular file snapshot.
  // The declared verifier wins over a public key in the native contract.
  // Never run it, but never silently substitute the local key for it either.
  const externalVerifierDeclared = typeof attestDecl.verify === "string" && Boolean(attestDecl.verify.trim());
  try { attestDecl.public_key = externalVerifierDeclared ? undefined : inlineProofKey(attestDecl.public_key, surfaceRoot); }
  catch { delete attestDecl.public_key; }
  attestDecl.verify = null;
  const anchorDecl = { ...(audit.anchor as Record<string, unknown> | undefined) };
  try { anchorDecl.tsa_cert = inlineProofKey(anchorDecl.tsa_cert, surfaceRoot); }
  catch { delete anchorDecl.tsa_cert; }
  anchorDecl.verify = null;
  // resolveAnchor pins a workspace remote by name. Export never needs the
  // remote address: use an inert URL for an otherwise valid Git declaration.
  if (anchorDecl.backend === "git" && typeof anchorDecl.remote === "string"
      && anchorDecl.remote.trim() && !anchorDecl.remote.trimStart().startsWith("-")) {
    anchorDecl.remote = "https://invalid.invalid/";
  }
  const config = {
    gnomonDir,
    config: { audit: { ...audit, ...(attestationDeclared ? { attest: attestDecl } : {}),
      ...(Object.hasOwn(audit, "anchor") ? { anchor: anchorDecl } : {}) } },
  } as unknown as GnomonConfig;
  const attest = resolveAttest(config, dir);
  attest.verify = null;
  const anchor = resolveAnchor(config, dir);
  anchor.verify = null;
  return { dir, attest: { ...attest, externalVerifierDeclared }, attestationDeclared, anchor };
}

const SHA256 = /^[a-f0-9]{64}$/;
const plainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isSequence = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function checkAttestation(trail: ExportTrail, settings: OfflineAttest, declared: boolean): Proof {
  const headPath = join(settings.dir, basename(trail.path));
  let heads: string | undefined;
  try { heads = optionalRegular(headPath); }
  catch { return { status: "not_checked", source: "local-heads", covered_through: null, detail: "heads not readable as a stable regular file" }; }
  if (heads === undefined || !heads.trim()) return {
    status: declared ? "unsigned" : "not_configured", covered_through: null,
    ...(declared ? { detail: "no local signed heads; signer may not have run or heads may have been removed" } : {}),
  };
  // The verifier accepts a few historical optional fields; an exporter must
  // not declare a head verified if its signed bytes omit the trail identity.
  // That identity and record count are part of the native AttestHead contract.
  for (const [i, line] of heads.split("\n").filter(Boolean).entries()) {
    let head: Record<string, unknown> & { seq: number; hash: string; trail: string };
    try {
      const candidate = parseExportJson(line);
      if (!plainObject(candidate) || !isSequence(candidate.seq) || candidate.records !== candidate.seq + 1
          || typeof candidate.trail !== "string" || !candidate.trail
          || typeof candidate.hash !== "string" || !SHA256.test(candidate.hash)
          || !isAuditTimestamp(candidate.ts) || typeof candidate.signature !== "string" || !candidate.signature) {
        throw new Error("malformed head");
      }
      head = candidate as typeof head;
    } catch { throw new Error(`${trail.session}: signed head verification failed at head line ${i + 1} (malformed)`); }
    // A locally present contradictory claim is no reason to emit a trusted
    // export, even when its authoritative signer cannot be checked offline.
    if (head.trail !== basename(trail.path) || trail.records[head.seq]?.hash !== head.hash) {
      throw new Error(`${trail.session}: signed head verification failed at seq ${head.seq} (local head does not match verified chain)`);
    }
  }
  if (settings.externalVerifierDeclared) return {
    status: "unverifiable", source: "local-heads", covered_through: null,
    detail: "configured verifier is authoritative; export never executes verifier commands",
  };
  // Verify a private copy of each already-read snapshot, preserving the
  // basename because attest.ts binds a signed head to that trail name.
  const temp = mkdtempSync(join(tmpdir(), "gnomon-audit-export-"));
  try {
    const snapshotPath = join(temp, basename(trail.path));
    const snapshotHeads = join(temp, "heads.jsonl");
    // A real trail may itself be named heads.jsonl; keep the two paths distinct.
    const distinctHeads = snapshotHeads === snapshotPath ? join(temp, "signed-heads.jsonl") : snapshotHeads;
    writeFileSync(snapshotPath, trail.snapshot, { mode: 0o600 });
    writeFileSync(distinctHeads, heads, { mode: 0o600 });
    const checked = verifyAttestation(snapshotPath, { ...settings, verify: null }, { headsPath: distinctHeads });
    if (checked.status === "broken") throw new Error(`${trail.session}: signed head verification failed at ${checked.problems.map(p => `seq ${p.seq} (${p.reason})`).join(", ")}`);
    return { status: checked.status, source: "local-heads", covered_through: checked.covered_through,
      ...(checked.status !== "signed" ? { detail: "no usable in-process public-key proof; configured verifier commands never run" } : {}) };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

class AnchorEvidenceError extends Error {}
async function anchorLog(settings: ResolvedAnchor): Promise<AnchorLog | undefined> {
  if (!settings.enabled) return undefined;
  // collectAnchors reads receipts even for the Git backend. Give it only a
  // private regular-file snapshot so no declared path can be a FIFO/link.
  const receipts = optionalRegular(join(settings.dir, "receipts.jsonl"));
  if (receipts) {
    for (const [i,line] of receipts.split("\n").filter(Boolean).entries()) {
      try {
        const r = parseExportJson(line);
        if (!plainObject(r) || (r.backend === settings.backend && !plainObject(r.statement))) {
          throw new Error("malformed receipt");
        }
        if (r.backend === settings.backend && plainObject(r.statement)
            && r.statement.anchor === ANCHOR_FORMAT && r.statement.scope === settings.scope
            && !isAnchorStatement(r.statement)) throw new Error("malformed local anchor statement");
      } catch {
        throw new AnchorEvidenceError(`local witness has a malformed receipt at line ${i+1}`);
      }
    }
  }
  const temp = mkdtempSync(join(tmpdir(), "gnomon-export-witness-"));
  try {
    if (receipts !== undefined) writeFileSync(join(temp, "receipts.jsonl"), receipts, { mode: 0o600 });
    const safeSettings = { ...settings, dir: temp, verify: null, command: null };
    if (settings.backend === "git") {
      // collectAnchors may initialize its local copy. Only open an existing
      // regular HEAD, so an absent cache remains absent during export.
      try {
        if (!lstatSync(join(localAnchorRepo(settings), "HEAD")).isFile()) return undefined;
      } catch { return undefined; }
      // A promisor repository can lazily fetch missing objects. Suppress that,
      // and don't read configurable global/system Git options during export.
      const keys = ["GIT_NO_LAZY_FETCH", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_ALLOW_PROTOCOL", "GIT_CONFIG_NOSYSTEM"];
      const saved = new Map(keys.map(k => [k, process.env[k]]));
      try {
        process.env.GIT_NO_LAZY_FETCH = "1";
        process.env.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : "/dev/null";
        process.env.GIT_CONFIG_SYSTEM = process.env.GIT_CONFIG_GLOBAL;
        process.env.GIT_CONFIG_NOSYSTEM = "1";
        process.env.GIT_CONFIG_COUNT = "0";
        delete process.env.GIT_CONFIG_PARAMETERS;
        process.env.GIT_ALLOW_PROTOCOL = "";
        return await collectAnchors(safeSettings, { offline: true });
      } finally {
        for (const [k,v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      }
    }
    // RFC3161 verification is in-process; cmd receipts are only checked for
    // integrity here, never by running their configured verifier.
    return await collectAnchors(safeSettings, { offline: true });
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

function isAnchorStatement(value: unknown): boolean {
  return plainObject(value) && isSequence(value.seq) && value.records === value.seq + 1
    && typeof value.trail === "string" && Boolean(value.trail)
    && typeof value.hash === "string" && SHA256.test(value.hash) && isAuditTimestamp(value.sealed_at);
}

function checkMissingAnchoredTrails(trails: ExportTrail[], dir: string, settings: ResolvedAnchor, log: AnchorLog | undefined): void {
  if (!log) return;
  const names = new Set(trails.map(t => trailName(settings.root, t.path)));
  for (const a of log.anchors) {
    const s = a.statement;
    if (!s || s.scope !== settings.scope || s.anchor !== ANCHOR_FORMAT || typeof s.trail !== "string") continue;
    if (!isAnchorStatement(s)) throw new Error("local witness has a malformed anchor statement");
    const name = basename(s.trail);
    // Only top-level audit trails (the same selection as export); pruned
    // checkpoints and evidence from other projects or nested paths are outside it.
    if (name.endsWith(".jsonl") && s.trail === trailName(settings.root, join(dir, name)) && !names.has(s.trail)) {
      throw new Error(`${name} seq ${s.seq}: local witness names a missing audit trail`);
    }
  }
}

function checkAnchor(trail: ExportTrail, settings: ResolvedAnchor, log: AnchorLog | undefined): Proof {
  if (!settings.declared) return { status: "not_configured", covered_through: null };
  if (!log || log.source === "none") return { status: "not_checked", covered_through: null, detail: "no usable local witness copy; export never contacts the witness" };
  if (log.findings.length) throw new Error(`${trail.session}: local witness has an invalid or malformed receipt`);
  let covered: number | null = null, localMatch: number | null = null;
  const name = trailName(settings.root, trail.path);
  for (const a of log.anchors) {
    const s = a.statement;
    if (s?.scope !== settings.scope || s.trail !== name || s.anchor !== ANCHOR_FORMAT) continue;
    if (!isAnchorStatement(s)) throw new Error(`${trail.session}: local witness has a malformed anchor statement`);
    if (a.check === "invalid") throw new Error(`${trail.session} seq ${s.seq}: invalid local anchor`);
    const record = trail.records[s.seq];
    if (!record || record.kind !== "session_end" || record.ts !== s.sealed_at || record.hash !== s.hash || trail.records.length < s.records) throw new Error(`${trail.session} seq ${s.seq}: local anchor does not match verified chain`);
    localMatch = Math.max(localMatch ?? -1, s.seq);
    if (a.check === "valid") covered = Math.max(covered ?? -1, s.seq);
  }
  return { status: covered !== null ? "anchored" : localMatch !== null ? "unchecked" : "not_checked",
    covered_through: covered, source: log.source,
    ...(localMatch !== null && covered !== localMatch ? { detail: `local unverified witness matches through seq ${localMatch}; not independent proof` }
      : covered === null ? { detail: "no checked anchor for this trail in local evidence" } : {}) };
}

function headProof(trail: ExportTrail, proof: Proof, checkedStatus: string) {
  const head_verified = proof.status === checkedStatus && proof.covered_through === trail.head.seq;
  const detail = proof.status === checkedStatus && !head_verified
    ? "independent proof covers a prefix, not the current export head" : proof.detail;
  return { ...proof, head_verified, ...(detail ? { detail } : {}) };
}

export async function cmdAuditExport(args: Cli): Promise<number> {
  const format = args.flags.format ?? "jsonl";
  const send = (o: unknown) => process.stderr.write(JSON.stringify(o) + "\n");
  try {
    if (args.positional.length || args.json || Object.keys(args.flags).some(k => k !== "since" && k !== "format" && k !== "trail")
        || (format !== "jsonl" && format !== "otlp") || args.flags.since === "true"
        || args.flags.since === "" || args.flags.trail === "true" || args.flags.trail === ""
        || (args.flags.since !== undefined && args.flags.trail !== undefined)) {
      throw new Error("Usage: gnomon audit export [--trail <trail-stem> | --since <trail-stem>:<seq>] [--format jsonl|otlp] [--dir <path>]");
    }
    const settings = readSettings(args.dir);
    const trails = prepareAuditExport(settings.dir, args.flags.since, args.flags.trail);
    let log: AnchorLog | undefined;
    try { log = await anchorLog(settings.anchor); }
    catch (error) { if (error instanceof AnchorEvidenceError) throw error; /* unreadable witness is not a successful independent check */ }
    if (args.flags.since === undefined && args.flags.trail === undefined) checkMissingAnchoredTrails(trails, settings.dir, settings.anchor, log);
    const summaries = trails.map(t => ({
      session: t.session, cursor: t.cursor, records: t.entries.length, head: t.head,
      attestation: headProof(t, checkAttestation(t, settings.attest, settings.attestationDeclared), "signed"),
      anchor: headProof(t, checkAnchor(t, settings.anchor, log), "anchored"),
    }));
    const payload = format === "jsonl" ? renderAuditJsonl(trails) : renderAuditOtlp(trails);
    process.stdout.write(payload);
    send({ schema: AUDIT_EXPORT_SUMMARY_SCHEMA, format, trails: summaries, exit: 0 });
    return 0;
  } catch (error) {
    send({ schema: AUDIT_EXPORT_SUMMARY_SCHEMA, format, error: error instanceof Error ? error.message : String(error), exit: 2 });
    return 2;
  }
}
