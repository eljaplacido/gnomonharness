/** Two-phase scoped Docker launch. Creation alone cannot run model code.
 * Only an unambiguously identified, inspected creation may be started.
 * Use the same pinned client/daemon/environment for every operation. */
import { spawn, spawnSync } from "node:child_process";
import type { ScopedDockerPlan } from "./scoped_docker.js";
import type { ScopedDockerOutcome } from "./tools.js";

const ID = /^[a-f0-9]{64}$/;
const INSPECT_FORMAT = '{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},"state":{{json .State}},"user":{{json .Config.User}},"mounts":{{json .Mounts}},"readonly":{{json .HostConfig.ReadonlyRootfs}},"network":{{json .HostConfig.NetworkMode}},"ipc":{{json .HostConfig.IpcMode}},"privileged":{{json .HostConfig.Privileged}},"capdrop":{{json .HostConfig.CapDrop}},"security":{{json .HostConfig.SecurityOpt}}}';
const META_LIMIT = 64 * 1024;
type ClientResult = { kind: "exit" | "abort" | "timeout" | "spawn-error"; code: number | null; stdout: string; stderr: string };
type Container = {
  id: string; name: string; image: string; state: { Status?: unknown; ExitCode?: unknown; Error?: unknown };
  user?: unknown; mounts?: unknown; readonly?: unknown; network?: unknown; ipc?: unknown;
  privileged?: unknown; capdrop?: unknown; security?: unknown;
};
function matchesContainment(v: Container, plan: ScopedDockerPlan): boolean {
  const value = (flag: string) => plan.args[plan.args.indexOf(flag) + 1];
  if (v.readonly !== true || v.network !== "none" || v.ipc !== "none" || v.privileged !== false ||
      v.user !== value("--user") || !Array.isArray(v.capdrop) || !v.capdrop.includes("ALL") ||
      !Array.isArray(v.security) || !v.security.some((x) => x === "no-new-privileges" || x === "no-new-privileges=true" || x === "no-new-privileges:true") ||
      !Array.isArray(v.mounts)) return false;
  const binds = v.mounts.filter((m) => m && m.Type === "bind");
  const root = value("--workdir");
  return binds.length === 1 && binds[0].Source === root && binds[0].Destination === root && binds[0].RW === false &&
    v.mounts.every((m) => m && (m.Type === "bind" || m.Type === "tmpfs"));
}
type Completion =
  | { kind: "exit"; exit: number }
  | { kind: "refused" | "abort" | "timeout"; reason: string; cleanupUncertain: boolean };
export type ScopedDockerResult = Completion & { audit: ScopedDockerOutcome };
interface LifecycleOptions {
  name: string;
  /** Absolute stop time shared by create and start. Cleanup is separately bounded. */
  deadline: number;
  signal?: AbortSignal;
  cleanupMs?: number;
  stdout: (data: Buffer) => void;
  stderr: (data: Buffer) => void;
  known: (id: string, gone: () => boolean) => void;
  gone: (id: string) => void;
}

/** Bounded, direct executable invocation. The planner, not a shell or the
 * calling program's environment, determines the Docker endpoint. */
function client(plan: ScopedDockerPlan, args: string[], ms: number, signal?: AbortSignal,
  streams?: Pick<LifecycleOptions, "stdout" | "stderr">): Promise<ClientResult> {
  const unavailable = (kind: ClientResult["kind"]): ClientResult => ({ kind, code: null, stdout: "", stderr: "" });
  if (signal?.aborted) return Promise.resolve(unavailable("abort"));
  if (ms <= 0) return Promise.resolve(unavailable("timeout"));
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(plan.file, args, { env: plan.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch { resolve(unavailable("spawn-error")); return; }
    let kind: ClientResult["kind"] = "exit";
    let stdout: Buffer[] = [], stderr: Buffer[] = [];
    let outBytes = 0, errBytes = 0;
    let settled = false;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (settleTimer) clearTimeout(settleTimer);
      signal?.removeEventListener("abort", cancel);
      const text = (chunks: Buffer[], bytes: number) => bytes > META_LIMIT ? "" : Buffer.concat(chunks).toString("utf8");
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({ kind, code, stdout: text(stdout, outBytes), stderr: text(stderr, errBytes) });
    };
    const stop = (why: "abort" | "timeout") => {
      if (settled || kind !== "exit") return;
      kind = why;
      try { child.kill("SIGKILL"); } catch { /* client already exited */ }
      settleTimer = setTimeout(() => finish(null), 2000);
    };
    const cancel = () => stop("abort");
    const timer = setTimeout(() => stop("timeout"), ms);
    child.once("error", () => { if (kind === "exit") kind = "spawn-error"; finish(null); });
    child.once("close", (code) => finish(code));
    child.stdout?.on("data", (chunk: Buffer) => {
      if (streams) streams.stdout(chunk);
      else if ((outBytes += chunk.length) <= META_LIMIT) stdout.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (streams) streams.stderr(chunk);
      else if ((errBytes += chunk.length) <= META_LIMIT) stderr.push(chunk);
    });
    signal?.addEventListener("abort", cancel, { once: true });
    // Covers an abort between our first check and listener installation.
    if (signal?.aborted) cancel();
  });
}

function control(plan: ScopedDockerPlan, args: string[], ms: number, signal?: AbortSignal) {
  return client(plan, [...plan.controlArgs, ...args], ms, signal);
}

const absent = (r: ClientResult) => r.kind === "exit" && r.code !== null && r.code !== 0 &&
  /no such (object|container)/i.test(r.stderr);
const inspectArgs = (id: string) => ["container", "inspect", "--format", INSPECT_FORMAT, id];
function container(reply: ClientResult, name: string, image: string): Container | undefined {
  if (reply.kind !== "exit" || reply.code !== 0) return undefined;
  try {
    const v = JSON.parse(reply.stdout) as Container;
    if (v && typeof v.id === "string" && ID.test(v.id) && v.name === "/" + name && v.image === image && v.state) return v;
  } catch { /* malformed, ambiguous or incomplete metadata */ }
  return undefined;
}

/** Lazy registry check. No name lookup can unregister an identified ID. */
export function scopedContainerGone(plan: ScopedDockerPlan, id: string): boolean {
  const r = spawnSync(plan.file, [...plan.controlArgs, ...inspectArgs(id)], {
    env: plan.env, encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: META_LIMIT,
  });
  return !r.error && r.status !== null && r.status !== 0 && /no such (object|container)/i.test(r.stderr ?? "");
}

export async function runScopedDockerLifecycle(plan: ScopedDockerPlan, opts: LifecycleOptions): Promise<ScopedDockerResult> {
  const remaining = () => opts.deadline - Date.now();
  const stopped = (): "abort" | "timeout" | undefined => opts.signal?.aborted ? "abort" : remaining() <= 0 ? "timeout" : undefined;
  const auditBase = { backend: "scoped_docker" as const, image_id: plan.imageId };
  const before = stopped();
  if (before) return { kind: before, reason: "Stopped before creating a container.", cleanupUncertain: false,
    audit: { ...auditBase, status: "refused", start_confirmed: false, cleanup_confirmed: true } };
  const creation = await client(plan, plan.args, remaining(), opts.signal);
  const stdoutId = creation.stdout.trim();
  const claimed = ID.test(stdoutId) ? stdoutId : undefined;
  // Verify identity (name, image and immutable ID), even for cleanup. If
  // create lost the response, a name lookup may recover the ID, but cannot
  // authorize starting it.
  const looked = await control(plan, inspectArgs(claimed ?? opts.name), Math.min(5000, opts.cleanupMs ?? 20_000));
  const identified = container(looked, opts.name, plan.imageId);
  if (!identified || (claimed && identified.id !== claimed)) {
    return {
      kind: stopped() ?? (creation.kind === "abort" || creation.kind === "timeout" ? creation.kind : "refused"),
      cleanupUncertain: true,
      reason: "Creation did not confirm an immutable container ID. Nothing was started; a late create may leave a stopped container named " + opts.name + ".",
      audit: { ...auditBase, status: "cleanup_unconfirmed", start_confirmed: false, cleanup_confirmed: false },
    };
  }
  const knownId = identified.id;
  opts.known(knownId, () => scopedContainerGone(plan, knownId));

  async function cleanup(): Promise<boolean> {
    const until = Date.now() + (opts.cleanupMs ?? 20_000);
    do {
      await control(plan, ["container", "rm", "-f", knownId], Math.max(1, until - Date.now()));
      const checked = await control(plan, inspectArgs(knownId), Math.min(5000, Math.max(1, until - Date.now())));
      if (absent(checked)) { opts.gone(knownId); return true; }
      if (Date.now() >= until) return false;
      await new Promise<void>((ok) => setTimeout(ok, Math.min(200, Math.max(1, until - Date.now()))));
    } while (Date.now() < until);
    return false;
  }

  let result: Completion;
  let startConfirmed: boolean | undefined = false;
  const contained = matchesContainment(identified, plan);
  const stop = stopped();
  if (creation.kind !== "exit" || creation.code !== 0 || !ID.test(stdoutId) || stop) {
    result = { kind: stop ?? (creation.kind === "abort" || creation.kind === "timeout" ? creation.kind : "refused"),
      reason: "Creation failed or was interrupted. The container was not started.", cleanupUncertain: false };
  } else {
    // Match the exact ID, name and pinned local image before issuing the only
    // action allowed to execute the container's program.
    const beforeStart = stopped();
    if (beforeStart || identified.state.Status !== "created" || !contained) {
      result = { kind: beforeStart ?? "refused", reason: "Created container could not be verified and was not started.", cleanupUncertain: false };
    } else {
      startConfirmed = undefined;
      const attached = await client(plan, [...plan.controlArgs, "container", "start", "--attach", knownId],
        remaining(), opts.signal, opts);
      const after = stopped();
      if (attached.kind !== "exit" || after) {
        result = { kind: after ?? (attached.kind === "abort" || attached.kind === "timeout" ? attached.kind : "refused"),
          reason: "The attached Docker command did not complete.", cleanupUncertain: false };
      } else {
        const observed = await control(plan, inspectArgs(knownId), remaining(), opts.signal);
        const ended = container(observed, opts.name, plan.imageId);
        const stoppedAfterInspect = stopped();
        if (!stoppedAfterInspect && ended?.id === knownId && ended.state.Status === "exited" &&
            ended.state.Error === "" && Number.isInteger(ended.state.ExitCode) &&
            ended.state.ExitCode === attached.code && attached.code !== null && attached.code >= 0 && attached.code <= 255) {
          startConfirmed = true;
          result = { kind: "exit", exit: attached.code };
        } else {
          result = { kind: stoppedAfterInspect ?? "refused",
            reason: "The attached client and inspected program exit did not establish a completed command.", cleanupUncertain: false };
        }
      }
    }
  }
  const gone = await cleanup();
  const audit: ScopedDockerOutcome = {
    ...auditBase,
    status: !gone ? "cleanup_unconfirmed" : startConfirmed === true ? "executed" :
      startConfirmed === false ? "refused" : "start_unconfirmed",
    ...(contained ? { source_read_only: true, network: "none" } : {}),
    ...(startConfirmed === undefined ? {} : { start_confirmed: startConfirmed }),
    cleanup_confirmed: gone,
  };
  if (!gone) return { kind: result.kind === "exit" ? "refused" : result.kind,
    reason: (result.kind === "exit" ? "Program exit was observed." : result.reason) +
      " Container removal could not be confirmed by immutable ID " + knownId + ".", cleanupUncertain: true, audit };
  return { ...result, audit };
}
