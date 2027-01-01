# gnomonharness.com

The source of <https://gnomonharness.com/>: static HTML pages, the installable
Mobile PWA, the policy-compliant Technical Whitepaper PDF, and metadata served
beside them. No build step.

| File | What it is |
|---|---|
| `index.html` | The landing page (`v0.6.25+`): interactive orthographic 3D blueprint paper drawing (`GN-0624`, 9-host guard), 3 buyer personas (`CTO` / `CISO` / `Developer`), 26-second zero-API-key self-audit box, 3-layer ecosystem map (`Gnomon` / `Rihmasto` / `Gnomodian`), modular expanding `<details>` sections, 9-host Live Guard Simulator, Enterprise Review CTA & Gnomon Ecosystem Community (GEC) (`discord.gg/YDNrDgcqbr`). |
| `pt-br/index.html` & `pt-br/community/index.html` | Versão em português do Brasil (`/pt-br/` e `/pt-br/community/`, com materiais/PDFs/vídeos mantidos em inglês). |
| `fi/index.html` | The Finnish landing page (`/fi/`, `v0.6.25+`, Finnish 3D blueprint drawing, 3 buyer personas, 26s self-audit, 3-layer ecosystem, Discord invite & lazy-loaded 17-slide PDF deck). |
| `community/index.html` & `fi/community/index.html` | Dedicated bilingual Gnomon Ecosystem Community (GEC) pages with `og:image` banner, 4 working tracks, `#gnomon-update-agent` live feed preview, and 60s contributor quickstart. |
| `assets/benchmarks-v0625-3arm.json` | Deterministic 13-family × 3-arm benchmark dataset + 12-row master peer & industry SOTA comparison backing the interactive explorer. |
| `whitepaper/gnomon-v0626-benchmarks-features-community-deck.pdf` | 13-slide 16:9 `v0.6.26` release deck: 13-family benchmarks, `OPTIMA_APEX` adaptive preset, Augur PR #49 (107.5 tok/s), Relay v0.3.0, trilingual site, Gnomon Scoreboard v1.0 (`K=3` `pass^3` + 2-stage gate) & GEC. |
| `whitepaper/gnomon-v0625-13family-3arm-audit.pdf` & `-fi.pdf` | 11-slide EN & FI `v0.6.25` audit decks including full peer & SOTA comparison table, Augur PR #49, and Relay v0.3.0. |
| `integrations.html` | Dedicated Integrations tab/page listing verified inference engines, cloud APIs, model families, MCP/ACP/ETP v1 protocols, coding harnesses, editors, sandboxes, cloud safety, and governed LoRA integrations. |
| `augur-synergy.html` | Dedicated architecture & benchmark deep-dive on Gnomon × Augur closed-loop inference telemetry and RTX 5090 results. |
| `mobile.html` | Installable Gnomon Mobile PWA (`gnomon remote` QR pairing, phone hardware scan, offline conformal scorer & WebCrypto SHA-256 verifier). |
| `manifest.webmanifest`, `sw.js`, `icon-mobile.svg` | Web App Manifest, offline service worker (scoped strictly to mobile PWA assets), and vector app icon. |
| `whitepaper/gnomon-v0624-365-full-depth-deck.pdf` | 8-slide 16:9 full-depth 365° verification deck: 471-cell cloud sweep, 5/6 Deep-SWE v1.1, 53.0/85 TB 2.1 ARM64, live Augur PR #38/#39, 6/6 GBS v0.3, and Decision vs RL vs LoRA verdict. |
| `whitepaper/gnomon-2bit-multi-family-report.pdf` | 5-family 2-bit quantized local model × harness report PDF (GB10 study, 18× fewer dup loops, 5.01× fewer tokens, MoE vs dense ceilings). |
| `whitepaper/gnomon-v0.6.20-aurinkokelloperiaate-fi.pdf` | Finnish 17-slide presentation deck embedded lazily on `/fi/`. |
| `whitepaper/gnomon-v0623-benchmarks-and-features-deck.pdf` | 8-slide 16:9 widescreen LinkedIn presentation deck (Monograph V): 202-cell TB 2.1 validation, garak 147/147 proof, standalone Integrations One-Pager slide, and enterprise rollout diagram. |
| `whitepaper/gnomon-v0623-release-benchmarks-integrations-onepager.pdf` | 2-page A4 executive release brief, TB 2.1 benchmark conclusions, and Enterprise Integrations One-Pager. |
| `whitepaper/gnomon-whitepaper-v0.6.14.pdf` | Policy-compliant 6-page Technical Whitepaper PDF (replaces the withdrawn v0.3.2 edition). |
| `llms.txt` | The site's summary for language models (longer than the repository's own `llms.txt`). |
| `robots.txt` | Allows everything; points at the sitemap. |
| `sitemap.xml` | Lists the main pages, whitepaper PDF, and `llms.txt`. Update `<lastmod>` when any change. |

## Deploy (Netlify)

- **Publish directory:** `site/`
- **Build command:** none (leave empty)
- **Base directory:** the repository root

Netlify injects its own `/.netlify/scripts/...` tag at serve time; it is not
part of this source and should not be copied back into `index.html`.

Not in this directory, and so not deployed from it:

- **Withdrawn v0.3.2 whitepaper PDFs** (`whitepaper/gnomon-whitepaper-v0.3.2-{light,dark}.pdf`):
  retired because they carried November 2026 peer comparisons the site no longer
  cites. Replaced by `whitepaper/gnomon-whitepaper-v0.6.14.pdf`, which strictly
  follows the content policy below.
- **`docs/GUIDE.md`.** The live site served an old copy at `/docs/GUIDE.md`;
  the page now links to the guide on GitHub instead, so it cannot go stale.
  `/docs/GUIDE.md` and `/whitepaper/gnomon-whitepaper-v0.3.2-*` return 404,
  which is intended.

## Content policy

The page follows the repository's benchmark policy (since v0.5.0; unchanged in 0.6.x):

- gnomon's own results only for November 2026 onwards; no new peer numbers;
- comparisons with other harnesses only where they were published before
  2026-11-08, each with its date (the 2026-09-02 tie, 50.0% vs 47.1%; context
  on the wire, 4.66×, 2026-09-05);
- no links to `bench/*` branches of the public repository;
- the test count in the hero status line and in `llms.txt` is the total of
  the release-candidate run, the same total as README's status line.

## Accessibility

- A "Skip to content" link is the first focusable element and targets
  `<main id="main">`.
- Open Graph and Twitter card tags are in `<head>`; there is no preview image
  yet (`twitter:card` is `summary`).
- Text colour tokens, WCAG 2.x contrast ratio against each surface the page
  uses (computed, 2026-11-12):

| text token | `--paper` #FAFAF6 | `--bg` #F4F1EA | `--code-bg` #EBE7DE | `--accent-soft` #EDE0D4 | `#fff` |
|---|---|---|---|---|---|
| `--text` #171717 | 17.13 | 15.89 | 14.53 | 13.84 | 17.93 |
| `--muted` #5C5C58 | 6.42 | 5.95 | 5.44 | 5.19 | 6.72 |
| `--accent` #A83B0B | 6.09 | 5.65 | 5.16 | 4.92 | 6.37 |
| `--sketch` #6B655C | 5.51 | 5.11 | 4.67 | 4.45 | 5.77 |

`--accent` was `#C1440E` (3.95:1 on `--accent-soft`, 4.15:1 on `--code-bg`)
and `--sketch` was `#7A746A` (4.43:1 on `--paper`); both were darkened, and the
hard-coded copies of the old accent in inline SVG were replaced with it.
`--sketch` colours only the hero figure, which sits on white or `--paper`.
`--diagram-stroke` (#9A9488) and `--rule` are used for lines and borders only,
never for text.
