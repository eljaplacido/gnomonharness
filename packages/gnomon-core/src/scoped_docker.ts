/** Strict read-only Docker verification for a task with a run write scope.
 * The workspace is never a writable Docker mount. No host shell interprets
 * the resulting argv. This deliberately narrower backend has no remote
 * daemon, image pull, host IPC mount, or implicit home/config inheritance.
 * A trusted, local Docker engine and operator-approved image are prerequisites.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, opendirSync, readFileSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, posix, relative } from "node:path";
import { escapesBase } from "./rel_path.js";
import { RootWriteError } from "./root_fs.js";

export const SCOPED_DOCKER_ENTRY_LIMIT = 100_000;
const MAX_DEPTH = 128;
const SOCKET = "/var/run/docker.sock";
const SCRATCH = "/gnomon-scratch";
const inside = (parent: string, child: string) => !escapesBase(relative(parent, child));
const refuse = (why: string): never => { throw new RootWriteError("Scoped Docker verification refused: " + why); };

// Docker accepts these as Linux paths. Do not validate a pure Linux mount
// specification with the test runner's native Windows path semantics. The
// runtime separately refuses non-Linux hosts before scanning/connecting.
function mountPath(path: string): string {
  if (!posix.isAbsolute(path) || path !== posix.resolve(path) || !/^\/[A-Za-z0-9._+@ /-]+$/.test(path) || path.trim() !== path) {
    return refuse("unsupported or ambiguous mount path");
  }
  return path;
}

function localRoot(root: string): string {
  const clean = mountPath(root);
  if (realpathSync(clean) !== clean || !lstatSync(clean).isDirectory()) return refuse("project root must be a plain canonical directory");
  const reserved = ["/proc", "/sys", "/dev", "/run", "/var/run", "/etc", "/usr", "/lib", "/lib32", "/lib64", "/libx32",
    "/bin", "/sbin", "/boot", "/root", "/var/lib/docker", "/var/lib/containerd", SCRATCH];
  if (reserved.some((p) => inside(clean, p) || inside(p, clean)) || inside(clean, homedir())) return refuse("project root overlaps a runtime or home directory");
  return clean;
}

function unescapeMountField(field: string): string {
  return field.replace(/\\([0-7]{3})/g, (_whole, n: string) => String.fromCharCode(parseInt(n, 8)));
}

export interface ScopedWorkspace {
  root: string;
  masks: string[];
  entries: number;
}

/** Bounded, metadata-only inspection. Refuse rather than assume a partial
 * tree is safe. The mount table catches same-device bind mounts too.
 * External processes changing mounts or the tree after this scan are
 * outside this tool's containment guarantee. */
export function scanScopedWorkspace(
  projectRoot: string,
  recordDirs: readonly string[],
  secret: (path: string) => boolean,
  mountInfo = readFileSync("/proc/self/mountinfo", "utf8")
): ScopedWorkspace {
  const root = localRoot(projectRoot);
  const lines = mountInfo.split("\n").filter(Boolean);
  if (!lines.length) return refuse("mount table could not be verified");
  for (const line of lines) {
    const fields = line.split(" ");
    if (fields.length < 10 || !fields[4]?.startsWith("/")) return refuse("mount table is ambiguous");
    const mount = unescapeMountField(fields[4]);
    if (mount !== root && inside(root, mount)) return refuse("nested host mount inside project");
  }
  const masks: string[] = [];
  for (const p of [...new Set(recordDirs)].sort()) {
    if (inside(p, root)) return refuse("record directory contains project root");
    let st, physical: string;
    try { st = lstatSync(p); physical = realpathSync(p); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    if (!inside(root, p)) {
      // A configured record store outside the checkout could still resolve
      // INTO it. It is not safe to mount the project while overlooking it.
      if (inside(root, physical) || inside(physical, root)) return refuse("record directory aliases the project");
      continue;
    }
    if (!st.isDirectory() || st.isSymbolicLink() || physical !== p) return refuse("record directory is not a plain canonical directory");
    if (!masks.some((m) => inside(m, p))) masks.push(mountPath(p));
  }
  const device = lstatSync(root).dev;
  let entries = 0;
  const walk = (path: string, depth: number) => {
    if (depth > MAX_DEPTH) return refuse("workspace nesting exceeds scan bound");
    const dir = opendirSync(path);
    try {
      for (let child = dir.readSync(); child; child = dir.readSync()) {
        if (++entries > SCOPED_DOCKER_ENTRY_LIMIT) return refuse("workspace exceeds scan entry bound");
        const at = join(path, child.name);
        const st = lstatSync(at);
        if (st.dev !== device) return refuse("workspace crosses a mounted filesystem");
        if (!masks.some((p) => inside(p, at)) && secret(at)) return refuse("workspace contains a protected secret path; use a redacted verification checkout");
        if (st.isSymbolicLink()) {
          const physical = realpathSync(at);
          if (!inside(root, physical)) return refuse("workspace contains a link outside the project");
          const target = statSync(at);
          if (!target.isFile() && !target.isDirectory()) return refuse("workspace link target is not a file or directory");
        } else if (st.isDirectory()) walk(at, depth + 1);
        else if (!st.isFile() || st.nlink !== 1) return refuse("workspace contains a special or multiply-linked file");
      }
    } finally { dir.closeSync(); }
  };
  walk(root, 0);
  return { root, masks, entries };
}

export interface ScopedDockerPlan {
  file: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  controlArgs: string[];
  /** Local inspected immutable image selected before Docker create. */
  imageId: string;
}

interface LocalClient {
  file: string;
  env: NodeJS.ProcessEnv;
  controlArgs: string[];
  image: string;
  uid: number;
  gid: number;
}

const overrides = ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_TLS_VERIFY", "DOCKER_TLS", "DOCKER_CERT_PATH", "DOCKER_API_VERSION", "DOCKER_CUSTOM_HEADERS"];
export function validateScopedDockerHost(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, uid?: number, gid?: number): void {
  if (platform !== "linux" || !uid || uid < 0 || !gid || gid < 0) return refuse("requires a non-root Linux user with a local Docker Engine");
  if (overrides.some((p) => env[p] !== undefined)) return refuse("Docker connection/config overrides are not supported");
}

function trustedDocker(): string {
  for (const p of ["/usr/bin/docker", "/usr/local/bin/docker"]) {
    try {
      const file = realpathSync(p);
      const st = statSync(file);
      if (!st.isFile() || st.uid !== 0 || (st.mode & 0o022) !== 0 || (st.mode & 0o111) === 0) continue;
      let at = dirname(file);
      while (true) {
        const d = statSync(at);
        if (!d.isDirectory() || d.uid !== 0 || (d.mode & 0o022) !== 0) break;
        if (at === "/") return file;
        at = dirname(at);
      }
    } catch { /* try next known installation */ }
  }
  return refuse("trusted local Docker CLI is unavailable");
}

let privateConfig: string | undefined;
function configDir(root: string): string {
  if (!privateConfig) {
    const base = realpathSync(tmpdir());
    if (inside(root, base)) return refuse("temporary Docker config would be inside project");
    privateConfig = mkdtempSync(join(base, "gnomon-scoped-docker-"));
    const dir = privateConfig;
    process.once("exit", () => { try { rmdirSync(dir); } catch { /* leave unknown files alone */ } });
  }
  if (inside(root, privateConfig)) return refuse("temporary Docker config overlaps project");
  return privateConfig;
}

function query(file: string, args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(file, args, { env, encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  if (result.error || result.status !== 0 || typeof result.stdout !== "string") return refuse("local Docker capability or image inspection failed");
  return result.stdout.trim();
}

export function inspectedScopedImage(text: string): string {
  let obj: { id?: unknown; volumes?: unknown };
  try { obj = JSON.parse(text); } catch { return refuse("image inspection did not produce expected metadata"); }
  if (!obj || typeof obj.id !== "string" || !/^sha256:[a-f0-9]{64}$/.test(obj.id)) return refuse("image identity could not be pinned");
  if (obj.volumes !== null && !(obj.volumes && typeof obj.volumes === "object" && !Array.isArray(obj.volumes) && Object.keys(obj.volumes).length === 0)) {
    return refuse("images declaring volumes are not supported for scoped verification");
  }
  return obj.id;
}

function localClient(root: string, image: string): LocalClient {
  const uid = process.getuid?.(), gid = process.getgid?.();
  validateScopedDockerHost(process.env, process.platform, uid, gid);
  const socket = lstatSync(SOCKET);
  const physical = realpathSync(SOCKET);
  if (!socket.isSocket() || socket.uid !== 0 || (physical !== "/run/docker.sock" && physical !== SOCKET)) return refuse("Docker must use the root-owned local Unix socket");
  const file = trustedDocker();
  // The context probe only needs the user's conventional Docker config
  // location. Do not copy auth, proxy, plugin or credential env into any
  // Docker subprocess, even one whose command reads only local state.
  if (query(file, ["context", "show"], { PATH: "/usr/bin:/bin", HOME: homedir() }) !== "default") return refuse("non-default Docker contexts are not supported");
  const config = configDir(root);
  const env = { PATH: "/usr/bin:/bin", HOME: config, DOCKER_CONFIG: config };
  const controlArgs = ["--host", "unix://" + SOCKET, "--config", config];
  if (query(file, [...controlArgs, "info", "--format", "{{.OSType}}"], env) !== "linux") return refuse("Docker Engine is not Linux");
  const pinned = inspectedScopedImage(query(file, [...controlArgs, "image", "inspect", "--format", '{"id":{{json .Id}},"volumes":{{json .Config.Volumes}}}', image], env));
  return { file, env, controlArgs, image: pinned, uid: uid!, gid: gid! };
}

/** Pure Linux-path containment for the argv's /tmp mount overlap decision. */
function insideMount(parent: string, child: string): boolean {
  const rel = posix.relative(parent, child);
  return rel !== ".." && !rel.startsWith("../") && !posix.isAbsolute(rel);
}

/** Pure argv assembly, exercised with fixture metadata; no shell quoting. */
export function scopedDockerArgv(command: string, workspace: ScopedWorkspace, client: LocalClient, name: string, label: string, marker: string): ScopedDockerPlan {
  const { root, masks } = workspace;
  const scratch = SCRATCH + ":rw,exec,nosuid,nodev,size=1g,mode=1777";
  const args = [
    ...client.controlArgs,
    "create", "--name", name,
    "--pull", "never", "--entrypoint", "/bin/sh", "--no-healthcheck",
    "--read-only", "--network", "none", "--ipc", "none",
    "--user", `${client.uid}:${client.gid}`,
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
    "--pids-limit", "256",
    "--mount", "type=bind,source=" + mountPath(root) + ",target=" + root + ",readonly,bind-recursive=readonly,bind-propagation=rprivate",
    "--tmpfs", scratch,
    ...(!insideMount("/tmp", root) && !insideMount(root, "/tmp") ? ["--tmpfs", "/tmp:rw,exec,nosuid,nodev,size=1g,mode=1777"] : []),
    ...masks.flatMap((p) => ["--tmpfs", mountPath(p) + ":ro,noexec,nosuid,nodev,size=4096,mode=000"]),
    "--env", "HOME=" + SCRATCH, "--env", "TMPDIR=" + SCRATCH, "--env", "TMP=" + SCRATCH, "--env", "TEMP=" + SCRATCH,
    "--env", "XDG_CACHE_HOME=" + SCRATCH + "/.cache", "--env", "npm_config_cache=" + SCRATCH + "/.npm",
    "--env", "PYTHONDONTWRITEBYTECODE=1", "--env", marker,
    "--workdir", root, "--label", label + "=" + root,
    client.image, "-c", command,
  ];
  return { file: client.file, args, env: client.env, controlArgs: client.controlArgs, imageId: client.image };
}

export function buildScopedDockerPlan(command: string, root: string, image: string, name: string, label: string, marker: string, records: readonly string[], secret: (path: string) => boolean): ScopedDockerPlan {
  try {
    validateScopedDockerHost(process.env, process.platform, process.getuid?.(), process.getgid?.());
    const workspace = scanScopedWorkspace(root, records, secret);
    const client = localClient(workspace.root, image);
    return scopedDockerArgv(command, workspace, client, name, label, marker);
  } catch (error) {
    if (error instanceof RootWriteError) throw error;
    return refuse("local workspace or Docker prerequisites could not be verified");
  }
}
