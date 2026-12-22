#!/usr/bin/env bash
set -euo pipefail

# Removes macOS Gatekeeper quarantine flag from Advik.command / Advik.app and installs desktop shortcut
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
chmod +x "$ROOT_DIR/Advik.command" "$ROOT_DIR/start_advik.sh" "$ROOT_DIR/mac/Advik.app/Contents/MacOS/Advik"
xattr -dr com.apple.quarantine "$ROOT_DIR/Advik.command" "$ROOT_DIR/mac/Advik.app" 2>/dev/null || true

# Copy Advik.app to /Applications only if the user keeps the repo at ~/advik or passes --copy
ln -sfn "$ROOT_DIR/Advik.command" "$HOME/Desktop/Advik.command"
echo "Done! Double-click Advik.command (on your Desktop) or mac/Advik.app to launch Advik."
