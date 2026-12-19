import { describe, it, expect } from "vitest";
import { request as httpRequest } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  parseRemoteArgs,
  extractHttpsOrigin,
  encodeQrMatrix,
  renderTerminalQr,
  pickTailscaleHttpsPorts,
  cmdRemote,
} from "./remote.js";
import { startDashboard } from "./dashboard_server.js";
import { knownProjects } from "./dashboard_data.js";

function reqWithHeaders(port: number, path: string, headers: Record<string, string>, method = "GET", body?: string): Promise<{ status: number; body: string }> {
  return new Promise((ok, bad) => {
    const r = httpRequest({ hostname: "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf-8") }));
    });
    r.on("error", bad);
    if (body) r.write(body);
    r.end();
  });
}

describe("gnomon remote — one-link remote control", () => {
  it("parses valid arguments and refuses unknown providers", () => {
    const ok = parseRemoteArgs(["--via", "cloudflared", "--port", "4173", "--https-port", "8444", "--dry-run", "--json"]);
    expect("error" in ok).toBe(false);
    if (!("error" in ok)) {
      expect(ok.via).toBe("cloudflared");
      expect(ok.port).toBe(4173);
      expect(ok.httpsPort).toBe(8444);
      expect(ok.dryRun).toBe(true);
      expect(ok.json).toBe(true);
    }
    const bad = parseRemoteArgs(["--via", "ngrok"]);
    expect("error" in bad).toBe(true);
    const badHttps = parseRemoteArgs(["--https-port", "99999"]);
    expect("error" in badHttps).toBe(true);
  });

  it("auto-skips busy Tailscale HTTPS ports (e.g. :443, :8443) without clobbering existing services", () => {
    const busy = new Set([443, 7443, 8443, 8888]);
    expect(pickTailscaleHttpsPorts(false, busy)[0]).toBe(8444);
    expect(pickTailscaleHttpsPorts(true, busy)[0]).toBe(10000);
    expect(pickTailscaleHttpsPorts(false, busy, 9443)).toEqual([9443]);
    expect(pickTailscaleHttpsPorts(false, new Set())[0]).toBe(443);
  });

  it("extracts HTTPS tunnel origins from cloudflared and tailscale logs", () => {
    expect(extractHttpsOrigin("INF |  https://warm-cedar-42.trycloudflare.com  |")).toBe("https://warm-cedar-42.trycloudflare.com");
    expect(extractHttpsOrigin("Available within your tailnet: https://gx10.tail9b2a.ts.net/")).toBe("https://gx10.tail9b2a.ts.net");
    expect(extractHttpsOrigin("no url here")).toBeNull();
  });

  it("encodes a standards-compliant QR matrix and renders half-block Unicode", () => {
    const url = "https://gx10.tail9b2a.ts.net/#k=AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    const mat = encodeQrMatrix(url);
    expect(mat).not.toBeNull();
    expect(mat!.length).toBeGreaterThanOrEqual(25);
    expect(mat![0]!.length).toBe(mat!.length);
    // Top-left 7x7 finder outer border must be dark
    expect(mat![0]![0]).toBe(true);
    expect(mat![0]![6]).toBe(true);
    expect(mat![6]![0]).toBe(true);
    const qr = renderTerminalQr(url);
    expect(qr.split("\n").length).toBeGreaterThan(12);
    expect(qr).toMatch(/[█▀▄]/);
  });

  it("supports --dry-run --json without starting a server", async () => {
    const logs: string[] = [];
    const orig = console.log;
    console.log = (s: unknown) => logs.push(String(s));
    try {
      const code = await cmdRemote(["--dry-run", "--json", "--via", "ssh"]);
      expect(code).toBe(0);
    } finally {
      console.log = orig;
    }
    const parsed = JSON.parse(logs.join("\n"));
    expect(parsed.schema).toBe("gnomon.remote/1");
    expect(parsed.dry_run).toBe(true);
    expect(parsed.provider).toBe("ssh");
    expect(parsed.ssh_hint).toContain("ssh -L ");
  });

  it("whitelists only the explicit HTTPS remote host while still refusing foreign Hosts/Origins", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gnomon-remote-test-"));
    const srv = await startDashboard({
      projects: knownProjects({ cwd: dir, dir }),
      port: 0,
      brokerAdvertFile: null,
    });
    try {
      const remoteUrl = srv.remoteSignInUrl("https://demo-box.trycloudflare.com");
      const bootstrap = new URL(remoteUrl).hash.slice(3);
      expect(remoteUrl).toMatch(/^https:\/\/demo-box\.trycloudflare\.com\/#k=/);

      // Foreign Host is still refused with 403
      const badHost = await reqWithHeaders(srv.port, "/", { Host: "evil.example.com" });
      expect(badHost.status).toBe(403);

      // Whitelisted tunnel Host + matching https:// Origin succeeds for one-use /auth exchange
      const goodAuth = await reqWithHeaders(
        srv.port,
        "/auth",
        {
          Host: "demo-box.trycloudflare.com",
          Origin: "https://demo-box.trycloudflare.com",
          "Content-Type": "application/json",
        },
        "POST",
        JSON.stringify({ bootstrap })
      );
      expect(goodAuth.status).toBe(200);
      const { token } = JSON.parse(goodAuth.body) as { token: string };
      expect(token.length).toBeGreaterThan(20);

      // Foreign Origin against whitelisted Host is still refused with 403
      const badOrigin = await reqWithHeaders(srv.port, "/api/meta", {
        Host: "demo-box.trycloudflare.com",
        Origin: "https://attacker.example.com",
        Authorization: `Bearer ${token}`,
      });
      expect(badOrigin.status).toBe(403);
      // Non-443 HTTPS port (e.g. Tailscale Serve on :8444 when :443 is busy) also whitelists Host + Origin cleanly
      const portUrl = srv.remoteSignInUrl("https://gx10-box.ts.net:8444");
      const portBoot = new URL(portUrl).hash.slice(3);
      expect(portUrl).toMatch(/^https:\/\/gx10-box\.ts\.net:8444\/#k=/);
      const portAuth = await reqWithHeaders(
        srv.port,
        "/auth",
        {
          Host: "gx10-box.ts.net:8444",
          Origin: "https://gx10-box.ts.net:8444",
          "Content-Type": "application/json",
        },
        "POST",
        JSON.stringify({ bootstrap: portBoot })
      );
      expect(portAuth.status).toBe(200);
    } finally {
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
