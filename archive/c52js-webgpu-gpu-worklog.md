# c52js-webGPU GPU redesign — worklog

plan: prototype/curve/soap-bubble-simulation/c52js-webGPU/plan-gpu-redesign.md
changed: c52js-webGPU/gpu-bench.js (new kernel profiler + heightmap/scale ladders)
changed: c52js-webGPU/sim.js + ui.js + main.js + render.js + webgpu.js — new `lab` scene (live gas in a river/erosion world, `SIM.hasLiveGas`)
changed: c52js-webGPU/webgpu.js — P1 GPU heightmap: r32float height/baseline textures, `htex` fragment colouring; CPU terrain rasterizer is fallback-only now
changed: c52js-webGPU/smoke.js — lab scene coverage, htex pipeline/draw checks (dead CPU-image tex pipeline removed)
validation: node smoke.js PASS (10 scenes); WGSL parse PASS (wgsl_reflect, 3 modules); node --check PASS on touched scripts
validation: gpu-bench — computePressure 0.02–0.34 ms (<0.5%) at up to 9353 edges; topology ≈55–65% of foam frame; particle contact 55 ms at 760 particles; CPU terrain image 19 ms @128×256 → 1190 ms @1024×2048 per dirty frame
decisions: gas law does not get its own GPU phase (rides P3 atomics); particles+cloth port together or not at all (two-way coupling, no per-substep readback); heightmap first because it is the measured wall for bigger maps
pitfalls: parallel edits to one file clobber each other — edit sequentially; writeTexture rows need 256-byte pitch (staging buffer in uploadHeights)
next: P2 heightmap compute (generation + erosion kernels), then P3 coupled particle/cloth/gas compute

## browser tests (adapted from luncat8/gpu-browser-tests)

changed: c52js-webGPU/harness/ (env/clipboard/harness/webgpu, architecture class added to GPU label), _run_common.py + _run_webgpu-smoke.py (stdlib COOP/COEP server serving repo root, evidence POST), webgpu-smoke.html (device/sim/terrain/visual suites on production shaders+renderer), tests/, browser-tests.md
validation: node --test PASS (7), python unittest PASS (5), node smoke PASS; server curled: COOP/COEP headers, same-origin map.js 200, evidence POST writes YYYY-MM-DD-HH-MM-SS log
decisions: oracles are project shaders/sim/renderer (kit demo not copied); CPU vs GPU vs queue-wait vs readback labelled separately; production renderer presented into offscreen target for readback (swapchain lacks COPY_SRC)
pitfalls: no browser in sandbox — real-hardware suite run is a human step via the runner/preview; software adapters flagged relative-only

## timing follow-up

changed: harness/webgpu.js reports identical/reversed timestamp-query endpoints as unavailable (null), not a misleading 0 ms; webgpu-smoke.html labels this as below effective resolution, distinguishes query failures, and times 128 production HTEX full-screen draws in one pass to make the GPU workload substantial (total + per-draw)
validation: node --test tests/harness.test.js PASS (7), Python smoke-runner tests PASS (5), node smoke.js PASS (10 scenes), inline suite parse + git diff --check PASS
human browser run (Chrome 151 / NVIDIA Ampere): user rerun confirmed the heavier probe: 128 draws in 0.065536 ms total (0.000512 ms/draw); all 32 checks passed before the P2 compute oracle was added

## P2 heightmap compute — first milestone

changed: harness/heightmap.js adds WGSL seeded fBm generation, workgroup min/max reductions, and normalization; browser terrain suite compares GPU output to `MAP.generate`, reports compute timestamp + readback wall time, and leaves CPU simulation authoritative
validation: all 4 WGSL kernels parse with `wgsl_reflect`; node harness tests PASS (8), Python tests PASS (5), classic smoke PASS (10 scenes), diff check PASS
human browser (Chrome 151 / NVIDIA Ampere): the 1024×1024 run passed 9/9; max CPU/GPU height delta 2.98e-8. CPU `MAP.generate` 308.670 ms; GPU compute+readback wall 25.940 ms (~11.9× faster end-to-end); timestamped generate/reduce/normalize pass 0.196608 ms. At 128×256 GPU+readback was slightly slower, so use the GPU path only when scale warrants it.
changed: generator retains its normalized STORAGE buffer after readback; production HTEX now reads height/baseline from storage buffers, and `map.gpuHeightmap` can bind a same-device, same-version buffer directly. CPU uploads remain fallback; erosion baseline stays CPU-backed.
hardware result (Chrome 151 / NVIDIA Ampere): updated full run PASS 37/37; generation parity max height delta 2.98e-8; direct buffer vs CPU-upload render differed at 24/1,048,576 and 4/245,760 pixels, each max channel Δ 1 under explicit 0.01%/one-channel tolerance. 1024² GPU generation+readback wall 25.420 ms vs CPU 296.590 ms (~11.7× faster end-to-end).
latest hardware: user ran the 32 ordered carve/deposit batch once on Chrome/NVIDIA; PASS 12/12. Final GPU terrain max delta 3.725e-8, max per-edit ledger delta 2.980e-8, total ledger delta 3.725e-8. GPU readback wall 9.960 ms vs CPU brush loop 0.755 ms, so the harness batch is a correctness milestone, not yet a throughput win.
latest integrated hardware run: 36/38. Heightmap/render/CPU suites still passed, but smoothing failed before dispatch because WGSL reserves `smooth` as a keyword; the ensuing invalid pipeline caused the large terrain/ledger mismatch and 6 captured WebGPU errors. Renamed the entry point to `terrainSmooth`, updated the pipeline, and added a regression assertion. Local tests and WGSL reflection now pass; a real-browser rerun is still required. The reported 24.860 ms transaction is invalid (kernel did not execute) and is not a performance measurement.
transaction scope remains 32 ordered brush edits + wet-channel diffusion/bank slumping, one submission with final terrain plus compact ledger readback. Still a harness prototype, radius <=7, no clampBudget, not yet coupled to particles or production simulation.
latest hardware after entry-point fix: PASS 38/38, no uncaptured errors. The 32-edit + smoothing GPU result matched CPU at max terrain Δ 2.980e-8, max brush ledger Δ 2.980e-8, total Δ 3.725e-8. User notes GPU was under load; treat all timing numbers in that run as non-comparable, not as performance evidence.
latest hardware: user run PASS 40/40 in 3494.92 ms (full `run=all`). New renderer-owned mirror gate passed on real WebGPU: "visual lab renderer replays particle terrain to resident GPU mirror — GPU brush transactions 12 · smoothing true · max CPU/GPU height Δ 0.000e+0". Production renderer also consumed the resident GPU height buffer (diffPx 4/245760, max channel Δ 1). Terrain suite: heightmap parity max Δ 2.980e-8; 32-edit terrain parity max Δ 2.980e-8, per-edit ledger max Δ 2.980e-8, total ledger Δ 3.725e-8, 188416 wet/smoothed cells; particle-coupled transaction 12 exchanges / 12 brushes / 2924 wet cells, terrain and particle-ledger max Δ 0. HTEX 128 draws GPU exec 0.458752 ms; heightmap GPU compute 1.507328 ms. Runtime clean, no uncaught GPU errors. User-supplied timing header explicitly marks the 32-edit GPU observation (29.460 ms incl. readback) and CPU oracle (11.425 ms) as load-dependent and NOT a CPU/GPU comparison; do not draw performance conclusions.
P2 renderer-owned GPU mirror is now implemented and hardware-validated: classic production loads `erosion-compute.js`; WebGPU renderer arms per-frame brush capture and replays supported brush/smoothing transactions directly to the resident height buffer with `readback:false`. On unsupported ops, missing compute support, skipped versions, or device error it falls back to full CPU upload. CPU simulation remains the oracle; no particle simulation compute moved onto GPU. `clampBudget` remains on full-upload fallback. Next: P3 coupled particles+cloth+gas compute SoA buffers.
