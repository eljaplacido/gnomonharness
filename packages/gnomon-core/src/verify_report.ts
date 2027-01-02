/** A deliberately bounded JUnit subset for [verify] report (#268). Reports are
 * observations from the declared command, never an independent attestation of
 * what that command tested. No DTD, external resources or extension elements.
 */
import { createHash } from "node:crypto";
import { constants as F, openSync, closeSync, lstatSync, realpathSync, mkdirSync, fstatSync, readSync, type BigIntStats } from "node:fs";
import { resolve, join, relative, isAbsolute, sep } from "node:path";
import { removeIn } from "./root_fs.js";
import { findRepository, safeGit } from "./git_safe.js";
import { foldTreeName, unsafeTreePath } from "./surface_tree.js";

export type VerifyTest = { id: string; outcome: "passed" | "failed" | "error" | "skipped" };
export type VerifyReportEvidence = { sha256: string; tests: VerifyTest[] };
export type VerifyReportResult<T> = { output?: T; evidence?: VerifyReportEvidence; error?: string };

// The audit entry, too, must remain bounded. These are byte limits, not JS string lengths.
const MAX_BYTES = 2 * 1024 * 1024, MAX_TESTS = 4096, MAX_ID = 512, MAX_IDS_BYTES = 128 * 1024;
const MAX_DEPTH = 32, MAX_NODES = 32768, MAX_ATTRS = 64;
class Refusal extends Error {}
function fail(reason: string): never { throw new Refusal(reason); }
function reason(error: unknown): string { return error instanceof Refusal ? error.message : "report I/O failed"; }
const idPart = (s: string) => s.normalize("NFC").replace(/%/g, "%25").replace(/:/g, "%3A");
function testId(attrs: Map<string, string>): string {
  const name = attrs.get("name"), cls = attrs.get("classname") ?? "";
  if (!name?.trim() || /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(cls + name)) fail("invalid test identity");
  const id = (cls ? idPart(cls) + "::" : "") + idPart(name);
  if (Buffer.byteLength(id) > MAX_ID) fail("test identity too long");
  return id;
}
function decode(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(?:([a-z]+)|#x([0-9a-fA-F]{1,6})|#([0-9]{1,7}));|&/g, (_, named?: string, hex?: string, dec?: string) => {
    if (named === "amp") return "&";
    if (named === "lt") return "<";
    if (named === "gt") return ">";
    if (named === "apos") return "'";
    if (named === "quot") return '"';
    if (hex === undefined && dec === undefined) fail("invalid XML reference");
    const n = parseInt((hex ?? dec)!, hex !== undefined ? 16 : 10);
    if (!(n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff))) fail("invalid XML character");
    return String.fromCodePoint(n);
  });
}
type Counts = { tests: number; failures: number; errors: number; skipped: number };
const counts = (): Counts => ({ tests: 0, failures: 0, errors: 0, skipped: 0 });
const countKeys = ["tests", "failures", "errors", "skipped"] as const;
type Frame = { tag: string; attrs: Map<string,string>; counts: Counts; direct?: Counts; test?: VerifyTest; stated?: VerifyTest["outcome"]; children?: number; skip?: Map<string,string>; emptySkip?: boolean; dualTodo?: boolean; rawFailure?: boolean; hasText?: boolean };
const parents: Record<string,readonly string[]> = {
  testsuites: [], testsuite: ["testsuites", "testsuite"], testcase: ["testsuite", "testsuites"],
  failure: ["testcase"], skipped: ["testcase"], error: ["testcase"],
  properties: ["testsuite", "testcase"], property: ["properties"], "system-out": ["testcase","testsuite"], "system-err": ["testcase","testsuite"],
};
// Only these built-in reporter elements/attributes may use its alternative
// summary convention. No metadata is used to establish a test's outcome.
const nodeAttrs: Readonly<Record<string, readonly string[]>> = {
  testsuites: [], testsuite: ["name","time","disabled","errors","tests","failures","skipped","timestamp","hostname"],
  testcase: ["name","time","classname","file","failure"],
  skipped: ["type","message"], failure: ["type","message"],
};
const textTags = new Set(["failure", "error", "skipped", "system-out", "system-err", "property"]);
function statedOutcome(attrs: Map<string,string>): VerifyTest["outcome"] | undefined {
  // Node's flat JUnit reporter repeats failure text as an attribute.
  // Never interpret that attribute alone (including an empty message) as a pass.
  let result: VerifyTest["outcome"] | undefined = attrs.has("failure") ? "failed" : undefined;
  if (attrs.has("error")) {
    if (result) fail("contradictory test status");
    result = "error";
  }
  for (const key of ["status","result","outcome", "disabled","skipped","executed"]) {
    if (!attrs.has(key)) continue;
    const value = attrs.get(key)!.toLowerCase();
    let next: VerifyTest["outcome"] | undefined;
    if (key === "disabled" || key === "skipped" || key === "executed") {
      if (!["true","false","0","1"].includes(value)) fail("unknown test status");
      if ((value === "true" || value === "1") === (key !== "executed")) next = "skipped";
    } else if (["run","completed"].includes(value)) continue;
    else if (["passed","pass","success"].includes(value)) next = "passed";
    else if (["skipped","notrun","not_run","suppressed","disabled"].includes(value)) next = "skipped";
    else if (["failure","failed"].includes(value)) next = "failed";
    else if (value === "error") next = "error";
    else fail("unknown test status");
    if (result && next && result !== next) fail("contradictory test status");
    result = next ?? result;
  }
  return result;
}

/** UTF-8 only; NFC name/classname form an unambiguous ID: escape '%' and ':' in
 * each component, then join with '::' (no separator for absent classname).
 * Duplicate IDs or inconsistent declared totals invalidate the whole report.
 * A genuinely empty, well-formed suite does not imply any test passed. */
export function parseJUnit(bytes: Uint8Array): VerifyTest[] {
  if (!bytes.length || bytes.length > MAX_BYTES) fail("report empty or too large");
  let s: string;
  try { s = new TextDecoder("utf-8", {fatal:true}).decode(bytes); } catch { fail("report is not UTF-8"); }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(s)) fail("invalid XML character");
  // XML normalizes CR/CRLF before parsing (including CDATA).
  s = s.replace(/\r\n?/g, "\n");
  const stack: Frame[] = [], tests: VerifyTest[] = [], ids = new Set<string>();
  let i = 0, nodes = 0, totalIds = 0, root = false;
  // Select a convention for the entire document, never independently per field
  // or per suite. Summaries corroborate leaves; they cannot create a test ID.
  let descendantProfile = true, nodeProfile = true, nestedSuite = false;
  let dualTodo = false, nodeTodoShape = true, nodeTodos = 0, nodeSuites = 0;
  // Flat reports have no suite counters. The built-in reporter also supplies
  // a final run-summary diagnostic block. Require it for the dual-TODO
  // exception, including consistency with the normalized leaf outcomes.
  const nodeFooter: string[] = [];
  const word = /[A-Za-z_][A-Za-z0-9_.:-]*/y;
  const ws = /[ \n\t]+/y;
  const space = () => { ws.lastIndex = i; if (ws.test(s)) i = ws.lastIndex; };
  const name = () => { word.lastIndex = i; const m = word.exec(s); if (!m) fail("invalid XML name"); i = word.lastIndex; return m[0]; };
  const pop = () => {
    const f = stack.pop()!, parent = stack.at(-1);
    if (f.test) {
      if (!f.dualTodo && f.stated && f.children && f.test.outcome !== f.stated) fail("contradictory test status");
      if (!f.children && f.stated) f.test.outcome = f.stated;
      // A Node failure or skip is an observed child element, not status
      // text alone. Preserve the historic attribute dialect in the other profile.
      if (f.test.outcome === "failed" && !(f.attrs.has("failure") && f.children)) nodeProfile = false;
      if (f.skip?.get("type") === "todo") nodeTodos++;
      if (f.skip && (!f.emptySkip || !f.skip.get("message")?.trim())) nodeTodoShape = false;
      f.rawFailure = !!f.dualTodo || f.test.outcome === "failed";
      tests.push(f.test);
      f.counts.tests = 1;
      if (f.test.outcome === "failed") f.counts.failures++;
      else if (f.test.outcome === "error") f.counts.errors++;
      else if (f.test.outcome === "skipped") f.counts.skipped++;
    }
    if (f.tag === "failure") {
      // Validate repeated diagnostic metadata across the whole strict profile,
      // not just the dual-status leaf. It is not retained in the audit.
      if (!f.hasText || !f.attrs.has("type") || !f.attrs.has("message")
          || parent?.attrs.get("failure")?.trim() !== f.attrs.get("message")) nodeTodoShape = false;
    }
    if (f.tag === "testsuite" || f.tag === "testsuites") {
      // Mocha XUnit emits failures="0" and errors=stats.failures, while
      // assertion failures use <failure>. Reconcile the total for this
      // precise convention, never relabel per-case <error> as <failure>.
      const pooled = f.attrs.get("failures") === "0" && f.attrs.has("errors")
        && Number(f.attrs.get("errors")) === f.counts.failures + f.counts.errors;
      for (const k of countKeys) {
        const a = f.attrs.get(k);
        if (a === undefined) continue;
        if (!/^\d{1,8}$/.test(a)) fail("suite counts disagree with cases");
        if (Number(a) !== f.counts[k] && !(pooled && (k === "failures" || k === "errors"))) descendantProfile = false;
      }
      if (f.attrs.has("disabled") && !/^0+$/.test(f.attrs.get("disabled")!)) fail("unsupported disabled suite count");
      // Node v24 built-in reporter: a bare wrapper, then nonempty suites
      // whose complete tuple describes immediate child cases or child suites.
      // A child group may contribute to both the failed and skipped buckets.
      if (f.tag === "testsuites") nodeProfile &&= f.attrs.size === 0;
      else {
        if (!f.attrs.get("name")?.trim() || !f.attrs.has("timestamp") || !f.attrs.has("hostname")
            || !/^\d+\.\d{6}$/.test(f.attrs.get("time") ?? "")) nodeTodoShape = false;
        nodeSuites++;
        nestedSuite ||= parent?.tag === "testsuite";
        const direct = f.direct!;
        nodeProfile &&= !!parent && direct.tests > 0 && f.attrs.get("disabled") === "0"
          && countKeys.every(k => f.attrs.get(k) === String(direct[k]));
      }
    }
    if (parent) {
      for (const k of countKeys) parent.counts[k] += f.counts[k];
      parent.rawFailure ||= f.rawFailure;
      if (parent.direct && (f.tag === "testsuite" || f.tag === "testcase")) {
        parent.direct.tests++;
        if (f.rawFailure) parent.direct.failures++;
        if (f.counts.skipped > 0) parent.direct.skipped++;
      }
    }
  };
  if (s.startsWith("<?xml")) {
    const end = s.indexOf("?>", i);
    if (end < 0 || end > 180 || !/^<\?xml[ \n\t]+version[ \n\t]*=[ \n\t]*(["'])1\.0\1(?:[ \n\t]+encoding[ \n\t]*=[ \n\t]*(["'])(?:[Uu][Tt][Ff]-8)\2)?(?:[ \n\t]+standalone[ \n\t]*=[ \n\t]*(["'])(?:yes|no)\3)?[ \n\t]*\?>$/.test(s.slice(0,end+2))) fail("unsupported XML declaration");
    i = end+2;
  }
  while (i < s.length) {
    const parent = stack.at(-1);
    if (s[i] !== "<") {
      let end = s.indexOf("<", i); if (end < 0) end = s.length;
      const text = s.slice(i,end); i = end;
      if (text.includes("]]>") || ((!parent || !textTags.has(parent.tag)) && /[^ \t\n]/.test(text))) fail("unexpected XML text");
      const decoded = decode(text);
      if (parent && decoded.trim()) parent.hasText = true;
      continue;
    }
    if (++nodes > MAX_NODES) fail("report has too many XML nodes");
    if (s.startsWith("<!--",i)) {
      const end = s.indexOf("--",i+4);
      if (end < 0 || s[end+2] !== ">") fail("invalid XML comment");
      if (parent?.tag === "testsuites") {
        nodeFooter.push(s.slice(i+4,end).trim());
        if (nodeFooter.length > 8) nodeFooter.shift();
      }
      i = end+3; continue;
    }
    if (s.startsWith("<![CDATA[",i)) {
      if (!parent || !textTags.has(parent.tag)) fail("unexpected CDATA");
      const end = s.indexOf("]]>", i+9); if (end < 0) fail("unclosed CDATA");
      i = end+3; continue;
    }
    if (s.startsWith("</", i)) {
      i += 2; const tag = name(); space();
      if (s[i++] !== ">" || !parent || tag !== parent.tag) fail("mismatched XML tag");
      pop(); continue;
    }
    if (s.startsWith("<!",i) || s.startsWith("<?",i)) fail("XML declarations, DTDs and processing instructions are not supported");
    i++; const tag = name();
    if (!Object.hasOwn(parents,tag) || (parent ? !parents[tag].includes(parent.tag) : root || (tag !== "testsuite" && tag !== "testsuites"))) fail("unexpected JUnit element");
    if (!parent) root = true;
    if (parent?.tag === "testsuites") nodeFooter.length = 0;
    if (stack.length >= MAX_DEPTH) fail("report nesting too deep");
    const attrs = new Map<string,string>();
    let self = false;
    for (;;) {
      const was = i; space();
      if (s[i] === ">") { i++; break; }
      if (s.startsWith("/>",i)) { i += 2; self = true; break; }
      if (i === was || attrs.size >= MAX_ATTRS) fail("invalid or excessive XML attributes");
      const key = name(); space(); if (s[i++] !== "=") fail("invalid XML attribute");
      space(); const quote = s[i++]; if (quote !== '"' && quote !== "'") fail("unquoted XML attribute");
      const end = s.indexOf(quote,i);
      if (end < 0 || attrs.has(key) || key === "xmlns" || key.includes(":")) fail("invalid, duplicate or namespaced XML attribute");
      const raw = s.slice(i,end); if (raw.includes("<")) fail("invalid XML attribute");
      attrs.set(key, decode(raw.replace(/[\t\n]/g, " "))); i = end+1;
    }
    const f: Frame = { tag, attrs, counts:counts() };
    if (tag === "testsuite") f.direct = counts();
    // Only the built-in reporter's leaf vocabulary belongs to the direct-child
    // profile. In particular it emits exceptions as <failure>, never <error>.
    if (nodeProfile) {
      const allowed = nodeAttrs[tag];
      nodeProfile = !!allowed && [...attrs.keys()].every(k => allowed.includes(k))
        && (tag !== "skipped" || ["skipped","todo"].includes(attrs.get("type") ?? ""));
    }
    if (tag === "testcase") {
      if (!attrs.get("classname")?.trim() || !/^\d+\.\d{6}$/.test(attrs.get("time") ?? "")) nodeTodoShape = false;
      const id = testId(attrs);
      if (ids.has(id)) fail("duplicate test identity");
      totalIds += Buffer.byteLength(id);
      if (ids.size >= MAX_TESTS || totalIds > MAX_IDS_BYTES) fail("test inventory too large");
      ids.add(id); f.test = { id, outcome:"passed" }; f.stated = statedOutcome(attrs);
    }
    if (tag === "failure" || tag === "error" || tag === "skipped") {
      if (!parent?.test) fail("ambiguous test outcome");
      if (!parent.children) {
        parent.children = 1;
        parent.test.outcome = tag === "failure" ? "failed" : tag;
        if (tag === "skipped") { parent.skip = attrs; parent.emptySkip = self; }
      } else {
        // Node v24 records a failing TODO as an ordered skipped/failure
        // pair. Only a genuine callback failure with consistent repeated
        // metadata can use this exception. Timeouts/cancelled/hook failures,
        // other double statuses and ambiguous producer profiles stay refused.
        if (tag !== "failure" || parent.children !== 1 || !parent.emptySkip
            || parent.skip?.size !== 2 || parent.skip.get("type") !== "todo"
            || !parent.skip.get("message")?.trim() || self || attrs.size !== 2
            || attrs.get("type") !== "testCodeFailure" || !attrs.has("message")
            || parent.stated !== "failed" || !parent.attrs.has("failure")
            || parent.attrs.get("failure")!.trim() !== attrs.get("message")) fail("ambiguous test outcome");
        parent.children = 2;
        parent.dualTodo = true; dualTodo = true;
        descendantProfile = false;
        // The raw failure also corroborates Node suite counts, but the
        // normalized leaf is skipped and cannot supply either kind of credit.
      }
    }
    stack.push(f); if (self) pop();
  }
  if (!root || stack.length) fail("empty or incomplete JUnit XML");
  if (dualTodo) {
    // Accept only a coherent Node reporter report, not a local override of
    // contradictory outcomes. Node counts pending failures in the raw suite
    // tuple, but separates pending from failed in the complete run footer.
    const expected = [
      "tests " + tests.length, "suites " + nodeSuites,
      "pass " + tests.filter(t=>t.outcome === "passed").length,
      "fail " + tests.filter(t=>t.outcome === "failed").length,
      "cancelled 0", "skipped " + (tests.filter(t=>t.outcome === "skipped").length - nodeTodos),
      "todo " + nodeTodos,
    ];
    if (!nodeProfile || !nodeTodoShape || nodeFooter.length !== 8 ||
        expected.some((line,j)=>nodeFooter[j] !== line) ||
        !/^duration_ms \d+(?:\.\d+)?$/.test(nodeFooter[7])) fail("ambiguous Node TODO report");
  }
  if (!descendantProfile && !(nodeProfile && (nestedSuite || dualTodo))) fail("suite counts disagree with cases");
  return tests.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Portable, canonical project-relative .xml output only. No shell/path expansion. */
export function parseVerifyReportSpec(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("junit:")) return null;
  const rel = value.slice(6), parts = rel.split("/");
  if (!/\.xml$/i.test(rel) || Buffer.byteLength(rel) > 1024 || parts.length > 32 || unsafeTreePath(rel)) return null;
  if (parts.some(p => foldTreeName(p).startsWith(".gnomon") || !p || p === "." || p === ".." || Buffer.byteLength(p)>240 || /[. ]$|[\\:\u0000-\u001f\u007f-\u009f\u061c\u200c-\u200f\u202a-\u202e\u2066-\u206f\ufeff<>|?*"~]/u.test(p) || /^(?:\.git(?:$|hub$)|\.gnomon(?:$|[-.])|\.env(?:$|\.)|node_modules$|(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$))/i.test(p))) return null;
  return rel;
}

type Anchor = {path:string; st:BigIntStats};
const identity = (a:BigIntStats,b:BigIntStats) => a.dev === b.dev && a.ino === b.ino && a.ino !== 0n;
const sameFile = (a:BigIntStats,b:BigIntStats) => identity(a,b) && a.isFile() && b.isFile() && a.nlink === 1n && b.nlink === 1n;
const missing = (e:unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const st = (p:string) => lstatSync(p,{bigint:true});
function verifyParents(anchors:Anchor[]): void {
  for (const a of anchors) { const now = st(a.path); if (!now.isDirectory() || !identity(a.st,now) || realpathSync(a.path) !== a.path) fail("report directory changed"); }
}
function anchorsFor(root:string, rel:string): Anchor[] {
  const anchors:Anchor[] = [];
  let p = root;
  for (const part of ["", ...rel.split("/").slice(0,-1)]) {
    if (part) p = join(p,part);
    let at:BigIntStats;
    try { at = st(p); } catch (e) {
      if (!missing(e) || !part) throw e;
      verifyParents(anchors); mkdirSync(p,{mode:0o700}); at = st(p);
    }
    if (!at.isDirectory() || realpathSync(p) !== p) fail("unsafe report directory");
    anchors.push({path:p,st:at});
  }
  return anchors;
}

/** Clear a safe untracked regular output, then reserve its slot exclusively, hold
 * its descriptor, and read only that inode. In-place UTF-8 reporters (pytest,
 * shell redirection, etc.) work; atomic-replace, symlink, hardlink, or
 * concurrently changed reports are refused rather than removed. Empty output
 * directories created for the declared slot may remain. This is custody of a
 * local output slot, NOT a sandbox against another same-user process racing
 * the host: use a quiescent, exclusive workspace and trusted verifier. */
export async function withVerifierReport<T>(root: string, spec: string, run:()=>Promise<T>, protectedDirs:readonly string[] = []): Promise<VerifyReportResult<T>> {
  let output:T|undefined, fd:number|undefined, path:string|undefined, owned:BigIntStats|undefined, anchors:Anchor[] = [];
  let evidence:VerifyReportEvidence|undefined, error:string|undefined;
  try {
    const rel = parseVerifyReportSpec(spec); if (!rel) fail("invalid JUnit report path");
    root = realpathSync(root); path = resolve(root,rel);
    for (const dir of protectedDirs) {
      const declared = resolve(root,dir);
      let physical = declared;
      try { physical = realpathSync(declared); } catch (e) { if (!missing(e)) throw e; }
      for (const p of new Set([declared, physical])) {
        const fold = (v:string) => v.split(sep).map(part => foldTreeName(part.normalize("NFC"))).join(sep);
        const diff = relative(fold(p),fold(path));
        if (!diff || (diff !== ".." && !diff.startsWith(".."+sep) && !isAbsolute(diff))) fail("protected report path");
      }
    }
    const repo = findRepository(root);
    if (repo) {
      if ("refuse" in repo) fail("cannot verify untracked report path");
      const r = safeGit(["ls-files","-z","--",":(literal)"+rel], {cwd:root,timeout:3000,maxBuffer:16384});
      if (r.status !== 0) fail("cannot verify untracked report path");
      if (r.stdout !== "") fail("report path is tracked; declare an untracked output");
    }
    anchors = anchorsFor(root,rel); verifyParents(anchors);
    let stale: BigIntStats | undefined;
    try { stale = st(path); } catch (e) { if (!missing(e)) throw e; }
    if (stale) {
      // This declaration names a disposable output, not an input. Only a
      // regular single-link, untracked leaf may be cleared, never an alias.
      if (!stale.isFile() || stale.nlink !== 1n || !sameFile(stale, st(path)))
        fail("unsafe pre-existing report");
      verifyParents(anchors);
      removeIn(root, path);
    }
    fd = openSync(path,F.O_RDWR|F.O_CREAT|F.O_EXCL|(F.O_NOFOLLOW ?? 0),0o600);
    owned = fstatSync(fd,{bigint:true});
    verifyParents(anchors);
    if (!sameFile(owned,st(path))) fail("report slot identity changed");
    try { output = await run(); } catch { fail("verification command did not complete"); }
    verifyParents(anchors);
    const before = fstatSync(fd,{bigint:true});
    if (!sameFile(owned,before) || !sameFile(before,st(path))) fail("declared report was replaced or linked");
    if (before.size < 1n) fail("declared report was empty; reports written elsewhere are not considered");
    if (before.size > BigInt(MAX_BYTES)) fail("report too large");
    const bytes = Buffer.alloc(Number(before.size)); let n=0;
    while (n < bytes.length) { const read=readSync(fd,bytes,n,bytes.length-n,n); if (!read) fail("report changed while reading"); n += read; }
    const after = fstatSync(fd,{bigint:true}); verifyParents(anchors);
    if (!sameFile(before,after) || !sameFile(after,st(path)) || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) fail("report changed while reading");
    evidence = {sha256:createHash("sha256").update(bytes).digest("hex"),tests:parseJUnit(bytes)};
  } catch (e) { error = reason(e); }
  finally {
    if (fd !== undefined) {
      try {
        verifyParents(anchors);
        if (!owned || !path || !sameFile(owned,st(path)) || !sameFile(owned,fstatSync(fd,{bigint:true}))) fail("report slot could not be safely cleaned");
        removeIn(root, path);
      } catch (e) { error ??= reason(e); }
      try { closeSync(fd); } catch { error ??= "report close failed"; }
    }
  }
  return error ? {output,error} : {output,evidence};
}
