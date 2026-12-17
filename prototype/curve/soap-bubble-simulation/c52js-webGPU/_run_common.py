#!/usr/bin/env python3
"""Shared local COOP/COEP server and evidence receiver for _run_*_smoke.py (adapted from luncat8/gpu-browser-tests).

Keep this runner intentionally stdlib-only: no Node install, CORS setup, proxy, or browser
automation is needed to exercise the page in the real desktop browser. It serves the project
root over one origin, adds the isolation headers needed for high-resolution timers, and accepts
an optional POST /__evidence from the page's Send log button.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import json
import os
import re
import sys
import threading
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

MAX_REQUEST_BYTES = 32 * 1024 * 1024
MAX_LOG_CHARS = 2_000_000
MAX_FRAMES = 32
MAX_FRAME_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {
    "image/webp": ".webp",
    "image/png": ".png",
    "image/jpeg": ".jpg",
}


def safe_name(value: Any, fallback: str = "browser-test", limit: int = 64) -> str:
    """Reduce a client-supplied file stem to ASCII letters, digits, dot, dash and underscore."""
    raw = str(value or "").replace("\\", "/").split("/")[-1]
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", raw).strip(".-_")
    return (stem[:limit].rstrip(".-_") or fallback)


def unique_path(directory: Path, stem: str, suffix: str) -> Path:
    """Return a path not already present (does not create the file)."""
    candidate = directory / (stem + suffix)
    index = 1
    while candidate.exists():
        candidate = directory / (stem + "-" + str(index) + suffix)
        index += 1
    return candidate


def decode_frame(frame: Any) -> Tuple[bytes, str]:
    if not isinstance(frame, dict):
        raise ValueError("frame must be an object")
    data_url = frame.get("dataUrl")
    if not isinstance(data_url, str) or "," not in data_url:
        raise ValueError("frame dataUrl is missing")
    header, encoded = data_url.split(",", 1)
    match = re.match(r"^data:(image/(?:webp|png|jpeg));base64$", header, re.IGNORECASE)
    if not match:
        raise ValueError("frame must be a base64 WebP, PNG, or JPEG data URL")
    media_type = match.group(1).lower()
    try:
        data = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("frame has invalid base64") from exc
    if not data:
        raise ValueError("frame is empty")
    if len(data) > MAX_FRAME_BYTES:
        raise ValueError("frame exceeds 8 MiB")
    return data, ALLOWED_IMAGE_TYPES[media_type]


def save_evidence(payload: Any, logs_dir: Path, base_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Validate and save a browser report plus up to 32 screenshot frames."""
    if not isinstance(payload, dict):
        raise ValueError("JSON body must be an object")
    text = payload.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ValueError("text must be a non-empty string")
    if len(text) > MAX_LOG_CHARS:
        raise ValueError("log exceeds 2,000,000 characters")
    frames = payload.get("frames", [])
    if frames is None:
        frames = []
    if not isinstance(frames, list):
        raise ValueError("frames must be a list")
    if len(frames) > MAX_FRAMES:
        raise ValueError("at most 32 frames may be sent")

    # Validate and decode every frame before creating any output, so a bad final data URL
    # cannot leave a half-written log/filmstrip behind.
    decoded_frames = []
    for frame in frames:
        data, extension = decode_frame(frame)
        label = safe_name(frame.get("label"), "frame", 40)
        decoded_frames.append((data, extension, label))

    logs_dir.mkdir(parents=True, exist_ok=True)
    prefix = safe_name(payload.get("name"))
    stamp = datetime.now().astimezone().strftime("%Y-%m-%d-%H-%M-%S")
    stem = prefix + "-" + stamp
    log_path = unique_path(logs_dir, stem, ".log")
    log_path.write_text(text.rstrip() + "\n", encoding="utf-8")

    frames_dir_rel: Optional[str] = None
    if decoded_frames:
        frames_dir = logs_dir / (log_path.stem + "-frames")
        frames_dir.mkdir(parents=False, exist_ok=False)
        for index, (data, extension, label) in enumerate(decoded_frames, start=1):
            file_path = frames_dir / ("{:02d}-{}{}".format(index, label, extension))
            file_path.write_bytes(data)
        frames_dir_rel = frames_dir.as_posix()

    def shown(path: Path) -> str:
        if base_dir is not None:
            try:
                return path.relative_to(base_dir.resolve()).as_posix()
            except ValueError:
                pass
        return path.as_posix()

    return {
        "ok": True,
        "file": shown(log_path),
        "frameCount": len(decoded_frames),
        "framesDir": shown(frames_dir) if decoded_frames else None,
    }


def _response(handler: SimpleHTTPRequestHandler, status: int, body: Dict[str, Any]) -> None:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    handler.wfile.write(data)


def make_handler(root: Path, logs_dir: Path):
    """Bind a request handler class to this run's project root and logs location."""

    class HarnessHandler(SimpleHTTPRequestHandler):
        server_version = "BrowserTestHarness/1.0"

        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(root), **kwargs)

        def end_headers(self):
            # COOP + COEP make this same-origin tab cross-origin isolated so Chrome can expose
            # a finer performance.now() quantum. All page and project assets stay same-origin;
            # this is not a permissive CORS server.
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            super().end_headers()

        def do_POST(self):
            if urlsplit(self.path).path != "/__evidence":
                self.send_error(404, "Not found")
                return
            raw_length = self.headers.get("Content-Length", "")
            try:
                length = int(raw_length)
            except (TypeError, ValueError):
                _response(self, 411, {"ok": False, "error": "Content-Length is required"})
                return
            if length < 0 or length > MAX_REQUEST_BYTES:
                _response(self, 413, {"ok": False, "error": "Request exceeds 32 MiB"})
                return
            try:
                raw = self.rfile.read(length)
                if len(raw) != length:
                    raise ValueError("incomplete request body")
                payload = json.loads(raw.decode("utf-8"))
                result = save_evidence(payload, logs_dir, root)
            except (UnicodeDecodeError, json.JSONDecodeError, ValueError, OSError) as exc:
                _response(self, 400, {"ok": False, "error": str(exc)})
                return
            _response(self, 200, result)

        def log_message(self, fmt, *args):
            # Keep useful request/error output while omitting the default noisy browser UA.
            message = fmt % args
            print("[http] {} {}".format(self.log_date_time_string(), message), flush=True)

    return HarnessHandler


def build_parser(default_page: str, default_name: str) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Serve a browser test with COOP/COEP headers for timer precision."
    )
    parser.add_argument("--page", default=default_page, help="HTML page relative to this project root")
    parser.add_argument("--name", default=default_name, help="evidence-log filename prefix")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (default: local-only)")
    parser.add_argument("--port", type=int, default=8000, help="HTTP port (default: 8000; use 0 for an available port)")
    parser.add_argument("--query", default="", help="query string forwarded to the page, e.g. 'run=render&size=512'")
    parser.add_argument("--no-open", action="store_true", help="serve without opening a browser")
    parser.add_argument("--logs-dir", default="prototype/curve/soap-bubble-simulation/c52js-webGPU/experiments/logs", help="where Send log writes reports, relative to the repo root")
    return parser


def page_url(page: str, query: str) -> str:
    path = "/" + page.replace(os.sep, "/").lstrip("/")
    query = query.strip().lstrip("?")
    return path + ("?" + query if query else "")


def run(default_page: str, default_name: str, argv: Optional[List[str]] = None) -> int:
    parser = build_parser(default_page, default_name)
    args = parser.parse_args(argv)
    root = Path(__file__).resolve().parents[4]  # river-curve repo root (index.html loads ../../../../map.js)
    requested_page = Path(args.page)
    page_path = (root / requested_page).resolve()
    try:
        page_path.relative_to(root.resolve())
    except ValueError:
        parser.error("--page must stay inside the project root")
    if not page_path.is_file():
        parser.error("page not found: {}".format(args.page))
    if not (1 <= args.port <= 65535 or args.port == 0):
        parser.error("--port must be 0 or between 1 and 65535")

    logs_dir = (root / args.logs_dir).resolve()
    try:
        logs_dir.relative_to(root.resolve())
    except ValueError:
        parser.error("--logs-dir must stay inside the project root")

    handler = make_handler(root, logs_dir)
    try:
        server = ThreadingHTTPServer((args.host, args.port), handler)
    except OSError as exc:
        print("Could not bind {}:{}: {}. Try --port 8001.".format(args.host, args.port, exc), file=sys.stderr)
        return 2
    server.daemon_threads = True
    server.timeout = 0.5
    address, port = server.server_address[:2]
    host_for_url = "127.0.0.1" if address in ("0.0.0.0", "::") else address
    if ":" in host_for_url and not host_for_url.startswith("["):
        host_for_url = "[{}]".format(host_for_url)
    url = "http://{}:{}{}".format(host_for_url, port, page_url(requested_page.as_posix(), args.query))
    print("Browser test server ready: {}".format(url), flush=True)
    print("Headers: COOP=same-origin · COEP=require-corp · Cache-Control=no-store", flush=True)
    print("Send log endpoint: POST /__evidence → {}".format(logs_dir.relative_to(root)), flush=True)
    print("Ctrl+C to stop.", flush=True)
    if not args.no_open:
        # Give the listener one scheduler turn before asking the desktop browser to connect.
        threading.Timer(0.15, lambda: webbrowser.open(url)).start()

    try:
        while True:
            server.handle_request()
    except KeyboardInterrupt:
        print("\nStopping browser test server.", flush=True)
    finally:
        server.server_close()
    return 0


def main(default_page: str, default_name: str) -> int:
    return run(default_page, default_name)


if __name__ == "__main__":
    raise SystemExit(run("prototype/curve/soap-bubble-simulation/c52js-webGPU/webgpu-smoke.html", "plateau-webgpu-smoke"))
