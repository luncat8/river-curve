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
