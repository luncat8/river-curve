# Findings & Pitfalls

## DOM & Global Scope

- `index.html` declares `<canvas id="canv">`, which binds `window.canv` in browsers. Never declare a top-level `let canv` or `const canv` in any script; access via `$('canv')` inside boot/setup functions.
- **Global-scope files cost V8 its inlining.** In a browser (and in one headless scope) the free functions live in the script's top scope and V8 optimizes across them. Loading the same files as separate `vm.runInContext` scripts in Node disables that: the identical 3000-step run measured 7.5–8.7 ms/step in a `vm` context vs 0.5 ms when the sources are concatenated into one `Function` body. Headless timing must therefore use `experiments/harness.js` (one script body), never one `vm` context per file, or every measurement is off by an order of magnitude.

## Geometry & Shores

- **Shores cannot cross when they are derived from the water curve.** `lx = x + n*w/2`, `rx = x - n*w/2` with a finite `w` puts the shores on opposite sides of their own centerline by construction. Keep the centerline as the only curve with state; an independent left/right bank spline needs a correspondence spine, index remapping and fold guards, and still lets the measured width go negative. Deriving the shores removed the whole class.
- **Do not smooth the curve to "calm" the shores.** A position Laplacian/Taubin pass on the centerline (0.04/0.03 in the old Engine A) froze meander growth completely: sinuosity stayed at 1.000 for 3000 steps, while the same engine without the pass reached 1.196. Bend growth lives in the same frequency band as the filter. Smooth the *displacement* field instead (convex 3-point, alpha 0.25, 2 passes) — that removes vertex zigzag and keeps the growth.
- **Width caps at a multiple of the bend radius** (`1.6 / |kappa_lag|`, applied after resampling). A cross-section much wider than its own radius of curvature folds its shores; the water that cannot fit is lake geometry for the contact sweep. Apply the cap after interpolation and on the *lagged* curvature: capping right after the raw per-step displacement discarded the widening that an inflowing tributary needs, and raw `|kappa|` on collinear stations can be huge while the cap is still meaningless.
- **Edge sinks sit on the boundary row** (`y = H - 1`): one cell short flips the meander phase of a freshly seeded reach.
- Resampling to a fixed `DS` makes split/merge implicit: a growing curve gains stations, a collapsing one loses them, and no bookkeeping is needed.

## Hydraulics, Width & Mass

- **One width law: Manning normal width.** `w_eq = Q / (d * v)` with `d = 0.10 * Q^0.3` keeps `d^(5/3) = Q^0.5`, so `w_eq ∝ Q^0.5` (Leopold–Maddock) and the bed `h_bed = 0.45 - d` stays inside the heightmap. Every shore separation relaxes to this single function — seeding, rewetting and the live response — so there is no second "target width" to drift from.
- **Width is water amount, and it is the only thing that makes live Q visible.** `applyWaterWidthResponse` moves the water edges by a bounded `(w_eq - w)` per step. At `Q = 0` the target is zero and the curve collapses continuously; the centerline and its nodes stay, so a later Q reuses the same watercourse.
- **Keep the width response separate from terrain/sediment morphology.** Forcing erosion/fill to match `w_eq` would override the `cut - fill` bank balance and break mass conservation; the width response must not stamp terrain.
- Do not feed noisy pointwise local grade into the width target: local slope drives speed, erosion and deposition, but a pointwise width target produced repeated contact nodes on a seeded cutoff.
- **Sub-cell curve motion vs integer cell snapping:** measuring `dV` from fractional heightmap cell deltas within the stamped cross-section keeps `sum(heights) + sum(load)` invariant to float precision. `Math.fround(0.45)` is below `0.45`, hence `hWaterFill = fround(hWater + 2^-24)` for a fill that must reach the waterline.
- **Receiver-CFL upwind transfer is not conservative:** the departure amount must be computed once at the sender and handed to the neighbour, so `Σ load` telescopes to `before - out + in`.

## Bend Response

- **A bend angle is a run, not a vertex pair.** `spline.measureBends` assigns every station the total turn and arc length of the whole same-sign curvature run. The gain compares the turn the bend *would* make over `bendRunWidths * w` of arc with the reference angle: `ratio = (theta / bendAngleRef) * (reference / run)`. Below the reference the bend is free; between one and two times it tapers to zero. This is what makes a bend stall instead of closing on itself, and it is scale-aware: a long shallow arc is not "tight".
- **Gain that peaks at the reference angle (sine law) is unstable downstream:** a bend that slows *and then speeds up again* past the reference angle re-accelerates into a runaway. Measured with a peak-at-reference curve, seed 3 went from sinuosity 1.0 to 2.64 and 63 cells of amplitude in 3000 steps.
- `bendRunWidths` is the single sanity scale. Measured on seed 3 at Q=1: 6 widths → runaway to a 63-cell folded mess; 10 → sinuosity 1.17 at 6000 steps with one visible neck; 14 → sinuosity 1.03, almost straight. 10 is the worked default. It is also the neck-cutoff control: the default stops bends before they close (no lake on seed 3 over 6000 steps), while `bendRunWidths = 5` at Q=2 pinches within 4000 steps and the graph turns the neck into a lake plus a dry loop.
- Unfiltered local `kappa` amplifies the `2*ds` grid mode; the causal downstream lag (`L ≈ 2.5w`) translates bends instead of diffusing them. With `kappa > 0` meaning `+n` is the outer bank, migration `~ v * |kappa_eff| * w * n` must push to the outer side, or meanders straighten into a line.

## Graph & Sediment

- **Flow never retires a curve.** Nodes and reaches stay when Q drops, a branch starves or a bend cuts off; a detached loop is a zero-through-flow lake curve. Reach removal exists only inside a transactional split (and is rolled back on failure).
- **A closed sediment loop has no lag.** Feed the current step's sink outflow back to the sources *within* the same step, weighted by `qSrc / Σ qSrc`; a previous-step reservoir round-trips stale (larger) values and the map gains sediment every step. Keep the staged `node.loadIn` in `totalLoad()` while it waits for the next solve.
- **A mid-map sink hijacks the network:** conductance ∝ 1/length, so a short interior branch to a test sink can win the split from the long map-edge outlet. Pioneer routing stops at the first existing reach (joined through a lake) or the map boundary.
- **A confluence can form a contact-node bag:** exclude endpoint contacts through the node radius plus the channel-width neighbourhood, or the two approaching centerlines spawn a second lake and parallel stubs. Expected: one lake, two inflows, one outflow.
- Bends that pass close but never close at the default angle budget are *correct*; a neck that does pinch becomes a lake node and the loop survives. Both are covered by `graph-test.js` (default budget: no lake, sinuosity > 1.05; `bendRunWidths = 5` at Q=2: lake + dry loop + drift < 1e-2).

## Terrain Generation & Live Rivers

- **Terrain generation is not simulation state.** `reset(seed)` rebuilds only the heightmap; the watershed (nodes, reaches, discharge, sediment) is unchanged. `graph.regenerate(seed)` re-stamps every lake and re-carves every live curve into the fresh map and re-baselines mass, so noise and seed can change mid-run without erasing the river. Cells outside the river bed are byte-identical to a plain generated map (asserted in `graph-test.js`).
- The pre-`regenerate` claim that noise had to stay generation-time was a consequence of `reset` erasing carving. With re-stamping it is no longer true.

## Contact Sweep

- Contacts are the physics of merging water, not a guard: when two centerlines come closer than the water they carry, the meeting is a lake node and both curves continue. `CONTACT_FACTOR 0.45` for distinct reaches, `SELF_CONTACT_FACTOR 0.85` plus a minimum separation in widths for a self pinch.
- Collapsed (zero-width) curves can run back over themselves after a cutoff. They carry no water, so they are not a shore crossing; audit only stations with `w >= 0.5`.
