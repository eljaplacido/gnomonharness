import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, symlinkSync, linkSync, mkdirSync, rmSync, renameSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { parseJUnit, parseVerifyReportSpec, withVerifierReport } from "./verify_report.js";

const xml = (s:string) => Buffer.from(s);
const suite = (body:string) => "<testsuite>"+body+"</testsuite>";
const good = xml(suite('<testcase classname="a" name="ok"/>'));
const tmp:string[] = [];
const dir = () => { const path = mkdtempSync(join(tmpdir(),"gnomon-report-")); tmp.push(path); execFileSync("git",["init","-q",path]); return path; };
afterEach(() => { for (const p of tmp.splice(0)) rmSync(p,{recursive:true,force:true}); });

describe("JUnit report evidence", () => {
  it("reads a pytest-shaped nested suite, keeps statuses distinct, drops output, hashes bytes separately", () => {
    const s = '<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite tests="4" errors="1" failures="1" skipped="1"><properties><property name="mode" value="fast"/></properties><testsuite name="child"><testcase name="b" classname="my.suite"><failure type="AssertionError">line &lt;1&gt;</failure></testcase><testcase name="a"/><testcase name="c"><error><![CDATA[<testcase name="fake"/>]]></error></testcase><testcase name="d"><skipped/></testcase><system-err>diagnostic text only</system-err></testsuite></testsuite></testsuites>';
    expect(parseJUnit(xml(s))).toEqual([{id:"a",outcome:"passed"},{id:"c",outcome:"error"},{id:"d",outcome:"skipped"},{id:"my.suite::b",outcome:"failed"}]);
  });
  it("supports the Node built-in JUnit reporter's flat testsuites shape", () => {
    const realShape='<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n<testcase name="base old" time="0.000812" classname="test" file="/test/one.cjs"/>\n<testcase name="new criterion" time="0.005205" classname="test" file="/test/two.cjs" failure="The expression evaluated to a falsy value:&#10;"><failure type="testCodeFailure">assertion failure</failure></testcase><!-- tests 2 --></testsuites>';
    expect(parseJUnit(xml(realShape))).toEqual([{id:"test::base old",outcome:"passed"},{id:"test::new criterion",outcome:"failed"}]);
    expect(parseJUnit(xml('<testsuites><testcase name="errored" error="oops"/><testcase name="failed" failure=""/><testcase name="pending"><skipped type="todo"/></testcase></testsuites>'))).toEqual([{id:"errored",outcome:"error"},{id:"failed",outcome:"failed"},{id:"pending",outcome:"skipped"}]);
  });
  it("accepts Mocha XUnit pooled error totals but never relabels a case error as a test failure", () => {
    // mocha/lib/reporters/xunit.js: errors=stats.failures, failures=0.
    const outer='<testsuite name="Mocha Tests" tests="3" failures="0" errors="2" skipped="1">';
    const doc=outer+'<testcase classname="add" name="sums" time="0"><failure>assertion failed</failure></testcase><testcase classname="add" name="setup" time="0"><error>setup</error></testcase><testcase classname="add" name="later" time="0"><skipped/></testcase></testsuite>';
    expect(parseJUnit(xml(doc)).map(t=>t.outcome)).toEqual(["skipped","error","failed"]);
    expect(()=>parseJUnit(xml(doc.replace('errors="2"','errors="1"')))).toThrow(/counts/);
  });
  const fixtures = new URL("../../../conformance/", import.meta.url);
  const profile = JSON.parse(readFileSync(new URL("verify_contract.json", fixtures), "utf8")).node_junit_profile;
  const snapshot = (side:"head"|"base") => readFileSync(new URL(profile[side], fixtures), "utf8");
  it("reads actual Node v24.24.0 nested suite summaries, using only leaf outcomes", () => {
    const head = parseJUnit(xml(snapshot("head"))), base = parseJUnit(xml(snapshot("base")));
    expect(head.map(t => [t.id,t.outcome])).toEqual([
      ["batch.one::assertion","passed"],["batch.one::deferred","skipped"],["batch.one::future","skipped"],
      ["batch.one::throw","passed"],["batch.two::steady","passed"],["batch::direct","passed"],
    ]);
    const pairs = head.map((h,i) => [base[i].id === h.id && base[i].outcome,h.outcome].join("/"));
    expect({regression:pairs.filter(x=>x==="failed/passed").length,preservation:pairs.filter(x=>x==="passed/passed").length,
      skipped:pairs.filter(x=>x==="skipped/skipped").length}).toEqual(profile.paired_counts);
  });
  it("rejects partial, inconsistent, per-field and cross-suite mixtures of count profiles", () => {
    const base = snapshot("base");
    // Root direct tuple 3/1/1 vs descendant tuple 6/2/2 (tests/failures/skipped).
    const mixed = base.replace('tests="3"', 'tests="6"');
    const changed = [
      mixed, base.replace('failures="1"', 'failures="2"'), base.replace('skipped="1"', 'skipped="2"'),
      ...["tests","errors","failures","disabled","skipped"].map(k=>base.replace(new RegExp(k+'="[^"]+"'),k+'="7"')),
      ...["tests","errors","failures","disabled","skipped"].map(k=>base.replace(new RegExp(k+'="[^"]+"'),"")),
      base.replace('tests="4"', 'tests="1"'), base.replace(/(<testsuite name="two"[^>]+)errors="0"/,'$1errors="1"'),
      base.replace('skipped="2"', 'skipped="0"'), base.replace("<testsuites>",'<testsuites tests="6">'),
      base.replace('type="todo"', 'type="unknown"'), base.replace('classname="batch.two"', 'classname="batch.two" status="passed"'),
      base.replace('<failure ', '<error ').replace('</failure>', '</error>'),
    ];
    // One sibling requires direct counts; another requires descendant counts.
    const tree = base.slice(base.indexOf('<testsuite name='),base.lastIndexOf("</testsuites>"));
    const alternate = tree.replaceAll('classname="batch','classname="other').replace('tests="3"', 'tests="6"')
      .replace('failures="1"', 'failures="2"').replace('skipped="1"', 'skipped="2"');
    expect(parseJUnit(xml('<testsuites>'+alternate+'</testsuites>'))).toHaveLength(6);
    changed.push('<testsuites>'+tree+alternate+'</testsuites>');
    for (const bad of changed) {
      expect(bad).not.toEqual(base);
      expect(()=>parseJUnit(xml(bad))).toThrow();
    }
  });
  const pending = (file:string) => {
    const [shape,side]=file.split("-");
    return readFileSync(new URL(profile.pending_fixtures[shape][side], fixtures), "utf8");
  };
  it.each(["flat","nested"])("normalizes real %s failing TODOs without crediting their raw failure markers", shape => {
    const prefix = shape === "flat" ? "test" : "outer.inner";
    for (const [side,exit] of [["head",0],["base",1]] as const) {
      const expected = [
        {id:prefix+"::fix", outcome:exit ? "failed" : "passed"},
        {id:prefix+"::future", outcome:"skipped"},
        {id:prefix+"::later promoted", outcome:exit ? "skipped" : "passed"},
        {id:prefix+"::ordinary skipped", outcome:"skipped"},
        {id:prefix+"::pending failure", outcome:"skipped"},
        {id:prefix+"::pending passes", outcome:"skipped"},
        {id:prefix+"::steady", outcome:"passed"},
      ];
      if(shape==="nested") expected.push({id:"outer::other",outcome:"passed"});
      expect(parseJUnit(xml(pending(shape+"-"+side)))).toEqual(expected);
    }
  });
  it("keeps ambiguous status pairs fail-closed outside the precise Node shape", () => {
    const dual = snapshot("base").replace("<failure ", '<skipped type="todo" message="true"/><failure ');
    expect(()=>parseJUnit(xml(dual))).toThrow(/ambiguous/);
    const flat = '<testsuites><testcase name="todo" failure="broken"><skipped type="todo" message="true"/><failure type="testCodeFailure"/></testcase></testsuites>';
    expect(()=>parseJUnit(xml(flat))).toThrow(/ambiguous/);
  });
  it("rejects contradictory TODO metadata, missing summaries, and all non-Node dual markers", () => {
    const base=pending("nested-head"), flat=pending("flat-head");
    const mutations=[
      ...["tests","suites","pass","fail","cancelled","skipped","todo","duration_ms"].flatMap(k=>[
        base.replace(new RegExp('<!-- '+k+' [^ ]+ -->'),''), base.replace(new RegExp('<!-- '+k+' [^ ]+ -->'),'<!-- '+k+' -1 -->'),
      ]),
      base.replace('failures="1"', 'failures="0"'), base.replace('skipped="4"', 'skipped="3"'),
      base.replace('tests="7"', 'tests="6"'), base.replace('disabled="0"', 'disabled="1"'),
      base.replace('errors="0"', 'errors="1"'), base.replace('failure="pending issue&#10;with details 🚀"', ''),
      base.replace('message="pending issue&#10;with details 🚀"', 'message="different"'),
      base.replace('type="testCodeFailure"', 'type="testTimeoutFailure"'), base.replace('type="todo"', 'type="skipped"'),
      base.replace('type="todo" message="true"', 'type="todo"'),
      base.replace('type="todo" message="true"', 'type="todo" message=""'),
      base.replace('<skipped type="todo" message="true"/>','<skipped type="todo" message="true"></skipped>'),
      base.replace('<skipped type="todo" message="true"/>','<skipped type="todo" message="true"/><skipped type="todo" message="true"/>'),
      base.replace(/(<skipped type="todo" message="true"\/>)(\s*)(<failure[^>]+>[^<]+<\/failure>)/,'$3$2$1'),
      base.replace('[diagnostic omitted from fixture]',''),
      base.replace('classname="outer.inner"','classname="outer.inner" status="passed"'),
      base.replace('classname="outer.inner"',''),
      base.replace('timestamp="2027-01-02T00:00:00.000Z"',''),
      base.replace('time="0.000001"',''),
      base.replace('<testsuites>', '<testsuites tests="8">'),
      flat.replace('<!-- pass 3 -->','<!-- pass 4 -->'),
      flat.replace('<!-- fail 0 -->','<!-- fail 1 -->'),
      flat.replace('<!-- duration_ms 1 -->','<!-- duration_ms 1 --><!-- additional -->'),
    ];
    for (const bad of mutations) {
      expect(bad).not.toEqual(base); expect(bad).not.toEqual(flat);
      expect(()=>parseJUnit(xml(bad))).toThrow();
    }
  });
  it("keeps Unicode and escaped XML; delimiter-like names cannot collide", () => {
    const body = '<testcase classname="a::b" name="x"/><testcase classname="a" name="b::x"/><testcase name="ক&amp;猫&#x1F680;%3A"/>';
    expect(parseJUnit(xml(suite(body))).map(t=>t.id)).toEqual(["a%3A%3Ab::x","a::b%3A%3Ax","ক&猫🚀%253A"]);
  });
  it("distinguishes no reported tests from missing/unreadable data", () => {
    expect(parseJUnit(xml('<testsuites><testsuite tests="0"/></testsuites>'))).toEqual([]);
    expect(()=>parseJUnit(Buffer.alloc(0))).toThrow(); expect(()=>parseJUnit(Uint8Array.from([0xc3,0x28]))).toThrow();
  });
  it("recognizes supported status attributes without turning skipped/error into success", () => {
    expect(parseJUnit(xml(suite('<testcase name="a" status="notrun"/><testcase name="b" disabled="true"/><testcase name="c" status="run"><error/></testcase>'))).map(t=>t.outcome)).toEqual(["skipped","skipped","error"]);
  });
  it.each([
    ["doctype", '<!DOCTYPE testsuite><testsuite/>'],["entity reference",suite('<testcase name="&custom;"/>')],
    ["invalid reference",suite('<testcase name="&#xD800;"/>')], ["zero reference",suite('<testcase name="&#0;"/>')],
    ["duplicate normalized name",suite('<testcase name="x"/><testcase name="&#120;"/>')],
    ["canonically equivalent identity",suite('<testcase name="café"/><testcase name="cafe&#x301;"/>')],
    ["duplicate attr",suite('<testcase name="a" name="b"/>')],["second root","<testsuite/><testsuite/>"],
    ["mismatch","<testsuite><testcase name='a'/></testsuites>"], ["empty identity",suite("<testcase/>")],
    ["hidden status", suite("<testcase name='a'><wrapper><failure/></wrapper></testcase>")],
    ["inconsistent statuses",suite("<testcase name='a' status='passed'><failure/></testcase>")],
    ["two statuses",suite("<testcase name='a'><skipped/><error/></testcase>")],
    ["ambiguous status",suite("<testcase name='a' status='unknown'/>")],
    ["inconsistent totals","<testsuite tests='9'><testcase name='a'/></testsuite>"],
    ["control characters",suite("<testcase name='&#x0a;'/>")],["bidi control",suite("<testcase name='good\u202ebad'/>")],
    ["DTD fragment","<!DOCTYPE testsuite [<!ENTITY x 'ordinary'>]><testsuite/>"],
    ["unsupported encoding",'<?xml version="1.0" encoding="UTF-16"?><testsuite/>'],
    ["namespace changes semantics",'<testsuite xmlns="unknown"><testcase name="a"/></testsuite>'],
    ["incomplete XML","<testsuite>"], ["unescaped attribute",suite("<testcase name='foo&bar'/>")],
    ["extreme nesting","<testsuite>".repeat(33)+"</testsuite>".repeat(33)],
    ["excess id",suite("<testcase name='"+"👩".repeat(160)+"'/>")],
    ["byte cap"," ".repeat(2*1024*1024+1)],
  ])("rejects %s without partial success",(_,s) => expect(()=>parseJUnit(xml(s))).toThrow());
  it("bounds aggregate test count and audit ID bytes separately", () => {
    const body = (n:number,prefix:string) => Array.from({length:n},(_,i)=>'<testcase name="'+prefix+i+'"/>').join("");
    expect(()=>parseJUnit(xml(suite(body(4097,"n"))))).toThrow(/inventory/);
    expect(()=>parseJUnit(xml(suite(body(500,"x".repeat(300)))))).toThrow(/inventory/);
  });
});

describe("declared JUnit output custody", () => {
  it("only accepts portable non-protected relative XML output specs", () => {
    expect(parseVerifyReportSpec("junit:reports/result.xml")).toBe("reports/result.xml");
    for (const path of ["../out.xml","./out.xml","/out.xml","C:/out.xml","nested\\out.xml",".git/out.xml",".g\u200cit/out.xml",".gno\u200dmon/out.xml",".gnomon/a.xml",".gnomonPrivate/out.xml",".gnomon-jobs/out.xml","cache//out.xml","NUL.xml","trailing./x.xml","bad\n.xml","example.md"]) expect(parseVerifyReportSpec("junit:"+path)).toBeNull();
    expect(parseVerifyReportSpec("junit-other:x.xml")).toBeNull();
  });
  it("captures precisely fresh report bytes on repeated deterministic invocations",async () => {
    const root=dir(), out=join(root,"reports","a.xml");
    for (let i=0;i<2;i++) {
      const r=await withVerifierReport(root,"junit:reports/a.xml",async()=>{writeFileSync(out,good);return 12;});
      expect(r).toEqual({output:12,evidence:{sha256:createHash("sha256").update(good).digest("hex"),tests:[{id:"a::ok",outcome:"passed"}]}});
      expect(existsSync(out)).toBe(false);
    }
  });
  it("clears stale valid XML before each run; only fresh evidence is credited", async () => {
    const root=dir(), out=join(root,"a.xml");
    for (const emit of [true,false]) {
      writeFileSync(out, suite('<testcase name="stale"/>'));
      const r=await withVerifierReport(root,"junit:a.xml",async()=>{
        expect(readFileSync(out)).toHaveLength(0);
        if (emit) writeFileSync(out,good);
        return 0;
      });
      if (emit) expect(r.evidence?.tests).toEqual([{id:"a::ok",outcome:"passed"}]);
      else { expect(r.error).toMatch(/empty/); expect(r.evidence).toBeUndefined(); }
      expect(existsSync(out)).toBe(false);
    }
  });
  it("refuses a pre-existing hard-linked report without clearing either name", async () => {
    const root=dir(), original=join(root,"keep.xml"); writeFileSync(original,good);
    linkSync(original,join(root,"a.xml")); let ran=false;
    const r=await withVerifierReport(root,"junit:a.xml",async()=>{ran=true;});
    expect(r.error).toBeDefined(); expect(ran).toBe(false);
    expect(readFileSync(original)).toEqual(good); expect(readFileSync(join(root,"a.xml"))).toEqual(good);
  });
  it("ignores other files, refuses no output and cleans its own empty reservation",async () => {
    const root=dir(),other=join(root,"other.xml");
    const r=await withVerifierReport(root,"junit:a.xml",async()=>{writeFileSync(other,good);return 7;});
    expect(r.output).toBe(7);expect(r.error).toMatch(/empty/);expect(r.evidence).toBeUndefined();expect(readFileSync(other)).toEqual(good);expect(existsSync(join(root,"a.xml"))).toBe(false);
  });
  it("refuses malformed output/exception without leaking verifier text",async () => {
    const root=dir(),out=join(root,"a.xml");
    const bad=await withVerifierReport(root,"junit:a.xml",async()=>{writeFileSync(out,"PRIVATE");return -1;});
    expect(bad.output).toBe(-1);expect(bad.error).toBeTruthy();expect(bad.error).not.toContain("PRIVATE");expect(bad.evidence).toBeUndefined();
    const threw=await withVerifierReport(root,"junit:a.xml",async()=>{throw new Error("PRIVATE");});
    expect(threw.error).toBe("verification command did not complete");expect(existsSync(out)).toBe(false);
  });
  it("refuses tracked absent output and custom audit directory before executing",async () => {
    const root=dir(),out=join(root,"deleted.xml");execFileSync("git",["init","-q",root]);writeFileSync(out,good);execFileSync("git",["-C",root,"add","deleted.xml"]);unlinkSync(out);
    let ran=false;const r=await withVerifierReport(root,"junit:deleted.xml",async()=>{ran=true;});
    expect(ran).toBe(false);expect(r.error).toMatch(/untracked/);expect(existsSync(out)).toBe(false);
    const q=await withVerifierReport(root,"junit:logs/a.xml",async()=>{ran=true;},["logs"]);
    expect(q.error).toMatch(/protected/);expect(ran).toBe(false);
    const folded=await withVerifierReport(root,"junit:LOGS/a.xml",async()=>{ran=true;},["logs"]);
    expect(folded.error).toMatch(/protected/);expect(ran).toBe(false);
  });
  it("keeps an untracked report usable in a real Git worktree",async () => {
    const root=dir();execFileSync("git",["init","-q",root]);
    const r=await withVerifierReport(root,"junit:a.xml",async()=>{writeFileSync(join(root,"a.xml"),good);return "done";});
    expect(r.error).toBeUndefined();expect(r.evidence?.tests).toHaveLength(1);
  });
  it("never accepts or deletes the verifier's atomic-replace output", async () => {
    const root = dir(), out = join(root, "a.xml"), replacement = join(root, "tmp");
    let renameError: NodeJS.ErrnoException | undefined;
    const r = await withVerifierReport(root, "junit:a.xml", async () => {
      writeFileSync(replacement, good);
      try { renameSync(replacement, out); }
      catch (err) { renameError = err as NodeJS.ErrnoException; throw err; }
      return "replaced";
    });
    expect(r.evidence).toBeUndefined();
    if (renameError) {
      // Windows can deny renaming over the harness's held file descriptor.
      expect(process.platform).toBe("win32");
      expect(renameError).toMatchObject({ syscall: "rename", path: replacement, dest: out });
      expect(["EPERM", "EACCES", "EBUSY"]).toContain(renameError.code);
      expect(r.error).toBe("verification command did not complete");
      expect(r.output).toBeUndefined();
      expect(readFileSync(replacement)).toEqual(good);
      expect(readdirSync(root)).not.toContain("a.xml"); // only the reservation was cleaned
    } else {
      expect(r.output).toBe("replaced");
      expect(r.error).toBe("declared report was replaced or linked");
      expect(readFileSync(out)).toEqual(good); // never remove the replacement
      expect(readdirSync(root)).not.toContain("tmp");
    }
  });
  it.skipIf(process.platform==="win32")("refuses symlink ancestors and leaf aliases; no writes to the original",async () => {
    const root=dir(),outside=dir(),file=join(outside,"keep.xml");writeFileSync(file,"keep");
    symlinkSync(outside,join(root,"redir"),"dir");symlinkSync(file,join(root,"leaf.xml"));
    let ran=false;for(const spec of ["junit:redir/keep.xml","junit:leaf.xml"]) expect((await withVerifierReport(root,spec,async()=>{ran=true;})).error).toBeTruthy();
    expect(ran).toBe(false);expect(readFileSync(file,"utf8")).toBe("keep");
    mkdirSync(join(root,"history"));symlinkSync(join(root,"history"),join(root,"audit"),"dir");
    const q=await withVerifierReport(root,"junit:history/a.xml",async()=>{ran=true;},["audit"]);
    expect(q.error).toMatch(/protected/);expect(ran).toBe(false);
  });
  it.skipIf(process.platform==="win32")("does not clean up an aliased or relocated reservation",async () => {
    const root=dir(),out=join(root,"a.xml");
    const r=await withVerifierReport(root,"junit:a.xml",async()=>{writeFileSync(out,good);linkSync(out,join(root,"alias.xml"));});
    expect(r.error).toBeTruthy();expect(r.evidence).toBeUndefined();expect(readFileSync(out)).toEqual(good);
    mkdirSync(join(root,"s"));
    const q=await withVerifierReport(root,"junit:s/b.xml",async()=>{renameSync(join(root,"s"),join(root,"moved"));mkdirSync(join(root,"s"));writeFileSync(join(root,"s","b.xml"),"untouched");});
    expect(q.error).toBeTruthy();expect(q.evidence).toBeUndefined();expect(readFileSync(join(root,"s","b.xml"),"utf8")).toBe("untouched");
  });
});
