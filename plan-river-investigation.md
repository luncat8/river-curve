# River evolution investigation

## Baseline findings

- The reported clear-water scene (seed 7, noise 0.2, tilt 0.2, erosion 0.05, capacity 0.76) reproduced after 41,390 steps: both banks in all 61 sections were advancing near the per-step limit, but mean asymmetric advance was only about `0.0000012` cells/step. The ledger closed. The low swept-footprint cost let both virtual banks keep widening while their nearly equal motion cancelled from the centerline.
- A sediment-rich reproduction placed deposits up to `0.072` above terrain sampled three cells outward. That comparison was not against a stable pre-channel bank reference, so it did not establish the correct ceiling.
- In the source-sediment path, saturation-driven deposition also acted on exactly straight samples. Symmetric deposition can still form raised bars, while unequal available fill headroom can create a small spurious centerline shift.

## Implemented diagnosis and changes

1. `MAP.generate` snapshots an immutable `bankReference` before channel excavation. Each deposit cell targets the original ground sampled outward from its local virtual bank (`RIVER.BANK_REFERENCE_OFFSET`), including live tilt. Fill approaches the positive remaining headroom and books only the stored float delta. Float32 writes round downward; partial strip coverage is applied even when a fill fraction reaches one, so a cell cannot overshoot either its bank target or the covered fill budget.
2. The erosion displacement solve includes the swept terrain/reserve cost plus the section's flow-column resistance (`d · ds`). Thus a nearly depleted footprint no longer turns into free, maximum-width motion. Symmetric clean-water exchange changes width but does not steer the centerline; only the curvature-driven share migrates it. Bend resistance and curvature response taper smoothly and retain a nonzero response rather than entering a hard zero zone.
3. Deposition is bend-local. A smooth response `r = turn / (turn + BEND_DEPOSITION_SCALE)` gives zero depositional activity at zero curvature and approaches one in a tight bend; the activity scales as `r²`, and inner-bank allocation transitions smoothly with `r`. Over-capacity load can remain suspended through a straight reach rather than creating straight-reach bars. Once a bend deposits, its fill still approaches the immutable bank height asymptotically and never exceeds it.

## Validation results

- `experiments/stall_diagnostic.js`, rerun for 41,390 clear-water steps with erosion `0.05`, capacity `0.76`, seed 7/noise `0.2`/tilt `0.2`: last-step `meanMigration=0.0001949094706`, `zeroCostSides=13`, `bothTinyCost=0`, `bothMaxAdvance=0`, `meanReserve=0.02783`; ledger residual and drift were zero. The baseline last-step mean migration was about `0.0000012` cells/step.
- The default curved preset, source fraction `0.3`, seed 7/noise `0.1`/tilt `0.2`, was measured through 7,000 steps. Mean distance from its initial centerline rose from `0.411` at 1,000 to `1.332` cells at 7,000. Width mean rose from `5.71` to `6.53`; ledger residual was `9.6e-14` (eroded `18.26`, deposited `1.43`, input `5.65`, exported `9.29`).
- `experiments/source_deposition_test.js` verifies a sediment-rich exactly straight reach does not deposit or drift, while a default-source curved reach deposits and migrates more per sample in the curved bins than in near-straight bins. At a diagnostic turn split of `0.02`, measured smoothed movement was `0.0001599` (near-straight) vs `0.0003696` (curved) cells per section-step, and fill was `2.10e-6` vs `4.47e-6` per section-step. It also checks every stored fill against its target and closes the sediment ledger.
- `experiments/bank_deposition_test.js`, `sediment_ledger_test.js`, `section_step_test.js`, and `sediment_capacity_test.js` cover local unequal/tilted bank heights, float32/partial-cell behavior, decreasing erosion with increasing bank head, smooth bend response, and load accounting.
- All experiment test scripts, the DOM smoke test, JavaScript syntax checks, and `git diff --check` pass.

## Remaining

- The arc-length remapper itself was not changed: the existing moving-sine, remap-conservation, and long-run preset fixtures show continued movement, so resampling was not the measured stall cause. A separate no-motion geometry-error comparison remains useful before changing interpolation.
- The tests establish numerical behavior and bank-height constraints; visual review across several seeds, source fractions, and map-edge cases remains a follow-up. Do not infer a visual-quality claim from ledger closure alone.
