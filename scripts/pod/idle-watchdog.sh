#!/usr/bin/env bash
# Runs ON the pod (nohup). Stops the pod after FOS_IDLE_MINUTES with no GPU load and no Ollama connections,
# or after FOS_MAX_HOURS regardless, so a forgotten pod stops billing. RunPod injects RUNPOD_POD_ID.
# Usage on pod: nohup bash idle-watchdog.sh >/var/log/fos-watchdog.log 2>&1 &
# Set FOS_DRY_RUN=1 to log instead of stopping. FOS_ACTION=stop (keeps volume) or remove (deletes pod).
set -u
IDLE_S="${FOS_IDLE_SECONDS:-$(( ${FOS_IDLE_MINUTES:-20} * 60 ))}"; MAX_H="${FOS_MAX_HOURS:-8}"; POLL="${FOS_POLL_SECONDS:-30}"
GPU_BUSY="${FOS_GPU_BUSY_PCT:-5}"; ACTION="${FOS_ACTION:-stop}"; PORT="${FOS_OLLAMA_PORT:-11434}"
start=$(date +%s); last_active=$start

busy() {
  local util conns
  util="$(nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits 2>/dev/null | sort -n | tail -1)"
  conns="$(ss -Htn state established "( sport = :$PORT )" 2>/dev/null | wc -l)"
  [ "${util:-0}" -ge "$GPU_BUSY" ] || [ "${conns:-0}" -gt 0 ]
}
halt() {
  echo "$(date -u +%FT%TZ) watchdog: $1; action=$ACTION pod=${RUNPOD_POD_ID:-unset}"
  [ "${FOS_DRY_RUN:-0}" = 1 ] && { echo "dry run: not stopping"; exit 0; }
  [ -n "${RUNPOD_POD_ID:-}" ] || { echo "RUNPOD_POD_ID unset: cannot stop pod" >&2; exit 1; }
  runpodctl "$ACTION" pod "$RUNPOD_POD_ID"; exit $?
}
while sleep "$POLL"; do
  now=$(date +%s)
  busy && last_active=$now
  [ $(( now - start )) -ge $(( MAX_H * 3600 )) ] && halt "max runtime ${MAX_H}h reached"
  [ $(( now - last_active )) -ge "$IDLE_S" ] && halt "idle for ${IDLE_S}s"
done
