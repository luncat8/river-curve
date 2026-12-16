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
