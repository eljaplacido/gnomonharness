#!/usr/bin/env bash
# Incremental, cursor-safe exporter from `gnomon audit export --format otlp`
# to an OpenTelemetry Collector OTLP/HTTP endpoint.
#
# Refuses to send or advance the cursor if `gnomon audit export` exits non-zero
# (e.g. exit 2 on tampered, unsealed, or malformed evidence).
set -euo pipefail

DIR="."
TRAIL=""
CURSOR_FILE=""
ENDPOINT="${OTEL_EXPORTER_OTLP_ENDPOINT:-http://127.0.0.1:4318}"
GNOMON_BIN="${GNOMON_BIN:-gnomon}"
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: export-to-otel.sh --trail <trail-stem> [options]

Options:
  --dir <path>           Project directory containing .gnomon/ (default: .)
  --trail <trail-stem>   Audit trail stem to export (without .jsonl)
  --cursor-file <path>   File storing exclusive cursor (<trail>:<seq>)
  --endpoint <url>       OTLP/HTTP base URL (default: $OTEL_EXPORTER_OTLP_ENDPOINT or http://127.0.0.1:4318)
  --gnomon-bin <path>    gnomon binary (default: $GNOMON_BIN or gnomon)
  --dry-run              Verify and prepare payload without posting or advancing cursor
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --trail) TRAIL="$2"; shift 2 ;;
    --cursor-file) CURSOR_FILE="$2"; shift 2 ;;
    --endpoint) ENDPOINT="$2"; shift 2 ;;
    --gnomon-bin) GNOMON_BIN="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$TRAIL" ]]; then
  echo "ERROR: --trail <trail-stem> is required" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
PAYLOAD="$TMP_DIR/otlp.json"
SUMMARY="$TMP_DIR/summary.json"

CMD=("$GNOMON_BIN" audit export --format otlp --dir "$DIR")
if [[ -n "$CURSOR_FILE" && -s "$CURSOR_FILE" ]]; then
  CURSOR="$(tr -d '[:space:]' < "$CURSOR_FILE")"
  CMD+=(--since "$CURSOR")
else
  CMD+=(--trail "$TRAIL")
fi

# Never advance cursor or send if verification fails (exit 2).
"${CMD[@]}" > "$PAYLOAD" 2> "$SUMMARY"

if [[ ! -s "$PAYLOAD" ]]; then
  echo "ERROR: empty OTLP payload from gnomon audit export" >&2
  cat "$SUMMARY" >&2 || true
  exit 2
fi

NEXT_CURSOR="$(python3 - "$SUMMARY" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
trails = data.get("trails") or []
if len(trails) != 1:
    sys.exit(0)
t = trails[0]
head = t.get("head") or {}
if "session" in t and "seq" in head:
    print(f"{t['session']}:{head['seq']}")
PY
)"

BYTES="$(wc -c < "$PAYLOAD" | tr -d ' ')"
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "DRY RUN OK: verified OTLP payload (${BYTES} bytes), next cursor=${NEXT_CURSOR:-none}"
  exit 0
fi

POST_URL="${ENDPOINT%/}/v1/traces"
curl -fsS -X POST \
  -H "Content-Type: application/json" \
  --data-binary "@$PAYLOAD" \
  "$POST_URL" > /dev/null

if [[ -n "$CURSOR_FILE" && -n "$NEXT_CURSOR" ]]; then
  mkdir -p "$(dirname "$CURSOR_FILE")"
  printf '%s\n' "$NEXT_CURSOR" > "$CURSOR_FILE.tmp"
  mv "$CURSOR_FILE.tmp" "$CURSOR_FILE"
fi

echo "Exported ${BYTES} bytes to ${POST_URL}; cursor=${NEXT_CURSOR:-unchanged}"
