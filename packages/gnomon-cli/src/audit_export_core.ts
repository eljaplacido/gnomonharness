/** Verified, read-only snapshot and deterministic JSONL rendering for audit export.
 *
 * A session cursor selects one trail, not a global order across unrelated trails.
 * The exported record is always the exact parsed original, including its original
 * chain fields. The surrounding context is a convenience for downstream consumers.
 */
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { canonicalJson, recordHash, type AuditRecord } from "gnomon-core";

export interface ExportEntry {
  schema: "gnomon.audit_export/1";
  session: string;
  seq: number;
  prev: string | null;
  hash: string;
  surface_hash: string | null;
  harness: string | null;
  record: AuditRecord;
}

export interface ExportTrail {
  session: string;
  path: string;
  records: AuditRecord[];
  entries: ExportEntry[];
  head: { seq: number; hash: string };
  cursor: number | null;
  snapshot: string;
}

const SUFFIX = ".jsonl";
const STEM = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SHA256 = /^[a-f0-9]{64}$/;

/** A verified snapshot is intentionally all-or-nothing. Bound the raw data
 * and number of parsed records retained per invocation; the cursor never
 * permits validation of fewer than all records in a selected trail. */
export const AUDIT_EXPORT_LIMITS = { maxBytes: 32 * 1024 * 1024, maxRecords: 50_000 } as const;
interface ExportLimits { maxBytes: number; maxRecords: number }
interface ExportBudget { bytes: number; records: number }

/** Read exactly the initially observed size, plus one byte to detect growth.
 * Unlike readFileSync(fd), this can never keep allocating as a writer appends.
 * The caller still checks inode and metadata stability before and after read.
 * Internal to the audit-export implementation, not a public library API. */
export function readBoundedFileDescriptor(fd: number, size: number, maxBytes: number): Buffer {
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 0 || size > maxBytes) {
    throw new Error(`audit export byte budget exceeded (remaining ${maxBytes} bytes)`);
  }
  const bytes = Buffer.allocUnsafe(size);
  for (let offset = 0; offset < size;) {
    const n = readSync(fd, bytes, offset, size - offset, null);
    if (n === 0) throw new Error("file shrank while its snapshot was read; retry");
    offset += n;
  }
  if (readSync(fd, Buffer.alloc(1), 0, 1, null) !== 0) throw new Error("file grew while its snapshot was read; retry");
  return bytes;
}

function failure(session: string, message: string, seq?: number): never {
  throw new Error(`${session}${seq === undefined ? "" : ` seq ${seq}`}: ${message}`);
}

function readSnapshot(path: string, session: string, budget: ExportBudget): string {
  let fd: number | undefined;
  try {
    const named = lstatSync(path);
    if (!named.isFile() || named.isSymbolicLink()) failure(session, "trail is not a regular file");
    if (named.nlink !== 1) failure(session, "trail has multiple hard links; refusing an ambiguous trail identity");
    // O_NOFOLLOW when available blocks a last-component symlink swap.
    // O_NONBLOCK avoids hanging if the name is replaced by a FIFO.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const before = fstatSync(fd);
    if (!before.isFile() || before.nlink !== 1 || before.ino !== named.ino || before.dev !== named.dev) {
      failure(session, "trail changed before its snapshot could be read");
    }
    const raw = readBoundedFileDescriptor(fd, before.size, budget.bytes);
    budget.bytes -= raw.length;
    const after = fstatSync(fd);
    const current = lstatSync(path);
    if (!current.isFile() || current.isSymbolicLink() || current.nlink !== 1 || after.nlink !== 1
      || current.ino !== before.ino || current.dev !== before.dev
      || after.size !== before.size || raw.length !== before.size
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
      || current.size !== after.size || current.mtimeMs !== after.mtimeMs || current.ctimeMs !== after.ctimeMs) {
      failure(session, "trail changed while its snapshot was read; retry");
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  } catch (error) {
    return failure(session, error instanceof Error ? error.message : String(error));
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Native JSON.stringify never emits duplicate object keys or nonfinite numbers.
 * JSON.parse alone quietly discards duplicate names and turns overflow into
 * Infinity, which canonicalJson would then serialize as null. Those are not
 * valid alternative representations of a verified native record. Parse first
 * with the platform parser, then inspect object key spellings (including
 * escaped spellings) rather than imposing whitespace or field order. */
export function parseExportJson(line: string): unknown {
  const parsed = JSON.parse(line, (_key: string, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("non-finite JSON number");
    return value;
  });
  const stack: Array<Set<string> | null> = [];
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g;
  for (const token of line.matchAll(tokens)) {
    const text = token[0];
    if (text === "{") stack.push(new Set());
    else if (text === "[") stack.push(null);
    else if (text === "}" || text === "]") stack.pop();
    else {
      const keys = stack.at(-1);
      if (!keys) continue;
      let end = token.index! + text.length;
      while (end < line.length && /\s/.test(line[end]!)) end++;
      if (line[end] !== ":") continue;
      const name = JSON.parse(text) as string;
      if (keys.has(name)) throw new Error("duplicate JSON object key");
      keys.add(name);
    }
  }
  return parsed;
}

export function isAuditTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function parseTrail(session: string, snapshot: string, budget: ExportBudget): AuditRecord[] {
  if (!snapshot.length) failure(session, "empty trail", 0);
  const records: AuditRecord[] = [];
  let previous: string | null = null;
  let previousKind: string | null = null;
  // Do not split all the lines before enforcing the record budget: a file
  // containing many tiny lines could otherwise allocate an unbounded array.
  for (let offset = 0; offset < snapshot.length;) {
    const seq = records.length;
    if (budget.records === 0) failure(session, "audit export record budget exceeded", seq);
    budget.records--;
    const newline = snapshot.indexOf("\n", offset);
    const end = newline === -1 ? snapshot.length : newline;
    const line = snapshot.slice(offset, end);
    offset = newline === -1 ? snapshot.length : newline + 1;
    let candidate: unknown;
    try {
      candidate = parseExportJson(line);
    } catch {
      failure(session, "invalid JSON record", seq);
    }
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      failure(session, "record is not an object", seq);
    }
    const r = candidate as AuditRecord;
    if (!Number.isSafeInteger(r.seq) || r.seq !== seq) {
      failure(session, `non-contiguous sequence (expected ${seq})`, seq);
    }
    if (typeof r.hash !== "string" || !SHA256.test(r.hash)) failure(session, "missing or invalid record hash", seq);
    if (r.prev !== previous) failure(session, "broken previous hash link", seq);
    if (recordHash(r) !== r.hash) failure(session, "record hash mismatch", seq);
    if (typeof r.kind !== "string" || !r.kind) failure(session, "invalid record kind", seq);
    if (!isAuditTimestamp(r.ts)) failure(session, "invalid timestamp", seq);
    if (seq === 0 && r.kind !== "session_start") failure(session, "initial record must be session_start", seq);
    if (seq > 0 && r.kind === "session_start") failure(session, "duplicate session_start", seq);
    if (previousKind === "session_end" && r.kind !== "session_resume") {
      failure(session, "appended after seal without session_resume", seq);
    }
    // A native interactive session may emit session_resume before a seal
    // (after initialization), and recovery can resume a crashed prefix.
    // Only the transition immediately *after* a seal is constrained.
    records.push(r);
    previous = r.hash;
    previousKind = r.kind;
  }
  if (previousKind !== "session_end") failure(session, "unsealed trail (missing final session_end)", records.length - 1);
  return records;
}

function readTrail(dir: string, session: string, cursor: number | null, budget: ExportBudget): ExportTrail {
  const path = join(dir, session + SUFFIX);
  const snapshot = readSnapshot(path, session, budget);
  const records = parseTrail(session, snapshot, budget);
  const last = records[records.length - 1]!;
  if (cursor !== null && cursor > last.seq) failure(session, "cursor is outside trail", cursor);
  const entries: ExportEntry[] = [];
  let surfaceHash: string | null = null;
  let harness: string | null = null;
  for (const r of records) {
    // Process the full verified trail so suffix records retain the context at
    // the cursor, including any earlier session_resume surface transition.
    if (typeof r.surface_hash === "string") surfaceHash = r.surface_hash;
    if (typeof r.harness === "string") harness = r.harness;
    if (cursor !== null && r.seq <= cursor) continue;
    entries.push({
      schema: "gnomon.audit_export/1",
      session,
      seq: r.seq,
      prev: r.prev,
      hash: r.hash!,
      surface_hash: surfaceHash,
      harness,
      record: r,
    });
  }
  return { session, path, records, entries, head: { seq: last.seq, hash: last.hash! }, cursor, snapshot };
}

/** Preflight all selected files before rendering or writing anything. This
 * checks internal integrity, not external attestation/anchor evidence, which
 * the CLI reports separately. No writes or external calls occur here. */
export function prepareAuditExport(dir: string, since?: string, trail?: string, limits: ExportLimits = AUDIT_EXPORT_LIMITS): ExportTrail[] {
  if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes < 0 || limits.maxBytes > AUDIT_EXPORT_LIMITS.maxBytes
      || !Number.isSafeInteger(limits.maxRecords) || limits.maxRecords < 0 || limits.maxRecords > AUDIT_EXPORT_LIMITS.maxRecords) {
    throw new Error("invalid audit export resource limits");
  }
  const budget: ExportBudget = { bytes: limits.maxBytes, records: limits.maxRecords };
  // One explicit trail may be read from its first record without depending
  // on unrelated active/incomplete trails. A cursor already names a trail.
  if (since !== undefined && trail !== undefined) throw new Error("--trail and --since are mutually exclusive");
  if (trail !== undefined && !STEM.test(trail)) throw new Error("invalid audit export trail (expected trail stem)");
  let cursor: { session: string; seq: number } | null = null;
  if (since !== undefined) {
    const match = /^([A-Za-z0-9][A-Za-z0-9._-]*):(0|[1-9][0-9]*)$/.exec(since);
    if (!match || !Number.isSafeInteger(Number(match[2]))) throw new Error("invalid audit export cursor (expected trail-stem:seq)");
    cursor = { session: match[1]!, seq: Number(match[2]) };
  }
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("audit directory is not a regular directory");
  const names = readdirSync(dir).filter((name) => name.endsWith(SUFFIX)).sort();
  const stems = names.map((name) => basename(name, SUFFIX));
  let selected: string[];
  if (cursor) {
    if (!stems.includes(cursor.session)) failure(cursor.session, "cursor trail does not exist");
    selected = [cursor.session];
  } else if (trail !== undefined) {
    if (!stems.includes(trail)) failure(trail, "selected trail does not exist");
    selected = [trail];
  } else {
    if (!stems.length) throw new Error("no audit trails to export");
    selected = stems;
  }
  for (const session of selected) if (!STEM.test(session)) failure(session, "invalid trail stem");
  return selected.map((session) => readTrail(dir, session, cursor?.seq ?? null, budget));
}

/** The data stream contains only canonical JSON lines and no diagnostics. */
export function renderAuditJsonl(trails: readonly ExportTrail[]): string {
  return trails.map((trail) => trail.entries.map((entry) => canonicalJson(entry) + "\n").join("")).join("");
}
