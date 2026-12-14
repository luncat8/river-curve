# central-line migration worklog — plan-central-line.md acceptance (migration/filter tuning)

plan id: central-line migration/filter tuning (one-curve mode)
changed:
- experiments/migration.js — rewritten: known moving-sine sign fixture (±3 rows), detrended cross-correlation with parabolic sub-row refinement, migration-off static control, strong seed signed-downstream threshold, inflection-spacing wavelength held separate from amplitude/sinuosity, zigzag bound, weak-seed expected-failure control
- ui.js — removed redundant post-loop seed sync (loop already covers the seed range row)
- skills/river-validation.md — calibration specifics for the sign fixture and static control
- findings-pitfalls.md — new section with reusable skills and pitfalls

validation:
- `node --check` all scripts + migration.js: pass
- fixtures.js: 62 checks pass
- smoke.js: pass; dom_smoke.js: pass
- migration.js: 15 checks pass (sign ±2.5 recovered for known ±3, strong sub=0.82 rows @2700 steps, floor sub=0 corr=1, weak cross 3->13)
- long run 6k steps (previous-task baseline re-verified): 0 NaN, drift 6.2e-9, 0.45 ms/step

decisions:
- no model change: ablation showed LAG_WIDTHS=2.5 already optimal — translation drive of an EMA lag is ωτ/(1+(ωτ)²), max at ωτ=1 (τ≈9.5 samples ≈ 2.4w at the default width); no-lag kills translation (0.59 -> 0.01 rows), lag×4 attenuates it (0.32). lag() is the downstream-translation engine; do not simplify it away
- elastic gain is the main brake and stays: bends tighten while evolving (turn 35°->61°, gain 0.42->0.15), so migration decelerates by design; gain-off destabilizes (w 12->16, translation reverses 1.48 -> 1.04) — slow migration is not fixed by raising elasticLimit
- translation is real and monotone at defaults: 0.33 -> 1.46 rows over 7200 steps, sign always +y (downstream); noise floor with migration off is exactly static (corr 1), so any positive sub-row shift is signal
- sign fixture bounds: linear detrend recovers ~17% low at window ≈ 1 period (2.5 for 3 rows); mean detrend recovers exactly but leaves real tilt — keep linear detrend (conservative) and assert recovery in [2.4, 3.6] with corr > 0.97 (cos of the phase gap is the ceiling)
- weak seed is an expected-failure control: low curvature makes sign(klag) noise dominate, bend runs fragment, inflections 3 -> 13, wavelength 120 -> 29 (zigzag) — this is why acceptance demands a strong seed; no deadband added (a curvature floor would raise a gain floor, which plan-tight-angle forbids)
- terrain band note: heights are capped at the noise base (≤ 0.1), so a swept bank band has bounded cut volume; cut still flowed linearly over the tested horizon because the bank meets fresh cells while translating

pitfalls:
- vacuous acceptance checks: the previous fixture passed `Math.abs(shift) >= 0` (always true) plus an always-true OR — a static in-place bend passed; read fixture thresholds for always-true conditions first
- correlation of two sines Δ rows apart is cos(Δφ), not 1 — demanding corr ≈ 1 on a known-shift synthetic fails by construction

next step:
- start the parallel water modes (two shores, gas, body, spline) on the shared flow/GUI contracts per their plans
