# Findings & Pitfalls

## DOM & Global Scope

- `index.html` declares `<canvas id="canv">`, which binds `window.canv` in browsers. Never declare top-level `let canv` or `const canv` in any script; access via `$('canv')` inside boot/setup functions.
- Initial `index.html` has a malformed closing tag `<title>/title>` that swallows `<head>` in HTML parsers — fix in `0.1.0-plan.md`.

## Curvature, Sign & Stability

- **Frenet sign inversion turns meandering into diffusion:** with downstream unit tangent `t = (tx, ty)` and left-hand normal `n = (-ty, tx)`, define signed curvature `kappa = ty * (dtx/ds) - tx * (dty/ds) = -(dT/ds · n)`. Then `kappa > 0` means `+n` is the **outer** (cut) bank, and migration velocity `M * v * kappa_eff * n` always pushes toward the outer bank. Flipping this sign straightens every bend to a line.
- **Unfiltered local `kappa` causes `2*ds` sawtooth blowup:** `dx/dt ~ kappa(s)` without downstream lag amplifies the Nyquist grid mode (`2*ds`) fastest and never translates bends downstream. Always run the 1-pass causal exponential downstream filter (`L_lag ≈ 2.5 * w`) before computing `kappa_eff`.
- **Normal-offset banks fold before the centerline crosses:** a one-point frame lets endpoint migration rotate the source normal, and an inner offset reverses when `w/2` approaches the bend radius. Use a `2*ds` frame, cap width to a fraction of radius, then shrink only the widths implicated by residual local bank-segment crossings. Nonlocal neck crossings remain lake-node cutoff work.
- **Concentric-bank curvature bias (Engine B):** on a bend of radius `r`, `1 / (r - w/2) > 1 / (r + w/2)`, so computing curvature separately on inner and outer bank splines makes inner deposition systematically exceed outer erosion (chronic channel narrowing). Engine B must evaluate `kappa` on its reconstructed correspondence spine, never per bank.
- **Independent bank arc-length index drift (Engine B):** outer bank arcs are longer than inner bank arcs by `w * theta`. After independent resampling at fixed `ds`, `left[i]` and `right[i]` are no longer across from each other. Pair banks by geometric projection / medial walk, never by array index `i`.

## Hydraulics, Width & Mass Conservation

- **A previous-step sink return is not a closed loop in `terrain + load` accounting:** sediment emitted this step is absent from both terms until the next step, so the measured system mass drifts even when the boundary rule is called `loop`. Return the current step's `loadOut` at the source after advection, or explicitly include the boundary reservoir in the mass total.
- **Float32 load arrays need periodic global rebalancing:** exact per-stamp cut/fill accounting still accumulates rounding across hundreds of stations and thousands of resamples. Rebalance the load sum to the exact expected total after the bank solve, resampling, and advection.
- **Square cross-section stamps are too expensive for a 60 Hz reach:** adjacent `ds` stations repeatedly scan the same channel interior. Derive the tangent from the Frenet normal and stamp only a `±1.25`-cell stream slab; pre-carve initial reaches with repeated fractional passes, then take the active mass baseline.
- **Pre-cutoff migration needs map-scale calibration and strong bend damping:** the unscaled `M * v * kappa` law moves sub-cell seeds too slowly to see, while simply increasing it creates local kinks before the 0.4 neck solver exists. Use a `w^3` migration gain plus quartic bend damping on cut, widening, and deposition.

- **Do not combine forced `w -> w_eq` relaxation with `C - load` bank erosion:** running both overrides sediment self-balancing and breaks mass conservation. Use `w_eq` only to initialize new pioneer reaches; let live width evolve from `(dnLeft + dnRight)` driven by thresholds + capacity `C(v) - load`.
- **Dimensionless depth scaling:** using `d = 0.10 * Q^0.3` satisfies `d^(5/3) = 0.10^(5/3) * Q^0.5`, making Manning `w_eq = Q * n / (d^(5/3) * sqrt(S))` scale as `Q^0.5` (Leopold–Maddock) while keeping carved bed `h_bed = 0.45 - d` inside `[0.15, 0.42]` on the `0..1` heightmap.
- **Sub-cell curve motion vs integer cell snapping:** computing `dV` analytically from `dn * ds * dh` while stamping integer grid cells causes cumulative drift between `terrain.heights` and `load`. Measure `dV_eroded` and `dV_deposited` directly from fractional heightmap cell `Delta h` changes within `~1.5 * w` of the channel so `sum(heights) + sum(load)` stays invariant to float precision.
- **Float32 waterline rounding:** `Math.fround(0.45)` is below `0.45`, so a fill that mathematically reaches `hWater` can still satisfy `h < hWater` and render as water. Store the next float at or above the waterline (or compare with a tolerance), while accounting mass from the stored cell delta.
- **Self-intersection cutoff in lake-node graph:** when a reach pinches its own neck and merges at a single `lake` node `P`, the detached loop connects `P -> P` (`Delta H = 0`, slope `S_loop = 0`, conductance `G_loop = 0`). Retire `G == 0` / `Q < Q_min` edges immediately so topological sort remains a strict DAG with no zero-drop self-edges.
