#!/usr/bin/env python3
"""Serve the Plateau WebGPU browser suites with COOP/COEP and local evidence capture.

Serves the river-curve repo root on one origin (the app loads ../../../../map.js),
adds Cross-Origin-Opener-Policy/Embedder-Policy so performance.now() keeps fine
resolution, and accepts Send-log evidence POSTs. Stdlib only, no CORS setup.
"""
from _run_common import main

PAGE = "prototype/curve/soap-bubble-simulation/c52js-webGPU/webgpu-smoke.html"

if __name__ == "__main__":
    raise SystemExit(main(PAGE, "plateau-webgpu-smoke"))
