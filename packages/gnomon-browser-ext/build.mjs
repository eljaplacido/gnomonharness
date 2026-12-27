#!/usr/bin/env node
/**
 * Zero-dependency unpack builder for the unified Gnomon MV3 WebExtension.
 * Writes unpacked Chrome and Firefox bundles to dist/chrome and dist/firefox.
 */

import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, "dist");
const chromeDir = join(out, "chrome");
const firefoxDir = join(out, "firefox");

const SHARED = ["background.js", "content.js", "ext-api.js", "popup.html", "popup.css", "popup.js", "icon.svg"];

rmSync(out, { recursive: true, force: true });
mkdirSync(chromeDir, { recursive: true });
mkdirSync(firefoxDir, { recursive: true });

cpSync(join(root, "manifest.chrome.json"), join(chromeDir, "manifest.json"));
cpSync(join(root, "manifest.firefox.json"), join(firefoxDir, "manifest.json"));

for (const file of SHARED) {
  cpSync(join(root, file), join(chromeDir, file));
  cpSync(join(root, file), join(firefoxDir, file));
}

console.log(`Built unpacked extensions:\n  Chrome:  ${chromeDir}\n  Firefox: ${firefoxDir}`);
