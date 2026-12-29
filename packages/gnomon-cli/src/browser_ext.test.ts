import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  bridgeDir,
  BROWSER_EXT_MCP_TOOLS,
  browserHostStatus,
  CHROME_MANIFEST_PUBLIC_KEY,
  cmdBrowser,
  computeChromeExtensionIdFromPublicKey,
  DEFAULT_CHROME_EXT_ID,
  DEFAULT_FIREFOX_EXT_ID,
  encodeNativeMessage,
  installBrowserHost,
  listBridgeSessions,
  MAX_NATIVE_FRAME_BYTES,
  NATIVE_HOST_NAME,
  NativeMessageDecoder,
  nativeHostPaths,
  runNativeHostSession,
  startBrowserMcpBroker,
  uninstallBrowserHost,
  unpackBrowserExtension,
} from "./browser_ext.js";
import { initSurface } from "./init.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const EXT_DIR = join(REPO_ROOT, "packages", "gnomon-browser-ext");

function rawHttp(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolveReq, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          ...headers,
          ...(payload !== undefined
            ? { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(payload)) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf-8").trim();
          resolveReq({ status: res.statusCode ?? 0, data: text ? (JSON.parse(text) as Record<string, unknown>) : {} });
        });
      }
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe("gnomon browser — extension ID, Native Messaging framing, and manifest installer", () => {
  it("pins DEFAULT_CHROME_EXT_ID to manifest.chrome.json public SPKI key", () => {
    const manifest = JSON.parse(readFileSync(join(EXT_DIR, "manifest.chrome.json"), "utf-8")) as {
      key: string;
      content_security_policy: { extension_pages: string };
      externally_connectable?: unknown;
      web_accessible_resources?: unknown;
      content_scripts?: unknown;
    };
    expect(manifest.key).toBe(CHROME_MANIFEST_PUBLIC_KEY);
    expect(computeChromeExtensionIdFromPublicKey(CHROME_MANIFEST_PUBLIC_KEY)).toBe(DEFAULT_CHROME_EXT_ID);
    expect(DEFAULT_CHROME_EXT_ID).toMatch(/^[a-p]{32}$/);
    expect(manifest.content_security_policy.extension_pages).toBe("script-src 'self'; object-src 'none';");
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();

    const ff = JSON.parse(readFileSync(join(EXT_DIR, "manifest.firefox.json"), "utf-8")) as {
      browser_specific_settings: { gecko: { id: string } };
      externally_connectable?: unknown;
      content_scripts?: unknown;
    };
    expect(ff.browser_specific_settings.gecko.id).toBe(DEFAULT_FIREFOX_EXT_ID);
    expect(ff.externally_connectable).toBeUndefined();
    expect(ff.content_scripts).toBeUndefined();
    expect(existsSync(join(EXT_DIR, "package.json"))).toBe(false);
  });

  it("frames and decodes Native Messaging messages across split chunks and rejects oversize frames", () => {
    const f1 = encodeNativeMessage({ type: "ping", n: 1 });
    const f2 = encodeNativeMessage({ type: "pong", text: "ok" });
    const combined = Buffer.concat([f1, f2]);

    const decoder = new NativeMessageDecoder();
    const out: unknown[] = [];
    out.push(...decoder.push(combined.subarray(0, 2)));
    out.push(...decoder.push(combined.subarray(2, 7)));
    out.push(...decoder.push(combined.subarray(7)));
    expect(out).toEqual([
      { type: "ping", n: 1 },
      { type: "pong", text: "ok" },
    ]);

    expect(() => encodeNativeMessage({ big: "x".repeat(MAX_NATIVE_FRAME_BYTES) })).toThrow(/out of bounds/);
    const bad = Buffer.alloc(4);
    bad.writeUInt32LE(MAX_NATIVE_FRAME_BYTES + 1, 0);
    expect(() => decoder.push(bad)).toThrow(/out of bounds/);
    const zero = Buffer.alloc(4);
    zero.writeUInt32LE(0, 0);
    expect(() => decoder.push(zero)).toThrow(/out of bounds/);
  });

  it("installs, inspects, and uninstalls manifests for linux, darwin, and win32 (mock registry)", () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-browser-inst-"));
    try {
      for (const plat of ["linux", "darwin", "win32"] as const) {
        const home = join(root, plat, "home");
        const data = join(root, plat, "data");
        const regCalls: string[][] = [];
        const regRunner = (args: string[]) => {
          regCalls.push(args);
        };

        const paths = nativeHostPaths(plat, home, data);
        expect(paths.chromeManifests.length).toBeGreaterThan(0);
        expect(paths.firefoxManifests.length).toBe(1);

        const installed = installBrowserHost({
          platform: plat,
          homeDir: home,
          dataDir: data,
          nodePath: "/usr/bin/node",
          cliScriptPath: "/opt/gnomon/index.js",
          regRunner,
        });
        expect(installed.hostName).toBe(NATIVE_HOST_NAME);
        expect(existsSync(installed.wrapperPath)).toBe(true);

        const chromeDoc = JSON.parse(readFileSync(paths.chromeManifests[0]!, "utf-8")) as {
          allowed_origins: string[];
          path: string;
        };
        expect(chromeDoc.allowed_origins).toEqual([`chrome-extension://${DEFAULT_CHROME_EXT_ID}/`]);
        expect(chromeDoc.path).toBe(installed.wrapperPath);

        const ffDoc = JSON.parse(readFileSync(paths.firefoxManifests[0]!, "utf-8")) as {
          allowed_extensions: string[];
        };
        expect(ffDoc.allowed_extensions).toEqual([DEFAULT_FIREFOX_EXT_ID]);

        if (plat === "win32") {
          expect(regCalls.length).toBe(5);
          expect(regCalls[0]![0]).toBe("add");
        } else {
          expect(regCalls.length).toBe(0);
        }

        const st = browserHostStatus({ platform: plat, homeDir: home, dataDir: data });
        expect(st.wrapperExists).toBe(true);
        expect(st.chromeManifests.every((m) => m.exists)).toBe(true);
        expect(st.firefoxManifests.every((m) => m.exists)).toBe(true);

        const removed = uninstallBrowserHost({ platform: plat, homeDir: home, dataDir: data, regRunner });
        expect(removed.removed.length).toBe(installed.written.length);
        if (plat === "win32") {
          expect(removed.registryKeys.length).toBe(5);
        }
        const after = browserHostStatus({ platform: plat, homeDir: home, dataDir: data });
        expect(after.wrapperExists).toBe(false);
      }

      // Unpack extension bundles for Chrome and Firefox
      const unpackDir = join(root, "unpacked");
      const unpacked = unpackBrowserExtension(unpackDir, EXT_DIR);
      expect(existsSync(join(unpacked.chromeDir, "manifest.json"))).toBe(true);
      expect(existsSync(join(unpacked.firefoxDir, "manifest.json"))).toBe(true);
      expect(existsSync(join(unpacked.chromeDir, "content.js"))).toBe(true);
      expect(existsSync(join(unpacked.firefoxDir, "background.js"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes syntax checks on every JS/MJS file in packages/gnomon-browser-ext", () => {
    for (const f of ["ext-api.js", "background.js", "content.js", "popup.js", "build.mjs"]) {
      execFileSync(process.execPath, ["--check", join(EXT_DIR, f)]);
    }
  });
});

describe("gnomon browser — loopback broker security and MCP <-> Native Messaging round-trip", () => {
  it("blocks browser Origin / Sec-Fetch-Site with 403, enforces Bearer token, cleans dead PIDs, and round-trips commands", async () => {
    const root = mkdtempSync(join(tmpdir(), "gnomon-browser-e2e-"));
    const proj = join(root, "proj");
    const data = join(root, "data");
    mkdirSync(proj, { recursive: true });
    await initSurface({ dir: proj, preset: "browser", noVerify: false });

    // Plant a dead-PID session file to verify cleanup
    const bdir = bridgeDir(data);
    mkdirSync(bdir, { recursive: true });
    const staleFile = join(bdir, "dead.json");
    writeFileSync(
      staleFile,
      JSON.stringify({
        sessionId: "dead",
        pid: 9999999,
        port: 1,
        token: "stale",
        projectRoot: "/nope",
        surfaceHash: "0000",
        startedAt: "2020-01-01T00:00:00.000Z",
      })
    );

    const broker = await startBrowserMcpBroker({ projectRoot: proj, dataDir: data, commandTimeoutMs: 5000 });
    try {
      const live = listBridgeSessions(data);
      expect(existsSync(staleFile)).toBe(false);
      expect(live.map((s) => s.sessionId)).toEqual([broker.sessionId]);

      // Security gates: Origin -> 403, Sec-Fetch-Site -> 403, wrong token -> 401
      const originRes = await rawHttp(broker.port, "GET", "/status", {
        Origin: "https://evil.example",
        Authorization: `Bearer ${broker.token}`,
      });
      expect(originRes.status).toBe(403);

      const sfsRes = await rawHttp(broker.port, "GET", "/status", {
        "Sec-Fetch-Site": "cross-site",
        Authorization: `Bearer ${broker.token}`,
      });
      expect(sfsRes.status).toBe(403);

      const badTok = await rawHttp(broker.port, "GET", "/status", { Authorization: "Bearer wrong" });
      expect(badTok.status).toBe(401);

      const okStatus = await rawHttp(broker.port, "GET", "/status", { Authorization: `Bearer ${broker.token}` });
      expect(okStatus.status).toBe(200);
      expect(okStatus.data.attached).toBe(false);

      // MCP handshake & tools/list
      const initResp = await broker.handleMcpJsonRpc({ id: 1, method: "initialize" });
      expect(initResp?.result).toMatchObject({ serverInfo: { name: "gnomon-browser" } });
      expect(await broker.handleMcpJsonRpc({ method: "notifications/initialized" })).toBeNull();
      const listResp = await broker.handleMcpJsonRpc({ id: 2, method: "tools/list" });
      expect((listResp?.result as { tools: unknown[] }).tools.length).toBe(BROWSER_EXT_MCP_TOOLS.length);

      // Unattached tools/call returns actionable error
      const unattached = await broker.handleMcpJsonRpc({
        id: 3,
        method: "tools/call",
        params: { name: "browser_snapshot", arguments: {} },
      });
      expect((unattached?.result as { isError?: boolean }).isError).toBe(true);
      expect((unattached?.result as { content: Array<{ text: string }> }).content[0]!.text).toContain(
        "Share Tab Group"
      );

      // Wire Native Messaging host session via PassThrough streams
      const input = new PassThrough();
      const output = new PassThrough();
      const decoder = new NativeMessageDecoder();
      const received: Array<Record<string, unknown>> = [];
      const waiters: Array<() => void> = [];
      output.on("data", (chunk: Buffer) => {
        for (const m of decoder.push(chunk)) {
          received.push(m as Record<string, unknown>);
        }
        for (const w of waiters.splice(0)) w();
      });
      const waitFor = (pred: (m: Record<string, unknown>) => boolean) =>
        new Promise<Record<string, unknown>>((resolveMsg) => {
          const check = () => {
            const found = received.find(pred);
            if (found) {
              resolveMsg(found);
              return;
            }
            waiters.push(check);
          };
          check();
        });

      const hostDone = runNativeHostSession(input, output, { dataDir: data, pollWaitMs: 300 });

      input.write(encodeNativeMessage({ type: "ping" }));
      await waitFor((m) => m.type === "pong");

      input.write(encodeNativeMessage({ type: "list_sessions" }));
      const sessionsMsg = await waitFor((m) => m.type === "sessions");
      const list = sessionsMsg.sessions as Array<Record<string, unknown>>;
      expect(list).toHaveLength(1);
      expect(list[0]!.sessionId).toBe(broker.sessionId);
      // Secret broker token & port must never be exposed to the browser extension
      expect("token" in list[0]!).toBe(false);
      expect("port" in list[0]!).toBe(false);

      input.write(
        encodeNativeMessage({
          type: "attach",
          sessionId: broker.sessionId,
          browser: "chrome",
          sharedGroupId: 42,
          tabs: [{ id: 1 }],
        })
      );
      await waitFor((m) => m.type === "attached");

      // Snapshot round-trip
      const snapPromise = broker.handleMcpJsonRpc({
        id: 4,
        method: "tools/call",
        params: { name: "browser_snapshot", arguments: {} },
      });
      const cmdSnap = await waitFor((m) => m.type === "command" && m.tool === "browser_snapshot");
      input.write(
        encodeNativeMessage({
          type: "tool_result",
          sessionId: broker.sessionId,
          callId: cmdSnap.callId,
          content: "@e1 button Save",
          isError: false,
        })
      );
      const snapRes = await snapPromise;
      expect((snapRes?.result as { content: Array<{ text: string }> }).content[0]!.text).toBe("@e1 button Save");

      // Screenshot round-trip with image content block
      const shotPromise = broker.handleMcpJsonRpc({
        id: 5,
        method: "tools/call",
        params: { name: "browser_screenshot", arguments: {} },
      });
      const cmdShot = await waitFor((m) => m.type === "command" && m.tool === "browser_screenshot");
      const tinyB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      input.write(
        encodeNativeMessage({
          type: "tool_result",
          sessionId: broker.sessionId,
          callId: cmdShot.callId,
          content: "captured",
          images: [{ mimeType: "image/png", data: tinyB64 }],
          isError: false,
        })
      );
      const shotRes = await shotPromise;
      const content = (shotRes?.result as { content: Array<{ type: string; data?: string }> }).content;
      expect(content[1]).toEqual({ type: "image", mimeType: "image/png", data: tinyB64 });

      // Detach severs access
      input.write(encodeNativeMessage({ type: "detach", sessionId: broker.sessionId }));
      await waitFor((m) => m.type === "detached");
      const afterDetach = await broker.handleMcpJsonRpc({
        id: 6,
        method: "tools/call",
        params: { name: "browser_click", arguments: { ref: "@e1" } },
      });
      expect((afterDetach?.result as { isError?: boolean }).isError).toBe(true);

      input.end();
      await hostDone;
    } finally {
      await broker.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("handles cmdBrowser CLI flags cleanly without touching the real host config", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => {
      logs.push(a.join(" "));
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await cmdBrowser(["--help"])).toBe(0);
      expect(logs.join("\n")).toContain("gnomon browser");
      expect(await cmdBrowser(["install", "--no-registry", "--json"])).toBe(0);
      expect(await cmdBrowser(["status", "--json"])).toBe(0);
      expect(await cmdBrowser(["uninstall", "--no-registry", "--json"])).toBe(0);
      expect(await cmdBrowser(["bogus"])).toBe(1);
      expect(errSpy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
