# Remote GPU pod (RunPod) for Ollama inference

The app already treats an unreachable Ollama as a hard `provider_unavailable` error (no fallback, no canned labels; D-015/D-016). These scripts only manage the pod and the tunnel.

1. Copy `pod.env.example` to `pod.env` (gitignored) and fill it in. Set `OLLAMA_HOST=http://127.0.0.1:<FOS_TUNNEL_PORT>` and `FOOTBALLOS_AI_MODEL` in `apps/api/.env`.
2. On the pod: `ollama serve` (loopback only), `ollama pull <model>`, then
   `nohup bash idle-watchdog.sh > /var/log/fos-watchdog.log 2>&1 &` (copy the script over; needs `runpodctl`, which RunPod pods ship with).
3. On the laptop: `scripts/pod/tunnel.sh up` (also verifies the model), `check`, `down`.

Watchdog: stops the pod after `FOS_IDLE_MINUTES` (default 20) with GPU < `FOS_GPU_BUSY_PCT` (5) and no connections on 11434, or after `FOS_MAX_HOURS` (default 8). `FOS_ACTION=stop|remove`, `FOS_DRY_RUN=1` to log only.
Only the credited clips in `fixtures/media/clips` go to the pod; real game footage stays off it (D-016).
