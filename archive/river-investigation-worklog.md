# River investigation worklog

- `river.js`, `water.js`: conditional geometry remap, locally tapered lag, straight-flow deposition, live neighboring-cell targets.
- `map.js`, `law.js`, `report.js`: remove historical-bank target, default to clear source, report live terrain comparison.
- `experiments/`: stationary geometry, source balance, tilted/live neighbors, ledger and long-window regressions.
- Validation: all `experiments/*test.js`, `dom_smoke.js`, changed-script syntax and `git diff --check` pass.
- Clear-water seed 7, 0.2 noise/tilt, erosion 0.05, capacity 0.76, 41,390 steps: mean path travel per 10k-step window 5.17, 2.26, 1.76, 1.40 cells; ledger residual -9.1e-13. Last 1,390 steps: 0.19 cells.
- With unconditional remapping under otherwise identical settings: 1.94, 1.07, 0.82, 0.68 cells per 10k steps; residual zero. This is one numerical scene, not a visual-quality guarantee.
- Stationary 1,000 unconditional remaps changed the sine profile by 0.00015 cells; conditional remapping kept it fixed for 10,000 zero-motion steps. Real movement and spacing changes amplify the difference.
- A prototype moved both exchange strips to the displayed centerline and excluded eroded cells from filling; it suppressed the clear-water downstream deposition fixture. It was not retained. Defining overlap/ownership at centerline pixels remains open.
- Next: design centerline-adjacent cut/fill ownership, then inspect multiple seeds and source concentrations visually.

## Second pass — curve-adjacent cut/fill and the stall (2026-12-16)

- plan-river-investigation.md: footprint design rewritten — cut strips on the centreline band, fill strips one cell out with reach-wide ownership; wet-edge positioning and the open ownership question removed; remap scratch `max(n, m)` rule added.
- river.js: `buildFootprints` cut `start = 0`, fill `start = STRIP_DEPTH * 2`; `remap` computes length/`m` before `scratchFor(max(n, m))` (fixes the out-of-bounds mass write that leaked the ledger).
- water.js: `erodeSection` reports visible cut separately; `dwL`/`dwR` book visible cut/fill only — a virtual carve no longer widens the channel.
- experiments/: `scene_dump.js` (PNG of terrain + curve + footprints, env NOISE/ERODE) and `stall_profile.js` (per-window travel/drive/saturation/width + edit-locality histogram).
- Validation: full suite (17 fixtures + dom_smoke) pass; ledger drift 0 at 5k/41k; footprint cells within 3.6 cells of the curve in every scene (was 7.8–12.7); clear-water travel per 5k window now sustains ~1.5 cells instead of decaying 7.8 → 0.5; flat scene wMean 5.97 → 5.99 over 12k; source-sediment 20k: curved 20.7 vs straight 16.1 cells/sample (baseline stalled ~1).
- Decisions: visible-only width booking (virtual carve deepens the bed, cannot widen the channel — the previous `material` booking fed the speed decay); fill targets the old bank one pixel beyond the fill cell, which also removes the pillar-above-trench deposit hill; `start = STRIP_DEPTH * 2` rather than `0.5` keeps cut and fill cell-disjoint for every sub-cell curve position.
- Pitfalls: remap scratch OOB → `undefined` load → NaN massOf → renormalize guard silently drops mass; full note in findings.
- Next: visual pass across seeds/source concentrations; watch width in the `ERODE_RATE = 0.05` scene (grows 5.8 → 10.5 from real bank cuts — confirm it asymptotes); Fable anti-kink kit if strong-erosion zigzag reads badly.

## Third pass — topology: necks, crossings, oxbows (2026-12-16)

- plan-river-investigation.md: new "Topology" section — weld/junction/bridge passes, joint anchors, bonded visits, absorb rules, parameters, validation.
- river.js: topology block — persistent CSR grid (cell 4), kind1 weld (straddle → intersection + always-detach + duplicate-visit collapse, small-loop clean, already-cut joint guard), kind2 junction (bonded joint visits; touch = endpoint within 0.75 with joint on the other line), kind3 cross-reach (dock tips ±1, absorb split ≤6), absorb-on-cut for small closed leftovers, absorbDegenerate sweep at both ends of resolveTopology, bondSnap, joint-anchored remap preserving head/tail joint flags, cloneStation copies joint, setReachQ zero for closed reaches.
- water.js: advectReach floors section length at MIN_SPAN 0.25 — bonded visits sit microscopically apart after migration and speed/span demanded ~1e13 CFL substeps (an 8-second physics stall at step 26216).
- experiments/topology_test.js: neck weld → detach + closed ring; interior-crossing straddle → detach with the station on both lines; cross-reach dock; 2500-step run with ledger/spacing/fixpoint asserts. scene_dump.js: ds metrics exempt joint-adjacent pairs.
- Validation: suite 19/19 pass; scene_dump NOISE 0.1 cross 0 at 15k/30k (reaches 3/9, dsMin ≥2.35, drift ~0); topodiag NOISE 0.2 cross 0 at every checkpoint through 60k (reaches 8→17, cap/skip 0, 2.8 ms/step); topology share 0.075 at N=30000 (was 0.129 at 15k).
- Decisions: one op per pass with a fresh grid; never splice a pure crossing (kind2 insert-only); fragments (closed, ≤6 stations, at most one non-joint station) fold eagerly because they are operationally inert; the reach cap stays 256 and a blocked cut leaves a pinch, not an X.
- Pitfalls: blanket joint exemptions left old-joint crossings uncut (need joint AND on-line epsilon); re-cutting a breach churns the same waist (a candidate within 0.25 of a joint was already cut); junction visits drift apart by curvature and re-fire forever (bond + snap); tiny fragments fill the cap, and the cap-skip then blocks every other pair (sweep at both ends).
- Next: visual pass of scene-topo-15k/30k PNGs; re-check width asymptote; crossing-node feature stays optional per draft.

## Fourth pass — local subdivide/merge replaces the whole-reach remap (2026-12-16)

- Reported defect: the spacing repair still glitched — any uneven interval rebuilt the whole river by arc resample, re-interpolating every station (weird angles, lost geometry, old parts disappearing). Refactored to the c52 prototype's remesh shape per plan-two-shores: subdivide long spans with a 4-point cubic midpoint, merge short ones, never remesh between fixed endpoints.
- river.js: `needsRemap`/`remap`/`distributeMass`/`scratchFor`/`resizeSamples` removed; `adaptSpacing` (one bounded pass, spans in [0.5, 1.5] x spacing), `splitMid` (tangent-continuation midpoint clamped to 0.2 x span; endpoints never move; load from exact midpoint-cell overlap), `mergeShort` (drop the second station, endpoints and joints never go; cell load passes by arc ratio), recycled `spare` pool — no hot-path allocation.
- Joint gaps subdivide (a stretched span beside an anchored joint built a footprint strip half its length wide — fpMaxDist 8.09); merges stay joint-exempt. `mergeShort` also refuses a joint directly.
- water.js: migrateReach now calls `adaptSpacing` instead of the remap; the four topology appliers and dockFollow likewise.
- Metrics: the crossing detectors in scene_dump/topodiag now mirror the resolver's touch rule — an intersection within TOUCH of an anchored joint is a constructed node (docked mouth, junction), not an X; the raw sign test counted those as crossings while the finders correctly skipped them.
- Fixtures: migration_test, sediment_capacity_test (spacing 5.2 → 2.5 so splits actually fire) and remap_stability_test rewritten to the local ops — subdivide must never move or drop an existing station (the old test asserted the remap DID lose geometry), mass and concentration conserved, repair idempotent.
- Validation: suite 19/19; scene_dump NOISE 0.1 cross 0 at 15k/30k (fpMaxDist 3.75/3.71, ds in bounds, drift 0); topodiag NOISE 0.2 cross 0 through 30k (reaches 24, cap/skip 0, 3.5 ms/step).
- Next: visual pass of scene-topo PNGs in the live GUI; watch the width asymptote.
