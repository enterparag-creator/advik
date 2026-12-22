#!/usr/bin/env bash
set -euo pipefail

# Double-clickable macOS launcher for Advik.
# Starts Ollama (if installed and not running), launches Advik server, and opens Advik.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

PORT="${ADVIK_PORT:-8765}"
LLM_URL="${ADVIK_LLM_URL:-http://127.0.0.1:11434}"

# Ensure Homebrew paths are visible when double-clicked from Finder
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

OLLAMA_PID=""
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -n "$OLLAMA_PID" ] && kill -0 "$OLLAMA_PID" 2>/dev/null; then
    kill "$OLLAMA_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# 1. Start Ollama if installed and port 11434 isn't responding yet
if command -v ollama >/dev/null 2>&1; then
  if ! curl -sf --max-time 1 "$LLM_URL/api/tags" >/dev/null 2>&1; then
    echo "Starting Ollama..."
    OLLAMA_HOST=0.0.0.0 ollama serve >/tmp/advik-ollama.log 2>&1 &
    OLLAMA_PID=$!
    sleep 2
  fi
fi

# 2. Start Advik server & CORS proxy if not already running
if ! curl -sf --max-time 1 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  python3 server/advik_server.py --port "$PORT" --llm-url "$LLM_URL" &
  SERVER_PID=$!
  for _ in $(seq 1 20); do
    curl -sf --max-time 1 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break
    sleep 0.25
  done
fi

# 3. Open Advik in a clean app window (Chrome/Brave/Edge) or default browser
APP_URL="http://localhost:$PORT"
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$APP_URL"
elif [ -d "/Applications/Brave Browser.app" ]; then
  open -na "Brave Browser" --args --app="$APP_URL"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -na "Microsoft Edge" --args --app="$APP_URL"
else
  open "$APP_URL"
fi

echo ""
echo "Advik is open! Keep this window open while using Advik (close or press Ctrl+C to stop)."
if [ -n "$SERVER_PID" ]; then
  wait "$SERVER_PID"
else
  read -r -p "Press Enter to exit launcher..." _
fi
