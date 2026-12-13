#!/usr/bin/env bash
# Run ON THE POD. Builds the prototype and serves it on port 8888 (nginx: static web + /api, /media
# proxied to the API on 127.0.0.1:8787). Idempotent: rerun after an rsync to redeploy.
# Env (all optional): FOS_PUBLIC_ORIGIN (default from RUNPOD_POD_ID), FOS_SKIP_INSTALL=1, FOS_SKIP_BUILD=1.
set -euo pipefail
REPO=/workspace/footballos-prototype
DATA=/workspace/fos-data
ENVF=/workspace/fos-demo.env            # generated once; holds SESSION_SECRET, never in the repo
POD_ID="${RUNPOD_POD_ID:-$(tr '\0' '\n' < /proc/1/environ | sed -n 's/^RUNPOD_POD_ID=//p')}"
ORIGIN="${FOS_PUBLIC_ORIGIN:-https://${POD_ID}-8888.proxy.runpod.net}"
# Node 24: the better-sqlite3 prebuild segfaults under Node 22.12 on this pod image.
export PATH=/opt/node24/bin:/usr/local/bin:$PATH

if [ ! -f "$ENVF" ]; then
  umask 077
  cat > "$ENVF" <<ENV
NODE_ENV=production
FOOTBALLOS_ENV=production
HOST=127.0.0.1
PORT=8787
FOOTBALLOS_DATA_DIR=$DATA
PUBLIC_ORIGIN=$ORIGIN
SESSION_SECRET=$(openssl rand -base64 48 | tr -d '\n')
COOKIE_SECURE=true
WORKER_INLINE=true
WORKER_CONCURRENCY=2
OLLAMA_HOST=http://127.0.0.1:11434
FOOTBALLOS_AI_MODEL=qwen3-vl:8b-instruct
# Everyone arrives through the RunPod proxy, so per-IP sign-in limits would lock the class out.
SIGN_IN_RATE_LIMIT_MAX=500
LOG_LEVEL=info
ENV
  umask 022
fi
mkdir -p "$DATA" /var/log/fos
cd "$REPO"
[ "${FOS_SKIP_INSTALL:-0}" = 1 ] || npm ci --no-audit --no-fund 2>&1 | tail -3
if [ "${FOS_SKIP_BUILD:-0}" != 1 ]; then
  for w in packages/contracts packages/media packages/ai apps/api; do npm run build -w "$w" 2>&1 | tail -2; done
  (cd apps/web && VITE_BASE_PATH=/ npx vite build 2>&1 | tail -3)
fi
# Version the asset URLs per deploy (see nginx-demo.conf): /assets/x.js -> /assets/<epoch>/x.js
BUILD_ID=$(date +%s); sed -i -E "s#/assets/([0-9]+/)?#/assets/${BUILD_ID}/#g" apps/web/dist/index.html
set -a; . "$ENVF"; set +a
npx tsx --tsconfig apps/api/tsconfig.tsx.json apps/api/src/scripts/migrate.ts 2>&1 | tail -2

# Restart the API (single process, worker inline).
pkill -f 'apps/api/dist/server.js' 2>/dev/null || true
sleep 1
nohup node apps/api/dist/server.js > /var/log/fos/api.log 2>&1 &
# healthz answers 401 without a session; any HTTP status means the process is listening.
up=000; for i in $(seq 1 40); do up=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/api/v1/healthz || true); [ "$up" != 000 ] && break; sleep 0.5; done
[ "$up" != 000 ] || { echo "API did not come up"; tail -30 /var/log/fos/api.log; exit 1; }
echo "api listening (healthz $up)"

# nginx workers run as nobody; rsync from a Mac keeps the repo dir 700, so open the static tree.
chmod 755 "$REPO"; chmod -R a+rX "$REPO/apps/web/dist"
# Take port 8888 from JupyterLab and hand it to nginx.
pkill -f jupyter-lab 2>/dev/null || true
cp "$REPO/scripts/pod/demo/nginx-demo.conf" /etc/nginx/sites-enabled/default
# The RunPod template's nginx.conf does not include sites-enabled; add the include once.
grep -q sites-enabled /etc/nginx/nginx.conf || sed -i '0,/^ *http *{/s//&\n    include \/etc\/nginx\/sites-enabled\/*;/' /etc/nginx/nginx.conf
sleep 2   # let JupyterLab release 8888 before nginx binds it
nginx -t && (nginx -s reload 2>/dev/null || nginx)
sleep 2
echo "web: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8888/)  api via nginx: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8888/api/v1/health)"
echo "Public: $ORIGIN"
