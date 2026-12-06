#!/usr/bin/env bash
# As run, B was the operator's bench-runs directory under $HOME (the only change from the script as run).
B="${BENCH_RUNS_DIR:-$HOME/gnomon-bench-runs}"
# Every 10 s: time, llama-server id_task, is_processing, and every client connection to :18080 with its pid/comm.
while true; do
  s=$(curl -s -m3 127.0.0.1:18080/slots | python3 -c "import json,sys;d=json.load(sys.stdin)[0];print(d['id_task'],d['is_processing'])" 2>/dev/null || echo "NA NA")
  c=$(ss -tnp 2>/dev/null | awk '$5 ~ /:18080$/ {print $6}' | grep -o 'pid=[0-9]*' | sort -u | while read p; do pid=${p#pid=}; echo "$pid:$(cat /proc/$pid/comm 2>/dev/null)"; done | tr '\n' ',')
  echo "$(date -Is) $s $c" >> $B/slot_samples.log
  sleep 10
done
