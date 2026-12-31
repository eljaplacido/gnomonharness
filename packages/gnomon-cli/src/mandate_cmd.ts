/**
 * gnomon-cli: `gnomon mandate` — create, verify, revoke, and list signed
 * time-bounded non-human agent mandates (`gnomon.mandate/1`).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createMandate,
  generateMandateKeyPair,
  listMandates,
  mandateDigest,
  mandatesDir,
  revokeMandate,
  verifyMandate,
  type SignedMandate,
} from "gnomon-core";

function parseFlags(argv: string[]): { sub?: string; positional: string[]; flags: Record<string, string> } {
  const out: { sub?: string; positional: string[]; flags: Record<string, string> } = { positional: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        out.flags[k] = next;
        i++;
      } else out.flags[k] = "true";
    } else if (!out.sub) {
      out.sub = a;
    } else {
      out.positional.push(a);
    }
  }
  return out;
}

export function mandateHelp(): string {
  return [
    "Usage: gnomon mandate <keygen|create|verify|revoke|list> [options]",
    "",
    "Signed, time-bounded, revocable agent mandates (Ed25519 or HMAC-SHA256).",
    "  keygen  --out <priv.pem> [--dir <path>]           write private key + .gnomon/mandates/signing.pub",
    "  create  --agent <id> --role <role> --key <file>   create & sign a mandate (default TTL 3600s)",
    "          [--issuer <name>] [--tools a,b] [--paths p1,p2] [--ttl <sec>] [--alg ed25519|hmac-sha256] [--out <file>]",
    "  verify  <mandate.json> [--pub <file> | --secret <env>] [--dir <path>] [--json]",
    "  revoke  <mandate-id> [--reason <text>] [--dir <path>]",
    "  list    [--dir <path>] [--json]",
  ].join("\n");
}

export async function cmdMandate(argv: string[], cwd = process.cwd()): Promise<number> {
  const args = parseFlags(argv);
  const sub = args.sub;
  const dir = resolve(args.flags.dir ?? cwd);
  const asJson = args.flags.json === "true";

  if (!sub || sub === "--help" || sub === "-h" || args.flags.help === "true") {
    console.log(mandateHelp());
    return 0;
  }

  if (sub === "keygen") {
    const outPriv = args.flags.out;
    if (!outPriv) {
      console.error("gnomon mandate keygen requires --out <private-key.pem> (stored outside .gnomon/)");
      return 2;
    }
    const { publicKeyPem, privateKeyPem } = generateMandateKeyPair();
    const pubDir = mandatesDir(dir);
    mkdirSync(pubDir, { recursive: true });
    writeFileSync(join(pubDir, "signing.pub"), publicKeyPem, "utf8");
    writeFileSync(resolve(outPriv), privateKeyPem, { encoding: "utf8", mode: 0o600 });
    const msg = { ok: true, public_key: join(pubDir, "signing.pub"), private_key: resolve(outPriv) };
    console.log(asJson ? JSON.stringify(msg, null, 2) : `Generated Ed25519 mandate keypair:\n  public:  ${msg.public_key}\n  private: ${msg.private_key} (mode 0600)`);
    return 0;
  }

  if (sub === "create") {
    const agent = args.flags.agent;
    const role = args.flags.role;
    const keyFile = args.flags.key;
    if (!agent || !role || !keyFile) {
      console.error("gnomon mandate create requires --agent <id> --role <role> --key <keyfile>");
      return 2;
    }
    const keyText = readFileSync(resolve(keyFile), "utf8");
    const alg = args.flags.alg === "hmac-sha256" ? "hmac-sha256" : "ed25519";
    const ttl = args.flags.ttl ? Number(args.flags.ttl) : 3600;
    const tools = args.flags.tools ? args.flags.tools.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const paths = args.flags.paths ? args.flags.paths.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const mandate = createMandate(
      {
        id: args.flags.id,
        issuer: args.flags.issuer ?? "operator",
        agent_id: agent,
        role,
        allowed_tools: tools,
        allowed_paths: paths,
        ttl_seconds: ttl,
        alg,
      },
      alg === "hmac-sha256" ? keyText.trim() : keyText
    );
    const dest = args.flags.out ? resolve(args.flags.out) : join(mandatesDir(dir), `${mandate.id}.json`);
    mkdirSync(mandatesDir(dir), { recursive: true });
    writeFileSync(dest, `${JSON.stringify(mandate, null, 2)}\n`, "utf8");
    const out = { ok: true, id: mandate.id, sha256: mandateDigest(mandate), file: dest, expires_at: mandate.expires_at };
    console.log(asJson ? JSON.stringify(out, null, 2) : `Created mandate ${out.id}\n  file:    ${out.file}\n  sha256:  ${out.sha256}\n  expires: ${out.expires_at}`);
    return 0;
  }

  if (sub === "verify") {
    const file = args.positional[0];
    if (!file || !existsSync(resolve(file))) {
      console.error("gnomon mandate verify requires an existing <mandate.json> file");
      return 2;
    }
    const mandate = JSON.parse(readFileSync(resolve(file), "utf8")) as SignedMandate;
    const { revokedIds } = listMandates(dir);
    const pubPath = args.flags.pub ? resolve(args.flags.pub) : join(mandatesDir(dir), "signing.pub");
    const publicKeyPem = existsSync(pubPath) ? readFileSync(pubPath, "utf8") : undefined;
    const hmacSecret = args.flags.secret ? process.env[args.flags.secret] : undefined;
    const result = verifyMandate(mandate, { publicKeyPem, hmacSecret, revokedIds });
    console.log(
      asJson
        ? JSON.stringify(result, null, 2)
        : result.valid
          ? `PASS mandate ${result.mandate_id} (${result.mandate_sha256.slice(0, 12)})`
          : `FAIL mandate ${result.mandate_id}: ${result.reasons.join("; ")}`
    );
    return result.valid ? 0 : 1;
  }

  if (sub === "revoke") {
    const id = args.positional[0];
    if (!id) {
      console.error("gnomon mandate revoke requires <mandate-id>");
      return 2;
    }
    const entry = revokeMandate(dir, id, args.flags.reason ?? "revoked by operator");
    console.log(asJson ? JSON.stringify(entry, null, 2) : `Revoked mandate ${entry.id} at ${entry.revoked_at}`);
    return 0;
  }

  if (sub === "list") {
    const { mandates, revokedIds } = listMandates(dir);
    const rows = mandates.map((m) => ({
      id: m.id,
      agent_id: m.agent_id,
      role: m.role,
      expires_at: m.expires_at,
      revoked: revokedIds.has(m.id),
      expired: Date.parse(m.expires_at) <= Date.now(),
      sha256: mandateDigest(m).slice(0, 12),
    }));
    if (asJson) {
      console.log(JSON.stringify({ schema: "gnomon.mandate_list/1", mandates: rows }, null, 2));
    } else if (rows.length === 0) {
      console.log("No mandates found in .gnomon/mandates/.");
    } else {
      for (const r of rows) {
        const status = r.revoked ? "REVOKED" : r.expired ? "EXPIRED" : "ACTIVE";
        console.log(`${status.padEnd(8)} ${r.id}  agent=${r.agent_id}  role=${r.role}  expires=${r.expires_at}  sha=${r.sha256}`);
      }
    }
    return 0;
  }

  console.error(`Unknown mandate subcommand: ${sub}\n\n${mandateHelp()}`);
  return 2;
}
