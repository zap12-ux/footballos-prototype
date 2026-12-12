#!/usr/bin/env bash
# Open the SSH tunnel to the pod's loopback-only Ollama, then verify it. Fails loudly; never falls back.
# Usage: scripts/pod/tunnel.sh [up|down|check]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
[ -f "$here/pod.env" ] && . "$here/pod.env"
: "${FOS_POD_SSH:?set FOS_POD_SSH in scripts/pod/pod.env}"
: "${FOS_POD_SSH_PORT:?set FOS_POD_SSH_PORT}" "${FOS_TUNNEL_PORT:=11500}" "${FOS_POD_SSH_KEY:=$HOME/.ssh/id_ed25519}"
sock="${TMPDIR:-/tmp}/fos-pod-tunnel.sock"
ssh_opts=(-i "${FOS_POD_SSH_KEY/#\~/$HOME}" -p "$FOS_POD_SSH_PORT" -o ControlPath="$sock"
  -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o StrictHostKeyChecking=accept-new)

check() {
  local url="http://127.0.0.1:${FOS_TUNNEL_PORT}"
  local tags
  tags="$(curl -fsS --max-time 8 "$url/api/tags")" || { echo "FAIL: Ollama not reachable at $url (tunnel down or pod stopped). No fallback is configured." >&2; return 1; }
  if [ -n "${FOS_POD_MODEL:-}" ] && ! grep -q "\"${FOS_POD_MODEL}\"" <<<"$tags"; then
    echo "FAIL: model ${FOS_POD_MODEL} not on the pod. Run: ssh to pod, 'ollama pull ${FOS_POD_MODEL}'." >&2; return 1
  fi
  echo "OK: Ollama reachable at $url${FOS_POD_MODEL:+, model $FOS_POD_MODEL present}"
}

case "${1:-up}" in
  up)   ssh -M -f -N "${ssh_opts[@]}" -L "127.0.0.1:${FOS_TUNNEL_PORT}:127.0.0.1:11434" "$FOS_POD_SSH"; check ;;
  down) ssh -O exit "${ssh_opts[@]}" "$FOS_POD_SSH" 2>/dev/null && echo "tunnel closed" || echo "no tunnel open" ;;
  check) check ;;
  *) echo "usage: $0 [up|down|check]" >&2; exit 2 ;;
esac
