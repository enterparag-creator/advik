#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

LLM_URL="${ADVIK_LLM_URL:-http://127.0.0.1:11434}"
PORT="${ADVIK_PORT:-8765}"

echo "Starting Advik (LLM target: $LLM_URL, Port: $PORT)"
exec python3 server/advik_server.py --port "$PORT" --llm-url "$LLM_URL" "$@"
