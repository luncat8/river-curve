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
