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
next: run webgpu-smoke.html on target hardware, attach log + filmstrip to the P2 change
