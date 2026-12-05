#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
  trap 'command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock || true' EXIT
fi

if [ ! -f "dist/server/index.js" ] || [ ! -f "dist/web/index.html" ]; then
  echo "Building web dashboard and proxy server..."
  npm run build
fi

export PORT="${PORT:-6002}"
export HOST="${HOST:-127.0.0.1}"

echo "Starting Risu Antigravity Proxy on http://${HOST}:${PORT}"
exec node dist/server/index.js
