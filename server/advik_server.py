#!/usr/bin/env python3
"""
Advik Laptop Server & Same-Origin Local LLM Proxy (zero dependencies).

Serves the Advik mobile PWA to your Android phone over Wi-Fi / Tailscale
and reverse-proxies /llm/* to your local LLM (Ollama, LM Studio, llama.cpp)
so Android Chrome never runs into CORS issues.

Usage:
  python3 server/advik_server.py
  python3 server/advik_server.py --llm-url http://127.0.0.1:1234 --port 8765
  python3 server/advik_server.py --pin my-secret-pin
"""

import argparse
import hmac
import http.server
import json
import os
import posixpath
import shutil
import socket
import socketserver
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

ROOT_DIR = Path(__file__).resolve().parent.parent
BLOCKED_PREFIXES = ("/server/", "/.", "/start_advik")


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def get_tailscale_ip() -> str | None:
    if not shutil.which("tailscale"):
        return None
    try:
        out = subprocess.check_output(
            ["tailscale", "ip", "-4"], stderr=subprocess.DEVNULL, timeout=2
        ).decode("utf-8").strip().splitlines()
        return out[0] if out else None
    except Exception:
        return None


class AdvikHandler(http.server.SimpleHTTPRequestHandler):
    llm_base_url = "http://127.0.0.1:11434"
    proxy_pin: str | None = None
    proxy_timeout = 180

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[advik] {self.address_string()} - {fmt % args}\n")

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_pin(self) -> bool:
        if not self.proxy_pin:
            return True
        auth = self.headers.get("Authorization", "")
        expected = f"Bearer {self.proxy_pin}"
        if hmac.compare_digest(auth, expected):
            return True
        self._send_json(401, {"error": "Invalid or missing Advik proxy PIN"})
        return False

    def _proxy_llm(self, method: str):
        if not self._check_pin():
            return

        parsed = urlsplit(self.path)
        sub_path = parsed.path[len("/llm"):] or "/"
        target = self.llm_base_url.rstrip("/") + sub_path
        if parsed.query:
            target += f"?{parsed.query}"

        body = None
        if method in ("POST", "PUT", "PATCH"):
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length > 20 * 1024 * 1024:
                self._send_json(413, {"error": "Request body too large"})
                return
            body = self.rfile.read(length) if length > 0 else b""

        req = urllib.request.Request(target, data=body, method=method)
        req.add_header("Content-Type", self.headers.get("Content-Type", "application/json"))
        req.add_header("Accept", self.headers.get("Accept", "application/json"))

        try:
            with urllib.request.urlopen(req, timeout=self.proxy_timeout) as resp:
                resp_body = resp.read()
                self.send_response(resp.status)
                self.send_header(
                    "Content-Type",
                    resp.headers.get("Content-Type", "application/json; charset=utf-8"),
                )
                self.send_header("Content-Length", str(len(resp_body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(resp_body)
        except urllib.error.HTTPError as e:
            err_body = e.read()
            self.send_response(e.code)
            self.send_header(
                "Content-Type",
                e.headers.get("Content-Type", "application/json; charset=utf-8"),
            )
            self.send_header("Content-Length", str(len(err_body)))
            self.end_headers()
            self.wfile.write(err_body)
        except Exception as e:
            self._send_json(
                502,
                {
                    "error": f"Could not reach local LLM at {self.llm_base_url}",
                    "detail": str(e),
                    "hint": "Start Ollama or LM Studio on your laptop first.",
                },
            )

    def _is_blocked(self) -> bool:
        clean = posixpath.normpath(urlsplit(self.path).path)
        return any(clean.startswith(p) for p in BLOCKED_PREFIXES)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/health":
            self._send_json(200, {"status": "ok", "llm_target": self.llm_base_url, "pin_required": bool(self.proxy_pin)})
            return
        if self.path.startswith("/llm/"):
            self._proxy_llm("GET")
            return
        if self._is_blocked():
            self._send_json(403, {"error": "Forbidden"})
            return
        super().do_GET()

    def do_POST(self):
        if self.path.startswith("/llm/"):
            self._proxy_llm("POST")
            return
        self._send_json(404, {"error": "Not found"})


class ReusableTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    parser = argparse.ArgumentParser(description="Advik Laptop Server & Local LLM Proxy")
    parser.add_argument("--host", default="0.0.0.0", help="Bind address (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=8765, help="Port to serve Advik on (default: 8765)")
    parser.add_argument(
        "--llm-url",
        default=os.environ.get("ADVIK_LLM_URL", "http://127.0.0.1:11434"),
        help="Local LLM base URL (Ollama: :11434, LM Studio: :1234, llama.cpp: :8080)",
    )
    parser.add_argument(
        "--pin",
        default=os.environ.get("ADVIK_PIN"),
        help="Optional shared PIN required in Advik Settings -> API Key / Proxy PIN",
    )
    parser.add_argument("--timeout", type=int, default=180, help="Upstream LLM timeout in seconds")
    args = parser.parse_args()

    AdvikHandler.llm_base_url = args.llm_url.rstrip("/")
    AdvikHandler.proxy_pin = args.pin
    AdvikHandler.proxy_timeout = args.timeout

    lan_ip = get_lan_ip()
    ts_ip = get_tailscale_ip()

    with ReusableTCPServer((args.host, args.port), AdvikHandler) as httpd:
        print("=" * 56)
        print("  Advik Server is running")
        print("=" * 56)
        print(f"  Laptop:      http://localhost:{args.port}")
        print(f"  Android LAN: http://{lan_ip}:{args.port}   (same Wi-Fi)")
        if ts_ip:
            print(f"  Tailscale:   http://{ts_ip}:{args.port}   (from anywhere)")
        print(f"  LLM target:  {AdvikHandler.llm_base_url}  (proxied at /llm/v1)")
        if args.pin:
            print("  Proxy PIN:   ENABLED (enter in Advik Settings -> API Key / PIN)")
        print("-" * 56)
        print("  Press Ctrl+C to stop.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopping Advik server.")


if __name__ == "__main__":
    main()
