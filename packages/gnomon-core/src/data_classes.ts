/**
 * gnomon-core: Declarative T0 PII & sensitive data-class redaction
 * (`[data_classes]` in `.gnomon/policy.toml`).
 *
 * Opt-in and deterministic: when `redact_before_model = true`, masks matching
 * JSON fields, `key=value` / `key: value` pairs, CSV columns, and custom
 * bounded regex patterns in tool output before it reaches a model. Never
 * modifies files on disk.
 */

export interface PolicyDataClasses {
  /** Opt-in: mask matching PII/sensitive fields before tool output reaches a model. */
  redact_before_model?: boolean;
  /** Column / key names to redact (e.g. `["ssn", "email", "phone", "iban", "credit_card"]`). */
  pii_columns?: string[];
  /** Custom bounded regex strings to redact across tool output. */
  pii_patterns?: string[];
}

export interface DataClassRedactionResult {
  text: string;
  redactions: number;
  classesHit: string[];
}

const DEFAULT_PII_COLUMNS = ["ssn", "hetu", "email", "phone", "iban", "credit_card", "card_number", "passport"];

export function resolveDataClasses(policy: { data_classes?: PolicyDataClasses } | undefined): Required<PolicyDataClasses> {
  const dc = policy?.data_classes;
  return {
    redact_before_model: dc?.redact_before_model === true,
    pii_columns: Array.isArray(dc?.pii_columns) && dc.pii_columns.length > 0
      ? dc.pii_columns.map((c) => String(c).trim().toLowerCase()).filter(Boolean)
      : [...DEFAULT_PII_COLUMNS],
    pii_patterns: Array.isArray(dc?.pii_patterns)
      ? dc.pii_patterns.map((p) => String(p)).filter((p) => p.length > 0 && p.length <= 200)
      : [],
  };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactCsv(text: string, colSet: Set<string>, hit: Set<string>): { text: string; count: number } {
  const lines = text.split("\n");
  if (lines.length < 2) return { text, count: 0 };

  let count = 0;
  let activeCols: string[] | null = null;
  let matchIdx: number[] = [];
  const out: string[] = [];

  for (const line of lines) {
    if (!line.trim()) {
      activeCols = null;
      matchIdx = [];
      out.push(line);
      continue;
    }
    if (!activeCols) {
      if (line.includes(",") && !/[{}=:]/.test(line)) {
        const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, "").toLowerCase());
        const isHeader = cols.length >= 2 && cols.every((c) => /^[a-z_][a-z0-9_-]*$/.test(c));
        const idx = isHeader ? cols.map((c, i) => (colSet.has(c) ? i : -1)).filter((i) => i >= 0) : [];
        if (idx.length > 0) {
          activeCols = cols;
          matchIdx = idx;
        }
      }
      out.push(line);
      continue;
    }
    const cells = line.split(",");
    if (cells.length < activeCols.length) {
      activeCols = null;
      matchIdx = [];
      out.push(line);
      continue;
    }
    for (const idx of matchIdx) {
      const val = cells[idx] ?? "";
      if (val.trim() && !val.includes("[REDACTED:pii:")) {
        const cls = activeCols[idx]!;
        cells[idx] = `[REDACTED:pii:${cls}]`;
        hit.add(cls);
        count++;
      }
    }
    out.push(cells.join(","));
  }
  return { text: out.join("\n"), count };
}

/**
 * Redact declared PII columns and custom patterns in a tool result string.
 * Returns the original string untouched when `redact_before_model` is false.
 */
export function redactToolOutputByDataClasses(
  input: string,
  rawCfg: PolicyDataClasses | undefined
): DataClassRedactionResult {
  const cfg = resolveDataClasses(rawCfg ? { data_classes: rawCfg } : undefined);
  if (!cfg.redact_before_model || !input) {
    return { text: input, redactions: 0, classesHit: [] };
  }

  let text = input;
  let redactions = 0;
  const hit = new Set<string>();
  const colSet = new Set(cfg.pii_columns);

  for (const col of cfg.pii_columns) {
    const esc = escapeRe(col);
    // JSON string field: "email": "alice@example.com"
    const jsonRe = new RegExp(`("${esc}"\\s*:\\s*)"([^"\\n]{1,256})"`, "gi");
    text = text.replace(jsonRe, (_m, prefix: string, val: string) => {
      if (val.startsWith("[REDACTED:pii:")) return `${prefix}"${val}"`;
      hit.add(col);
      redactions++;
      return `${prefix}"[REDACTED:pii:${col}]"`;
    });
    // Key/value line: email=alice@example.com or email: alice@example.com
    const kvRe = new RegExp(`((?:^|[\\s,;])${esc}\\s*[:=]\\s*)([^\\s,;"'}\\]\\n]{1,128})`, "gim");
    text = text.replace(kvRe, (_m, prefix: string, val: string) => {
      if (val.startsWith("[REDACTED:pii:")) return `${prefix}${val}`;
      hit.add(col);
      redactions++;
      return `${prefix}[REDACTED:pii:${col}]`;
    });
  }

  // CSV column redaction (when first line looks like a CSV header matching a declared column)
  const csv = redactCsv(text, colSet, hit);
  text = csv.text;
  redactions += csv.count;

  // Custom bounded regex patterns
  for (let i = 0; i < cfg.pii_patterns.length; i++) {
    const pat = cfg.pii_patterns[i]!;
    try {
      const re = new RegExp(pat, "g");
      text = text.replace(re, (m) => {
        if (m.startsWith("[REDACTED:pii:")) return m;
        hit.add(`pattern_${i + 1}`);
        redactions++;
        return `[REDACTED:pii:pattern_${i + 1}]`;
      });
    } catch {
      // Invalid pattern is ignored at runtime; surface lint warns separately.
    }
  }

  return { text, redactions, classesHit: [...hit].sort() };
}
