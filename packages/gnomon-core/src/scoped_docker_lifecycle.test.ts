import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScopedDockerLifecycle } from "./scoped_docker_lifecycle.js";
import type { ScopedDockerPlan } from "./scoped_docker.js";

const ID = "a".repeat(64), IMAGE = "sha256:" + "b".repeat(64), NAME = "gnomon-scope-test";
describe("scoped Docker immutable lifecycle with a controlled client stub", () => {
  let home: string, stub: string, journal: string, state: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "gnomon-scoped-lifecycle-"));
    stub = join(home, "docker.cjs"); journal = join(home, "calls"); state = join(home, "state");
    writeFileSync(stub, `
const fs = require("node:fs");
const [mode, state, journal, ...args] = process.argv.slice(2);
const id = "${ID}", image = "${IMAGE}", name = "${NAME}";
fs.appendFileSync(journal, JSON.stringify(args) + "\\n");
let current = fs.existsSync(state) ? fs.readFileSync(state, "utf8") : null;
if (args[0] === "create") {
  if (mode === "create-fails") process.exit(125);
  fs.writeFileSync(state, "created");
  if (mode === "create-slow") setTimeout(() => console.log(id), 10000);
  else console.log(id);
} else if (args[1] === "inspect") {
  if (!current) { console.error("Error: No such container"); process.exit(1); }
  const value = {
    id, image, name: mode === "wrong-name" ? "/different" : "/" + name,
    state: { Status: current, ExitCode: current === "exited" ? 17 : 0, Error: "" },
    user: "1000:1000", readonly: true, network: "none", ipc: "none", privileged: false,
    capdrop: ["ALL"], security: ["no-new-privileges"],
    mounts: [{ Type: "bind", Source: "/fixture", Destination: "/fixture", RW: mode === "writable-mount" }],
  };
  console.log(JSON.stringify(value));
} else if (args[1] === "start") {
  if (args[2] !== "--attach" || args[3] !== id) process.exit(125);
  if (mode === "start-fails") process.exit(125);
  fs.writeFileSync(state, "exited");
  console.log("fixture output");
  process.exitCode = 17;
} else if (args[1] === "rm") {
  if (args[2] !== "-f" || args[3] !== id) process.exit(125);
  if (mode === "cleanup-fails") process.exit(125);
  if (current) fs.unlinkSync(state);
}
`);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  function plan(mode: string): ScopedDockerPlan {
    const controlArgs = [stub, mode, state, journal];
    return { file: process.execPath, env: process.env, controlArgs,
      args: [...controlArgs, "create", "--user", "1000:1000", "--workdir", "/fixture"], imageId: IMAGE };
  }
  const calls = () => existsSync(journal) ? readFileSync(journal, "utf8").trim().split("\n").map((s) => JSON.parse(s) as string[]) : [];
  function hooks(deadline = Date.now() + 5000, signal?: AbortSignal, cleanupMs = 1500) {
    return { name: NAME, deadline, signal, cleanupMs, stdout: vi.fn(), stderr: vi.fn(), known: vi.fn(), gone: vi.fn() };
  }
  const noStart = () => expect(calls().some((a) => a[1] === "start")).toBe(false);

  it("only starts after create and inspect, by immutable ID; preserves a genuine nonzero program exit", async () => {
    const o = hooks();
    const result = await runScopedDockerLifecycle(plan("ok"), o);
    expect(result).toMatchObject({ kind: "exit", exit: 17,
      audit: { status: "executed", image_id: IMAGE, source_read_only: true, network: "none", start_confirmed: true, cleanup_confirmed: true } });
    expect(calls().map((a) => a[0] === "create" ? "create" : a[1])).toEqual(["create", "inspect", "start", "inspect", "rm", "inspect"]);
    expect(calls().find((a) => a[1] === "start")).toEqual(["container", "start", "--attach", ID]);
    expect(calls().find((a) => a[1] === "rm")).toEqual(["container", "rm", "-f", ID]);
    expect(o.known).toHaveBeenCalledWith(ID, expect.any(Function));
    expect(o.gone).toHaveBeenCalledWith(ID);
    expect(o.stdout.mock.calls[0]?.[0].toString()).toContain("fixture output");
  });
  it("does not start when create fails or the claimed name cannot be verified", async () => {
    const result = await runScopedDockerLifecycle(plan("create-fails"), hooks());
    expect(result).toMatchObject({ kind: "refused", audit: { start_confirmed: false } });
    noStart();
  });
  it("does not remove an ID whose returned name does not match", async () => {
    const result = await runScopedDockerLifecycle(plan("wrong-name"), hooks());
    expect(result).toMatchObject({ kind: "refused", cleanupUncertain: true });
    noStart();
    expect(calls().some((a) => a[1] === "rm")).toBe(false);
  });
  it("refuses a created container with a writable bind and cleans it without starting", async () => {
    const result = await runScopedDockerLifecycle(plan("writable-mount"), hooks());
    expect(result).toMatchObject({ kind: "refused", audit: { start_confirmed: false, cleanup_confirmed: true } });
    expect(result.audit).not.toHaveProperty("source_read_only");
    noStart();
    expect(existsSync(state)).toBe(false);
  });
  it("on create timeout, recovers a stopped container's ID and never starts it", async () => {
    const result = await runScopedDockerLifecycle(plan("create-slow"), hooks(Date.now() + 750));
    expect(result).toMatchObject({ kind: "timeout", audit: { start_confirmed: false, cleanup_confirmed: true } });
    noStart();
    expect(existsSync(state)).toBe(false);
  });
  it("on create cancellation never starts a command and cleans recovered identity", async () => {
    const abort = new AbortController();
    const running = runScopedDockerLifecycle(plan("create-slow"), hooks(Date.now() + 5000, abort.signal));
    const until = Date.now() + 2500;
    while (!existsSync(state) && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20));
    expect(existsSync(state)).toBe(true);
    abort.abort();
    const result = await running;
    expect(result).toMatchObject({ kind: "abort", audit: { start_confirmed: false, cleanup_confirmed: true } });
    noStart();
  });
  it("an already-aborted invocation does not even create", async () => {
    const abort = new AbortController(); abort.abort();
    const result = await runScopedDockerLifecycle(plan("ok"), hooks(Date.now() + 5000, abort.signal));
    expect(result).toMatchObject({ kind: "abort", audit: { start_confirmed: false, cleanup_confirmed: true } });
    expect(calls()).toEqual([]);
  });
  it("a client start failure is not misrepresented as a program exit", async () => {
    const result = await runScopedDockerLifecycle(plan("start-fails"), hooks());
    expect(result).toMatchObject({ kind: "refused", audit: { status: "start_unconfirmed", cleanup_confirmed: true } });
    expect(result.audit).not.toHaveProperty("start_confirmed");
    expect(existsSync(state)).toBe(false);
  });
  it("a failed cleanup cannot be reported as a successful completed program", async () => {
    const o = hooks(Date.now() + 5000, undefined, 750);
    const result = await runScopedDockerLifecycle(plan("cleanup-fails"), o);
    expect(result).toMatchObject({ kind: "refused", cleanupUncertain: true,
      audit: { status: "cleanup_unconfirmed", start_confirmed: true, cleanup_confirmed: false } });
    expect(o.gone).not.toHaveBeenCalled();
  });
});
