# Browser tests — c52js-webGPU

Real-browser suites for the things node mocks cannot judge: actual WebGPU
shader compilation, GPU heightmap output, production-renderer pixels, and
hardware frame times. Adapted from `luncat8/gpu-browser-tests` (COOP/COEP
stdlib server + page harness + evidence flow); the oracles are this project's
own shaders, sim invariants and renderer, not the kit's demo.

## Run

```sh
cd prototype/curve/soap-bubble-simulation/c52js-webGPU
python3 _run_webgpu-smoke.py            # opens the browser, serves repo root
python3 _run_webgpu-smoke.py --port 8001 --query 'run=sim&frames=120'
python3 _run_common.py --page prototype/curve/soap-bubble-simulation/c52js-webGPU/webgpu-smoke.html --name plateau-webgpu-smoke
```

The server is stdlib-only, binds 127.0.0.1, sends same-origin
`Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy:
require-corp` + `no-store` (cross-origin isolation → finer
`performance.now()`; the page still prints the *observed* timer quantum).
No permissive CORS is configured; all assets are same-origin. `Send log`
POSTs the report + filmstrip to the server, which writes
`experiments/logs/plateau-webgpu-smoke-YYYY-MM-DD-HH-MM-SS.log` (+ `-frames/`)
— generated evidence is git-ignored. Copy log / Save log / Save screenshots
work without the server too. Opening the page via `file://` works
functionally, but timers are coarse there and Send log is hidden.

## Suites (`?run=device|sim|terrain|visual|all`, `?autorun=0`, `?frames=240`, `?budget=50`)

| suite | measures | oracle / gate |
|---|---|---|
| device | adapter/device, `timestamp-query` support | production `WGSL_COLOR`/`WGSL_GRADIENT`/`WGSL_HTEX` compile clean |
| sim | CPU frame median/p95 per scene (lab, foam, erosion), JS only | finite state, topology alive, lab pressure spread (live gas), erosion moved terrain + finite ledger, median < budget |
| terrain | production `WGSL_HTEX`: CPU submit, queue-completion wait, GPU timestamp-query (if offered), readback — each labelled | flat fields hit exact ramp colours (16,26,36)/(246,248,250)/(24,30,42); real-map render deterministic; height≠delta modes |
| visual | production `WEBGPU.Renderer` presented into an offscreen target: build+submit, queue wait, readback | lit/finite pixels, static re-render bit-identical, draw list non-empty; filmstrip thumbnails + live lab stage for humans |

Timing honesty: `onSubmittedWorkDone()` is queue completion (driver +
scheduling + execution), never reported as GPU time. GPU execution is only
the timestamp-query number, and only when the adapter exposes it. CPU sim
numbers include topology; GPU render submit includes draw-list build and
texture uploads. Log headers carry `HH:MM:SS.mmm`, a readable browser label
(e.g. `Chrome 123`), OS/arch, and GPU class like `hardware nvidia/ampere` —
never a full UA string or adapter model name.

## Limits — what still needs a human

- No browser exists in the agent sandbox: `node --test tests/` and
  `python3 -m unittest discover -s tests` cover harness plumbing, server
  headers and evidence validation only. The suites themselves must be run
  once per real machine/browser (runner above, or the Arena live preview).
- Software adapters (SwiftShader/llvmpipe) pass correctness but their
  timings are relative-only; the log flags them.
- The visual suite asserts pixels and determinism; whether the lab scene
  *looks* right (channel, bubbles, film lines, terrain colours in all four
  map views) is a human check against the stage canvas + thumbnails.
- The sim suite is synchronous JS and can block the tab for a few seconds
  at `frames=240`; lower `?frames=` on slow machines.
