import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inspectedScopedImage, scanScopedWorkspace, scopedDockerArgv, validateScopedDockerHost, SCOPED_DOCKER_ENTRY_LIMIT } from "./scoped_docker.js";
import { scopedDockerPlan, type ToolContext } from "./tools.js";

const noSecret = () => false;
const mounts = "1 0 0:1 / / rw - tmpfs tmpfs rw\n";

describe("scope Docker: strict local host and image admission", () => {
  it("only accepts explicit local Linux nonroot process prerequisites", () => {
    expect(() => validateScopedDockerHost({}, "linux", 1000, 1000)).not.toThrow();
    for (const [platform, uid, gid] of [["darwin", 1000, 1000], ["win32", 1000, 1000], ["linux", 0, 1000], ["linux", 1000, 0]] as const) {
      expect(() => validateScopedDockerHost({}, platform, uid, gid)).toThrow(/non-root Linux/);
    }
    for (const k of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_TLS_VERIFY", "DOCKER_API_VERSION"]) {
      expect(() => validateScopedDockerHost({[k]:"override"}, "linux", 1000, 1000)).toThrow(/overrides/);
    }
  });
  it("pins immutable image identity and refuses volumes or ambiguous image metadata", () => {
    const id = "sha256:" + "a".repeat(64);
    expect(inspectedScopedImage(JSON.stringify({id, volumes:null}))).toBe(id);
    expect(inspectedScopedImage(JSON.stringify({id, volumes:{}}))).toBe(id);
    expect(() => inspectedScopedImage(JSON.stringify({id, volumes:{"/data":{}}}))).toThrow(/volumes/);
    for (const data of ["null", "[]", "{}", JSON.stringify({id:"tag", volumes:null}), JSON.stringify({ id })]) {
      expect(() => inspectedScopedImage(data)).toThrow();
    }
  });
});

describe.skipIf(process.platform !== "linux")("scope Docker: canonical workspace scan", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(realpathSync(tmpdir()), "gnomon-docker-test-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.txt"), "hello");
  });
  afterEach(() => rmSync(root, {force:true, recursive:true}));
  it("scans actual entries, allows ordinary internal symlinks, and masks record directories", () => {
    mkdirSync(join(root, "audit"));
    writeFileSync(join(root, "audit", "chain.jsonl"), "{}");
    symlinkSync("a.txt", join(root, "src", "alias"));
    const result = scanScopedWorkspace(root, [join(root, "audit"), join(root, "audit", "not-there")], noSecret, mounts);
    expect(result).toEqual({root, masks:[join(root, "audit")], entries:5});
  });
  it("fails closed for protected secret paths, outside aliases, and multiply-linked records", () => {
    expect(() => scanScopedWorkspace(root, [], (p) => p.endsWith("a.txt"), mounts)).toThrow(/protected secret/);
    linkSync(join(root, "src", "a.txt"), join(root, "src", "second.txt"));
    expect(() => scanScopedWorkspace(root, [], noSecret, mounts)).toThrow(/multiply-linked/);
    rmSync(join(root, "src", "second.txt"));
    symlinkSync("/tmp", join(root, "src", "alias"));
    expect(() => scanScopedWorkspace(root, [], noSecret, mounts)).toThrow(/outside/);
  });
  it("rejects a configured external record alias into the visible project", () => {
    mkdirSync(join(root, "records"));
    const outside = mkdtempSync(join(realpathSync(tmpdir()), "gnomon-record-alias-"));
    try {
      const alias = join(outside, "link");
      symlinkSync(join(root,"records"), alias);
      expect(() => scanScopedWorkspace(root, [alias], noSecret, mounts)).toThrow(/record directory aliases/);
    } finally { rmSync(outside, {recursive:true, force:true}); }
  });
  it("rejects nested mount points including same-device mount info, escaped names, and ambiguous tables", () => {
    mkdirSync(join(root,"with space"));
    const mount = join(root,"with space").replace(/ /g, "\\040");
    expect(() => scanScopedWorkspace(root, [], noSecret, mounts + "2 1 0:1 / " + mount + " rw - tmpfs tmpfs rw\n")).toThrow(/nested host mount/);
    expect(() => scanScopedWorkspace(root, [], noSecret, "")).toThrow(/mount table/);
    expect(() => scanScopedWorkspace(root, [root], noSecret, mounts)).toThrow(/record directory/);
  });
  it("rejects ordinary UNIX sockets", async ({skip}) => {
    const socket = join(root, "socket");
    if (socket.length > 100) return skip("AF_UNIX path length");
    const server = createServer();
    try {
      await new Promise<void>((ok, fail) => { server.once("error", fail); server.listen(socket, ok); });
    } catch (e) {
      if (["EPERM", "EACCES", "EAFNOSUPPORT"].includes((e as NodeJS.ErrnoException).code ?? "")) return skip("Local UNIX socket creation unsupported");
      throw e;
    }
    try {
      expect(() => scanScopedWorkspace(root, [], noSecret, mounts)).toThrow(/special/);
    } finally { await new Promise<void>((ok, fail) => server.close((e) => e ? fail(e) : ok())); }
  });
  it("rejects FIFO special files", ({skip}) => {
    try { execFileSync("mkfifo", [join(root,"pipe")], {encoding:"utf8", stdio:"pipe"}); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT" || /not permitted|permission denied/i.test(String((e as {stderr?:unknown}).stderr))) return skip("Local FIFO creation unsupported");
      throw e;
    }
    expect(() => scanScopedWorkspace(root, [], noSecret, mounts)).toThrow(/special/);
  });
  it("measures a bounded benign metadata scan (1002 entries)", () => {
    for (let i=0; i<1000; i++) writeFileSync(join(root, "src", `f${i}`), "x");
    const started = performance.now();
    const result = scanScopedWorkspace(root, [], noSecret, mounts);
    const ms = performance.now() - started;
    expect(result.entries).toBe(1002);
    expect(SCOPED_DOCKER_ENTRY_LIMIT).toBe(100_000);
    console.info(`scoped Docker scan: ${result.entries} entries in ${ms.toFixed(2)} ms (metadata-only synthetic fixture)`);
  });
});

it("refuses unsupported scoped Docker read and loopback policies before discovery", () => {
  const c: ToolContext = {
    root: "/unused/project", sandbox:"confined", gate:"never", approve:async()=>true, timeoutMs:1000, maxOutputBytes:1000,
    writeAllowRun:["src/**"], exec:{mode:"docker",image:"node:22",network:false},
  };
  for (const exec of [
    {...c.exec!, loopback:"deny"}, {...c.exec!, loopback:"typo"},
    {...c.exec!, reads:"scoped"}, {...c.exec!, reads:"typo"},
  ]) expect(() => scopedDockerPlan("npm test", {...c, exec}, "test")).toThrow(/loopback|reads/);
});

it("constructs one read-only workspace mount, private scratch and direct argv", () => {
  const root = "/workspace/project";
  const config = "/private/config";
  const id = "sha256:" + "a".repeat(64);
  const controlArgs = ["--host", "unix:///var/run/docker.sock", "--config", config];
  const client = { file:"/usr/bin/docker", env:{HOME:config, DOCKER_CONFIG:config}, controlArgs, image:id, uid:1000, gid:1000 };
  const command = "printf '%s' 'literal command'; npm test";
  const p = scopedDockerArgv(command, {root, masks:[root + "/.gnomon-audit"], entries:0}, client, "test-1", "gnomon.root", "GNOMON_AGENT_SESSION=run");
  expect(p.file).toBe(client.file);
  expect(p.controlArgs).toEqual(controlArgs);
  expect(p.env).toEqual(client.env);
  expect(p.args.slice(0,controlArgs.length)).toEqual(controlArgs);
  expect(p.args[controlArgs.length]).toBe("create");
  expect(p.args).not.toContain("--rm");
  expect(p.imageId).toBe(id);
  expect(p.args.slice(-3)).toEqual([id,"-c",command]);
  const option = (k: string) => p.args[p.args.indexOf(k)+1];
  expect(option("--mount")).toBe("type=bind,source=/workspace/project,target=/workspace/project,readonly,bind-recursive=readonly,bind-propagation=rprivate");
  expect(p.args.filter((a) => a === "--mount")).toHaveLength(1);
  expect(option("--entrypoint")).toBe("/bin/sh");
  expect(option("--pull")).toBe("never");
  expect(option("--network")).toBe("none");
  expect(option("--ipc")).toBe("none");
  expect(option("--user")).toBe("1000:1000");
  expect(p.args).toContain("--read-only");
  expect(p.args).toContain("--no-healthcheck");
  expect(p.args).toContain("/workspace/project/.gnomon-audit:ro,noexec,nosuid,nodev,size=4096,mode=000");
  expect(p.args).toContain("npm_config_cache=/gnomon-scratch/.npm");
  expect(p.args).not.toContain("-v");
  expect(p.args).not.toContain("--privileged");

  const withRoot = (fixtureRoot: string) => scopedDockerArgv(command,
    { root: fixtureRoot, masks: [], entries: 0 }, client, "test-1", "gnomon.root", "GNOMON_AGENT_SESSION=run");
  const privateTmp = "/tmp:rw,exec,nosuid,nodev,size=1g,mode=1777";
  expect(p.args).toContain(privateTmp);
  // Pure Linux argv logic must also work on Windows test runners, including
  // component boundaries: a project under /tmp cannot mask its own mount,
  // but a sibling prefix like /tmp-project is not under /tmp.
  expect(withRoot("/tmp/project").args).not.toContain(privateTmp);
  expect(withRoot("/tmp-project").args).toContain(privateTmp);
  for (const invalid of ["C:/workspace/project", "relative/path", "/workspace/../project", "/workspace//project"]) {
    expect(() => withRoot(invalid)).toThrow(/mount path/);
  }
});
