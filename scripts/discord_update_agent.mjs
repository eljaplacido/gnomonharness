#!/usr/bin/env node
/**
 * #gnomon-update-agent — Zero-dependency Discord feed publisher for gnomonharness.
 *
 * Modes (via --mode or GITHUB_EVENT_NAME):
 *   push      Merged PRs / pushes to master (resolves fork PRs via GitHub API).
 *   release   Published GitHub releases (notes + SHA256SUMS / .intoto.jsonl links).
 *   dispatch  Manual major updates (benchmarks, RFCs, governance/security notes).
 *
 * Flags:
 *   --dry-run    Print JSON payload instead of posting to Discord.
 *   --self-test  Validate all three embed builders offline against Discord limits.
 *
 * Env:
 *   DISCORD_UPDATE_WEBHOOK_URL  Required for live posting; if unset, exits 0 cleanly.
 *   GITHUB_TOKEN                Optional; recommended for commit->PR lookup API calls.
 *   INCLUDE_BOTS=1              Include Dependabot/bot commits (skipped by default).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const COLORS = {
  push: 0xa83b0b, // Sundial clay
  release: 0x10b981, // Emerald
  dispatch: 0x06b6d4, // Cyan
};

const VALID_WEBHOOK_PREFIXES = [
  "https://discord.com/api/webhooks/",
  "https://discordapp.com/api/webhooks/",
];

const SUBSYSTEM_RULES = [
  { tag: "gnomon-core", match: (f) => f.startsWith("packages/gnomon-core/") },
  { tag: "gnomon-cli", match: (f) => f.startsWith("packages/gnomon-cli/") },
  { tag: "gnomon-exec", match: (f) => f.startsWith("crates/gnomon-exec/") },
  { tag: "gnomon-surface", match: (f) => f.startsWith("crates/gnomon-surface/") },
  { tag: "gnomon-edit", match: (f) => f.startsWith("crates/gnomon-edit/") },
  { tag: "gnomon-tui", match: (f) => f.startsWith("packages/gnomon-tui/") },
  { tag: "conformance/", match: (f) => f.startsWith("conformance/") },
  { tag: "GBS benchmarks", match: (f) => f.startsWith("benchmarks/") || f.startsWith("docs/benchmarks/") },
  { tag: "docs/site", match: (f) => f.startsWith("docs/") || f.startsWith("site/") || f === "README.md" || f === "CONTRIBUTING.md" },
  { tag: "CI / workflows", match: (f) => f.startsWith(".github/") || f.startsWith("scripts/") },
];

export function truncate(text, max) {
  const clean = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (clean.length <= max) return clean;
  if (max <= 3) return clean.slice(0, max);
  return clean.slice(0, max - 1).trimEnd() + "…";
}

export function detectSubsystems(files) {
  if (!Array.isArray(files) || files.length === 0) return [];
  const tags = [];
  for (const rule of SUBSYSTEM_RULES) {
    if (files.some((f) => rule.match(String(f)))) tags.push(rule.tag);
  }
  return tags;
}

export function isBotActor(login) {
  const l = String(login ?? "").toLowerCase();
  return l.includes("dependabot") || l === "renovate[bot]" || l.endsWith("[bot]");
}

export function isValidWebhookUrl(url) {
  return VALID_WEBHOOK_PREFIXES.some((prefix) => String(url ?? "").startsWith(prefix));
}

function summarizeBody(body, maxLen = 800) {
  if (!body) return "";
  const lines = String(body)
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !line.trim().startsWith("<!--") && !line.trim().startsWith("-->"));
  return truncate(lines.join("\n").replace(/\n{3,}/g, "\n\n"), maxLen);
}

export function buildPushPayload({ repo, sha, commitMessage, commitAuthor, commitUrl, pr, changedFiles = [], additions, deletions }) {
  const shortSha = String(sha ?? "").slice(0, 7) || "head";
  const subject = String(commitMessage ?? "").split("\n")[0].trim() || `Update on ${repo}`;
  const title = pr
    ? truncate(`PR #${pr.number} merged: ${pr.title}`, 256)
    : truncate(`master updated: ${subject}`, 256);
  const url = pr?.html_url || commitUrl || (repo ? `https://github.com/${repo}/commit/${sha}` : undefined);
  const author = pr?.user?.login || commitAuthor || "unknown";
  const bodyExcerpt = pr?.body
    ? summarizeBody(pr.body, 800)
    : summarizeBody(String(commitMessage ?? "").split("\n").slice(1).join("\n"), 800);
  const subsystems = detectSubsystems(changedFiles);

  const fields = [
    { name: "Author", value: `\`@${author}\``, inline: true },
    { name: "Commit", value: url ? `[\`${shortSha}\`](${commitUrl || url})` : `\`${shortSha}\``, inline: true },
  ];
  if (typeof additions === "number" && typeof deletions === "number") {
    fields.push({ name: "Diff", value: `\`+${additions} / -${deletions}\` (${changedFiles.length} file${changedFiles.length === 1 ? "" : "s"})`, inline: true });
  } else if (changedFiles.length > 0) {
    fields.push({ name: "Files", value: `${changedFiles.length} changed`, inline: true });
  }
  if (subsystems.length > 0) {
    fields.push({ name: "Subsystems", value: subsystems.map((t) => `\`${t}\``).join(" · "), inline: false });
  }

  const embed = {
    title,
    ...(url ? { url } : {}),
    color: COLORS.push,
    description: bodyExcerpt || "Merged into `master`.",
    fields,
    footer: { text: `${repo || "gnomonharness"} · #gnomon-update-agent · read-only feed` },
    timestamp: new Date().toISOString(),
  };

  return { username: "Gnomon Update Agent", embeds: [embed] };
}

export function buildReleasePayload({ repo, tag, name, body, url, assets = [] }) {
  const heading = name && name !== tag ? `${tag} — ${name}` : String(tag || "New Release");
  const title = truncate(`Release published: ${heading}`, 256);
  const excerpt = summarizeBody(body, 1500) || "See release notes on GitHub.";
  const assetNames = assets.map((a) => (typeof a === "string" ? a : a?.name)).filter(Boolean);
  const hasSha = assetNames.some((n) => n === "SHA256SUMS");
  const hasIntoto = assetNames.some((n) => n.endsWith(".intoto.jsonl"));

  const fields = [
    { name: "Tag", value: `\`${tag || "latest"}\``, inline: true },
    { name: "Assets", value: `${assetNames.length} published`, inline: true },
    {
      name: "Verification",
      value: `${hasSha ? "✓ `SHA256SUMS`" : "— `SHA256SUMS`"} · ${hasIntoto ? "✓ `.intoto.jsonl` (Sigstore)" : "— `.intoto.jsonl`"}`,
      inline: false,
    },
  ];

  const embed = {
    title,
    ...(url ? { url } : {}),
    color: COLORS.release,
    description: excerpt,
    fields,
    footer: { text: `${repo || "gnomonharness"} · #gnomon-update-agent · release feed` },
    timestamp: new Date().toISOString(),
  };

  return { username: "Gnomon Update Agent", embeds: [embed] };
}

export function buildDispatchPayload({ repo, title, summary, category = "Major Update", url }) {
  const embed = {
    title: truncate(`[${category}] ${title || "Ecosystem Update"}`, 256),
    ...(url ? { url } : {}),
    color: COLORS.dispatch,
    description: truncate(summary || "No summary provided.", 1500),
    fields: [{ name: "Category", value: `\`${truncate(category, 64)}\``, inline: true }],
    footer: { text: `${repo || "gnomonharness"} · #gnomon-update-agent · major update` },
    timestamp: new Date().toISOString(),
  };

  return { username: "Gnomon Update Agent", embeds: [embed] };
}

function assertValidPayload(label, payload) {
  assert.equal(payload.username, "Gnomon Update Agent", `${label}: username`);
  assert.ok(Array.isArray(payload.embeds) && payload.embeds.length === 1, `${label}: 1 embed`);
  const e = payload.embeds[0];
  assert.ok(e.title.length > 0 && e.title.length <= 256, `${label}: title length ${e.title.length}`);
  assert.ok(e.description.length <= 4096, `${label}: description length ${e.description.length}`);
  assert.ok((e.fields ?? []).length <= 25, `${label}: fields length`);
  for (const f of e.fields ?? []) {
    assert.ok(f.name.length <= 256 && f.value.length <= 1024, `${label}: field bounds`);
  }
}

function runSelfTest() {
  const pushPayload = buildPushPayload({
    repo: "eljaplacido/gnomonharness",
    sha: "1f22632b5a046e4869d8292dcab285182f3d4a5c",
    commitMessage: "Merge pull request #437 from eljaplacido/docs/site-sync\n\nSync docs.",
    commitAuthor: "eljaplacido",
    commitUrl: "https://github.com/eljaplacido/gnomonharness/commit/1f22632b5a046e4869d8292dcab285182f3d4a5c",
    pr: {
      number: 437,
      title: "docs(site): sync gnomonharness.com to v0.6.24+ benchmarks",
      html_url: "https://github.com/eljaplacido/gnomonharness/pull/437",
      user: { login: "eljaplacido" },
      body: "<!-- hidden -->\n" + "A".repeat(1200),
    },
    changedFiles: ["packages/gnomon-core/src/guard.ts", "conformance/guard_decision.json", "benchmarks/kit/run_gbs_v03.mjs", "site/index.html"],
    additions: 255,
    deletions: 170,
  });
  assertValidPayload("push", pushPayload);
  assert.ok(pushPayload.embeds[0].description.length <= 800, "push excerpt capped at 800");
  assert.equal(pushPayload.embeds[0].color, COLORS.push);
  assert.ok(pushPayload.embeds[0].fields.some((f) => f.name === "Subsystems" && f.value.includes("GBS benchmarks")));

  const releasePayload = buildReleasePayload({
    repo: "eljaplacido/gnomonharness",
    tag: "v0.6.24",
    name: "Gnomon v0.6.24",
    body: "R".repeat(2500),
    url: "https://github.com/eljaplacido/gnomonharness/releases/tag/v0.6.24",
    assets: ["SHA256SUMS", "gnomon-v0.6.24.intoto.jsonl", "gnomon-linux-x64.tar.gz"],
  });
  assertValidPayload("release", releasePayload);
  assert.ok(releasePayload.embeds[0].description.length <= 1500, "release body capped at 1500");
  assert.ok(releasePayload.embeds[0].fields.some((f) => f.name === "Verification" && f.value.includes("✓ `SHA256SUMS`") && f.value.includes(".intoto.jsonl")));

  const dispatchPayload = buildDispatchPayload({
    repo: "eljaplacido/gnomonharness",
    title: "GBS v0.3 Community Benchmark Standard Live",
    summary: "Run all 6 zero-dep suites locally.",
    category: "Benchmark / GBS",
    url: "https://github.com/eljaplacido/gnomonharness/blob/master/benchmarks/kit/standards/GBS-V03.md",
  });
  assertValidPayload("dispatch", dispatchPayload);
  assert.equal(isBotActor("dependabot[bot]"), true);
  assert.equal(isBotActor("delinquentq"), false);
  assert.equal(isValidWebhookUrl("https://discord.com/api/webhooks/123/abc"), true);
  assert.equal(isValidWebhookUrl("http://evil.example/hook"), false);

  console.log("discord_update_agent self-test: PASS (push, release, dispatch, limits, bot filter, webhook validation)");
}

function parseArgs(argv) {
  let mode = null;
  let dryRun = false;
  let selfTest = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--self-test") selfTest = true;
    else if (arg === "--mode" && argv[i + 1]) mode = argv[++i];
    else if (arg.startsWith("--mode=")) mode = arg.slice("--mode=".length);
  }
  return { mode, dryRun, selfTest };
}

function readEventJson() {
  const path = process.env.GITHUB_EVENT_PATH;
  if (!path) return {};
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return {};
  }
}

async function fetchGitHubJson(url, token) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "gnomon-update-agent",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(url, { headers });
  if (!res.ok) return null;
  return res.json();
}

async function resolvePushPayload(event, env) {
  const repo = env.GITHUB_REPOSITORY || event.repository?.full_name || "eljaplacido/gnomonharness";
  const sha = env.GITHUB_SHA || event.after || event.head_commit?.id || "";
  const token = env.GITHUB_TOKEN || "";
  const headCommit = event.head_commit || {};
  const includeBots = env.INCLUDE_BOTS === "1";

  let pr = null;
  let changedFiles = [
    ...(headCommit.added ?? []),
    ...(headCommit.modified ?? []),
    ...(headCommit.removed ?? []),
  ];
  let additions;
  let deletions;

  if (sha && repo) {
    const prs = await fetchGitHubJson(`https://api.github.com/repos/${repo}/commits/${sha}/pulls`, token);
    if (Array.isArray(prs) && prs.length > 0) {
      pr = prs.find((p) => p.merged_at) || prs[0];
      if (pr?.number) {
        const prDetail = await fetchGitHubJson(`https://api.github.com/repos/${repo}/pulls/${pr.number}`, token);
        if (prDetail) pr = prDetail;
        additions = typeof pr?.additions === "number" ? pr.additions : undefined;
        deletions = typeof pr?.deletions === "number" ? pr.deletions : undefined;
        const filesRes = await fetchGitHubJson(`https://api.github.com/repos/${repo}/pulls/${pr.number}/files?per_page=100`, token);
        if (Array.isArray(filesRes) && filesRes.length > 0) {
          changedFiles = filesRes.map((f) => f.filename);
        }
      }
    }
    if (!pr && changedFiles.length === 0) {
      const commitDetail = await fetchGitHubJson(`https://api.github.com/repos/${repo}/commits/${sha}`, token);
      if (commitDetail) {
        if (Array.isArray(commitDetail.files)) changedFiles = commitDetail.files.map((f) => f.filename);
        if (typeof commitDetail.stats?.additions === "number") additions = commitDetail.stats.additions;
        if (typeof commitDetail.stats?.deletions === "number") deletions = commitDetail.stats.deletions;
      }
    }
  }

  const authorLogin = pr?.user?.login || event.sender?.login || headCommit.author?.username || headCommit.author?.name || "unknown";
  if (!includeBots && (isBotActor(authorLogin) || isBotActor(headCommit.author?.name))) {
    console.log(`Skipping bot commit/PR by ${authorLogin} (set INCLUDE_BOTS=1 to post).`);
    return null;
  }

  return buildPushPayload({
    repo,
    sha,
    commitMessage: headCommit.message || "",
    commitAuthor: authorLogin,
    commitUrl: headCommit.url || (sha ? `https://github.com/${repo}/commit/${sha}` : undefined),
    pr,
    changedFiles: [...new Set(changedFiles)],
    additions,
    deletions,
  });
}

async function main() {
  const { mode: argMode, dryRun, selfTest } = parseArgs(process.argv.slice(2));
  if (selfTest) {
    runSelfTest();
    return;
  }

  const eventName = process.env.GITHUB_EVENT_NAME || "";
  const mode =
    argMode ||
    (eventName === "release" ? "release" : eventName === "workflow_dispatch" ? "dispatch" : "push");

  const webhookUrl = (process.env.DISCORD_UPDATE_WEBHOOK_URL || "").trim();
  if (!dryRun && !webhookUrl) {
    console.log("DISCORD_UPDATE_WEBHOOK_URL not configured — skipping #gnomon-update-agent post.");
    return;
  }
  if (!dryRun && !isValidWebhookUrl(webhookUrl)) {
    throw new Error("DISCORD_UPDATE_WEBHOOK_URL must start with https://discord.com/api/webhooks/ (or discordapp.com).");
  }

  const event = readEventJson();
  let payload = null;
  if (mode === "release") {
    const rel = event.release || {};
    payload = buildReleasePayload({
      repo: process.env.GITHUB_REPOSITORY || event.repository?.full_name || "eljaplacido/gnomonharness",
      tag: rel.tag_name || process.env.INPUT_TITLE || "release",
      name: rel.name || rel.tag_name || "",
      body: rel.body || process.env.INPUT_SUMMARY || "",
      url: rel.html_url || process.env.INPUT_URL || "",
      assets: rel.assets || [],
    });
  } else if (mode === "dispatch") {
    payload = buildDispatchPayload({
      repo: process.env.GITHUB_REPOSITORY || event.repository?.full_name || "eljaplacido/gnomonharness",
      title: process.env.INPUT_TITLE || event.inputs?.title || "Ecosystem Update",
      summary: process.env.INPUT_SUMMARY || event.inputs?.summary || "",
      category: process.env.INPUT_CATEGORY || event.inputs?.category || "Major Update",
      url: process.env.INPUT_URL || event.inputs?.url || undefined,
    });
  } else {
    payload = await resolvePushPayload(event, process.env);
  }

  if (!payload) return;
  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Discord webhook failed with HTTP ${res.status}: ${truncate(text, 200)}`);
  }
  console.log(`Posted ${mode} update to #gnomon-update-agent (HTTP ${res.status}).`);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || (process.argv[1] && process.argv[1].endsWith("discord_update_agent.mjs"))) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
