# GPU redesign — c52js-webGPU (plan)

## Question

The WebGPU port was render-only: 6 render pipelines, 0 compute pipelines, 0 storage
buffers. All physics (particles, cloth-like film, gas pressure, topology, erosion)
ran on CPU in `sim.js`. Does any of it need GPU compute, and in what order?

## Measured answer (gpu-bench.js, headless node, 90–120 frames/scene)

| scene | scale | frame | dominant kernels |
|---|---|---|---|
| foam (gas+cloth) | 2 118 edges | ~17 ms | collide 6.4, cloth residual 5.3, resolveCrossings 3.4, rebuildFaces 1.7 |
| foam ×4 area | 9 353 edges, 642 cells | ~76 ms | collide 27, cloth 23, crossings 16, rebuildFaces 7.6 |
| erosion, 760 particles (cap lifted) | 548 edges | ~78 ms | advanceRiverParticles 69 (inside: contact 55, sampleTerrain 3.7) |
| banks / erosion / lab | ~600 edges, ~60 particles | 8–10 ms | particle contact ~3–4.5, collide ~1.2–1.6, cloth ~0.5–0.8 |
| lab (new: gas + river particles + erosion) | 601 edges, 9 cells | ~8–10 ms | same river profile; live gas adds <0.1 ms |

Heightmap ladder (cells): terrain image build on CPU is per-dirty-frame today
(erosion bumps `mapVersion` most frames): 128×256 = 19 ms, 512×1024 = 300 ms,
1024×1024 = 580 ms, 1024×2048 = 1 190 ms. `MAP.generate`: 0.2 s → 11 s over the
same ladder. Terrain sampling is cheap (1.5 µs/sample).

Conclusions:

1. **Gas pressure is not the bottleneck and never was.** `computePressure`
   (P = n/A) is 0.02–0.34 ms/frame (<0.5 %) even at 9 353 edges. What gas actually
   costs is the *topology* that maintains the faces whose areas it needs
   (`rebuildFaces`) plus cloth integration. Porting the pressure law alone to GPU
   buys nothing measurable.
2. **Topology dominates the gas/cloth scenes**: collide + resolveCrossings +
   rebuildFaces ≈ 55–65 % of frame at foam scale. These are serial planar-graph
   surgery (merge/split/weld, half-edge walks) on JS arrays.
3. **Particles dominate the river scenes as soon as the cap lifts**: contact is
   O(particles × face edges) because `filmScan` lists are rebuilt on every topo
   bump; at 760 particles it is 55 ms of a 78 ms frame. Particles and film
   (cloth) are two-way coupled (`resolveParticleContact`,
   `applyRiverParticleForces`, node↔particle separation in `substep`) — they
   must move to GPU **together, sharing position buffers in one compute
   encoder**, or not at all. Splitting particles alone means a node-position
   readback per substep (4–12×/frame) and loses.
4. **The heightmap is the first hard wall for "bigger map"**: the CPU per-pixel
   terrain rasterizer is already ~19 ms/frame at today's 128×256 and is
   asymptotically impossible at 1024+. Generation is 5–11 s one-off at 1–2 M cells.

## Decision

Full GPU redesign, phased, benchmark-gated. Float32 GPU math is accepted
(divergence from the float64 CPU path is fine; validation is by invariants —
mass/ledger closure, finite state, segment counts — not bit equality). The CPU
sim stays as a runtime-selectable backend (`backend: cpu | gpu`) and as the
no-WebGPU fallback; Canvas2D fallback is untouched.

## Phases

- **P1 — heightmap on GPU (done, this change).** Heights + erosion baseline are
  uploaded as `r32float` data textures; ramp/hillshade/contour/delta colouring
  runs in the `htex` fragment shader (`webgpu.js`). The CPU
  `RENDER.ensureTerrainImage` path now serves only the Canvas2D fallback.
  Gate passed: smoke + WGSL parse; CPU terrain-image cost removed from the
  WebGPU frame.
- **P2 — heightmap compute (in progress).** Seeded fBm generation, global
  min/max reduction and normalization now run in WGSL and match `MAP.generate`
  on Chrome/NVIDIA at 1024² (max absolute delta `2.98e-8`). Browser evidence:
  CPU generation 308.670 ms versus GPU compute + readback wall 25.940 ms; the
  GPU timestamp for the generation/reduction/normalize pass was 0.196608 ms.
  The prototype still reads heights back and leaves CPU state authoritative;
  it can retain the normalized storage buffer, and the production renderer
  consumes a version-matched buffer directly (CPU upload remains fallback).
  A GPU terrain transaction now serializes up to 256 ordered carve/deposit
  edits, then runs wet-channel diffusion and bank talus slumping before one final
  map readback. The integrated browser workload exercises 32 edits plus the
  smoothing/slump stage against `EROSION.applyBrush` and `EROSION.smoothRiverBed`.
  Chrome/NVIDIA passed the combined particle gate: 12 controlled production
  `EROSION.exchangeParticle` operations, real wet mask/smoothing, exact final
  terrain and per-brush ledger parity; suite PASS 13/13, no GPU errors. A further
  renderer-owned mirror path is now wired and hardware-validated: opt-in CPU brush
  capture replays into the resident terrain buffer without a per-frame readback,
  and falls back to a full CPU upload for unsupported edits. Chrome/NVIDIA passed
  the full visual suite at 40/40: the production renderer consumed the GPU-resident
  height buffer (4/245760 px diff, max channel Δ 1) and replayed 12 particle brush
  transactions plus smoothing into its mirror with max CPU/GPU height Δ 0. CPU
  simulation remains authoritative. `clampBudget` is not replayable and takes
  fallback. Zero per-frame height traffic is now the steady state for supported
  edits.
  Target: 1024×1024 generation < 100 ms, zero per-frame height traffic. Zoom is
  then just a viewport over a resident height buffer/texture (segment density
  scales via `H_TARGET`, world size independent of map size).
- **P3 — coupled particles + cloth + gas compute.** Fixed-capacity SoA buffers
  (nodes, edges, faces, particles). One compute encoder per substep: spatial
  hash build → particle advection/contact → particle→node force scatter →
  edge springs + ΔP pressure scatter (face areas by atomic edge scatter —
  the cheap gas law rides along here, not as its own phase) → bending/angle
  passes → integrate. No readback inside the substep loop. Topology stays CPU
  at the frame boundary (one position readback per frame, not per substep).
- **P4 — topology decision gate.** After P3, re-run `gpu-bench.js` at target
  scale (≥1 000 river segments, ≥1 000 particles, 1024² map). If
  collide+crossings+rebuildFaces still exceed ~30 % of frame, topology itself
  must be redesigned (GPU split/merge with compaction, or CPU topology at
  reduced frequency with GPU-side interpolation). Do not start P4 before the
  P3 numbers exist.
- **P5 — scale-out.** Raise caps behind the backend toggle: particles ≥ 1 000,
  map ≥ 1024×1024, river length via smaller `H_TARGET` at zoom. Each raise is
  gated on `gpu-bench.js` frame ≤ 8 ms at the new scale.

## New scene

`lab` (added with this plan): erosion terrain + river particles + five live-gas
bubbles on the same film (`SIM.hasLiveGas`). It is the regression scene for
every phase — if gas, cloth, particles or erosion break, `lab` shows it.
`gpu-bench.js` profiles it alongside the shipped scenes.

## Validation per phase

`node gpu-bench.js` (kernel table must improve or the phase is reverted),
`node smoke.js` (all scenes incl. `lab`, mock-WebGPU draw-list checks),
WGSL parse of every shader block, invariant checks (sediment ledger, finite
positions) at the new scale. No phase lands on frame-time vibes.
Real-hardware gate: `browser-tests.md` suites via `_run_webgpu-smoke.py`
(device/shader compile, GPU heightmap oracles, production-renderer readback,
CPU/GPU/queue/readback timings labelled separately) — node mocks validate
plumbing only, never GPU correctness or performance.
