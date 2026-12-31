import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { chmodSync, linkSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validateRunWriteScope } from "./run_write_scope.js";
import { bashPrecheck, executeTool, runWriteAllowed, toolCallPolicy, writePrecheck, type ToolContext } from "./tools.js";

describe("run write scope: conservative admission", () => {
  it("omitted is unchanged; explicit scope is sorted, deduplicated and independent of caller storage", () => {
    expect(validateRunWriteScope(undefined, [])).toBeUndefined();
    const req = ["src/b/**", "README.md", "src/b/**"];
    const result = validateRunWriteScope(req, ["src/**", "**/*.md"]);
    expect(result).toEqual(["README.md", "src/b/**"]);
    req[0] = "**";
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toContain("**");
  });
  it.each([
    [["src/**/*.ts"], ["src/**/*.ts"]], [["src/x.ts"], ["src/*.ts"]], [["src/**/*.ts"], ["src/**"]],
    [["reports/a.json"], []], [["reports/**"], ["**/*"]],
  ])("accepts provable containment %j under %j", (requested, role) => {
    expect(validateRunWriteScope(requested, role)).toEqual(requested);
  });
  it.each([
    [["srcx/**"], ["src/**"]], [["src/**"], ["src/*.ts"]], [["src/file"], ["src/??"]],
    [["src"], ["src/**"]], [["**/*.ts"], ["src/**/*.ts"]], [["src/*.ts", "outside"], ["src/**"]],
  ])("refuses widening or unproved %j under %j", (requested, role) => {
    expect(() => validateRunWriteScope(requested, role)).toThrow(/within/);
  });
  it.each(["", "/abs", "../foo", "a/../c", "./x", "a/", "a//b", "C:/x", "a\\b", "a:b", "{a,b}", "a[1]", " a", ". ", "a\n", "aux.txt", "a***b"])("refuses nonportable scope %j", (p) => {
    expect(() => validateRunWriteScope([p], undefined)).toThrow();
  });
  it("refuses an ambiguous empty, overly long, or too large request", () => {
    for (const opts of [[], new Array(65).fill("a"), ["x".repeat(1025)]]) {
      expect(() => validateRunWriteScope(opts, undefined)).toThrow();
    }
  });
});

describe("run write scope: actual governed paths", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "gnomon-scope-"));
    for (const dir of ["src", "src/a", "src/b", ".gnomon"]) mkdirSync(join(root, dir));
    writeFileSync(join(root, "src/b/other.txt"), "unchanged");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const c = (extras: Partial<ToolContext> = {}): ToolContext => ({
    root, sandbox: "confined", gate: "never", approve: vi.fn(async () => true),
    timeoutMs: 2000, maxOutputBytes: 800, writeAllow: ["src/**"], writeAllowRun: ["src/a/**"], ...extras,
  });
  const offered = new Set(["read", "write", "edit", "bash"]);
  it("allows the scoped write but rejects its sibling, including during edit", async () => {
    const ctx = c();
    const good = await executeTool("write", {path:"src/a/ok", content:"old"}, ctx, offered);
    expect(good.code).toBe(0);
    const edit = await executeTool("edit", {path:"src/a/ok", old_text:"old", new_text:"new"}, ctx, offered);
    expect(edit.code).toBe(0);
    expect(readFileSync(join(root, "src/a/ok"), "utf8")).toBe("new");
    const bad = await executeTool("edit", {path:"src/b/other.txt", old_text:"unchanged", new_text:"bad"}, ctx, offered);
    expect(bad.code).toBe(2);
    expect(bad.summary).toContain("task write scope");
    expect(readFileSync(join(root, "src/b/other.txt"), "utf8")).toBe("unchanged");
  });
  it.each(["write", "edit"] as const)("does not mutate a file if scoped %s approval arrives after cancellation", async (tool) => {
    const path = "src/a/ok";
    writeFileSync(join(root, path), "old");
    const abort = new AbortController();
    let entered!: () => void;
    let grant!: (yes: boolean) => void;
    const asked = new Promise<void>((ok) => { entered = ok; });
    const answer = new Promise<boolean>((ok) => { grant = ok; });
    const ctx = c({ signal: abort.signal, gate: "always", approve: async () => { entered(); return answer; } });
    const args = tool === "write" ? { path, content: "updated" } : { path, old_text: "old", new_text: "updated" };
    const pending = executeTool(tool, args, ctx, offered);
    await asked;
    abort.abort("SIGTERM");
    grant(true);
    const out = await pending;
    expect(out.code).not.toBe(0);
    expect(out.content).toContain("cancelled");
    expect(readFileSync(join(root, path), "utf8")).toBe("old");
  });
  it.each(["observe", "advise"] as const)("denies even when the role write family is %s and approval would say yes", async (level) => {
    const ctx = c({gate:"always", governance:{levels:{write:level, bash:level, secrets:"prevent", ci:"prevent", network:"prevent",rules:"prevent"}, layers:["repo"]}});
    const args = {path:"src/b/other.txt", content:"new"};
    const p = await toolCallPolicy("write", args, ctx, offered);
    expect(p).toMatchObject({decision:"deny", verdict:"deny", family:null, level:null, rule:"write_allow", pattern:"run:write_allow"});
    expect((await executeTool("write", args, ctx, offered)).code).toBe(2);
    expect(ctx.approve).not.toHaveBeenCalled();
  });
  it("enforces the actual child role as well as an inherited run ceiling", () => {
    expect(runWriteAllowed(c({writeAllowRun:["src/**"], writeAllow:["src/b/**"]}), join(root,"src/a/leaf")).ok).toBe(false);
  });
  it("does not bypass the run ceiling for surface consent or extra roots", () => {
    expect(writePrecheck("write", {path:".gnomon/notes",content:"x"}, c({allow:"all"}))).toHaveProperty("refusal.rule", "write_allow");
    expect(runWriteAllowed(c({writeAllow:["**"],writeAllowRun:["**"],sandbox:"off"}), join(root,"../x")).ok).toBe(false);
  });
  it.skipIf(process.platform === "win32")("refuses ambiguous named links and hardlinks in either direction", () => {
    symlinkSync("../b",join(root,"src/a/alias"));
    symlinkSync("../a",join(root,"src/b/alias"));
    linkSync(join(root,"src/b/other.txt"),join(root,"src/a/linked"));
    for (const path of ["src/a/alias/other.txt","src/b/alias/new","src/a/linked"]) {
      expect(runWriteAllowed(c(),join(root,path)).ok).toBe(false);
    }
  });
  it("runs one permitted literal shell write and denies the same write to a sibling", async () => {
    const ctx = c();
    expect((await executeTool("bash",{command:"echo yes > src/a/ok"},ctx,offered)).code).toBe(0);
    expect(readFileSync(join(root,"src/a/ok"),"utf8").trim()).toBe("yes");
    expect((await executeTool("bash",{command:"echo again >> src/a/ok"},ctx,offered)).code).toBe(0);
    expect(readFileSync(join(root,"src/a/ok"),"utf8").trim()).toBe("yes\nagain");
    expect((await executeTool("bash",{command:"grep -qx again src/a/ok"},ctx,offered)).code).toBe(0);
    expect((await executeTool("bash",{command:"echo no > src/b/other.txt"},ctx,offered)).code).toBe(2);
    expect((await executeTool("bash",{command:"echo no >> src/b/other.txt"},ctx,offered)).code).toBe(2);
    expect(readFileSync(join(root,"src/b/other.txt"),"utf8")).toBe("unchanged");
  });
  it("allows only simple literal read commands and rejects unknown effects/interactive jobs before dispatch", () => {
    for (const command of ["pwd", "true", "cat src/b/other.txt", "grep -qx unchanged src/b/other.txt",
      "ls -la src", "wc -l src/b/other.txt", "head -n 1 src/b/other.txt", "tail -1 src/b/other.txt"]) {
      expect(bashPrecheck({command}, c()), command).toBeNull();
    }
    for (const command of ["make", "git status", "rg unchanged src", "find src", "sort src/b/other.txt",
      "cat src/b/other.txt | wc -l", "pwd; true", "grep --color=auto unchanged src/b/other.txt", "cat src/*",
      "echo x > $OUTPUT"]) {
      expect(bashPrecheck({command},c()), command).toMatchObject({rule:"write_allow", pattern:"run:write_allow"});
    }
    expect(bashPrecheck({command:"pwd",interactive:true},c())).toMatchObject({rule:"write_allow", pattern:"run:write_allow"});
    expect(bashPrecheck({command:"make"}, c({writeAllowRun:undefined}))).toBeNull();
  });
  it.skipIf(process.platform === "win32")("uses the root-aware native writer even if the ordinary sandbox is off", async () => {
    const path = "src/a/ok";
    const absolute = join(root, path);
    writeFileSync(absolute, "old");
    chmodSync(absolute, 0o640);
    const ctx = c({sandbox:"off"});
    expect((await executeTool("write", {path,content:"updated"},ctx,offered)).code).toBe(0);
    expect(statSync(absolute).mode & 0o777).toBe(0o640);
    chmodSync(absolute, 0o4640);
    const rejected = await executeTool("write", {path,content:"not written"},ctx,offered);
    expect(rejected).toMatchObject({code:2, write_allow_run_denied:true});
    expect(bashPrecheck({command:"echo unchanged >> src/a/ok"},ctx)).toMatchObject({rule:"write_allow", pattern:"run:write_allow"});
    expect(readFileSync(absolute, "utf8")).toBe("updated");
  });
  it.each(["skill","job","mcp__test__save","unknown_tool"])("declines %s rather than guessing what it may write", async (name) => {
    expect(await executeTool(name,{},c(),new Set([name]))).toMatchObject({code:2, summary:expect.stringContaining("task write scope")});
  });
});
