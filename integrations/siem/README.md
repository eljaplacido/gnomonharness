# Gnomon → OpenTelemetry / SIEM Quickstart

Pairs with offline `gnomon audit export --format otlp` (PR `#416`, CONTRACTS §66):

- **Prompt-free & metadata-only:** configured labels (`session`, `model`, `role`, `endpoint`) are SHA-256 hashed; prompts, file contents, and tool outputs never leave the machine.
- **Offline verification first:** `gnomon audit export` verifies the full hash chain and seal before writing anything to stdout. On tamper or invalid evidence it exits **`2`** with empty stdout, and `export-to-otel.sh` refuses to send or advance the cursor.

## 1. Run an OpenTelemetry Collector

```bash
otelcol-contrib --config integrations/siem/otel-collector-gnomon.yaml
```

The starter config receives OTLP/HTTP on `127.0.0.1:4318` and includes commented exporter templates for **Jaeger**, **Grafana Tempo**, **Datadog**, **Splunk HEC**, and **Microsoft Sentinel / Azure Monitor**.

## 2. Export One Verified Trail Incrementally

```bash
# Dry-run first (verifies chain, prints payload size, does not send or move cursor)
integrations/siem/export-to-otel.sh \
  --dir /path/to/project \
  --trail task-2026-12-26T00-00-00-000Z-1234 \
  --cursor-file /var/lib/gnomon/export.cursor \
  --dry-run

# Send to local collector (or set OTEL_EXPORTER_OTLP_ENDPOINT)
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 \
integrations/siem/export-to-otel.sh \
  --dir /path/to/project \
  --trail task-2026-12-26T00-00-00-000Z-1234 \
  --cursor-file /var/lib/gnomon/export.cursor
```

On exit `0`, the script writes `<trail>:<head.seq>` to the cursor file so the next run exports strictly newer records (`--since`). On exit `2` (tampered or unsealed trail) or HTTP failure, the cursor file is **never** modified.
