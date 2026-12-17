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
- **P2 — heightmap compute and renderer-owned GPU mirror (done).** Seeded fBm generation, global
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
  edits. Hardware gate: full `run=all` PASS 40/40 in 3 494.92 ms on Chrome
  151 / NVIDIA Ampere; renderer mirror replay max CPU/GPU height Δ exactly 0,
  heightmap parity Δ 2.980e-8, HTEX 128 draws 0.458752 ms. Timing samples from
  that run are load-flagged and are not a CPU/GPU comparison.
  Target met: 1024×1024 generation < 100 ms, zero per-frame height traffic. Zoom
  is then just a viewport over a resident height buffer/texture (segment density
  scales via `H_TARGET`, world size independent of map size).
- **P3 — coupled particles + cloth + gas compute.** The CPU substep
  (`SIM.Sim.substep`) is one coupled block: particles push the film
  (`applyRiverParticleForces`), the film pushes particles back
  (`resolveParticleContact` through `filmScan`), gas pressure drives the film
  (`computePressure` → ΔP scatter), and erosion/banks read both once per frame.
  Splitting that block across the bus costs a node-position readback per
  substep (4–12×/frame) and loses, so the port is all three or none — but it
  lands in three gated slices so each one carries its own evidence.

  **Shared data layout (all `storage` buffers, fixed capacity, SoA by field).**
  Capacities are powers of two and sized from `H_TARGET` + world area, never
  grown mid-substep; the CPU uploads only the live prefix and passes `nN/nE/nF/nP`
  as uniform counts.

  | buffer | fields | capacity | writer |
  |---|---|---|---|
  | nodes | `pos`, `vel`, `acc` (vec2), `flags` (alive/wall/pinned), `deg` | 8 192 | integrate (GPU), topology (CPU) |
  | nodeAdj | CSR: `off[8193]`, `idx[32768]` edge ids | rebuilt on topology change | CPU |
  | edges | `ab` (vec2u), `L/R` faces, `rest`, `flags` | 32 768 | springs (GPU), topology (CPU) |
  | faces | `gas`, `area`, `P`, `friver`, `hue` | 8 192 | gas scatter (GPU) |
  | particles | `pos`, `vel`, `prev`, `radius`, `face`, `born`, `sediment`, `bend`, `mobility` | 4 096 | advect/contact (GPU), erosion exchange (CPU) |
  | hash | `cellStart[4097]`, `cellItems[4096]` | 64 px cells | hash build (GPU) |

  **Per-substep dispatch order (one `GPUComputePassEncoder`, no barriers on the
  CPU side, no readback):**
  1. `clearAccum` — zero `vel/acc` and `faces.area`.
  2. `faceArea` — per alive edge, atomic add `±0.5·cross(a,b)` into `L`/`R`
     (same signed convention as `computePressure`), then `pressure` in the same
     pass over faces: `P = min(PMAX, gas / max(area, A_MIN))`.
  3. `hashCount` → `hashScan` (single workgroup Hillis–Steele over 4 096 cells)
     → `hashScatter`.
  4. `particleAdvance` — terrain gradient from the resident P2 height buffer,
     `inertia` blend, `maxSpeed` clamp, brush-circle bounce, drain recycle flag.
  5. `particleContact` — 3×3 cell neighbourhood, the same soft spacing force as
     the CPU `RIVER_SPREAD_RANGE`/`BANKS_SPREAD_RANGE` loops; `mobility`
     (from `BANKS.bankMobility`, per particle, uploaded once per frame) weights
     the split.
  6. `filmContact` — per particle, edges in its 3×3 neighbourhood instead of
     `filmScan` face lists: the scan exists on CPU only because it lacks a
     spatial index, and the hash already provides one. Same push-out, same
     `bankX/bankY/bankW` accumulation.
  7. `particlePush` — `applyRiverParticleForces` and `applyRiverShrink` as
     atomic scatters into `nodes.acc`.
  8. `springs` — per non-wall alive edge: ΔP term (`0.5·KP·ΔP·(dy,−dx)` to both
     ends) + spring `KS·(len>rest ? len−rest : 0) + KT` + plastic creep on
     `rest`; atomic into `nodes.vel`.
  9. `bend` — per node over CSR `deg`: degree-2 laplacian/dynamic smoothing/
     tangent/kink, degree-1 retraction, degree-3+ junction relax or wall slide.
     Reads positions only, scatters `vel/acc` — the CPU pass's two loops
     (build `lx/ly`, then apply) become one pass because the laplacian of
     neighbours is read from the same position buffer.
  10. `integrate` — `|v| ≤ V_MAX`, friction zeroing, 3 px displacement cap,
      analytic rounded-box wall projection, brush clamp.
  Two constraints found while implementing P3a reshape that list:
  WGSL core has **no float atomics**, so every scatter above is a per-target
  *gather* (spacing gathers neighbours, film contact gathers edges, node push
  gathers particles) — nothing writes two outputs from one invocation. And
  `maxStorageBuffersPerShaderStage` is 8 on the guaranteed tier, so the SoA
  fields are packed into interleaved blocks (particles 10 floats, nodes 5,
  edges 4, one grid block per grid: start · count · cursor · items) instead of
  one buffer per field. Uint atomics are used only by the grid counting sort,
  which keeps candidate iteration order stable and the stage deterministic.
  Only the pass *sequence* matters, so one compute pass per grid stage and one
  for the coupled physics is enough; the ordering above is the only sync.

  **Frame boundary (CPU, unchanged):** one readback of `nodes.pos/vel` and the
  live particle prefix → `collide()`, `remesh()`, `rebuildFaces()`,
  `resolveCrossings()`, `locate()` per particle, erosion/bank exchange
  (`EROSION.exchangeParticle`, `BANKS.exchangeParticleHit`), spawn/drain/oxbow
  recycle, CSR rebuild if topology changed, upload of the next substep's
  uniforms. The CPU arrays stay the source of truth for topology and for exact
  float64 sediment accounting; only the inner integration is float32.

  Slices, each with its own gate:
  - **P3a — GPU particle stage (implemented, hardware gate pending).**
    `harness/particles-wgsl.js` + `harness/particles.js` run the grid build,
    `pAdvance` (terrain gradient, inertia, `maxSpeed`, brush bounce, wall
    projection), `pSpacing`, three `pFilm` passes and `nPush` in one command
    buffer from a single per-frame upload of nodes and edges; nothing is read
    back until the frame boundary. Browser suite `?run=particles` compares it
    with `SIM.Sim.advanceRiverParticles` and `applyRiverParticleForces` from an
    identical snapshot. Evidence so far, Chromium 158 / SwiftShader (relative
    only, not a hardware verdict): 700 particles · 618 nodes · 620 edges,
    max |Δposition| 0.138 px and max |Δvelocity| 2.76 px/s after one substep,
    node impulse Σ identical to the CPU scatter with max per-node |Δ| < 0.005
    px/s, 120 readback-free substeps stay finite and inside the wall.
    Real hardware (Chrome 151 / NVIDIA Ampere) passed the whole suite 51/51
    with a clean runtime, so the correctness half of the gate holds there.
    Timing half: the first hardware attempt reported a 10.09 ms timestamped
    pass against a 6.76 ms per-substep queue wall, which cannot both be true.
    Cause: the timer fired on the *first* submission of freshly created
    pipelines (lazy compilation + allocation land inside the pass) and covered
    only the physics pass, excluding the grid build. The substep is now one
    compute pass — grid count, scan, scatter, advance, spacing, three film
    contacts and node push — so one timestamp spans all of it, and the suite
    discards 10 warm-up submissions before timing 12 more, reporting medians
    for GPU exec, queue wall and the CPU stage. On the sandbox those three now
    agree (13.97 ms exec vs 14.80 ms queue wall vs 7.10 ms CPU, SwiftShader).
    The suite also splits the substep into one pass per stage — grid, advance,
    spacing, film contact, node push — each with its own timestamp, so a
    marginal gate reports which stage to attack instead of only that it lost
    (sandbox split: spacing 7.62 ms and film contact 5.91 ms of 13.97 ms; the
    split adds pass overhead and is a tuning view, not the substep cost).
    **Gate passed on hardware** (Chrome 151 / NVIDIA Ampere, `?run=particles`
    PASS 13/13, runtime clean): GPU exec 2.294 ms median (min 2.163) against a
    7.500 ms CPU stage at 700 particles, i.e. 3.3×, with the split reading
    `grid 0.52 · spacing 0.98 · film 0.26 · push 0.72 ms`. The grid build is
    now 23 % of the substep and the single-invocation scan inside it is the
    next thing to shrink, not a blocker. P3 continues to P3b.
  - **P3b — cloth + gas in the same encoder.** Two slices, each benchmarked
    against its CPU counterpart before the next one starts.
    - **P3b-1 — the force chain (implemented).** Six kernels replace the CPU's
      per-node and per-edge loops: `fPressure` (face area as a fan-sum gather
      over the face's edge list, then `min(PMAX, gas / max(area, A_MIN))`),
      `kSprings` (pressure force `0.5·KP·ΔP·perp(e)` plus the elastic term into
      the spring accumulator), `eCreep` (plastic rest-length relaxation),
      `kShrink` (river-face straddle gather, spawn-radius taper, `1/|Σ|`
      normalisation), `kLap` (degree-2 laplacian) and `kBend` (bending,
      speed-proportional smoothing and the anti-kink term, all node-local).
      The packed layout grows to nodes `12` floats (position, push, velocity,
      spring, laplacian, flags), edges `8` (endpoints, flags, `L`, `R`, rest)
      and faces `6` (gas, area, pressure, river flag, alive). Two CSRs
      (`face → edges`, `node → edges`) are uploaded once per `prepare`, so
      every kernel is a gather and no float atomics are needed.
    - **P3b-2 — integrate and separate in the same encoder (implemented).**
      `kIntegrate` (return-velocity clamp, friction, `V_MAX`, the 3 px
      displacement clamp, wall slide through a WGSL `proj()` of the rounded
      rectangle) and `kSeparate` (brush circle push-out, per-particle hard
      separation at `radius + 0.2`, final `proj` projection), appended to the
      substep so `fullStep` is the complete portable frame: particle grid,
      advance, contacts, node push, cloth/gas forces, integrate, separate — one
      compute pass, one submit, no readback.
    - Gas and shrink are gated by the scene like the CPU pass: `fPressure` and
      the pressure half of `kSprings` stay out unless the scene has live gas,
      and `kShrink` unless it is a river scene. Without that gate the river
      scenes get a pressure force the CPU never computes.
    - **Gate passed on hardware** (Chrome 151 / NVIDIA Ampere, `?run=particles`
      PASS 18/18, runtime clean): the portable substep runs the 700-particle
      river frame in **1.180 ms** of GPU exec against an **11.20 ms** CPU
      substep with `collide`/`remesh` disabled — 9.5×, with the P3a stage
      re-measuring 1.769 ms against 7.755 ms. Remaining CPU-only cost is
      `collide`/`remesh` (≈2.0 ms of an 11.1 ms substep on the SwiftShader
      sandbox, so ~18 %), which is what P3c has to either port or budget for.
    - **Still CPU-side:** `collide()`, `remesh()` and the erosion/banks
      separation branch (`bankResistance > 0`). They are topology upkeep, so
      the stage needs one readback per frame until they are ported or unless
      P3c keeps them as the CPU's job — the measured cost split is in the
      worklog, and the gate below excludes them from the GPU budget.
    - Validation (`?run=particles`): the stage is re-uploaded before each
      comparison because the suite's earlier loops leave the GPU state ~150
      substeps ahead; the CPU reference runs with `collide`/`remesh` switched
      off. Observed on the 700-particle river scene: force phase worst `|Δ|`
      0.0027 px/s of 831.9 (velocity) and 0.0042 of 268.3 (spring), node
      positions after one substep mean 0.0168 px, worst 0.855 px, 2 of 600
      beyond 0.5 px — the two outliers sit on the hard separation radius, where
      a particle that is 0.1 px off flips the contact.
    - Order inside one compute pass mirrors the CPU substep exactly: pressure →
      springs (which read the *pre-creep* rest length) → creep → shrink →
      laplacian → bending. The gas-driven speed test reads the velocity from
      before the bending term; applying it afterwards multiplies the smoothing
      coefficient by ~2 and was the last real discrepancy in this slice.
    - A dead face keeps its last pressure and a dead node keeps its last
      accumulator, because the CPU's edge loop reads `fP` and its integrate
      step reads `vx/vy` for any slot >= 0 — zeroing them on the GPU fakes a
      large `ΔP` and breaks the comparison.
    - Validation (`?run=cloth`): the CPU accumulators are captured by running
      one `substep` on a particle-free `lab` state and reading `vx/vy` and
      `ex/ey`; the force-phase input is snapshotted first and restored before
      the GPU runs on it, since the substep itself mutates positions, rest
      lengths, node flags and topology. Observed: face area Σ within 4 ppm of
      the CPU fan sum, worst per-face `|ΔP|` 1.3e-5, velocity accumulator
      worst `|Δ|` 0.017 px/s of 1213.5, spring accumulator worst `|Δ|` 0.004 of
      278.8. Gate: the same invariant set as P3a plus `Σgas` drift < 1e-4
      relative and cells stable ±2 over 600 frames.
  - **P3c — backend wiring.** Split in two, because the first half exposed a
    structural limit of the frame boundary.
    - **P3c-1 — the round trip and the long-run comparison (implemented).** The
      stage grows `uploadState` (particles, nodes, edges, faces and both CSRs,
      never the ground mirror), `readState` (persistent readback buffers, one
      copy each per frame), `syncToSim` (particle and node state, plastic rest
      lengths, face area and pressure) and `runFrame(sim, el)`: the sim keeps
      owning the frame loop, its `substep` is redirected to `fullStep` for the
      duration of the frame, and `resolveCrossings`, `collide`, `remesh` and
      `housekeeping` are deferred until after the single readback so the CPU
      upkeep sees what the GPU produced. New `?run=backend` compares 300 frames
      of each backend on invariants — ledger closure, finite state, bounded
      counts, wall containment — never on matching counts, because 300 frames
      of this system is chaotic.
    - **P3c-2 — the per-substep upkeep: deferred, see the deferred list.**
      Measured, not assumed: over 300 frames the GPU boundary keeps 415
      particles against the CPU's 110 and ends with 3 cells against 13.
      Particle spawning and draining, like `collide`/`remesh`, are per-substep
      hygiene on the CPU; doing them once per frame is what diverges. Flipping
      the default backend needs either per-substep upkeep on the GPU or a
      per-substep readback, so **the CPU stays the default backend** and P3
      closes here with the compute path landed and the wiring proven, not
      switched on.
    - Frame phases on the software sandbox, for orientation only: upload
      0.50 ms, submit ~0 ms, readback wait + copy 105 ms (that wait is the
      frame's twelve substeps running on SwiftShader, not copy cost), CPU
      upkeep 5.10 ms.
  If P3a's gate fails, the particle stage goes back to CPU and P3 stops there —
  the plan's premise is that particle contact dominates the river scenes, so a
  slow GPU stage disproves the phase rather than needing a rescue.
- **P4 — topology decision gate.** After P3, re-run `gpu-bench.js` at target
  scale (≥1 000 river segments, ≥1 000 particles, 1024² map). If
  collide+crossings+rebuildFaces still exceed ~30 % of frame, topology itself
  must be redesigned (GPU split/merge with compaction, or CPU topology at
  reduced frequency with GPU-side interpolation). Do not start P4 before the
  P3 numbers exist.
- **P5 — scale-out.** Raise caps behind the backend toggle: particles ≥ 1 000,
  map ≥ 1024×1024, river length via smaller `H_TARGET` at zoom. Each raise is
  gated on `gpu-bench.js` frame ≤ 8 ms at the new scale.

## Deferred, low priority

- **Porting the CPU upkeep to the GPU (P3c-2).** `collide()`, `remesh()`, the
  erosion/banks separation branch in the particle loop, and the river particle
  drain/spawn cycle. This is the work that would make the GPU backend a true
  drop-in and remove the per-frame readback; until it lands the CPU stays the
  default backend. It is deliberately not scheduled: the CPU path is
  authoritative and correct today, the readback is one copy per frame, and the
  measured gain is bounded by that upkeep's share of a frame rather than by the
  substep math, which is already 9.5×.
- **Per-stage grid scan.** The grid build is ~23 % of the particle substep and
  its scan is a single invocation; a workgroup scan would shrink it.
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
