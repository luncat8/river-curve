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

## P2 closed, P3 specified

changed: plan-gpu-redesign.md — P2 marked done with the 40/40 hardware gate; P3 split into P3a (GPU particle stage: hash, advance, contact, film contact, node/film impulse scatter), P3b (cloth + gas in the same encoder: area/pressure atomic scatter, springs, bending, integrate), P3c (production `backend: cpu | gpu` wiring with CPU fallback). Added SoA buffer/capacity table, per-substep dispatch order, and per-slice gates.
decisions: `filmScan` face lists are a CPU stand-in for a spatial index, so GPU film contact uses the particle hash neighbourhood instead of rebuilt per-face edge lists; topology, erosion/bank accounting and `locate()` stay CPU at the frame boundary (one readback per frame) so float64 sediment ledger stays exact; `backend` defaults to `cpu` until P3b numbers exist.
validation: L0 `node --check` not applicable (markdown only); no code changed, so no suite rerun.
next: implement P3a kernels in `harness/particles.js` + a browser suite section validating them by invariants against the CPU stage.

## P3a GPU particle stage

changed: c52js-webGPU/harness/particles-wgsl.js (new: 9 compute entry points), harness/particles.js (new: packed-buffer stage, prepare/step/read), webgpu-smoke.html (`?run=particles` suite + load order), tests/harness.test.js, harness/harness.js (device loss only counts while a run is in flight; `destroyed` is teardown), plan P3a.
decisions: WGSL core has no float atomics, so every scatter became a gather (spacing, film contact, node push); `maxStorageBuffersPerShaderStage` is 8, so fields are packed as particles 10 floats / nodes 5 / edges 4 / grid blocks — one buffer per field fails pipeline creation with "Invalid BindGroupLayout … due to a previous error"; the grid block is start·count·cursor·items because an in-place copy is illegal and a mutated cursor cannot serve as an end index.
validation: node --check, node --test (12 pass), python unittest (5 pass), node smoke PASS (10 scenes); Chromium 158/SwiftShader `?run=particles`: max |Δpos| 0.138 px, max |Δvel| 2.76 px/s vs CPU after one substep, node impulse Σ identical (max per-node Δ < 0.005 px/s), 120 readback-free substeps finite and inside the wall; `?run=all` 51/51 on one run, 50/51 on another whose only failure was "device lost: unknown · A valid external Instance reference no longer exists" (SwiftShader instance teardown; also present before this change, real GPU previously clean).
pitfalls: reserved words `meta`/`target` break WGSL parsing; runtime-sized arrays cannot be function parameters; `copyBufferToBuffer` between the same buffer is rejected; a reused destroyed buffer surfaces only as "used in submit while destroyed".
next: real-GPU run of `?run=particles` to settle the P3a gate, then P3b (area/pressure, springs, bending, integrate in the same encoder).

## P3a measurement fix (hardware run received)

changed: c52js-webGPU/harness/particles.js (`step` now emits the whole substep as one compute pass, so one timestamp covers grid build + physics and dispatch ordering supplies the grid barriers), webgpu-smoke.html (10 warm-up submissions, then medians over 12 timed submissions for GPU exec, queue wall and the CPU stage; explicit P3a gate check that is informational on software adapters), plan P3a.
finding: the first hardware run's 10.09 ms timestamp against a 6.76 ms per-substep queue wall was a cold-start artifact — the timer fired on the first submission of freshly created pipelines and skipped the grid build. Full hardware run otherwise PASS 51/51, runtime clean.
validation: node --check, node --test (12 pass), python unittest (5 pass), node smoke PASS (10 scenes); Chromium 158/SwiftShader `?run=particles` PASS 13/13 with exec 13.29 ms, queue wall 14.50 ms, CPU 6.60 ms (software: dispatch overhead dominates, gate reported as relative-only); GPU vs CPU agreement unchanged (max |Δpos| 0.1376 px, node impulse Δ < 0.005 px/s).
next: one warm-median hardware `?run=particles` to settle the gate, then P3b.

## P3a per-stage profile

changed: c52js-webGPU/harness/particles.js (`profile()` splits the substep into one pass per stage so each gets a timestamp; `step()` keeps the single-pass form), webgpu-smoke.html (median of 3 profile reps per stage), plan P3a.
validation: node --check, node --test (12 pass), python unittest (5 pass), node smoke PASS (10 scenes); Chromium 158/SwiftShader `?run=particles` PASS 13/13: one-pass exec 13.97 ms, queue wall 14.80 ms, CPU 7.10 ms, split grid 0.38 · advance 0.15 · spacing 7.62 · film 5.91 · push 1.73 ms (software adapter, relative-only).
decisions: the split is reported as a tuning view with its extra pass overhead called out, never as the substep cost; the gate stays on the single-pass median.
next: warm-median hardware `?run=particles` to settle the gate; then P3b, or stop P3 if the stage loses on hardware.

## P3a gate closed on hardware

result: `?run=particles` PASS 13/13 in 4167.6 ms on Chrome 151 / NVIDIA Ampere at 700 particles: GPU exec 2.294 ms median (min 2.163) vs a 7.500 ms CPU stage, 3.3x, queue wall 5.850 ms; split grid 0.52 · spacing 0.98 · film 0.26 · push 0.72 ms. Gate check passes with the "phase gate, not a general benchmark" note; correctness unchanged (max |Δpos| 0.1376 px, Σ|impulse| equal both sides).
next: P3b-1, the cloth/gas force chain.

## P3b-1 cloth + gas force chain

changed: c52js-webGPU/harness/particles-wgsl.js (six kernels `fPressure`/`kSprings`/`eCreep`/`kShrink`/`kLap`/`kBend`, packed strides nodes 12 · edges 8 · faces 6, face and node CSRs), harness/particles.js (`clothStep`, CSR build in `prepare`, padded params block at 224 B, `read()` also returns node positions/velocity/spring and face pressure), webgpu-smoke.html (new `?run=cloth` suite), plan P3b.
validation: node --check, `?run=cloth` PASS 9/9, `?run=particles` PASS 13/13 (software adapter, relative-only), `?run=all` PASS 60/60; face area Σ within 4 ppm of the CPU fan sum, worst |ΔP| 1.3e-5, velocity accumulator worst |Δ| 0.017 px/s of 1213.5, spring accumulator worst |Δ| 0.004 of 278.8.
decisions: gathers only (face area from the face's own edge list) so no float atomics are needed; pass order mirrors the CPU (springs read the pre-creep rest, creep after); a dead face keeps its last pressure and a dead node its last accumulator, as the CPU reads both.
pitfalls: the substep mutates positions, rest lengths, node flags and topology, so the suite snapshots the whole force-phase input and restores it before the GPU runs; the gas speed test must read the velocity from before the bending term; a scratch JS oracle matched the CPU accumulators exactly (0.0000 px/s) and localised both bugs.
next: P3b-2 — integrate, collide and remesh in the same encoder, then the benchmark gate against the CPU frame.

## P3b-2 integrate + separate in the same pass

changed: c52js-webGPU/harness/particles-wgsl.js (`kIntegrate`, `kSeparate`, WGSL `proj()` of the rounded rectangle, scene gates `liveGas`/`isRiver` on the pressure and shrink kernels), harness/particles.js (`fullStep` = the whole portable substep in one pass, `friction`/`returnSpeed` params), webgpu-smoke.html (P3b block in the particle suite: force phase vs the CPU accumulators, node positions, gate medians), plan P3b.
validation: node --check, `?run=particles` PASS 18/18, `?run=cloth` PASS 9/9, `?run=all` PASS 65/65 (SwiftShader, relative-only); force phase worst |Δ| 0.0027 of 831.9 (velocity) and 0.0042 of 268.3 (spring); node positions mean 0.0168 px, worst 0.855 px, 2/600 beyond 0.5 px; sandbox medians GPU 11.36 ms vs CPU 9.90 ms without collide/remesh (software adapter, gate not verdict-able).
decisions: the portable substep covers everything except `collide`/`remesh`/erosion separation, so the gate excludes that upkeep and the number is labelled as not equal work; scene gates mirror `hasLiveGas`/`isRiverScene` because the CPU skips pressure entirely for river scenes.
pitfalls: the GPU state persists between suite sections, so the stage must be re-uploaded before any CPU comparison (a 150-substep lead read as a 60 % force mismatch); with `collide`/`remesh` disabled the CPU leaves `vx/vy` and `ex/ey` behind, which is exactly the force-phase reference.
next: hardware `?run=particles` for the P3b gate; then split webgpu-smoke.html (1256 lines) into per-suite classic scripts and decide P3c wiring vs porting `collide`/`remesh`.

## P3b gate closed on hardware

result: `?run=particles` PASS 18/18 in 4482 ms on Chrome 151 / NVIDIA Ampere at 700 particles: portable substep GPU exec 1.180 ms vs an 11.20 ms CPU substep with collide/remesh disabled (9.5x); force phase worst |Δ| 0.0027 of 831.9 (velocity) and 0.0042 of 268.3 (spring); node positions mean 0.0168 px, worst 0.855 px, 2/600 beyond 0.5 px; P3a stage re-measured 1.769 ms vs 7.755 ms CPU. The only work outside the GPU path is collide/remesh, priced at 2.00 ms of an 11.10 ms substep on the sandbox.
changed: webgpu-smoke.html (stage caption says the compute suites leave the canvas black by design; CPU upkeep is now a 12-sample median instead of one cold sample, which had read as "disabling collide/remesh makes the substep slower").
pitfall: the reference substep must be the first one after `prepare`; inserting the timing loops ahead of it advanced the CPU state 12 substeps past the GPU's and read as a 12.9 px drift.
next: P3c — `backend: "cpu" | "gpu"` wiring, one readback per frame for the remaining collide/remesh, then decide porting versus leaving that upkeep on the CPU.

## P3c-1 backend round trip + 300-frame invariant run

changed: c52js-webGPU/harness/particles.js (`uploadState` split out of `prepare` so the ground mirror is not rewritten per frame, `readState` with persistent readback buffers, `syncToSim` for particle/node/rest/face state, `runFrame` redirecting the sim's substep to `fullStep` and deferring resolveCrossings/collide/remesh/housekeeping past the single readback, frame phase counters), webgpu-smoke.html (`?run=backend`), plan P3c split plus a deferred list.
validation: node --check, node --test 12 pass, node smoke PASS; `?run=backend` PASS 6/6 — 300 frames each way, ledger closes (cpu 1.1e-16, gpu 1.5e-9 relative), finite, inside the wall, bounded counts, no validation errors; `?run=all` 70/70 (SwiftShader, relative-only; one earlier run hit the known intermittent device-lost noise and passed on re-run).
result: the frame boundary is not a drop-in — after 300 frames the GPU run keeps 415 particles against the CPU's 110 and ends with 3 cells against 13, because spawning and draining (like collide/remesh) are per-substep hygiene on the CPU. Phase medians on the sandbox: upload 0.50 ms, submit ~0, readback wait 105 ms (that is the frame's twelve substeps on SwiftShader), CPU upkeep 5.10 ms.
decisions: keep collide/remesh (and the erosion separation branch) on the CPU per the user's call; the CPU stays the default backend; per-substep GPU upkeep is written up as deferred, low priority, together with the per-stage grid scan and the smoke-page split.
pitfalls: `prepare` cannot call `buildBindGroup` before `uploadState` has created the buffers; `pe` needs COPY_SRC to be a readback source; `uploadState` must keep the CSRs and counts fresh because node and edge counts change with every remesh; frame-level hygiene needs `advanceRiverParticles(0, ...)` with a non-zero frameEl to avoid a 0/0 bend scale.
next: nothing scheduled for P3 unless the user wants the deferred upkeep port; otherwise the smoke-page split is the tidy-up that pays off first.

## Suite scripts split out of the smoke page

changed: c52js-webGPU/webgpu-smoke.html (123 lines: markup, script tags and the boot that dispatches through `SmokeSuites`), new `harness/suites-shared.js` (query params, device session, scene fixtures, helpers) and `harness/suite-{core,particles,cloth,backend,terrain,visual}.js`, new `harness/particles-wgsl-cloth.js` (the P3b/P3b-2 kernels; `particles-wgsl.js` keeps params, bindings and the P3a kernels and exports the core string, the tail composes them), tests/harness.test.js (parses every suite script, checks the `// owns:` header and the 600-line guidance, and asserts the suite markers against the union of suite sources).
validation: node --check on every touched file, node --test 12 pass, node smoke PASS; `?run=particles` 18/18, `?run=cloth` 9/9, `?run=all` 70/70 (one earlier run hit the known intermittent device-lost noise, clean on re-run).
decisions: the page is now a shell with the boot dispatch; each suite registers itself on `window.SmokeSuites`, so adding one is a file plus a script tag plus an entry in the boot order. Shared fixtures stay global rather than namespaced, which is what keeps the diff mechanical.
pitfall: the core suite file registers two ids (`device` and `sim`), and the boot's ordered fallback fails loudly if a suite forgets to register.
next: `harness/particles.js` (679 lines) is the last file over the guidance; its packing block is pure and could move to its own module with a node test.
