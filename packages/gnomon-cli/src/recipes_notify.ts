/**
 * gnomon-cli: `gnomon recipe` and `gnomon notify` commands.
 */

import { join, resolve } from "node:path";
import {
  listRecipes,
  renderRecipePrompt,
  formatWebhookBody,
  sendNotification,
  type NotifyKind,
} from "gnomon-core";

export function recipeHelp(): string {
  return [
    "gnomon recipe <list|show <name>|render <name>> [--var k=v] [--dir <path>] [--json]",
    "",
    "  Inspect and render portable, content-hashed multi-step workflows stored in",
    "  .gnomon/recipes/*.toml.",
  ].join("\n");
}

export function notifyHelp(): string {
  return [
    "gnomon notify test --kind slack|discord|telegram|generic --url-env <VAR>",
    "                   [--title <t>] [--summary <s>] [--remote-url <https://...>]",
    "                   [--dry-run] [--json]",
    "",
    "  Send or preview an async ChatOps notification (reads secret webhook URL",
    "  exclusively from the named environment variable, never from .gnomon/).",
  ].join("\n");
}

function readFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

export async function cmdRecipe(argv: string[], cwd = process.cwd()): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(recipeHelp());
    return 0;
  }
  const rest = argv.slice(1);
  const dir = resolve(cwd, readFlag(rest, "--dir") ?? ".");
  const asJson = rest.includes("--json");
  const recipes = listRecipes(join(dir, ".gnomon"));

  if (sub === "list") {
    if (asJson) console.log(JSON.stringify({ schema: "gnomon.recipes/1", recipes }, null, 2));
    else if (recipes.length === 0) console.log("No recipes declared in .gnomon/recipes/*.toml.");
    else for (const r of recipes) console.log(`  ${r.name}  (role=${r.role}${r.params.length ? `, params=${r.params.join(",")}` : ""})  ${r.description}`);
    return 0;
  }

  const name = rest.find((a) => !a.startsWith("-"));
  if (!name) { console.error(`gnomon recipe ${sub}: missing <name>`); return 1; }
  const found = recipes.find((r) => r.name === name);
  if (!found) { console.error(`gnomon recipe ${sub}: recipe "${name}" not found`); return 1; }

  if (sub === "show") {
    if (asJson) console.log(JSON.stringify(found, null, 2));
    else {
      console.log(`Recipe: ${found.name} (role: ${found.role})`);
      console.log(`  ${found.description}`);
      found.steps.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
    }
    return 0;
  }

  if (sub === "render") {
    const vars: Record<string, string> = {};
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--var" && rest[i + 1]) {
        const kv = rest[++i]!;
        const eq = kv.indexOf("=");
        if (eq > 0) vars[kv.slice(0, eq)] = kv.slice(eq + 1);
      }
    }
    const rendered = renderRecipePrompt(found, vars);
    if ("missing" in rendered) {
      console.error(`gnomon recipe render: missing required --var: ${rendered.missing.join(", ")}`);
      return 1;
    }
    if (asJson) console.log(JSON.stringify({ schema: "gnomon.recipe_render/1", name: found.name, role: found.role, prompt: rendered.prompt }, null, 2));
    else console.log(rendered.prompt);
    return 0;
  }

  console.error(`gnomon recipe: unknown subcommand "${sub}"`);
  return 1;
}

export async function cmdNotify(argv: string[], cwd = process.cwd()): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log(notifyHelp());
    return 0;
  }
  if (sub !== "test") {
    console.error(`gnomon notify: unknown subcommand "${sub}" (expected: test)`);
    return 1;
  }
  const rest = argv.slice(1);
  const kind = (readFlag(rest, "--kind") ?? "generic") as NotifyKind;
  if (!["slack", "discord", "telegram", "generic"].includes(kind)) {
    console.error(`gnomon notify: unknown --kind "${kind}"`);
    return 1;
  }
  const urlEnv = readFlag(rest, "--url-env") ?? "GNOMON_NOTIFY_URL";
  const dryRun = rest.includes("--dry-run");
  const asJson = rest.includes("--json");
  const payload = {
    event: "job_finished" as const,
    project: readFlag(rest, "--project") ?? resolve(cwd).split(/[\\/]/).pop() ?? "project",
    title: readFlag(rest, "--title") ?? "Test notification",
    summary: readFlag(rest, "--summary") ?? "Gnomon async webhook check succeeded.",
    remoteUrl: readFlag(rest, "--remote-url"),
  };
  const body = formatWebhookBody(kind, payload, readFlag(rest, "--chat-id"));
  if (dryRun) {
    console.log(JSON.stringify({ schema: "gnomon.notify_test/1", dry_run: true, kind, url_env: urlEnv, body }, null, 2));
    return 0;
  }
  const url = process.env[urlEnv];
  if (!url) {
    console.error(`gnomon notify: environment variable ${urlEnv} is not set`);
    return 1;
  }
  const res = await sendNotification({ kind, url, chatId: readFlag(rest, "--chat-id") }, payload);
  if (asJson) console.log(JSON.stringify({ schema: "gnomon.notify_test/1", kind, ...res }, null, 2));
  else console.log(res.ok ? `Notification sent (${kind}, HTTP ${res.status}).` : `Notification failed: ${res.error}`);
  return res.ok ? 0 : 10;
}
