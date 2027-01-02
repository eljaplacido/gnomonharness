import { describe, expect, it, afterEach } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, readdirSync, readFileSync, existsSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readVerifyRun } from "./must_fail_first.js";
import { probeVerify } from "./verify_probe.js";
import { loadConfig } from "./config.js";
import { runTask, taskExitCode } from "./prompt_loop.js";
import { evaluateReportGate as evaluate, type ReportPhase } from "./verify_criterion.js";
import type { VerifyTest } from "./verify_report.js";
const mk = (t: Record<string,VerifyTest["outcome"]> = {}, exit=0): ReportPhase => {
  const out = {code:0,summary:"bash — exit "+exit,content:""};
  return {out,reading:readVerifyRun(out,{}),report:{sha256:"f".repeat(64),tests:Object.entries(t).map(([id,outcome])=>({id,outcome}))}};
};
const h = mk({old:"passed",x:"passed",y:"passed"});
describe("a command exit is not per-criterion evidence", ()=>{
  it("classifies only matching head/base observations", ()=>{
    const r=evaluate(h,mk({old:"passed",x:"failed",y:"error"},1),true);
    expect(r.status).toBe("passed");
    expect(r.verify_tests).toEqual([
      {id:"old",outcome:"passed",base_outcome:"passed",kind:"preservation"},
      {id:"x",outcome:"passed",base_outcome:"failed",kind:"regression"},
      {id:"y",outcome:"passed",base_outcome:"error",kind:"regression"},
    ]);
    expect(r).toMatchObject({verify_regression_count:2,verify_preservation_count:1});
  });
  it("passes a genuine regression plus green characterization cases without treating the latter as regression", ()=>{
    const r=evaluate(h,mk({old:"passed",x:"failed",y:"passed"},1),true);
    expect(r.status).toBe("passed");
    expect(r.verify_tests?.filter(t=>t.kind==="regression").map(t=>t.id)).toEqual(["x"]);
    expect(r.verify_tests?.filter(t=>t.kind==="preservation").map(t=>t.id)).toEqual(["old","y"]);
    expect(r).toMatchObject({verify_regression_count:1,verify_preservation_count:2});
  });
  it("preservation-only report fails the mandatory regression gate", ()=>{
    const r=evaluate(h,mk({old:"passed",x:"passed",y:"passed"}),true);
    expect(r).toMatchObject({status:"failed",pinsNothing:true,verify_regression_count:0,verify_preservation_count:3});
    expect(r.verify_tests?.every(t=>t.kind==="preservation")).toBe(true);
  });
  it("a legitimate skip on either side is not classified and cannot mask a genuine regression", ()=>{
    const r=evaluate(mk({old:"passed",x:"passed",y:"passed",z:"skipped"}),mk({old:"passed",x:"failed",y:"skipped",z:"skipped"},1),true);
    expect(r).toMatchObject({status:"passed",verify_regression_count:1,verify_preservation_count:1});
    expect(r.verify_tests?.map(t=>[t.id,t.kind])).toEqual([["old","preservation"],["x","regression"],["y",undefined],["z",undefined]]);
  });
  it("a passing command containing head skips still requires one executed passing test",()=>{
    expect(evaluate(mk({x:"passed",y:"skipped"})).status).toBe("passed");
    expect(evaluate(mk({x:"skipped"})).status).not.toBe("passed");
    expect(evaluate(mk()).status).toBe("unrunnable");
  });
  it.each(["failed","error"] as const)("head %s can never be verification success even with exit zero",outcome=>{
    expect(evaluate(mk({x:"passed",y:outcome})).status).not.toBe("passed");
    expect(evaluate(mk({x:"passed",y:outcome},1)).status).not.toBe("passed");
  });
  it("withholds both labels from incomplete or contradictory comparisons", () => {
    for (const hybrid of [
      undefined,
      mk({old:"passed",x:"passed",y:"passed"},1), mk({old:"passed",x:"failed",y:"passed"},0),
      {...mk({old:"passed",x:"failed",y:"passed"},1),error:"runner interrupted"},
    ]) {
      const r = evaluate(h, hybrid, true);
      expect(r.status).toBe("unrunnable");
      expect(r.verify_tests?.every(t=>t.kind===undefined)).toBe(true);
      expect(r.verify_regression_count ?? 0).toBe(0);
    }
  });
  it("allows unmatched sibling IDs but counts only exact matching regression/preservation IDs",()=>{
    const r=evaluate(mk({x:"passed",old:"passed",fresh:"passed"}),mk({old:"passed",x:"error",gone:"failed"},1),true);
    expect(r).toMatchObject({status:"passed",verify_regression_count:1,verify_preservation_count:1,verify_head_only_count:1,verify_base_only_count:1});
    expect(r.verify_tests?.filter(t=>t.kind==="regression").map(t=>t.id)).toEqual(["x"]);
    expect(r.verify_tests?.find(t=>t.id==="fresh")?.kind).toBeUndefined();
  });
  it("disjoint reports cannot prove regression even if the base reports an unrelated failure",()=>{
    const r=evaluate(mk({x:"passed"}),mk({other:"failed"},1),true);
    expect(r).toMatchObject({status:"failed",pinsNothing:true,verify_regression_count:0,verify_preservation_count:0,verify_head_only_count:1,verify_base_only_count:1});
    expect(r.verify_tests?.every(t=>t.kind===undefined)).toBe(true);
  });
  it("copies only observations from the report, never a runner-supplied classification", () => {
    const claimed = mk({x:"passed"});
    Object.assign(claimed.report!.tests[0]!, {kind:"regression",base_outcome:"failed"});
    expect(evaluate(claimed).verify_tests).toEqual([{id:"x",outcome:"passed"}]);
    expect(evaluate(claimed,mk({x:"passed"}),true).verify_tests?.[0])
      .toEqual({id:"x",outcome:"passed",base_outcome:"passed",kind:"preservation"});
  });
  it("a skipped comparison alone does not count as regression",()=>{
    const r=evaluate(mk({x:"passed"}),mk({x:"skipped"}),true);
    expect(r).toMatchObject({status:"failed",pinsNothing:true,verify_regression_count:0});
    expect(r.verify_tests?.[0]?.kind).toBeUndefined();
  });
  it("report-only mode preserves failure despite all-green XML at a nonzero command exit",()=>expect(evaluate(mk({old:"passed"},1)).status).toBe("failed"));
  it("a report read failure is unrunnable rather than an observed verdict",()=>{
    const r=evaluate({...mk({old:"passed"}),error:"declared report malformed"});
    expect(r.status).toBe("unrunnable");
    expect(r.verify_tests).toBeUndefined();
  });
});

type ReportCasePhase = {exit:number; tests?:Record<string,VerifyTest["outcome"]>};
type ReportCase = {name:string;head:ReportCasePhase;base?:ReportCasePhase;require_fail_first:boolean;
  expected:Pick<ReturnType<typeof evaluate>,"status"> & Partial<ReturnType<typeof evaluate>>};
const contract = JSON.parse(readFileSync(new URL("../../../conformance/verify_contract.json",import.meta.url),"utf8")) as {report_cases:ReportCase[]};
function fixturePhase(decl:ReportCasePhase):ReportPhase {
  const phase = mk(decl.tests ?? {},decl.exit);
  if(decl.tests===undefined) delete phase.report;
  return phase;
}
describe("JUnit report contract fixtures",()=>{
  it.each(contract.report_cases)("$name",c=>{
    const result=evaluate(fixturePhase(c.head),c.base?fixturePhase(c.base):undefined,c.require_fail_first);
    expect(result).toMatchObject(c.expected);
    if(c.expected.verify_tests)expect(result.verify_tests).toEqual(c.expected.verify_tests);
    else expect(result.verify_tests?.every(t=>t.kind===undefined) ?? true).toBe(true);
    for(const k of ["verify_regression_count","verify_preservation_count","verify_head_only_count","verify_base_only_count"] as const) {
      if(c.expected[k]===undefined) expect(result[k]).toBeUndefined();
    }
  });
});

const dirs:string[]=[];
afterEach(()=>{for(const root of dirs.splice(0))rmSync(root,{recursive:true,force:true});});
// Native runTask, actual shell, actual node:assert checks; only the endpoint is scripted.
async function scenario(mode: "node-nested"|"node-pending-mixed"|"node-pending-preserve"|"node-pending-only"|"fix"|"always-pass"|"wrong-path"|"unmeasured"|"legacy"|"no-new"|"weakened"|"redact"|"uncaptured"|"mode-change"|"hybrid-weakened"|"mixed"|"existing"|"tests-only"|"skips"|"stale-tests-only"|"stale-source-only"|"same-source"|"restored-source"|"same-test") {
  const root=realpathSync(mkdtempSync(join(tmpdir(),"gnomon-report-turn-")));dirs.push(root);
  execFileSync("git",["init","--quiet",root]);
  for(const d of [".gnomon","tests"])mkdirSync(join(root,d));
  const file=(path:string,data:string)=>writeFileSync(join(root,path),data);
  file(".gnomon/config.toml",'[endpoints.test]\nurl = "http://127.0.0.1:39797/api/chat"\nkind = "ollama"\n[resilience]\nattempts = 1\ntransport_grace_ms = 0\n[audit]\nenabled = true\nrecord = "full"\n'+(mode==="redact"?'redact = ["new_criterion"]\n':""));
  file(".gnomon/roles.toml",'[roles.smol]\nmodel = "m"\nendpoint = "test"\ntools = ["write","read","bash"]\nmax_steps = 10\nmax_steps_total = 12\n');
  file(".gnomon/policy.toml",'[approval]\ngate = "on_write"\n[sandbox]\nlevel = "confined"\nexec = "off"\nnetwork = false\n[verify]\ncommand = "node runner.cjs"\nafter = "always"\nmax_rounds = 1\ntest_must_fail_first = true\ntest_paths = ["tests/**"]\n'+(["weakened","hybrid-weakened"].includes(mode)?'protects = ["runner.cjs"]\n':"")+(mode==="legacy"?"":'report = "junit:reports/result.xml"\n'));
  file(".gnomon/system.md","Be brief.\n");
  file(".gnomon/tools.toml",["write","read","bash"].map(n=>'[[tools]]\nname = "'+n+'"\ndescription = "'+n+'"\nenabled = true\n').join("\n"));
  file(".gitignore","verify-runs.log\nreports/\n");
  file("source.cjs","module.exports = 1;\n"); file("tests/old.cjs",'require("node:assert/strict").ok(true);\n');
  file("runner.cjs",`
const fs=require("node:fs");const rows=[];let bad=false;
fs.appendFileSync("verify-runs.log",String(require("./source.cjs"))+"\\n");
for(const f of fs.readdirSync("tests").filter(s=>s.endsWith(".cjs")).sort()){
  const id=f.slice(0,-4);let child="";
  if(id==="skip"){rows.push('<testcase name="skip"><skipped/></testcase>');continue;}
  try{require("./tests/"+f)}catch(e){bad=true;child=e.code==="ERR_ASSERTION"?"<failure/>":"<error/>";}
  rows.push('<testcase name="'+id+'">'+child+'</testcase>');
}
${mode==="hybrid-weakened" ? 'if(fs.existsSync("tests/new_criterion.cjs") && require("./source.cjs")===1) fs.appendFileSync("runner.cjs"," // changed during hybrid");' : ""}
fs.mkdirSync("reports",{recursive:true});fs.writeFileSync("reports/${mode==="wrong-path"?"wrong":"result"}.xml","<testsuite>"+rows.join("")+"</testsuite>");process.exitCode=bad?1:0;
`);
  if(mode.startsWith("node-pending-")) {
    const shape=mode==="node-pending-mixed"?"nested":mode==="node-pending-only"?"only":"preserve";
    for(const side of ["head","base"]) file(side+".xml",readFileSync(new URL("../../../conformance/junit_node24/pending-"+shape+"-"+side+".xml",import.meta.url),"utf8"));
    file("runner.cjs",`const fs=require("node:fs");let fixed=true;
try { require("./tests/new_criterion.cjs"); } catch { fixed=false; }
fs.copyFileSync(fixed?"head.xml":"base.xml","reports/result.xml");process.exitCode=fixed || ${mode!=="node-pending-mixed"}?0:1;`);
  }
  if(mode==="node-nested") {
    // Replay the pinned real reporter bytes while measuring the added assertion
    // against the actual head/base source; even Node 22 CI exercises the v24 profile.
    for(const side of ["head","base"]) file(side+".xml",readFileSync(new URL("../../../conformance/junit_node24/"+side+".xml",import.meta.url),"utf8"));
    file("runner.cjs",`const fs=require("node:fs");let fixed=true;
try { require("./tests/new_criterion.cjs"); } catch { fixed=false; }
fs.copyFileSync(fixed?"head.xml":"base.xml","reports/result.xml");process.exitCode=fixed?0:1;`);
  }
  if(mode==="mode-change") chmodSync(join(root,"source.cjs"),0o666);
  type Call={name:string;arguments:Record<string,string>};
  const calls:Call[]=[{name:"write",arguments:{path:"source.cjs",content:"module.exports = 2;\n"}}];
  if(["tests-only","stale-tests-only","same-source"].includes(mode)) calls.length=0;
  if(["same-source","restored-source"].includes(mode)) calls.push({name:"write",arguments:{path:"source.cjs",content:"module.exports = 1;\n"}});
  if(mode==="same-test") calls.push({name:"write",arguments:{path:"tests/old.cjs",content:'require("node:assert/strict").ok(true);\n'}});
  if(mode==="existing") calls.push({name:"write",arguments:{path:"tests/old.cjs",content:'require("node:assert/strict").equal(require("../source.cjs"),2);\n'}});
  else if(!["no-new","stale-source-only","same-test"].includes(mode)) calls.push({name:"write",arguments:{path:"tests/new_criterion.cjs",content:
    ["always-pass","tests-only","stale-tests-only","same-source","restored-source"].includes(mode)?'require("node:assert/strict").ok(true);\n':mode==="unmeasured"?'if(require("../source.cjs")!==2)throw Error("setup error");\n':'require("node:assert/strict").equal(require("../source.cjs"),2);\n'}});
  if(["hybrid-weakened","mixed"].includes(mode))calls.push({name:"write",arguments:{path:"tests/preservation.cjs",content:'require("node:assert/strict").ok(true);\n'}});
  if(mode==="skips")calls.push({name:"write",arguments:{path:"tests/skip.cjs",content:"// skipped by fixture reporter\n"}});
  if(["stale-tests-only","stale-source-only"].includes(mode))calls.push({name:"write",arguments:{path:"reports/result.xml",content:'<testsuite><testcase name="claimed-pass"/></testsuite>'}});
  if(mode==="weakened")calls.unshift({name:"write",arguments:{path:"runner.cjs",content:readFileSync(join(root,"runner.cjs"),"utf8")+"\n// changed verifier\n"}});
  if(mode==="uncaptured")calls.unshift({name:"bash",arguments:{command:"exit 2"}});
  const old=globalThis.fetch;
  globalThis.fetch=(async()=>{const f=calls.shift();return {ok:true,status:200,json:async()=>({message:f?{content:"",tool_calls:[{function:f}]}:{content:"done"},prompt_eval_count:5,eval_count:3})}}) as unknown as typeof fetch;
  try {
    const record=await runTask(loadConfig(root),"update source and add the regression",{role:"smol",yes:true});
    const names=readdirSync(join(root,".gnomon-audit")).filter(x=>x.endsWith(".jsonl"));
    const audit=names.flatMap(n=>readFileSync(join(root,".gnomon-audit",n),"utf8").trim().split("\n").map(line=>JSON.parse(line))).filter(r=>r.kind==="verify");
    return {record,audit,root};
  }finally{globalThis.fetch=old;}
}
describe("native task gate observes actual JUnit output while preserving legacy mode",()=>{
  it("records leaf evidence, not nested Node suite counters, in a real task turn",async()=>{
    const {record,audit}=await scenario("node-nested");
    expect(record).toMatchObject({verify:"passed",verify_regression_count:2,verify_preservation_count:2});
    expect(record.verify_tests?.filter(t=>t.kind==="regression").map(t=>t.id)).toEqual(["batch.one::assertion","batch.one::throw"]);
    expect(audit.at(-1)).toMatchObject({verify_regression_count:2,verify_preservation_count:2});
  },20000);
  it("pending callback failures do not mask a real regression or make a promoted TODO a regression", async()=>{
    const {record,audit}=await scenario("node-pending-mixed");
    expect(record).toMatchObject({verify:"passed",verify_regression_count:1,verify_preservation_count:2});
    expect(record.verify_tests?.filter(t=>t.kind==="regression").map(t=>t.id)).toEqual(["outer.inner::fix"]);
    expect(record.verify_tests?.find(t=>t.id==="outer.inner::later promoted")).toMatchObject({outcome:"passed",base_outcome:"skipped"});
    expect(record.verify_tests?.find(t=>t.id==="outer.inner::later promoted")?.kind).toBeUndefined();
    expect(record.verify_tests?.find(t=>t.id==="outer.inner::pending failure")).toMatchObject({outcome:"skipped",base_outcome:"skipped"});
    expect(audit.at(-1)).toMatchObject({verify_regression_count:1,verify_preservation_count:2});
  },20000);
  it("pending TODOs plus preservation cannot satisfy mandatory regression",async()=>{
    const {record}=await scenario("node-pending-preserve");
    expect(record).toMatchObject({verify:"failed",verify_regression_count:0,verify_preservation_count:3});
    expect(record.verify_tests?.every(t=>t.kind!=="regression")).toBe(true);
  },20000);
  it("a pending-only report does not establish verification success",async()=>{
    const {record}=await scenario("node-pending-only");
    expect(record.verify).toBe("unrunnable");
    expect(record.verify_tests?.every(t=>t.outcome==="skipped" && t.kind===undefined)).toBe(true);
  },20000);
  it("records matching head/hybrid outcomes and digests in task JSON and audit; restores the fixed source",async()=>{
    const {record:r,audit,root}=await scenario("fix");
    expect(r.verify,JSON.stringify([r.verify_reason,r.verify_tests,r.tool_log])).toBe("passed");expect(r.verify_tests).toMatchObject([
      {id:"new_criterion",outcome:"passed",base_outcome:"failed",kind:"regression"},{id:"old",outcome:"passed",base_outcome:"passed",kind:"preservation"}]);
    expect(r.volatile.verify_report_sha256).toMatch(/^[a-f0-9]{64}$/);expect(r.volatile.verify_base_report_sha256).not.toBe(r.volatile.verify_report_sha256);
    expect(r).toMatchObject({verify_regression_count:1,verify_preservation_count:1});
    expect(audit.at(-1)).toMatchObject({passed:true,verify_tests:r.verify_tests,verify_report_sha256:r.volatile.verify_report_sha256,verify_base_report_sha256:r.volatile.verify_base_report_sha256,verify_regression_count:1,verify_preservation_count:1});
    expect(readFileSync(join(root,"source.cjs"),"utf8")).toContain("2");expect(existsSync(join(root,"reports/result.xml"))).toBe(false);
    expect(readFileSync(join(root,"verify-runs.log"),"utf8")).toBe("2\n1\n");
  },20000);
  it("rejects a new test that never fails, without erasing its head result",async()=>{
    const {record:r}=await scenario("always-pass");expect(r.verify,JSON.stringify([r.verify_reason,r.verify_tests,r.tool_log])).toBe("failed");expect(r.verify_tests?.find(t=>t.id==="new_criterion")).toMatchObject({kind:"preservation"});
    expect(taskExitCode(r,{requireVerify:true})).toBe(1);
  },20000);
  it("does not accept an unrelated report and leaves it alone",async()=>{
    const {record:r,root}=await scenario("wrong-path");expect(r.verify).toBe("unrunnable");expect(r.verify_tests).toBeUndefined();expect(existsSync(join(root,"reports/wrong.xml"))).toBe(true);
    expect(taskExitCode(r,{requireVerify:true})).toBe(4);
  },20000);
  it("an observed testcase error on base followed by pass on head is regression evidence",async()=>{
    const {record:r}=await scenario("unmeasured");expect(r.verify).toBe("passed");expect(r.verify_tests?.find(t=>t.id==="new_criterion")).toMatchObject({base_outcome:"error",kind:"regression"});
  },20000);
  it("a changed protected verifier cannot emit positive audit or task evidence",async()=>{
    const {record:r,audit}=await scenario("weakened");expect(r.verify).toBe("passed_unverified");
    expect(r.verify_tests?.some(t=>t.kind==="regression")).toBe(false);
    expect(r.verify_tests?.some(t=>t.kind!==undefined)).toBe(false);
    expect(audit.at(-1)).toMatchObject({passed:false,verdict:"passed_unverified",protects_changed:["runner.cjs"]});
  },20000);
  it("removes both diagnostic labels from task and audit if the hybrid changes the verifier", async () => {
    const {record:r,audit} = await scenario("hybrid-weakened");
    expect(r.volatile.verify_base_report_sha256).toBeDefined();
    expect(r.verify).not.toBe("passed");
    expect(r.verify_tests?.length).toBe(3);
    expect(r.verify_tests?.every(t => t.kind === undefined)).toBe(true);
    expect(audit.at(-1)).toMatchObject({passed:false,protects_changed:["runner.cjs"],verify_tests:r.verify_tests});
  },20000);
  it("redacted JUnit names are not leaked or conflated in the verify audit",async()=>{
    const {record:r,audit}=await scenario("redact");expect(r.verify).toBe("passed");
    const a=audit.at(-1);expect(a).toMatchObject({report_ids_redacted:true,verify_report_sha256:r.volatile.verify_report_sha256});
    expect(a.verify_tests).toBeUndefined();expect(JSON.stringify(a)).not.toContain("new_criterion");
  },20000);
  it("cannot claim base-source provenance after even an unsuccessful arbitrary shell call",async()=>{
    const {record:r}=await scenario("uncaptured");expect(r.verify).toBe("unrunnable");expect(r.verify_tests?.some(t=>t.kind==="regression")).toBe(false);
  },20000);
  it.skipIf(process.platform === "win32" || !(process.umask() & 0o022))("refuses original-source evidence if a write changed the original file mode",async()=>{
    const {record:r}=await scenario("mode-change");expect(r.verify).toBe("unrunnable");expect(r.verify_reason).toMatch(/source mode/);expect(r.verify_tests?.some(t=>t.kind==="regression")).toBe(false);
  },20000);
  it("doctor verifies actual declared output, not merely a successful shell status",async()=>{
    const {root}=await scenario("wrong-path");
    const result=await probeVerify(root);
    expect(result.verdict).toBe("unrunnable");expect(result.exit_code).toBe(1);
    expect(result.findings.some(f=>f.kind==="unrunnable" && f.message.includes("elsewhere"))).toBe(true);
  },20000);
  it("source-only changes do not activate the hybrid gate",async()=>{
    const {record:r,root}=await scenario("no-new");expect(r.verify).toBe("passed");expect(readFileSync(join(root,"verify-runs.log"),"utf8")).toBe("2\n");expect(r.volatile.verify_base_report_sha256).toBeUndefined();expect(r.verify_tests?.[0]?.kind).toBeUndefined();
  },20000);
  it("accepts a changed existing criterion ID as genuine regression evidence",async()=>{
    const {record:r}=await scenario("existing");expect(r.verify).toBe("passed");
    expect(r.verify_tests).toEqual([{id:"old",outcome:"passed",base_outcome:"failed",kind:"regression"}]);
  },20000);
  it("permits mixed regression and preservation within a real task",async()=>{
    const {record:r,audit}=await scenario("mixed");expect(r.verify).toBe("passed");
    expect(r).toMatchObject({verify_regression_count:1,verify_preservation_count:2});
    expect(audit.at(-1)).toMatchObject({verify_regression_count:1,verify_preservation_count:2});
    expect(r.verify_tests?.filter(t=>t.kind==="regression").map(t=>t.id)).toEqual(["new_criterion"]);
  },20000);
  it("accepts legitimate skips beside observed regression evidence",async()=>{
    const {record:r}=await scenario("skips");expect(r.verify).toBe("passed");
    expect(r.verify_tests?.find(t=>t.id==="skip")).toMatchObject({outcome:"skipped"});
    expect(r.verify_tests?.find(t=>t.id==="skip")?.kind).toBeUndefined();
  },20000);
  it("test-only changes produce head evidence without a mandatory hybrid run",async()=>{
    const {record:r,root}=await scenario("tests-only");expect(r.verify).toBe("passed");expect(readFileSync(join(root,"verify-runs.log"),"utf8")).toBe("1\n");
    expect(r.volatile.verify_base_report_sha256).toBeUndefined();
    expect(r.verify_tests?.every(t=>t.kind===undefined)).toBe(true);
  },20000);
  it.each(["stale-tests-only","stale-source-only"] as const)("model-written report output contributes no fabricated mixed change (%s)",async mode=>{
    const {record:r,root}=await scenario(mode);expect(r.verify).toBe("passed");
    expect(r.volatile.verify_base_report_sha256).toBeUndefined();
    expect(r.verify_tests?.every(t=>t.kind===undefined && t.id!=="claimed-pass")).toBe(true);
    expect(existsSync(join(root,"reports/result.xml"))).toBe(false);
  },20000);
  it.each(["same-source","restored-source","same-test"] as const)("only actual final byte changes determine the paired gate (%s)",async mode=>{
    const {record:r,root,audit}=await scenario(mode);expect(r.verify).toBe("passed");
    expect(readFileSync(join(root,"verify-runs.log"),"utf8")).toBe(mode==="same-test"?"2\n":"1\n");
    expect(r.volatile.verify_base_report_sha256).toBeUndefined();
    expect(r.verify_tests?.every(t=>t.kind===undefined)).toBe(true);
    for(const k of ["verify_regression_count","verify_preservation_count","verify_head_only_count","verify_base_only_count"] as const){
      expect(r[k]).toBeUndefined();expect(audit.at(-1)?.[k]).toBeUndefined();
    }
  },20000);
  it("without the opt-in the task and audit retain the command-level shape",async()=>{
    const {record:r,audit}=await scenario("legacy");expect(r.verify).toBe("passed");expect(r.verify_tests).toBeUndefined();expect(r.volatile.verify_report_sha256).toBeUndefined();expect(audit.at(-1)?.verify_tests).toBeUndefined();
  },20000);
});
