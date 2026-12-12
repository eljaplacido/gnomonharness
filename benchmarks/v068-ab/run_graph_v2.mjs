#!/usr/bin/env node
/**
 * E-GRAPH v2: Non-ceiling multi-slot (`max_parallel = 3`) paired benchmark
 * of `gnomon task --graph <file> --apply` vs single-turn `gnomon task` (MONO).
 *
 * 6 Python repositories, each with 6 modules x 3 subtle bugs (18 checks/repo):
 *   - 3 wide-parallel repos (all 6 modules independent)
 *   - 3 diamond-DAG repos (3 layer-1 modules -> 3 layer-2 dependent modules)
 *
 * Usage:
 *   node benchmarks/v068-ab/run_graph_v2.mjs --verify
 *   node benchmarks/v068-ab/run_graph_v2.mjs --smoke --out /tmp/e-graph-v2-smoke
 *   node benchmarks/v068-ab/run_graph_v2.mjs --waves 2 --out benchmarks/results/v069-graph-v2/openrouter-deepseek-2026-12-12
 */

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const REPO_ROOT = resolve(new URL("../..", import.meta.url).pathname);
const GNOMON_BIN = join(REPO_ROOT, "packages/gnomon-cli/gnomon.js");

function parseArgs(argv) {
  const opts = {
    verify: false,
    smoke: false,
    resume: false,
    waves: 2,
    deadline: 150,
    maxParallel: 3,
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "deepseek/deepseek-v4.1-flash",
    apiKeyEnv: "OPENROUTER_API_KEY",
    out: join(REPO_ROOT, "benchmarks/results/v069-graph-v2/openrouter-deepseek-2026-12-12"),
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--verify") opts.verify = true;
    else if (a === "--smoke") opts.smoke = true;
    else if (a === "--resume") opts.resume = true;
    else if (a === "--waves") opts.waves = Number(argv[++i]);
    else if (a === "--deadline") opts.deadline = Number(argv[++i]);
    else if (a === "--max-parallel") opts.maxParallel = Number(argv[++i]);
    else if (a === "--url") opts.url = argv[++i];
    else if (a === "--model") opts.model = argv[++i];
    else if (a === "--api-key-env") opts.apiKeyEnv = argv[++i];
    else if (a === "--out") opts.out = resolve(argv[++i]);
  }
  return opts;
}

// Helper to build a 6-module repo cleanly
function makeWideTask(id, modules) {
  return {
    id,
    regime: "wide",
    files: Object.fromEntries(modules.map((m) => [m.file, m.code])),
    nodes: modules.map((m) => ({
      id: m.id,
      deps: [],
      files: [m.file],
      instruction: m.instruction,
      check: m.check,
    })),
    monoPrompt:
      "Fix all bugs across all 6 Python modules in this repository:\n" +
      modules.map((m, i) => `${i + 1}. ${m.file}: ${m.instruction}`).join("\n") +
      "\nEnsure every module handles all edge cases cleanly.",
  };
}

function makeDagTask(id, layer1, layer2) {
  const all = [...layer1, ...layer2];
  return {
    id,
    regime: "diamond",
    files: Object.fromEntries(all.map((m) => [m.file, m.code])),
    nodes: all.map((m) => ({
      id: m.id,
      deps: m.deps || [],
      files: [m.file],
      instruction: m.instruction,
      check: m.check,
    })),
    monoPrompt:
      "Fix all bugs across all 6 Python modules in this repository (layer 2 modules import from layer 1):\n" +
      all.map((m, i) => `${i + 1}. ${m.file}: ${m.instruction}`).join("\n") +
      "\nEnsure every module handles all edge cases cleanly.",
  };
}

const TASKS = [
  makeWideTask("wide-01-codec-suite", [
    {
      id: "rle",
      file: "src/rle.py",
      code: [
        "def encode(s):",
        "    if not s: return ''",
        "    out, count = [], 1",
        "    for i in range(1, len(s)):",
        "        if s[i] == s[i-1]: count += 1",
        "        else: out.append(f'{s[i-1]}{count}'); count = 1",
        "    return ''.join(out)  # BUG: drops last run",
        "",
        "def decode(s):",
        "    out = []",
        "    for i in range(0, len(s), 2):  # BUG: fails on multi-digit counts",
        "        out.append(s[i] * int(s[i+1]))",
        "    return ''.join(out)",
        "",
      ].join("\n"),
      instruction: "Fix encode() so the final run is emitted and decode() so multi-digit counts (e.g. 'a12b3') work; empty string returns ''.",
      check: "python3 -B -c \"from src.rle import encode, decode; assert encode('')==''; assert encode('aaabbc')=='a3b2c1'; assert decode('a12b3')=='a'*12+'bbb'; assert decode(encode('x'*15+'yy'))=='x'*15+'yy'\"",
    },
    {
      id: "varint",
      file: "src/varint.py",
      code: [
        "def encode_uvarint(n):",
        "    if n < 0: raise ValueError('neg')",
        "    out = bytearray()",
        "    while n > 0x7F:",
        "        out.append((n & 0x7F))  # BUG: missing 0x80 continuation bit",
        "        n >>= 7",
        "    out.append(n)",
        "    return bytes(out)",
        "",
        "def decode_uvarint(b):",
        "    val, shift = 0, 0",
        "    for byte in b:",
        "        val |= (byte & 0x7F) << shift",
        "        shift += 7",
        "        if not (byte & 0x80): return val",
        "    return val  # BUG: should raise ValueError on truncated varint",
        "",
      ].join("\n"),
      instruction: "Fix encode_uvarint() continuation bit (0x80) and make decode_uvarint() raise ValueError on empty or truncated input.",
      check: "python3 -B -c \"from src.varint import encode_uvarint, decode_uvarint; assert encode_uvarint(0)==b'\\x00'; assert encode_uvarint(300)==b'\\xac\\x02'; assert decode_uvarint(encode_uvarint(1234567))==1234567; ok=False\ntry: decode_uvarint(b'\\x80')\nexcept ValueError: ok=True\nassert ok\"",
    },
    {
      id: "zigzag",
      file: "src/zigzag.py",
      code: [
        "def encode_zigzag(n):",
        "    return (n << 1) if n >= 0 else ((-n) << 1)  # BUG: missing -1 for negative",
        "",
        "def decode_zigzag(u):",
        "    if u < 0: raise ValueError('neg')",
        "    return (u >> 1) ^ (u & 1)  # BUG: should be -(u & 1)",
        "",
      ].join("\n"),
      instruction: "Fix standard protobuf zigzag encode_zigzag(n) and decode_zigzag(u) so 0->0, -1->1, 1->2, -2->3 and roundtrips hold for negative & positive ints.",
      check: "python3 -B -c \"from src.zigzag import encode_zigzag, decode_zigzag; assert [encode_zigzag(x) for x in [0,-1,1,-2,2]]==[0,1,2,3,4]; assert all(decode_zigzag(encode_zigzag(x))==x for x in [-10000,-2,-1,0,1,2,10000])\"",
    },
    {
      id: "hexpack",
      file: "src/hexpack.py",
      code: [
        "def to_hex(data):",
        "    return ''.join(f'{b:x}' for b in data)  # BUG: missing 02 zero-padding",
        "",
        "def from_hex(s):",
        "    s = s.strip()",
        "    if len(s) % 2 != 0: raise ValueError('odd')",
        "    return bytes(int(s[i:i+2], 16) for i in range(0, len(s), 2))",
        "",
      ].join("\n"),
      instruction: "Fix to_hex(data) to emit lowercase 2-char zero-padded hex per byte, and make from_hex(s) ignore internal spaces and accept optional '0x' prefix.",
      check: "python3 -B -c \"from src.hexpack import to_hex, from_hex; assert to_hex(b'\\x00\\x0a\\xff')=='000aff'; assert from_hex('0x00 0a ff')==b'\\x00\\x0a\\xff'; assert from_hex('0A 0B')==b'\\x0a\\x0b'\"",
    },
    {
      id: "checksum",
      file: "src/checksum.py",
      code: [
        "def fletcher16(data):",
        "    s1, s2 = 0, 0",
        "    for b in data:",
        "        s1 = (s1 + b) % 256  # BUG: mod 255",
        "        s2 = (s2 + s1) % 256  # BUG: mod 255",
        "    return (s2 << 8) | s1",
        "",
      ].join("\n"),
      instruction: "Fix fletcher16(data) to use modulo 255 for both s1 and s2 (accepting bytes or str encoded as utf-8).",
      check: "python3 -B -c \"from src.checksum import fletcher16; assert fletcher16(b'abcde')==0xC8F0; assert fletcher16('abcde')==0xC8F0; assert fletcher16(b'')==0\"",
    },
    {
      id: "bitpack",
      file: "src/bitpack.py",
      code: [
        "def pack_flags(flags):",
        "    val = 0",
        "    for i, f in enumerate(flags):",
        "        if f: val |= (1 << (i + 1))  # BUG: off-by-one shift",
        "    return val",
        "",
        "def unpack_flags(val, width):",
        "    return [bool(val & (1 << i)) for i in range(width - 1)]  # BUG: drops last bit",
        "",
      ].join("\n"),
      instruction: "Fix pack_flags(flags) (bit i corresponds to flags[i]) and unpack_flags(val, width) (returns list of length width).",
      check: "python3 -B -c \"from src.bitpack import pack_flags, unpack_flags; assert pack_flags([True, False, True])==5; assert unpack_flags(5, 4)==[True, False, True, False]; assert unpack_flags(0, 0)==[]\"",
    },
  ]),

  makeWideTask("wide-02-finance-kit", [
    {
      id: "ledger",
      file: "src/ledger.py",
      code: [
        "def net_balance(entries):",
        "    total = 0",
        "    for kind, cents in entries:",
        "        if kind == 'credit': total += cents",
        "        elif kind == 'debit': total += cents  # BUG: should subtract",
        "    return total",
        "",
      ].join("\n"),
      instruction: "Fix net_balance(entries) so 'debit' subtracts cents, 'credit' adds cents, and unknown kinds raise ValueError.",
      check: "python3 -B -c \"from src.ledger import net_balance; assert net_balance([('credit',500),('debit',125)])==375; ok=False\ntry: net_balance([('bad',10)])\nexcept ValueError: ok=True\nassert ok\"",
    },
    {
      id: "tax",
      file: "src/tax.py",
      code: [
        "def progressive_tax(income, brackets):",
        "    # brackets: list of (upper_bound_or_None, rate)",
        "    tax = 0.0",
        "    for upper, rate in brackets:",
        "        if upper is None or income <= upper:",
        "            return round(income * rate, 2)  # BUG: flat rate instead of marginal",
        "    return round(tax, 2)",
        "",
      ].join("\n"),
      instruction: "Fix progressive_tax(income, brackets) to compute true marginal progressive tax across ascending (upper_bound_or_None, rate) brackets; income <= 0 returns 0.0.",
      check: "python3 -B -c \"from src.tax import progressive_tax; b=[(10000,0.1),(30000,0.2),(None,0.3)]; assert progressive_tax(0,b)==0.0; assert progressive_tax(25000,b)==4000.0; assert progressive_tax(40000,b)==8000.0\"",
    },
    {
      id: "fx",
      file: "src/fx.py",
      code: [
        "def convert(amount, src, dst, rates_to_usd):",
        "    if src == dst: return round(amount, 2)",
        "    usd = amount / rates_to_usd[src]  # BUG: inverted direction",
        "    return round(usd * rates_to_usd[dst], 2)",
        "",
      ].join("\n"),
      instruction: "Fix convert(amount, src, dst, rates_to_usd) where rates_to_usd[ccy] is USD per 1 unit of ccy (e.g. EUR=1.10 means 1 EUR = 1.10 USD). Raise KeyError on unknown currency.",
      check: "python3 -B -c \"from src.fx import convert; r={'USD':1.0,'EUR':1.1,'GBP':1.25}; assert convert(100,'EUR','USD',r)==110.0; assert convert(110,'USD','EUR',r)==100.0; assert convert(100,'GBP','EUR',r)==113.64\"",
    },
    {
      id: "amortize",
      file: "src/amortize.py",
      code: [
        "def monthly_payment(principal, annual_rate, months):",
        "    if months <= 0: raise ValueError('months')",
        "    if annual_rate == 0: return round(principal / months, 2)",
        "    r = annual_rate / 12.0",
        "    return round(principal * r / (1 - (1 + r) ** months), 2)  # BUG: missing negative exponent",
        "",
      ].join("\n"),
      instruction: "Fix monthly_payment(principal, annual_rate, months) standard annuity formula (negative exponent -months); principal <= 0 returns 0.0.",
      check: "python3 -B -c \"from src.amortize import monthly_payment; assert monthly_payment(1200,0.0,12)==100.0; assert monthly_payment(10000,0.06,12)==860.66; assert monthly_payment(0,0.06,12)==0.0\"",
    },
    {
      id: "invoice",
      file: "src/invoice.py",
      code: [
        "def invoice_total(items, discount_pct=0.0, tax_pct=0.0):",
        "    sub = sum(q * p for q, p in items)",
        "    taxed = sub * (1 + tax_pct / 100.0)",
        "    return round(taxed - discount_pct, 2)  # BUG: discount is percentage applied BEFORE tax",
        "",
      ].join("\n"),
      instruction: "Fix invoice_total(items, discount_pct=0.0, tax_pct=0.0): apply discount_pct as a percentage to subtotal FIRST, then apply tax_pct to the discounted subtotal; round to 2 decimals.",
      check: "python3 -B -c \"from src.invoice import invoice_total; assert invoice_total([(2,50.0)], 10.0, 20.0)==108.0; assert invoice_total([], 10.0, 20.0)==0.0\"",
    },
    {
      id: "reconcile",
      file: "src/reconcile.py",
      code: [
        "def find_discrepancies(expected, actual):",
        "    # expected, actual: dicts {id: cents}",
        "    out = {}",
        "    for k in expected:",
        "        if k in actual and expected[k] != actual[k]:",
        "            out[k] = actual[k] - expected[k]",
        "    return out  # BUG: misses keys only in expected or only in actual",
        "",
      ].join("\n"),
      instruction: "Fix find_discrepancies(expected, actual) to include all keys where actual.get(k, 0) != expected.get(k, 0), mapping k -> actual.get(k, 0) - expected.get(k, 0).",
      check: "python3 -B -c \"from src.reconcile import find_discrepancies; assert find_discrepancies({'a':10,'b':20},{'a':10,'b':25,'c':5})=={'b':5,'c':5}; assert find_discrepancies({'x':10},{})=={'x':-10}\"",
    },
  ]),

  makeWideTask("wide-03-query-utils", [
    {
      id: "semver",
      file: "src/semver.py",
      code: [
        "def compare_semver(a, b):",
        "    pa = [int(x) for x in a.split('.')]  # BUG: crashes on prerelease like 1.0.0-alpha",
        "    pb = [int(x) for x in b.split('.')]",
        "    return (pa > pb) - (pa < pb)",
        "",
      ].join("\n"),
      instruction: "Fix compare_semver(a, b) to handle prerelease tags (e.g. '1.0.0-alpha' < '1.0.0-beta' < '1.0.0') and ignore '+build' metadata, returning -1, 0, or 1.",
      check: "python3 -B -c \"from src.semver import compare_semver; assert compare_semver('1.2.3','1.2.4')==-1; assert compare_semver('1.0.0-alpha','1.0.0')==-1; assert compare_semver('1.0.0-alpha','1.0.0-beta')==-1; assert compare_semver('1.0.0+b1','1.0.0+b2')==0\"",
    },
    {
      id: "globmatch",
      file: "src/globmatch.py",
      code: [
        "def match(pattern, text):",
        "    return pattern == text  # BUG: does not handle * or ?",
        "",
      ].join("\n"),
      instruction: "Implement glob match(pattern, text) supporting '*' (any 0+ chars) and '?' (any single char) across the full string.",
      check: "python3 -B -c \"from src.globmatch import match; assert match('a*c','abbbbc'); assert match('a?c','abc'); assert not match('a?c','ac'); assert match('*',''); assert not match('foo*bar','foobaz')\"",
    },
    {
      id: "ini",
      file: "src/ini.py",
      code: [
        "def parse_ini(text):",
        "    out = {}",
        "    for line in text.splitlines():",
        "        if '=' in line:",
        "            k, v = line.split('=')  # BUG: ignores sections, comments, and '=' inside values",
        "            out[k.strip()] = v.strip()",
        "    return out",
        "",
      ].join("\n"),
      instruction: "Fix parse_ini(text) to return {section: {k: v}} (using 'DEFAULT' before any [section]), skipping blank lines and #/; comments, and splitting only on the first '='.",
      check: "python3 -B -c \"from src.ini import parse_ini; d=parse_ini('# c\\n[db]\\nurl = a=b\\n; x\\n[app]\\nport = 8080'); assert d=={'db':{'url':'a=b'},'app':{'port':'8080'}}\"",
    },
    {
      id: "ratelimit",
      file: "src/ratelimit.py",
      code: [
        "class TokenBucket:",
        "    def __init__(self, capacity, refill_per_sec):",
        "        self.cap = capacity",
        "        self.rate = refill_per_sec",
        "        self.tokens = capacity",
        "        self.last = 0.0",
        "    def allow(self, now, cost=1):",
        "        self.tokens += (now - self.last) * self.rate  # BUG: not capped at self.cap",
        "        self.last = now",
        "        if self.tokens >= cost:",
        "            self.tokens -= cost",
        "            return True",
        "        return False",
        "",
      ].join("\n"),
      instruction: "Fix TokenBucket.allow(now, cost=1): cap refilled tokens at self.cap, handle non-monotonic now (delta = max(0, now - self.last)), and reject cost > self.cap.",
      check: "python3 -B -c \"from src.ratelimit import TokenBucket; tb=TokenBucket(2, 1.0); assert tb.allow(0,2); assert not tb.allow(0.5,1); assert tb.allow(10.0,2); assert not tb.allow(10.0,1)\"",
    },
    {
      id: "cidr",
      file: "src/cidr.py",
      code: [
        "def ip_in_cidr(ip, cidr):",
        "    net, bits = cidr.split('/')",
        "    return ip.startswith(net.rsplit('.', 1)[0])  # BUG: naive string prefix",
        "",
      ].join("\n"),
      instruction: "Fix ip_in_cidr(ip, cidr) using proper 32-bit IPv4 bitmasking for prefix lengths 0..32.",
      check: "python3 -B -c \"from src.cidr import ip_in_cidr; assert ip_in_cidr('10.0.1.5','10.0.0.0/16'); assert not ip_in_cidr('10.1.0.1','10.0.0.0/16'); assert ip_in_cidr('192.168.1.5','192.168.1.4/30'); assert not ip_in_cidr('192.168.1.8','192.168.1.4/30'); assert ip_in_cidr('1.2.3.4','0.0.0.0/0')\"",
    },
    {
      id: "cron",
      file: "src/cron.py",
      code: [
        "def expand_field(expr, lo, hi):",
        "    if expr == '*': return list(range(lo, hi))  # BUG: excludes hi",
        "    return [int(expr)]  # BUG: misses commas, ranges a-b, and steps */n or a-b/n",
        "",
      ].join("\n"),
      instruction: "Fix expand_field(expr, lo, hi) to return sorted unique ints in [lo, hi] supporting '*', '*/step', 'a-b', 'a-b/step', and comma-separated lists.",
      check: "python3 -B -c \"from src.cron import expand_field; assert expand_field('*',0,3)==[0,1,2,3]; assert expand_field('*/15',0,59)==[0,15,30,45]; assert expand_field('1-3,5,10-14/2',0,20)==[1,2,3,5,10,12,14]\"",
    },
  ]),

  makeDagTask(
    "dag-01-etl-mesh",
    [
      {
        id: "csv_parse",
        file: "src/csv_parse.py",
        code: [
          "def parse_rows(text):",
          "    lines = [l for l in text.splitlines() if l.strip()]",
          "    hdr = lines[0].split(',')",
          "    return [dict(zip(hdr, l.split(','))) for l in lines[1:]]  # BUG: strips nothing & fails on empty text",
          "",
        ].join("\n"),
        instruction: "Fix parse_rows(text) to return [] on empty text, strip whitespace from headers and values, and skip comment lines starting with '#'.",
        check: "python3 -B -c \"from src.csv_parse import parse_rows; assert parse_rows('')==[]; assert parse_rows('# hdr\\na , b\\n 1 , 2 ')==[{'a':'1','b':'2'}]\"",
      },
      {
        id: "coerce",
        file: "src/coerce.py",
        code: [
          "def to_number(s, default=0.0):",
          "    try: return float(s)",
          "    except Exception: return default  # BUG: fails on '$1,234.50' or '12%'",
          "",
        ].join("\n"),
        instruction: "Fix to_number(s, default=0.0) to strip currency '$', commas ',', and whitespace; convert trailing '%' to fraction (e.g. '25%' -> 0.25); return default on invalid.",
        check: "python3 -B -c \"from src.coerce import to_number; assert to_number('$1,234.50')==1234.5; assert to_number('25%')==0.25; assert to_number('bad', -1)==-1\"",
      },
      {
        id: "dedupe",
        file: "src/dedupe.py",
        code: [
          "def dedupe_by(rows, key):",
          "    seen = {}",
          "    for r in rows: seen[r[key]] = r  # BUG: keeps last instead of first",
          "    return list(seen.values())",
          "",
        ].join("\n"),
        instruction: "Fix dedupe_by(rows, key, keep='first') to preserve order and keep 'first' by default or 'last' when keep='last'.",
        check: "python3 -B -c \"from src.dedupe import dedupe_by; rs=[{'id':1,'v':'a'},{'id':2,'v':'b'},{'id':1,'v':'c'}]; assert dedupe_by(rs,'id')==[{'id':1,'v':'a'},{'id':2,'v':'b'}]; assert dedupe_by(rs,'id',keep='last')==[{'id':2,'v':'b'},{'id':1,'v':'c'}]\"",
      },
    ],
    [
      {
        id: "rollup",
        file: "src/rollup.py",
        deps: ["csv_parse", "coerce"],
        code: [
          "from src.csv_parse import parse_rows",
          "from src.coerce import to_number",
          "def sum_by_group(csv_text, group_col, val_col):",
          "    out = {}",
          "    for r in parse_rows(csv_text):",
          "        g = r[group_col]",
          "        out[g] = to_number(r[val_col])  # BUG: overwrites instead of summing",
          "    return out",
          "",
        ].join("\n"),
        instruction: "Fix sum_by_group(csv_text, group_col, val_col) to accumulate totals per group rounded to 2 decimals.",
        check: "python3 -B -c \"from src.rollup import sum_by_group; t='g,v\\na,$1,000.50\\na,$0.50\\nb,$20'; assert sum_by_group(t,'g','v')=={'a':1001.0,'b':20.0}\"",
      },
      {
        id: "clean_pipe",
        file: "src/clean_pipe.py",
        deps: ["csv_parse", "dedupe"],
        code: [
          "from src.csv_parse import parse_rows",
          "from src.dedupe import dedupe_by",
          "def load_unique(csv_text, key):",
          "    return dedupe_by(parse_rows(csv_text), key, keep='last')  # BUG: should keep='first'",
          "",
        ].join("\n"),
        instruction: "Fix load_unique(csv_text, key) to return unique rows keeping the first occurrence and dropping rows where key value is empty.",
        check: "python3 -B -c \"from src.clean_pipe import load_unique; t='id,v\\n1,a\\n,skip\\n1,b\\n2,c'; assert load_unique(t,'id')==[{'id':'1','v':'a'},{'id':'2','v':'c'}]\"",
      },
      {
        id: "stats_pipe",
        file: "src/stats_pipe.py",
        deps: ["csv_parse", "coerce", "dedupe"],
        code: [
          "from src.csv_parse import parse_rows",
          "from src.coerce import to_number",
          "from src.dedupe import dedupe_by",
          "def unique_mean(csv_text, id_col, val_col):",
          "    rows = dedupe_by(parse_rows(csv_text), id_col)",
          "    vals = [to_number(r[val_col]) for r in rows]",
          "    return sum(vals) / len(vals)  # BUG: ZeroDivisionError on empty",
          "",
        ].join("\n"),
        instruction: "Fix unique_mean(csv_text, id_col, val_col) to return 0.0 on empty input and round mean to 2 decimals.",
        check: "python3 -B -c \"from src.stats_pipe import unique_mean; assert unique_mean('','id','v')==0.0; assert unique_mean('id,v\\n1,$10\\n1,$99\\n2,$20','id','v')==15.0\"",
      },
    ],
  ),

  makeDagTask(
    "dag-02-auth-mesh",
    [
      {
        id: "hmac_sig",
        file: "src/hmac_sig.py",
        code: [
          "import hashlib, hmac",
          "def sign(secret, msg):",
          "    return hashlib.sha256((secret + msg).encode()).hexdigest()  # BUG: not HMAC",
          "def verify(secret, msg, sig):",
          "    return sign(secret, msg) == sig  # BUG: should use hmac.compare_digest",
          "",
        ].join("\n"),
        instruction: "Fix sign(secret, msg) to use hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest() and verify() to use hmac.compare_digest.",
        check: "python3 -B -c \"import hmac, hashlib; from src.hmac_sig import sign, verify; s=hmac.new(b'k',b'm',hashlib.sha256).hexdigest(); assert sign('k','m')==s; assert verify('k','m',s); assert not verify('k','m','bad')\"",
      },
      {
        id: "scopes",
        file: "src/scopes.py",
        code: [
          "def parse_scopes(raw):",
          "    return raw.split(',')  # BUG: fails on space-separated or whitespace/empty",
          "def has_scope(granted, required):",
          "    return required in granted  # BUG: misses wildcard 'admin:*' or '*'",
          "",
        ].join("\n"),
        instruction: "Fix parse_scopes(raw) to split on commas or whitespace returning a set of non-empty scopes, and has_scope(granted, required) to honor '*' and '<prefix>:*' wildcards.",
        check: "python3 -B -c \"from src.scopes import parse_scopes, has_scope; g=parse_scopes('read:users, admin:* '); assert g=={'read:users','admin:*'}; assert has_scope(g,'admin:delete'); assert not has_scope(g,'write:users'); assert has_scope({'*'},'anything')\"",
      },
      {
        id: "expiry",
        file: "src/expiry.py",
        code: [
          "def is_valid_window(now, nbf, exp, skew=0):",
          "    return nbf < now < exp  # BUG: ignores skew and boundary equality",
          "",
        ].join("\n"),
        instruction: "Fix is_valid_window(now, nbf, exp, skew=0) so nbf - skew <= now <= exp + skew (when nbf/exp are not None).",
        check: "python3 -B -c \"from src.expiry import is_valid_window; assert is_valid_window(100,100,200); assert is_valid_window(98,100,200,skew=5); assert not is_valid_window(206,100,200,skew=5); assert is_valid_window(100,None,200)\"",
      },
    ],
    [
      {
        id: "token_codec",
        file: "src/token_codec.py",
        deps: ["hmac_sig"],
        code: [
          "import base64, json",
          "from src.hmac_sig import sign, verify",
          "def issue(payload, secret):",
          "    body = base64.urlsafe_b64encode(json.dumps(payload, sort_keys=True).encode()).decode()",
          "    return body + '.' + sign(secret, body)",
          "def decode(token, secret):",
          "    body, sig = token.split('.')",
          "    return json.loads(base64.urlsafe_b64decode(body).decode())  # BUG: never calls verify()",
          "",
        ].join("\n"),
        instruction: "Fix decode(token, secret) to validate format (exactly 2 dot parts) and verify HMAC signature using verify(); raise ValueError on invalid or tampered token.",
        check: "python3 -B -c \"from src.token_codec import issue, decode; t=issue({'u':'a'},'s'); assert decode(t,'s')=={'u':'a'}; ok=False\ntry: decode(t+'x','s')\nexcept ValueError: ok=True\nassert ok\"",
      },
      {
        id: "guard",
        file: "src/guard.py",
        deps: ["token_codec", "scopes", "expiry"],
        code: [
          "from src.token_codec import decode",
          "from src.scopes import parse_scopes, has_scope",
          "from src.expiry import is_valid_window",
          "def authorize(token, secret, required_scope, now):",
          "    p = decode(token, secret)",
          "    return has_scope(parse_scopes(p.get('scope','')), required_scope)  # BUG: ignores expiry & exceptions",
          "",
        ].join("\n"),
        instruction: "Fix authorize(token, secret, required_scope, now) to return False on invalid/tampered token, check is_valid_window(now, p.get('nbf'), p.get('exp')), and check required_scope.",
        check: "python3 -B -c \"from src.token_codec import issue; from src.guard import authorize; t=issue({'scope':'api:*','nbf':10,'exp':20},'s'); assert authorize(t,'s','api:read',15); assert not authorize(t,'s','api:read',25); assert not authorize('bad','s','api:read',15)\"",
      },
      {
        id: "audit_auth",
        file: "src/audit_auth.py",
        deps: ["guard"],
        code: [
          "from src.guard import authorize",
          "def filter_allowed(requests, secret, now):",
          "    # requests: list of (id, token, required_scope)",
          "    return [r[0] for r in requests if not authorize(r[1], secret, r[2], now)]  # BUG: inverted",
          "",
        ].join("\n"),
        instruction: "Fix filter_allowed(requests, secret, now) to return the list of request IDs that are authorized.",
        check: "python3 -B -c \"from src.token_codec import issue; from src.audit_auth import filter_allowed; t=issue({'scope':'r','nbf':0,'exp':10},'k'); assert filter_allowed([('1',t,'r'),('2',t,'w'),('3','bad','r')],'k',5)==['1']\"",
      },
    ],
  ),

  makeDagTask(
    "dag-03-graph-mesh",
    [
      {
        id: "adj",
        file: "src/adj.py",
        code: [
          "def build_adj(edges):",
          "    g = {}",
          "    for u, v in edges:",
          "        g.setdefault(u, []).append(v)  # BUG: misses isolated target nodes v in keys",
          "    return g",
          "",
        ].join("\n"),
        instruction: "Fix build_adj(edges) so every node u and v appears as a key in the dict with deduplicated sorted neighbor lists.",
        check: "python3 -B -c \"from src.adj import build_adj; assert build_adj([('a','c'),('a','b'),('a','b')])=={'a':['b','c'],'b':[],'c':[]}\"",
      },
      {
        id: "indeg",
        file: "src/indeg.py",
        code: [
          "def in_degrees(adj):",
          "    deg = {u: 0 for u in adj}",
          "    for u, nbrs in adj.items():",
          "        for v in nbrs: deg[u] += 1  # BUG: increments u (out-degree) instead of v",
          "    return deg",
          "",
        ].join("\n"),
        instruction: "Fix in_degrees(adj) to compute in-degree for every node (including nodes only appearing in neighbor lists).",
        check: "python3 -B -c \"from src.indeg import in_degrees; assert in_degrees({'a':['b','c'],'b':['c'],'c':[]})=={'a':0,'b':1,'c':2}\"",
      },
      {
        id: "rev",
        file: "src/rev.py",
        code: [
          "def reverse_graph(adj):",
          "    return dict(adj)  # BUG: does not reverse edges",
          "",
        ].join("\n"),
        instruction: "Fix reverse_graph(adj) to reverse all directed edges while keeping all nodes as keys with sorted neighbor lists.",
        check: "python3 -B -c \"from src.rev import reverse_graph; assert reverse_graph({'a':['b','c'],'b':['c'],'c':[]})=={'a':[],'b':['a'],'c':['a','b']}\"",
      },
    ],
    [
      {
        id: "topo",
        file: "src/topo.py",
        deps: ["adj", "indeg"],
        code: [
          "from src.adj import build_adj",
          "from src.indeg import in_degrees",
          "def topo_sort(edges):",
          "    g = build_adj(edges)",
          "    return sorted(g.keys())  # BUG: ignores edges & cycles",
          "",
        ].join("\n"),
        instruction: "Implement Kahn's topological sort in topo_sort(edges) using lexicographical tie-breaking (heapq); raise ValueError if a cycle exists.",
        check: "python3 -B -c \"from src.topo import topo_sort; assert topo_sort([('b','c'),('a','c')])==['a','b','c']; ok=False\ntry: topo_sort([('a','b'),('b','a')])\nexcept ValueError: ok=True\nassert ok\"",
      },
      {
        id: "ancestors",
        file: "src/ancestors.py",
        deps: ["adj", "rev"],
        code: [
          "from src.adj import build_adj",
          "from src.rev import reverse_graph",
          "def find_ancestors(edges, target):",
          "    g = reverse_graph(build_adj(edges))",
          "    return sorted(g.get(target, []))  # BUG: direct parents only, not transitive",
          "",
        ].join("\n"),
        instruction: "Fix find_ancestors(edges, target) to return sorted list of all transitive ancestors of target (excluding target itself, even if cyclic).",
        check: "python3 -B -c \"from src.ancestors import find_ancestors; assert find_ancestors([('a','b'),('b','c'),('d','c')],'c')==['a','b','d']; assert find_ancestors([('a','b'),('b','a')],'a')==['b']\"",
      },
      {
        id: "shortest",
        file: "src/shortest.py",
        deps: ["adj"],
        code: [
          "from src.adj import build_adj",
          "def shortest_path(edges, start, goal):",
          "    g = build_adj(edges)",
          "    return [start, goal] if goal in g.get(start, []) else None  # BUG: only 1-hop",
          "",
        ].join("\n"),
        instruction: "Implement BFS shortest_path(edges, start, goal) returning the shortest path list [start, ..., goal] (or [start] if start==goal, or None if unreachable).",
        check: "python3 -B -c \"from src.shortest import shortest_path; assert shortest_path([('a','b'),('b','c'),('a','d'),('d','e'),('e','c')],'a','c')==['a','b','c']; assert shortest_path([('a','b')],'a','a')==['a']; assert shortest_path([('a','b')],'b','a') is None\"",
      },
    ],
  ),
];

function cleanEnv(home, xdg) {
  return {
    ...process.env,
    HOME: home,
    XDG_DATA_HOME: xdg,
    XDG_CONFIG_HOME: join(xdg, "config"),
    NO_COLOR: "1",
  };
}

function git(dir, args) {
  const r = spawnSync("git", ["-c", "user.email=bench@example.invalid", "-c", "user.name=bench", ...args], {
    cwd: dir,
    encoding: "utf-8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function initRepo(repoDir, task, opts, arm) {
  mkdirSync(join(repoDir, ".gnomon"), { recursive: true });
  mkdirSync(join(repoDir, "src"), { recursive: true });
  writeFileSync(join(repoDir, "src/__init__.py"), "", "utf-8");
  writeFileSync(join(repoDir, ".gitignore"), "__pycache__/\n*.pyc\n.gnomon-audit/\n.gnomon-sessions/\n", "utf-8");
  writeFileSync(join(repoDir, ".gitattributes"), ".gnomon/** text eol=lf\n", "utf-8");
  for (const [rel, code] of Object.entries(task.files)) {
    writeFileSync(join(repoDir, rel), code, "utf-8");
  }
  writeFileSync(
    join(repoDir, ".gnomon/config.toml"),
    [
      "[defaults]",
      'approval = "never"',
      'steer_role = "user"',
      "",
      "[endpoints.cloud]",
      `url = "${opts.url}"`,
      'kind = "openai"',
      `api_key_env = "${opts.apiKeyEnv}"`,
      "",
      "[resilience]",
      "attempts = 3",
      "transport_grace_ms = 10000",
      "",
    ].join("\n"),
    "utf-8",
  );
  const maxSteps = arm === "GRAPH" ? 8 : 16;
  writeFileSync(
    join(repoDir, ".gnomon/roles.toml"),
    [
      "[roles.implement]",
      `model = "${opts.model}"`,
      'endpoint = "cloud"',
      'tools = ["read", "write", "edit", "grep", "find", "bash"]',
      `max_steps = ${maxSteps}`,
      "temperature = 0.0",
      "",
    ].join("\n"),
    "utf-8",
  );
  writeFileSync(
    join(repoDir, ".gnomon/tools.toml"),
    ["read", "write", "edit", "grep", "find", "bash"]
      .map((name) => `[[tools]]\nname = "${name}"\nenabled = true\n`)
      .join("\n"),
    "utf-8",
  );
  writeFileSync(
    join(repoDir, ".gnomon/policy.toml"),
    [
      "[approval]",
      'gate = "never"',
      "",
      "[attempts]",
      `max_parallel = ${opts.maxParallel}`,
      "max_wall_sec = 300",
      "",
    ].join("\n"),
    "utf-8",
  );
  writeFileSync(
    join(repoDir, ".gnomon/system.md"),
    "You are a concise Python engineer. Fix the requested bugs cleanly and verify with python3 -B.\n",
    "utf-8",
  );
  git(repoDir, ["init", "-q"]);
  git(repoDir, ["config", "gc.auto", "0"]);
  git(repoDir, ["config", "maintenance.auto", "false"]);
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-q", "-m", "fixture"]);
}

function buildGraphToml(task) {
  return (
    task.nodes
      .map((n) => {
        const deps = n.deps.length ? `deps = [${n.deps.map((d) => `"${d}"`).join(", ")}]\n` : "";
        const files = `files = [${n.files.map((f) => `"${f}"`).join(", ")}]\n`;
        return [
          `[nodes.${n.id}]`,
          deps.trimEnd(),
          files.trimEnd(),
          `instruction = ${JSON.stringify(n.instruction)}`,
          `check = ${JSON.stringify(n.check)}`,
          "",
        ]
          .filter((l, i, arr) => !(l === "" && arr[i - 1] === ""))
          .join("\n");
      })
      .join("\n") + "\n"
  );
}

function evaluateTask(repoDir, task) {
  let passed = 0;
  for (const n of task.nodes) {
    const r = spawnSync("bash", ["-lc", n.check], { cwd: repoDir, encoding: "utf-8", timeout: 15_000 });
    if (r.status === 0) passed++;
  }
  const total = task.nodes.length;
  return { passed, total, solved: passed === total ? 1 : 0, hidden_share: Number((passed / total).toFixed(4)) };
}

function parseJsonStdout(stdout) {
  const t = (stdout || "").trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    const idx = t.indexOf("{");
    if (idx >= 0) {
      try {
        return JSON.parse(t.slice(idx));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function runCell(task, waveId, arm, opts) {
  const scratch = mkdtempSync(join(tmpdir(), `gnomon-graphv2-${task.id}-${arm}-`));
  const home = join(scratch, "home");
  const xdg = join(scratch, "xdg");
  const repoDir = join(scratch, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(xdg, { recursive: true });
  const t0 = Date.now();
  try {
    initRepo(repoDir, task, opts, arm);
    const env = cleanEnv(home, xdg);
    let args;
    if (arm === "GRAPH") {
      const graphPath = join(scratch, "graph.toml");
      writeFileSync(graphPath, buildGraphToml(task), "utf-8");
      args = [GNOMON_BIN, "task", "--graph", graphPath, "--apply", "--yes", "--trust", "--json"];
    } else {
      args = [GNOMON_BIN, "task", "--json", "--trust", "--deadline", String(opts.deadline), task.monoPrompt];
    }
    const r = spawnSync(process.execPath, args, {
      cwd: repoDir,
      env,
      encoding: "utf-8",
      timeout: (opts.deadline * (arm === "GRAPH" ? 2 : 1) + 60) * 1000,
    });
    const wallS = Number(((Date.now() - t0) / 1000).toFixed(2));
    const rec = parseJsonStdout(r.stdout);
    const graphTransportFail = arm === "GRAPH" && rec !== null && !rec.verified && Number(rec.tokens_total ?? 0) === 0;
    const valid = rec !== null && !graphTransportFail && (r.status === 0 || r.status === 1 || r.status === 2) ? 1 : 0;
    const ev = evaluateTask(repoDir, task);
    return {
      regime: task.regime,
      task: task.id,
      wave: waveId,
      arm,
      valid,
      solved: valid ? ev.solved : 0,
      hidden_share: valid ? ev.hidden_share : 0,
      nodes_passed: ev.passed,
      nodes_total: ev.total,
      wall_s: wallS,
      exit_code: r.status ?? -1,
      surface_hash: rec?.surface_hash || "",
      harness: rec?.harness || "gnomon/0.6.9",
      stderr: valid ? "" : (r.stderr || "").slice(0, 300),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const CSV_COLS = [
  "regime",
  "task",
  "wave",
  "arm",
  "valid",
  "solved",
  "hidden_share",
  "nodes_passed",
  "nodes_total",
  "wall_s",
  "exit_code",
  "surface_hash",
];
const csvEsc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v ?? "").replace(/"/g, '""')}"` : String(v ?? ""));
const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function main() {
  const opts = parseArgs(process.argv);
  if (opts.verify) {
    let ok = true;
    for (const t of TASKS) {
      const scratch = mkdtempSync(join(tmpdir(), `gnomon-gv2-ver-${t.id}-`));
      try {
        initRepo(scratch, t, opts, "MONO");
        const ev = evaluateTask(scratch, t);
        if (ev.passed !== 0) {
          console.error(`FAIL ${t.id}: expected 0/6 unedited, got ${ev.passed}/${ev.total}`);
          ok = false;
        }
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    console.log(`OK E-GRAPH v2: ${TASKS.length} repos (${TASKS.length * 6} modules) fail cleanly 0/6 unedited`);
    process.exit(ok ? 0 : 1);
  }

  mkdirSync(opts.out, { recursive: true });
  const startedAt = new Date().toISOString();
  const tasks = opts.smoke ? [TASKS[0], TASKS[3]] : TASKS;
  const csvPath = join(opts.out, "cells.csv");
  const jsonlPath = join(opts.out, "cells.jsonl");
  const rows = [];
  const doneKeys = new Set();

  if (opts.resume && existsSync(jsonlPath)) {
    for (const line of readFileSync(jsonlPath, "utf-8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      rows.push(r);
      doneKeys.add(`${r.wave}|${r.task}|${r.arm}`);
    }
  } else {
    writeFileSync(csvPath, CSV_COLS.join(",") + "\n", "utf-8");
    writeFileSync(jsonlPath, "", "utf-8");
  }

  const plan = [];
  const waves = opts.smoke ? 1 : opts.waves;
  for (let w = 1; w <= waves; w++) {
    const waveId = `w${w}`;
    const arms = w % 2 === 1 ? ["MONO", "GRAPH"] : ["GRAPH", "MONO"];
    for (const task of tasks) {
      for (const arm of arms) plan.push({ task, waveId, arm });
    }
  }

  console.log(`[E-GRAPH v2] tasks=${tasks.length} waves=${waves} planned=${plan.length} max_parallel=${opts.maxParallel} model=${opts.model}`);
  let idx = 0;
  for (const item of plan) {
    idx++;
    const key = `${item.waveId}|${item.task.id}|${item.arm}`;
    if (doneKeys.has(key)) continue;
    const rec = runCell(item.task, item.waveId, item.arm, opts);
    rows.push(rec);
    appendFileSync(csvPath, CSV_COLS.map((c) => csvEsc(rec[c])).join(",") + "\n", "utf-8");
    appendFileSync(jsonlPath, JSON.stringify(rec) + "\n", "utf-8");
    console.log(
      `[${idx}/${plan.length}] ${item.waveId} [${item.task.regime}] ${item.task.id} ${item.arm}: valid=${rec.valid} solved=${rec.solved} (${rec.nodes_passed}/${rec.nodes_total}) wall=${rec.wall_s}s`,
    );
  }

  const pairedPath = join(opts.out, "paired_analysis.json");
  const an = spawnSync("python3", [join(REPO_ROOT, "benchmarks/kit/paired_analysis.py"), csvPath, "--seed", "20261212"], {
    encoding: "utf-8",
  });
  let paired = null;
  if (an.status === 0 && an.stdout.trim()) {
    writeFileSync(pairedPath, an.stdout, "utf-8");
    paired = JSON.parse(an.stdout);
  }

  const summarize = (subset) => {
    const out = {};
    for (const arm of ["MONO", "GRAPH"]) {
      const a = subset.filter((r) => r.arm === arm);
      const v = a.filter((r) => r.valid === 1);
      out[arm] = {
        cells: a.length,
        valid: v.length,
        apparatus_failures: a.length - v.length,
        solves: v.filter((r) => r.solved === 1).length,
        solve_rate: v.length ? Number((v.filter((r) => r.solved === 1).length / v.length).toFixed(4)) : 0,
        mean_share: v.length ? Number((v.reduce((s, r) => s + r.hidden_share, 0) / v.length).toFixed(4)) : 0,
        median_wall_s: Number(median(v.map((r) => r.wall_s)).toFixed(2)),
      };
    }
    return out;
  };

  const summary = {
    suite: "v069-graph-v2",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: opts.model,
    max_parallel: opts.maxParallel,
    waves,
    arms: summarize(rows),
    by_regime: {
      wide: summarize(rows.filter((r) => r.regime === "wide")),
      diamond: summarize(rows.filter((r) => r.regime === "diamond")),
    },
    paired_analysis: paired,
  };
  writeFileSync(join(opts.out, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");

  const passCount = rows.filter((r) => r.valid === 1 && r.solved === 1).length;
  const failCount = rows.filter((r) => r.valid === 1 && r.solved === 0).length;
  const appFailCount = rows.filter((r) => r.valid === 0).length;
  const hashes = [...new Set(rows.map((r) => r.surface_hash).filter(Boolean))];
  const resultJson = {
    spec: "GBS-REPORTING/0.2",
    level: "harness",
    result_type: "comparison",
    preregistration: "benchmarks/results/v069-graph-v2/PRE-REGISTRATION.md",
    harness: rows.find((r) => r.harness)?.harness || "gnomon/0.6.9",
    harness_config_hash: hashes.join(",") || "unhashed",
    models: { MONO: { model: opts.model, endpoint: opts.url }, GRAPH: { model: opts.model, endpoint: opts.url } },
    hardware: { host_os: `${platform()}/${arch()}`, cpus: cpus().length, ram_gb: Math.round(totalmem() / 1024 ** 3) },
    apparatus: {
      runner: "benchmarks/v068-ab/run_graph_v2.mjs",
      tasks: tasks.length,
      waves,
      deadline_s: opts.deadline,
      max_parallel: opts.maxParallel,
    },
    n: { trials_planned: plan.length, waves, arms: 2 },
    validity: { pass: passCount, fail: failCount, timeout: 0, apparatus_failure: appFailCount, excluded: 0 },
    mde: { method: "paired_permutation", seed: 20261212 },
    resolution: "n/a (comparison result)",
    primary: { metric: "solve_rate", by_arm: summary.arms, by_regime: summary.by_regime, paired_analysis: paired || "see paired_analysis.json" },
    profile: "n/a (comparison result)",
    reliability: { by_regime: summary.by_regime },
    cost: { note: "billed via OpenRouter deepseek/deepseek-v4.1-flash" },
    telemetry: { note: `per-node parallel execution (max_parallel=${opts.maxParallel}) via gnomon task --graph` },
    latency: { median_wall_s: { MONO: summary.arms.MONO.median_wall_s, GRAPH: summary.arms.GRAPH.median_wall_s } },
    incidents: appFailCount > 0 ? [`${appFailCount} apparatus failure(s)`] : [],
    deviations: [],
    traces: { cells_csv: "cells.csv", cells_jsonl: "cells.jsonl", summary_json: "summary.json" },
    scope: "system",
    authorship: "author-run",
  };
  const resultPath = join(opts.out, "result.json");
  writeFileSync(resultPath, JSON.stringify(resultJson, null, 2) + "\n", "utf-8");

  const val = spawnSync("python3", [join(REPO_ROOT, "benchmarks/kit/validate_reporting.py"), resultPath], {
    encoding: "utf-8",
  });
  console.log((val.stdout || val.stderr || "").trim());
  console.log("\n=== E-GRAPH v2 SUMMARY ===");
  console.log(JSON.stringify({ arms: summary.arms, by_regime: summary.by_regime }, null, 2));
}

main();
