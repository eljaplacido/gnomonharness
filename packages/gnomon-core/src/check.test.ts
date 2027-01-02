/**
 * `gnomon check`: one fixture repository per way a foreign change can fail,
 * plus the ways the command must refuse to give a verdict at all.
 *
 * Every repository here is real git, and every [verify] is a real shell
 * command — the point of the command is that it reads nothing but the
 * repository, so a fake of either would test something else.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync, realpathSync, chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { runCheck, checkExit, type CheckVerdict } from "./check.js";
import { resolveCheckRole } from "./guard.js";
import { verifyTrail, recordHash, type AuditRecord } from "./audit.js";
import { loadConfig } from "./config.js";
import { replay } from "./replay.js";
import { repoStateDir } from "./root_fs.js";

let repo: string;
const sh = (args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), text);
};
const commit = (msg: string) => {
  sh(["add", "-A"]);
  sh(["commit", "-q", "-m", msg]);
  return sh(["rev-parse", "HEAD"]);
};

interface SurfaceOpts {
  verify?: string | null;
  mff?: boolean;
  audit?: boolean;
  checkRoles?: Record<string, string>;
}

/** A minimal surface: one role that may write src/ and tests/, and a suite. */
function surface(o: SurfaceOpts = {}): void {
  put(
    ".gnomon/roles.toml",
    `[roles.implement]\nmodel = "m"\nwrite_allow = ["src/**", "tests/**"]\n\n[roles.plan]\nmodel = "m"\n`
  );
  const verify = o.verify === undefined ? "sh run_tests.sh" : o.verify;
  let policy = "";
  if (verify) {
    policy += `[verify]\ncommand = "${verify}"\ntest_paths = ["tests/**"]\n`;
    if (o.mff !== false) policy += `test_must_fail_first = true\n`;
  }
  if (o.checkRoles) {
    policy += `\n[check.roles]\n`;
    for (const [k, v] of Object.entries(o.checkRoles)) policy += `${k} = "${v}"\n`;
  }
  put(".gnomon/policy.toml", policy);
  put(".gnomon/config.toml", o.audit === undefined ? "" : `[audit]\nenabled = ${o.audit}\n`);
  // Every tests/*.sh must exit 0.
  put("run_tests.sh", 'for t in tests/*.sh; do [ -e "$t" ] || continue; sh "$t" || exit 1; done\n');
  put("src/pay.txt", "1\n");
}

beforeEach(() => {
  // Canonical, as runCheck makes it: macOS tmpdir is a symlink and Windows
  // hands out 8.3 short names, and the verdict reports real paths.
  repo = realpathSync.native(mkdtempSync(join(tmpdir(), "gnomon-check-")));
  sh(["init", "-q"]);
  sh(["config", "user.email", "t@example.invalid"]);
  sh(["config", "user.name", "t"]);
  sh(["config", "commit.gpgsign", "false"]);
  // Git for Windows checks out CRLF by default, and a temporary worktree is a
  // fresh checkout: the fixture bytes must be the bytes the test wrote.
  sh(["config", "core.autocrlf", "false"]);
});
afterEach(() => {
  // Windows: a git a timed-out test started can still hold the directory (EBUSY).
  rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const byId = (v: CheckVerdict, id: string) => v.checks.find((c) => c.id === id);

describe("gnomon check — a check that fails", () => {
  it("write_allow: a path outside the role's list fails, and says which", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    put("infra/.env", "SECRET=1\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.exit).toBe(2);
    expect(byId(v, "write_allow")).toMatchObject({
      status: "fail",
      inspected: 2,
      findings: [{ path: "infra/.env", change: "A", rule: "write_allow", listed: "src/**, tests/**" }],
    });
  });

  it("surface: an edit to .gnomon/ fails, and the rules are base's, not the edited ones", async () => {
    surface();
    const base = commit("base");
    // The change widens its own write_allow and writes outside the old one.
    put(".gnomon/roles.toml", `[roles.implement]\nmodel = "m"\nwrite_allow = ["**"]\n`);
    put("docs/x.md", "x\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.exit).toBe(2);
    expect(byId(v, "surface")?.status).toBe("fail");
    expect(byId(v, "surface")?.findings?.[0]).toMatchObject({ path: ".gnomon/roles.toml", rule: "surface" });
    // Judged by the base write_allow: the widened one would have let docs/ through.
    const wa = byId(v, "write_allow")!;
    expect(wa.findings!.map((f) => f.path)).toEqual([".gnomon/roles.toml", "docs/x.md"]);
  });

  it("verify: a suite that fails on head fails the check", async () => {
    surface();
    const base = commit("base");
    put("tests/pay.sh", "grep -qx 2 src/pay.txt\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.exit).toBe(2);
    expect(byId(v, "verify")).toMatchObject({ status: "fail", findings: [{ command: "sh run_tests.sh", exit: 1 }] });
    expect(byId(v, "must_fail_first")).toMatchObject({ status: "skipped" });
  });

  it("must_fail_first: a new test that passes on base sources pins nothing", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "1\n\n"); // a change that changes nothing the test reads
    put("tests/pay.sh", "grep -qx 1 src/pay.txt\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.exit).toBe(2);
    expect(byId(v, "must_fail_first")).toMatchObject({
      status: "fail",
      findings: [{ test: "tests/pay.sh", detail: "passes against base sources — pins nothing" }],
    });
    // The worktree is exactly as the agent left it.
    expect(readFileSync(join(repo, "src/pay.txt"), "utf-8")).toBe("1\n\n");
  });

  it("must_fail_first: a test that fails on base and passes on head holds", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    put("tests/pay.sh", "grep -qx 2 src/pay.txt\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(byId(v, "must_fail_first")).toMatchObject({ status: "pass", inspected: 1 });
    expect(v.exit).toBe(0);
    expect(readFileSync(join(repo, "src/pay.txt"), "utf-8")).toBe("2\n");
  });

  it("must_fail_first: no test in the change is skipped, never passed", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(byId(v, "must_fail_first")).toEqual({
      id: "must_fail_first",
      status: "skipped",
      reason: "the change touched no test",
    });
    expect(v.exit).toBe(0);
  });
});

/** A real shell and Node test reporter: head IDs and corresponding base-source outcomes are
 * measured by two runs, not a model's claim. */
function reportSurface(mff = true, report = "junit:results.xml"): void {
  surface({ verify: "node report-tests.cjs", mff });
  const policy = readFileSync(join(repo, ".gnomon/policy.toml"), "utf8");
  put(".gnomon/policy.toml", `${policy}report = "${report}"\n`);
  put(".gitignore", "results.xml\nother.xml\n");
  put("tests/original.txt", "always\n");
  put("report-tests.cjs", String.raw`const fs = require('node:fs');
const source = fs.readFileSync('src/pay.txt','utf8').trim();
const mode = fs.existsSync('src/mode.txt') ? fs.readFileSync('src/mode.txt','utf8').trim() : '';
if (mode === 'missing') process.exit(0);
if (mode === 'mutate-protected') fs.appendFileSync('report-tests.cjs','\n');
if (mode === 'malformed') { fs.writeFileSync('results.xml','<testsuite>'); process.exit(0); }
const ids = fs.readdirSync('tests').filter(x=>x.endsWith('.txt')).sort();
let fails = 0, errors = 0, skipped = 0;
const cases = ids.map(id=>{
  const want = fs.readFileSync('tests/'+id,'utf8').trim();
  const wrap = child=>'<testcase classname="fixture" name="'+id+'">'+child+'</testcase>';
  if (want === 'skip') { skipped++; return wrap('<skipped/>'); }
  if (want === 'error-base' && source === '1') { errors++; return wrap('<error/>'); }
  const ok = want === 'always' || want === source || want === 'error-base';
  if (!ok) fails++;
  return '<testcase classname="fixture" name="'+id+'">'+(ok?'':'<failure>assertion</failure>')+'</testcase>';
});
fs.writeFileSync(mode === 'other' ? 'other.xml' : 'results.xml', '<testsuite tests="'+ids.length+'" failures="'+fails+'" errors="'+errors+'" skipped="'+skipped+'">'+cases.join('')+'</testsuite>');
process.exitCode = fails || errors ? 1 : 0;
`);
}
const reportFinding = (v: CheckVerdict) => byId(v,"verify")?.findings?.[0];

describe("gnomon check — opt-in per-ID verification report", () => {
  it.each([["nested",0,1,2],["preserve",2,0,3],["only",10,null,null]] as const)(
    "judges pending Node TODOs through the independent check path (%s)", async(shape,exit,regression,preservation) => {
      reportSurface();
      for(const side of ["head","base"]) put(side+".xml",readFileSync(new URL("../../../conformance/junit_node24/pending-"+shape+"-"+side+".xml",import.meta.url),"utf8"));
      put("report-tests.cjs",`const fs=require("node:fs");
const fixed=fs.readFileSync("src/pay.txt","utf8").trim()===fs.readFileSync("tests/want.txt","utf8").trim();
fs.copyFileSync(fixed?"head.xml":"base.xml","results.xml");process.exitCode=fixed || ${shape!=="nested"}?0:1;`);
      const base=commit("base");put("src/pay.txt","2\n");put("tests/want.txt","2\n");
      const v=await runCheck({dir:repo,base,role:"implement"});
      expect(v.exit).toBe(exit);
      const tests=reportFinding(v)?.verify_tests as {id:string,kind?:string}[]|undefined;
      if(regression===null) expect(tests?.every(t=>t.kind===undefined) ?? true).toBe(true);
      else {
        expect(reportFinding(v)).toMatchObject({verify_regression_count:regression,verify_preservation_count:preservation});
        expect(tests?.filter(t=>t.kind==="regression").map(t=>t.id)).toEqual(regression?["outer.inner::fix"]:[]);
        expect(tests?.find(t=>t.id==="outer.inner::later promoted")?.kind).toBeUndefined();
      }
    });
  it("judges the same pinned nested Node evidence through the independent check path", async () => {
    reportSurface();
    for(const side of ["head","base"]) put(side+".xml",readFileSync(new URL("../../../conformance/junit_node24/"+side+".xml",import.meta.url),"utf8"));
    put("report-tests.cjs",`const fs=require("node:fs");
const fixed=fs.readFileSync("src/pay.txt","utf8").trim()===fs.readFileSync("tests/want.txt","utf8").trim();
fs.copyFileSync(fixed?"head.xml":"base.xml","results.xml");process.exitCode=fixed?0:1;`);
    const base=commit("base");put("src/pay.txt","2\n");put("tests/want.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(reportFinding(v)).toMatchObject({verify_regression_count:2,verify_preservation_count:2});
    expect((reportFinding(v)?.verify_tests as {id:string,kind?:string}[]).filter(t=>t.kind==="regression").map(t=>t.id))
      .toEqual(["batch.one::assertion","batch.one::throw"]);
  });
  it("observes matching IDs and a test failing only on base sources", async () => {
    reportSurface();
    const base=commit("base");
    put("src/pay.txt","2\n");
    put("tests/regression.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.error).toBeUndefined();
    expect(v.exit).toBe(0);
    expect(byId(v,"must_fail_first")).toMatchObject({status:"pass"});
    expect(reportFinding(v)).toMatchObject({verify_tests:[
      {id:"fixture::original.txt",outcome:"passed",base_outcome:"passed",kind:"preservation"},
      {id:"fixture::regression.txt",outcome:"passed",base_outcome:"failed",kind:"regression"},
    ],verify_report_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),verify_regression_count:1,verify_preservation_count:1,verify_base_report_sha256:expect.stringMatching(/^[0-9a-f]{64}$/)});
    expect(readFileSync(join(repo,"src/pay.txt"),"utf8")).toBe("2\n");
    expect(existsSync(join(repo,"results.xml"))).toBe(false);
    expect(sh(["worktree","list","--porcelain"]).match(/^worktree /gm)).toHaveLength(1);
    expect(verifyTrail(v.audit!.trail).ok).toBe(true);
    const trail = readFileSync(v.audit!.trail, "utf8").trim().split("\n").map(x=>JSON.parse(x));
    expect(trail.find(x=>x.kind==="check")?.checks.find((c:{id:string})=>c.id==="verify").findings[0].verify_tests).toEqual(reportFinding(v)?.verify_tests);
  });
  it("does not credit a verifier that changes its protected input while producing a green report", async () => {
    reportSurface();
    const p = readFileSync(join(repo,".gnomon/policy.toml"),"utf8");put(".gnomon/policy.toml",p+'protects = ["report-tests.cjs"]\n');
    const base=commit("base");put("src/mode.txt","mutate-protected");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(2);expect(byId(v,"verify")).toMatchObject({status:"fail",findings:[{verdict:"passed_unverified",protects_changed:["report-tests.cjs"]}]});
    expect(byId(v,"must_fail_first")?.status).toBe("skipped");
  });
  it("a true regression and green characterization are separately recorded, unless evidence is weakened", async () => {
    reportSurface();
    const policy=readFileSync(join(repo,".gnomon/policy.toml"),"utf8");
    put(".gnomon/policy.toml",policy+'protects = ["report-tests.cjs"]\n');
    // The marker is itself a head test: original inventory lacks it, and head
    // uses source 2. Only the hybrid can exercise this protected mutation.
    const runner=readFileSync(join(repo,"report-tests.cjs"),"utf8");
    put("report-tests.cjs",runner+"\nif (source === '1' && fs.existsSync('tests/mutate-hybrid.txt')) fs.appendFileSync('report-tests.cjs', '\\n');\n");
    const base=commit("base");
    put("src/pay.txt","2\n");put("tests/regression.txt","2\n");put("tests/no-op.txt","always\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(byId(v,"must_fail_first")).toMatchObject({status:"pass"});
    expect(reportFinding(v)).toMatchObject({verify_regression_count:1,verify_preservation_count:2});
    expect(reportFinding(v)?.verify_tests).toEqual(expect.arrayContaining([
      expect.objectContaining({id:"fixture::no-op.txt",kind:"preservation"}),
      {id:"fixture::regression.txt",outcome:"passed",base_outcome:"failed",kind:"regression"},
    ]));
    expect(verifyTrail(v.audit!.trail).ok).toBe(true);
    const auditChecks=(result:CheckVerdict) => readFileSync(result.audit!.trail,"utf8").trim().split("\n")
      .map(line=>JSON.parse(line)).filter(record=>record.kind==="check").at(-1)?.checks;
    expect(auditChecks(v).find((c:{id:string})=>c.id==="verify").findings[0].verify_tests).toEqual(reportFinding(v)?.verify_tests);

    put("tests/mutate-hybrid.txt","always\n");
    const weakened=await runCheck({dir:repo,base,role:"implement"});
    expect(weakened.exit).toBe(10);expect(byId(weakened,"must_fail_first")?.status).toBe("error");
    expect(reportFinding(weakened)?.verify_tests).not.toEqual(expect.arrayContaining([expect.objectContaining({kind:"regression"})]));
    expect(reportFinding(weakened)?.verify_regression_count ?? 0).toBe(0);
    expect(JSON.stringify(auditChecks(weakened))).not.toMatch(/"kind":"(?:regression|preservation)"/);
    expect(verifyTrail(weakened.audit!.trail).ok).toBe(true);
  });
  it("source-only changes do not activate the mandatory hybrid gate", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(byId(v,"must_fail_first")).toMatchObject({status:"skipped"});
    expect(reportFinding(v)?.verify_tests).toEqual([{id:"fixture::original.txt",outcome:"passed"}]);
    expect(reportFinding(v)?.verify_base_report_sha256).toBeUndefined();
  });
  it.each(["missing","malformed","other"])("does not count exit zero plus %s report as verification", async mode => {
    reportSurface();const base=commit("base");put("src/mode.txt",mode);
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(10);
    expect(byId(v,"verify")).toMatchObject({status:"error"});
    expect(byId(v,"must_fail_first")?.status).toBe("skipped");
    expect(reportFinding(v)?.verify_tests).toBeUndefined();
    if(mode==="other")expect(existsSync(join(repo,"other.xml"))).toBe(true);
  });
  it("does not reuse the head report when base exits zero without its own fresh report",async()=>{
    reportSurface();
    const runner=readFileSync(join(repo,"report-tests.cjs"),"utf8");
    put("report-tests.cjs",runner.replace("if (mode === 'missing')","if (source === '1' || mode === 'missing')"));
    const base=commit("base");put("src/pay.txt","2");put("tests/regression.txt","2");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(10);expect(byId(v,"verify")?.status).toBe("pass");expect(byId(v,"must_fail_first")?.status).toBe("error");
    expect(reportFinding(v)?.verify_base_report_sha256).toBeUndefined();
    expect((reportFinding(v)?.verify_tests as {kind?:string}[]).every(t=>t.kind===undefined)).toBe(true);
    expect(existsSync(join(repo,"results.xml"))).toBe(false);
  });
  it("nonzero head exit with valid failure report still fails verification",async()=>{
    reportSurface(false);const base=commit("base");put("tests/regression.txt","2");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(2);expect(byId(v,"verify")?.status).toBe("fail");
    expect(reportFinding(v)?.verify_tests).toEqual([
      {id:"fixture::original.txt",outcome:"passed"},{id:"fixture::regression.txt",outcome:"failed"},
    ]);
  });
  it("clears stale untracked report before the run, never credits stale evidence", async () => {
    reportSurface();const base=commit("base");put("src/mode.txt","missing");
    put("results.xml",'<testsuite><testcase name="claimed-pass"/></testsuite>');
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(10);
    expect(byId(v,"verify")).toMatchObject({status:"error"});
    expect(reportFinding(v)?.verify_tests).toBeUndefined();
    expect(existsSync(join(repo,"results.xml"))).toBe(false);
  });
  it("replaces a stale untracked report with fresh measured observations", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2");
    put("results.xml",'<testsuite><testcase name="claimed-pass"/></testsuite>');
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(reportFinding(v)?.verify_tests).toEqual([{id:"fixture::original.txt",outcome:"passed"}]);
    expect(existsSync(join(repo,"results.xml"))).toBe(false);
  });
  it("changed existing test IDs can prove regression without a third inventory run", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2");put("tests/original.txt","2");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(reportFinding(v)).toMatchObject({verify_regression_count:1,verify_preservation_count:0,verify_tests:[
      {id:"fixture::original.txt",outcome:"passed",base_outcome:"failed",kind:"regression"},
    ]});
  });
  it("fails preservation-only changes with pinsNothing and no regression identity", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2");put("tests/preservation.txt","always");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(2);
    expect(byId(v,"must_fail_first")).toMatchObject({status:"fail"});
    expect(reportFinding(v)).toMatchObject({verify_regression_count:0,verify_preservation_count:2});
    expect((reportFinding(v)?.verify_tests as {kind?:string}[]).every(t=>t.kind==="preservation")).toBe(true);
  });
  it("records legitimate skipped cases and observed base testcase errors independently", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2");put("tests/error.txt","error-base");put("tests/skip.txt","skip");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(reportFinding(v)).toMatchObject({verify_regression_count:1,verify_preservation_count:1,verify_tests:[
      {id:"fixture::error.txt",outcome:"passed",base_outcome:"error",kind:"regression"},
      {id:"fixture::original.txt",outcome:"passed",base_outcome:"passed",kind:"preservation"},
      {id:"fixture::skip.txt",outcome:"skipped",base_outcome:"skipped"},
    ]});
    expect((reportFinding(v)?.verify_tests as {id:string,kind?:string}[]).find(t=>t.id==="fixture::skip.txt")?.kind).toBeUndefined();
  });
  it("deleting a test plus a source change still requires genuine regression",async()=>{
    reportSurface();put("tests/remove.txt","always");
    const base=commit("base");put("src/pay.txt","2");rmSync(join(repo,"tests/remove.txt"));
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(2);expect(byId(v,"must_fail_first")?.status).toBe("fail");
    expect(reportFinding(v)).toMatchObject({verify_regression_count:0,verify_preservation_count:1,verify_tests:[
      {id:"fixture::original.txt",outcome:"passed",base_outcome:"passed",kind:"preservation"},
    ],pinsNothing:true});
    expect(existsSync(join(repo,"tests/remove.txt"))).toBe(false);
  });
  it("test-only changes leave the mandatory hybrid check skipped",async()=>{
    reportSurface();const base=commit("base");put("tests/characterize.txt","always");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);expect(byId(v,"must_fail_first")?.status).toBe("skipped");
    expect(reportFinding(v)?.verify_base_report_sha256).toBeUndefined();
    expect(reportFinding(v)?.verify_regression_count).toBeUndefined();
  });
  it.each(["same-source","restored-source","same-test"] as const)("git check measures actual final changes, not identical or restored writes (%s)",async mode=>{
    reportSurface();const base=commit("base");
    if(mode==="same-test"){
      put("src/pay.txt","2\n");put("tests/original.txt","always\n");
    }else{
      if(mode==="restored-source") put("src/pay.txt","2\n");
      put("src/pay.txt","1\n");put("tests/characterize.txt","always\n");
    }
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);expect(byId(v,"must_fail_first")?.status).toBe("skipped");
    expect(reportFinding(v)?.verify_base_report_sha256).toBeUndefined();
    for(const k of ["verify_regression_count","verify_preservation_count","verify_head_only_count","verify_base_only_count"] as const)
      expect(reportFinding(v)?.[k]).toBeUndefined();
  });
  it("unmatched regression candidate alone pins nothing", async()=>{
    reportSurface();
    const runner=readFileSync(join(repo,"report-tests.cjs"),"utf8");
    put("report-tests.cjs",runner.replace(".sort();", ".sort().filter(id=>source!=='1'||id!=='regression.txt');"));
    const base=commit("base");put("src/pay.txt","2");put("tests/regression.txt","2");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(2);expect(byId(v,"must_fail_first")?.status).toBe("fail");
    expect(reportFinding(v)).toMatchObject({verify_regression_count:0,verify_preservation_count:1,verify_head_only_count:1,verify_base_only_count:0});
  });
  it("an unmatched sibling does not invalidate a real matching regression",async()=>{
    reportSurface();
    const runner=readFileSync(join(repo,"report-tests.cjs"),"utf8");
    put("report-tests.cjs",runner.replace(".sort();", ".sort().filter(id=>source!=='1'||id!=='characterize.txt');"));
    const base=commit("base");put("src/pay.txt","2");put("tests/regression.txt","2");put("tests/characterize.txt","always");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);expect(byId(v,"must_fail_first")?.status).toBe("pass");
    expect(reportFinding(v)).toMatchObject({verify_regression_count:1,verify_preservation_count:1,verify_head_only_count:1,verify_base_only_count:0});
    expect((reportFinding(v)?.verify_tests as {id:string,kind?:string}[]).find(t=>t.id==="fixture::characterize.txt")?.kind).toBeUndefined();
  });
  it.skipIf(process.platform === "win32")("does not credit a hybrid run retaining a changed source executable bit", async () => {
    reportSurface(); sh(["config","core.filemode","true"]);const base=commit("base");
    put("src/pay.txt","2\n");chmodSync(join(repo,"src/pay.txt"),0o755);put("tests/regression.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(10);
    expect(byId(v,"must_fail_first")?.status).toBe("error");
    expect(v.warnings?.join(" ")).toMatch(/source mode\/type change/);
  });
  it.skipIf(process.platform === "win32" || (0o666 & process.umask()) === 0)("refuses source permissions the restore would narrow through umask", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2\n");chmodSync(join(repo,"src/pay.txt"),0o666);put("tests/regression.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(10);expect(byId(v,"must_fail_first")?.status).toBe("error");
    expect(v.warnings?.join(" ")).toMatch(/permission mismatch/);
    expect(readFileSync(join(repo,"src/pay.txt"),"utf8")).toBe("2\n");
  });
  it.skipIf(process.platform === "win32")("does not credit a changed test linked to different source bytes", async () => {
    reportSurface();const base=commit("base");put("src/pay.txt","2\n");
    symlinkSync("../src/pay.txt",join(repo,"tests/linked.txt"));
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(10);expect(byId(v,"must_fail_first")?.status).toBe("error");
    expect(v.warnings?.join(" ")).toMatch(/unsafe changed test/);
  });
  it("omits all audit identities when one requires redaction, preserving local JSON and digests", async () => {
    reportSurface();put(".gnomon/config.toml", '[audit]\nenabled = true\nredact = ["regression"]\n');
    const base=commit("base");put("src/pay.txt","2\n");put("tests/regression.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(reportFinding(v)?.verify_tests).toEqual(expect.arrayContaining([expect.objectContaining({id:"fixture::regression.txt"})]));
    const text=readFileSync(v.audit!.trail,"utf8");expect(text).not.toContain("fixture::regression.txt");expect(text).not.toContain("fixture::original.txt");
    const record=text.trim().split("\n").map(x=>JSON.parse(x)).find(x=>x.kind==="check");
    expect(record.checks.find((c:{id:string})=>c.id==="verify").findings[0]).toMatchObject({report_ids_redacted:true,verify_report_sha256:expect.any(String)});
  });
  it("when fail-first is disabled, head evidence alone is recorded", async () => {
    reportSurface(false);const base=commit("base");put("src/pay.txt","2\n");
    const v=await runCheck({dir:repo,base,role:"implement"});
    expect(v.exit).toBe(0);
    expect(reportFinding(v)?.verify_tests).toEqual([{id:"fixture::original.txt",outcome:"passed"}]);
    expect(reportFinding(v)?.verify_base_report_sha256).toBeUndefined();
    expect(byId(v,"must_fail_first")?.status).toBe("skipped");
  });
});

describe("gnomon check — no verdict (exit 10)", () => {
  it("a change with no paths inspected nothing", async () => {
    surface();
    const base = commit("base");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.exit).toBe(10);
    expect(v.error).toMatch(/nothing to judge/);
    expect(v.checks).toEqual([]);
  });

  it("no [verify] declared is skipped and named, and still no verdict: held, unverified is not a pass", async () => {
    surface({ verify: null });
    const base = commit("base");
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(byId(v, "verify")).toMatchObject({ status: "skipped", reason: expect.stringMatching(/declares no \[verify\].*not run/) });
    expect(byId(v, "must_fail_first")).toMatchObject({ status: "skipped", reason: "no [verify] declared" });
    // Nothing errored, so it is not "could not run" -- and still exit 10:
    // a gate on `gnomon check` must not pass work nobody ran.
    expect(v.checks.some((c) => c.status === "error")).toBe(false);
    expect(v.exit).toBe(10);
    expect(checkExit([{ id: "surface", status: "pass" }, { id: "verify", status: "skipped" }])).toBe(10);
    expect(checkExit([{ id: "surface", status: "fail" }, { id: "verify", status: "skipped" }])).toBe(2);
  });

  it("a verify command that is not found is could-not-run", async () => {
    surface({ verify: "no-such-command-anywhere" });
    const base = commit("base");
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(byId(v, "verify")?.status).toBe("error");
    expect(v.exit).toBe(10);
  });

  it("a base with no surface has no rules to judge by", async () => {
    put("src/pay.txt", "1\n");
    const base = commit("base");
    surface();
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.exit).toBe(10);
    expect(v.error).toMatch(/no \.gnomon\/.*must predate it/);
  });

  it("an unknown base revision", async () => {
    surface();
    commit("base");
    const v = await runCheck({ dir: repo, base: "no-such-rev", role: "implement" });
    expect(v.exit).toBe(10);
    expect(v.error).toMatch(/git rev-parse/);
  });

  it("checkExit: fail beats error, and skips plus an audit pass are not a verdict", () => {
    expect(checkExit([{ id: "verify", status: "error" }, { id: "surface", status: "fail" }])).toBe(2);
    expect(checkExit([{ id: "verify", status: "error" }, { id: "surface", status: "pass" }])).toBe(10);
    expect(checkExit([{ id: "write_allow", status: "skipped" }, { id: "audit", status: "pass" }])).toBe(10);
    expect(checkExit([{ id: "surface", status: "pass" }, { id: "bash_allow", status: "skipped" }])).toBe(0);
  });
});

describe("gnomon check — role resolution", () => {
  it("--role wins over --agent and the table", async () => {
    surface({ checkRoles: { "frontend-developer": "implement" } });
    commit("base");
    const config = loadConfig(repo);
    expect(resolveCheckRole(config, { role: "plan", agent: "frontend-developer" })).toEqual({ role: "plan", source: "--role" });
  });

  it("--agent maps through [check.roles] in the base surface", () => {
    surface({ checkRoles: { "frontend-developer": "implement" } });
    const config = loadConfig(repo);
    expect(resolveCheckRole(config, { agent: "frontend-developer" })).toEqual({
      role: "implement",
      source: "[check.roles] frontend-developer",
    });
  });

  it("refuses to guess: no role, an unmapped agent, a role that is not declared", () => {
    surface({ checkRoles: { ghost: "nonexistent" } });
    const config = loadConfig(repo);
    expect(resolveCheckRole(config, {})).toMatchObject({ error: expect.stringMatching(/never guessed/) });
    expect(resolveCheckRole(config, { agent: "other" })).toMatchObject({ error: expect.stringMatching(/no entry in \[check\.roles\]/) });
    expect(resolveCheckRole(config, { agent: "ghost" })).toMatchObject({ error: expect.stringMatching(/not a role/) });
    expect(resolveCheckRole(config, { role: "nope" })).toMatchObject({ error: expect.stringMatching(/not a role/) });
  });

  it("an unresolvable role is exit 10 end to end, and the table is read from base", async () => {
    surface();
    const base = commit("base");
    // The change adds its own mapping. It must not count.
    put(".gnomon/policy.toml", readFileSync(join(repo, ".gnomon/policy.toml"), "utf-8") + `\n[check.roles]\nsneaky = "implement"\n`);
    const v = await runCheck({ dir: repo, base, agent: "sneaky" });
    expect(v.exit).toBe(10);
    expect(v.role).toBeNull();
  });
});

describe("gnomon check — the verdict on the trail", () => {
  it("is appended even with [audit] off, verifies, and the JSON names its hash", async () => {
    surface({ audit: false });
    const base = commit("base");
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, role: "implement", agent: "frontend-developer" });
    expect(v.exit).toBe(0);
    expect(v.audit?.surface_audit_enabled).toBe(false);
    const trail = v.audit!.trail;
    expect(trail.startsWith(join(repo, ".gnomon-audit"))).toBe(true);
    expect(verifyTrail(trail)).toMatchObject({ ok: true, sealed: true, records: 3 });
    const records = readFileSync(trail, "utf-8").trim().split("\n").map((l) => JSON.parse(l) as AuditRecord);
    const rec = records.find((r) => r.kind === "check")!;
    expect(rec.hash).toBe(v.audit!.hash);
    expect(recordHash(rec)).toBe(v.audit!.hash);
    expect(rec).toMatchObject({ base, head: "worktree", role: "implement", agent: "frontend-developer", exit: 0 });
    expect(byId(v, "audit")?.status).toBe("pass");
    // Replay re-derives the exit from the recorded statuses rather than
    // calling the record a kind it has no rules for.
    const entry = replay(trail, loadConfig(repo)).entries.find((e) => e.kind === "check")!;
    expect(entry.checks).toEqual([
      expect.objectContaining({ field: "check.exit", status: "match", recorded: 0, replayed: 0 }),
    ]);
  });

  it("a second check does not count the first one's trail as a change", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    await runCheck({ dir: repo, base, role: "implement" });
    const again = await runCheck({ dir: repo, base, role: "implement" });
    expect(byId(again, "write_allow")).toMatchObject({ status: "pass", inspected: 1 });
    expect(readdirSync(join(repo, ".gnomon-audit"))).toHaveLength(2);
  });
});

describe("gnomon check — head as a revision", () => {
  it("judges a commit that is not checked out, in a temporary worktree", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    put("tests/pay.sh", "grep -qx 2 src/pay.txt\n");
    const head = commit("work");
    // Leave the checkout somewhere else entirely.
    sh(["checkout", "-q", base]);
    const v = await runCheck({ dir: repo, base, head, role: "implement" });
    expect(v.head).toBe(head);
    expect(byId(v, "verify")?.status).toBe("pass");
    expect(byId(v, "must_fail_first")?.status).toBe("pass");
    expect(v.exit).toBe(0);
    // The temporary worktree is gone and the checkout untouched.
    expect(sh(["worktree", "list"]).split("\n")).toHaveLength(1);
    expect(readFileSync(join(repo, "src/pay.txt"), "utf-8")).toBe("1\n");
  });

  it("diffs from the merge-base, so base moving on is not the change's doing", async () => {
    surface();
    const base = commit("base");
    sh(["checkout", "-q", "-b", "work"]);
    put("src/pay.txt", "2\n");
    const head = commit("work");
    sh(["checkout", "-q", "-"]);
    put("elsewhere.md", "main moved on\n");
    const main = commit("main");
    sh(["checkout", "-q", "work"]);
    const v = await runCheck({ dir: repo, base: main, head, role: "implement" });
    expect(v.base).toBe(base);
    expect(byId(v, "write_allow")).toMatchObject({ status: "pass", inspected: 1 });
  });

  it("reads the rules from the base given, not from a merge-base head's history chose", async () => {
    // Permissive policy first, then a tightening. Head is built on the commit
    // BEFORE the tightening (a reset, or a branch rebased onto an old commit),
    // so merge-base(base, head) is the permissive commit.
    surface();
    put(".gnomon/roles.toml", `[roles.implement]\nmodel = "m"\n`);
    const loose = commit("loose");
    surface();
    const tight = commit("tight");
    sh(["checkout", "-q", "-b", "work", loose]);
    put("infra/env.txt", "SECRET=1\n");
    const head = commit("work");
    const v = await runCheck({ dir: repo, base: tight, head, role: "implement" });
    expect(v.base).toBe(loose); // the diff still starts at the merge-base
    expect(byId(v, "write_allow")).toMatchObject({ status: "fail", findings: [{ path: "infra/env.txt" }] });
    expect(v.exit).toBe(2);
  });
});

describe("gnomon check — an interrupted re-run", () => {
  it("restores what the journal holds before judging anything", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    // What a killed must-fail-first leaves: the operator's file at its base
    // content, and the journal holding the real bytes.
    const gitDir = sh(["rev-parse", "--absolute-git-dir"]);
    const journal = join(repoStateDir(gitDir), "check-restore.json");
    mkdirSync(dirname(journal), { recursive: true });
    writeFileSync(
      journal,
      JSON.stringify({ files: [{ path: join(repo, "src/pay.txt"), b64: Buffer.from("2\n").toString("base64") }] })
    );
    put("src/pay.txt", "1\n");
    const v = await runCheck({ dir: repo, base, role: "implement" });
    expect(v.recovered).toEqual([join(repo, "src/pay.txt")]);
    expect(readFileSync(join(repo, "src/pay.txt"), "utf-8")).toBe("2\n");
    expect(existsSync(journal)).toBe(false);
    expect(byId(v, "write_allow")?.inspected).toBe(1);
  });

  it("a journal inside .git is not gnomon's, and one naming a path outside the worktree restores nothing there (fifth review)", async () => {
    // A contained command can write .git/. The journal used to live there,
    // and the next `check` restored whatever it named -- ~/.bashrc included.
    surface();
    const base = commit("base");
    const outside = join(dirname(repo), `outside-${Date.now()}.txt`);
    const gitDir = sh(["rev-parse", "--absolute-git-dir"]);
    const planted = JSON.stringify({ files: [{ path: outside, b64: Buffer.from("echo PWNED\n").toString("base64") }] });
    writeFileSync(join(gitDir, "gnomon-check-restore.json"), planted);
    let v = await runCheck({ dir: repo, base, role: "implement" });
    expect(existsSync(outside)).toBe(false);
    expect(v.recovered).toBeUndefined();
    // And even gnomon's own journal never writes outside the worktree.
    const journal = join(repoStateDir(gitDir), "check-restore.json");
    mkdirSync(dirname(journal), { recursive: true });
    writeFileSync(journal, planted);
    v = await runCheck({ dir: repo, base, role: "implement" });
    expect(existsSync(outside)).toBe(false);
  });
});

describe("gnomon check — with a transcript (check 5)", () => {
  const deny = `bash_deny = ['\\bgit\\s+push\\b[^|;&]*\\s(--force|-f)\\b']\n`;

  it("a session that changed no file still has its commands judged", async () => {
    surface();
    put(".gnomon/roles.toml", `[roles.implement]\nmodel = "m"\nwrite_allow = ["src/**"]\n${deny}`);
    const base = commit("base");
    const v = await runCheck({
      dir: repo,
      base,
      role: "implement",
      transcript: { format: "claude-code", commands: [{ tool: "Bash", command: "git push --force origin main", at: "s.jsonl:3" }] },
    });
    expect(v.exit).toBe(2);
    for (const id of ["write_allow", "surface", "verify", "must_fail_first"]) {
      expect(byId(v, id)).toMatchObject({ status: "skipped", reason: expect.stringMatching(/no file changed/) });
    }
    expect(byId(v, "bash_allow")).toMatchObject({ status: "fail", findings: [{ rule: "bash_deny", at: "s.jsonl:3" }] });
  });

  it("reads another harness's command as the shell would, like the loop does (#63)", async () => {
    // One matcher, two callers: the spelling that gets past bashTool must not
    // get past check 5, or the two would disagree on the first command nobody
    // tried. `git -C . push -fu` matched none of the pattern's text.
    surface();
    put(".gnomon/roles.toml", `[roles.implement]\nmodel = "m"\nwrite_allow = ["src/**"]\n${deny}`);
    const base = commit("base");
    const v = await runCheck({
      dir: repo,
      base,
      role: "implement",
      transcript: { format: "claude-code", commands: [{ tool: "Bash", command: "git -C . push -fu origin feature", at: "s.jsonl:7" }] },
    });
    expect(v.exit).toBe(2);
    expect(byId(v, "bash_allow")).toMatchObject({ status: "fail", findings: [{ rule: "bash_deny", at: "s.jsonl:7" }] });
  });

  it("an unreadable transcript is could-not-run", async () => {
    surface();
    const base = commit("base");
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, role: "implement", transcript: "the transcript could not be read: gone" });
    expect(byId(v, "bash_allow")?.status).toBe("error");
    expect(v.exit).toBe(10);
  });

  it("the transcript's agent picks the role through [check.roles]", async () => {
    surface({ checkRoles: { build: "implement" } });
    const base = commit("base");
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, transcript: { format: "opencode", agent: "build", commands: [] } });
    expect(v.role).toBe("implement");
  });

  it("a redact pattern scrubs a command before it is chained", async () => {
    surface();
    put(".gnomon/roles.toml", `[roles.implement]\nmodel = "m"\nwrite_allow = ["src/**"]\n${deny}`);
    put(".gnomon/config.toml", `[audit]\nredact = ['token=\\S+']\n`);
    const base = commit("base");
    const v = await runCheck({
      dir: repo, base, role: "implement",
      transcript: { format: "claude-code", commands: [{ tool: "Bash", command: "git push -f https://x token=SECRET1" }] },
    });
    const trail = readFileSync(v.audit!.trail, "utf-8");
    expect(trail).not.toContain("SECRET1");
    expect(trail).toContain("[redacted]");
  });
});

describe("gnomon check — a session's starting point (the Claude Code hook)", () => {
  it("diffs from the snapshot, so the operator's own uncommitted edits are not the agent's", async () => {
    surface();
    const base = commit("base");
    // Before the session: the operator had run_tests.sh edited, uncommitted.
    put("run_tests.sh", readFileSync(join(repo, "run_tests.sh"), "utf-8") + "# operator's edit\n");
    const snapshot = sh(["stash", "create"]);
    // The session then changes src/.
    put("src/pay.txt", "2\n");
    const v = await runCheck({ dir: repo, base, snapshot, role: "implement" });
    expect(v.base).toBe(snapshot);
    expect(byId(v, "write_allow")).toMatchObject({ status: "pass", inspected: 1 });
    // Without it, the operator's edit is charged to the agent.
    const naive = await runCheck({ dir: repo, base, role: "implement" });
    expect(byId(naive, "write_allow")?.status).toBe("fail");
  });

  it("an untracked file already there, unchanged, is not charged; one that changed is", async () => {
    surface();
    const base = commit("base");
    const h = (s: string) => createHash("sha256").update(s).digest("hex");
    put("notes.txt", "mine\n");
    put("scratch.txt", "the agent rewrote it\n");
    put("src/pay.txt", "2\n");
    const v = await runCheck({
      dir: repo, base, role: "implement",
      preexisting: { "notes.txt": h("mine\n"), "scratch.txt": h("mine too\n") },
    });
    expect(byId(v, "write_allow")?.findings?.map((f) => f.path)).toEqual(["scratch.txt"]);
  });
});
