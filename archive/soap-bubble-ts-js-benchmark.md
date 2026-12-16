# Soap-bubble simulation — TS reference vs JS port benchmark

date: 2026-12-16 · branch `arena/089ae144-river-curve`
scope: `prototype/curve/soap-bubble-simulation/claude-fable-5.2-xhigh` (TS original) vs `c52` (JS port + new particles scene)
tool: `prototype/curve/soap-bubble-simulation/bench.mjs` — run with `node prototype/curve/soap-bubble-simulation/bench.mjs`

## method

- headless, single process, both `Sim` classes imported side by side (Node v22.22.3 native type-stripping runs the `.ts` unchanged)
- fixed world 1240×780, seed 1337, 150 warmup + 450 timed frames at 60 fps
- deterministic script per frame: lissajous pointer stroke (brush always on), gas add/sink phases, `addBubble` every 150 frames — identical for every impl and scene
- per-frame `sim.frame()` wall time: avg / p50 / p95; median of 3 process runs
- equivalence: FNV-1a digest over the full sim state (nodes, adjacency, edges, labels, rest lengths, cells, gas, stats, time) after the run — a matching digest means the two impls are bit-identical through 600 frames of identical input
- render layer excluded (headless, no canvas); reset time excluded from conclusions (first-call JIT)

## results

### equivalence — the port is faithful

| scene | digest (TS) | digest (JS port) | match |
|---|---|---|---|
| strata | 57d2a8ed | 57d2a8ed | ✓ |
| drift | 968dff97 | 968dff97 | ✓ |
| foam | 8553bd9c | 8553bd9c | ✓ |
| void | a591cecb | a591cecb | ✓ |

4/4 shared scenes bit-identical, before and after the optimizations below (digests did not move).
All runs finite (no NaN), identical point/cell/junction counts per scene
(strata 1065/23/34, drift 919/21/16, foam 2169/121/237, void 606/7/6, particles 801/12/18).

### performance — ms/frame, median of 3 runs

| scene | TS ref | JS port before | JS port after | Δ vs before | JS/TS after |
|---|---|---|---|---|---|
| strata | 1.357 | 1.470 | 1.231 | −16% | 0.91 |
| drift | 1.085 | 1.108 | 1.017 | −8% | 0.94 |
| foam | 4.385 | 4.226 | 4.040 | −4% | 0.94 |
| void | 0.562 | 0.566 | 0.537 | −5% | 0.96 |
| particles (JS only) | — | 1.822 | 1.548 | −15% | — |

- before the optimizations the port ran at parity with TS (JS/TS ≈ 1.02, within run noise);
  after them it is ~7% faster than the TS reference on shared scenes
- p95 tracks p50 (foam p95 ≈ 4.9–6.6 ms, others ≤ 3.8 ms) — no tail regressions
- the new particles scene costs ~1.5 ms/frame, i.e. it fits the 60 fps budget next to foam

raw (machine format, one pre-opt and one post-opt process run):

```
scene=strata impl=ts frames=450 ms_avg=1.357 ms_p50=1.233 ms_p95=2.417 digest=57d2a8ed
scene=strata impl=js frames=450 ms_avg=1.341 ms_p50=1.228 ms_p95=2.316 digest=57d2a8ed   # before
scene=strata impl=js frames=450 ms_avg=1.199 ms_p50=1.089 ms_p95=2.118 digest=57d2a8ed   # after
scene=drift impl=js frames=450 ms_avg=1.017 ms_p50=0.876 ms_p95=1.853 digest=968dff97    # after
scene=foam impl=js frames=450 ms_avg=4.035 ms_p50=4.143 ms_p95=4.932 digest=8553bd9c     # after
scene=void impl=js frames=450 ms_avg=0.518 ms_p50=0.491 ms_p95=0.670 digest=a591cecb     # after
scene=particles impl=js frames=450 ms_avg=1.530 ms_p50=1.424 ms_p95=1.884 digest=4413472a # after
```

## port inspection — verdict: good

file-by-file (types stripped mechanically, logic checked by hand + digest):

- `Sim.js` = `Sim.ts` **plus** the new scene's machinery: `npinned/pinX/pinY` (pinned crown
  anchors), `particles` + `spawn/advance/resolveParticleContact/applyParticleForces`,
  `gravity` param, scene `"particles"`. Every shared code path is the TS code verbatim —
  confirmed by the digests, not just by reading.
- `render.js` = `render.ts` plus crown-anchor rings, particle trails/dots, gravity tint.
  Dot/junction/film/border loops identical line for line.
- `App.jsx`/`Panel.jsx` = types stripped; deltas are all the new scene: `Particles` entry
  first in `SCENES`, default scene `"strata"` → `"particles"`, gravity checkbox (particles
  scene only), scene-specific hint text. Loop/HUD/keyboard/pointer/lite-quality logic identical.
- `main`, `index.html`, `cn`, `index.css`: entry renamed `.tsx`→`.jsx` only; css byte-identical.
- `vite.config.js`: adds `host 0.0.0.0` + `allowedHosts` (preview) and `node:` imports — intended.
- packaging: `c52` drops `@types/*` (correct for JS), adds `.gitignore` (`dist/`); TS project
  has no `.gitignore` (root covers `node_modules/` only) — cosmetic, nothing to fix.

intentional deviations (all deliberate, none defects): `gravity` param, particles scene,
default scene change, hint text, preview host config. Nothing from the TS original was dropped.

## optimizations applied (JS port only, TS kept as untouched reference)

1. **`filmScan(face)` — per-cell contact candidates** (`resolveParticleContact`).
   The particle↔film contact pass scanned every edge in the world (≈800) for each of 28
   particles × up to 3 passes × every substep; a particle can only touch films bordering
   its own cell (≈155). The list is cached per face and rebuilt whenever `topo` moves —
   every split/merge/pop bumps `topo`, so membership can never go stale. Ascending edge
   order preserves the original "first strict minimum wins" tie-break → outcome-identical.
2. **`buildGrid` cell-range cache** (`gbox` scratch Int32Array, reused across calls).
   The two-pass counting sort computed each edge's clamped cell range twice; pass 2 now
   reads pass 1's result. Same iteration, same layout → grid content and order unchanged.
3. **`advanceParticles` early return** when there are no particles — shared scenes skip the
   per-substep `Math.exp` + loop entirely (no state was ever touched by the empty run).
4. **`substep` hot-loop hoists** — `npinned` destructured once instead of `this.npinned[i]`
   per node; the hard-constraint particle loop became an indexed loop with an `nP` guard
   instead of `for…of` per node (the per-node iterator allocation was feeding the GC).

all four are outcome-identical by construction and were verified as such: every digest —
including the particles-scene digest `4413472a` — is unchanged after the patch.

### ideas rejected (with reason)

- reusing the collide grid across substeps → node motion makes it stale → missed welds,
  breaks equivalence
- restricting `locate()` to the face list → wrong answer when a film swept past the particle
  since the last `rebuildFaces`; the full scan is what self-heals `particle.face` each substep
- chained single-pass grid → removes the prefix sum but adds ~4 scattered writes per insert;
  estimated wash, and it rewrites both grid consumers for ~5% frame time
- moving `applyParticleForces` earlier in the substep → float addition is not associative,
  digests would move for no real gain
- optimizing `buildGrid` further / `rebuildFaces` → measured share is real (~24% of strata)
  but the remaining levers either change grid layout (candidate order → tie-breaks) or touch
  the delicate face-rebuild logic; not worth the risk for this pass

## validation

- `node bench.mjs` ×6 (3 before, 3 after): L1 smoke of `Sim.js` + equivalence proof, stable numbers
- profiled with `--cpu-prof` before/after: `resolveParticleContact` share 17.4% → 9.0%
  (particles scene), buildGrid share 27.8% → 24% (strata)
- `App/Panel/render` untouched this pass — no DOM smoke needed

## next

- if more particles-scene headroom is wanted: `locate()` per particle (3%) and
  `applyParticleForces` (9%) are the remaining particle-specific costs; both need a
  node/edge spatial query that survives mid-substep topology changes
- visual pass on the particles scene (gravity toggle, crown anchors) is still manual —
  the bench proves sim-state fidelity, not appearance
