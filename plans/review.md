# draft: what is kept, corrected, and still open

a standalone read of `draft/draft.md` against the plan set. no process, no history.

## kept

- two curves, no segments, no central curve in the main model. `central line` is the draft's own exception and ships first (`0.1`).
- `erosion ~ curvature(outer) x speed`, `deposition ~ 1/speed`, `speed ~ 1/width`, `speed ~ dH/ds`: one law, all four branches live (`index.md`).
- shores cannot cross by construction in the two-curve modes; no water disappears, no curve is deleted.
- shores may collapse, shrink, subdivide, merge, and conjugate at contacts, with no distribution nodes (`0.2`, `0.3`).
- the gas solver's reason for existing (`0.3`), the wet-region solver (`0.4`), the spline+contour compromise as a variant of `0.4`.
- heightmap 128x256, water surface 0.45, noise + linear tilt, aspect-preserving render, fixed bed first, dynamic bed after (`0.4`).
- live tilt as a 3-D rotation without rebuilding the heightmap; click sources with a `Q` slider; debug views for speed, sediment, width, pressure.

## corrected

1. **one law, written once.** the draft lists erosion and deposition as separate rules with separate thresholds. they are one signed bank-normal rate: `rate = erosion - deposition + migration`, with each term reading one input (`v`, `k`, `c`, `g`); the two thresholds stay as sliders that gate the two terms. stated twice, they drift apart; stated once, the settled width is a property, not a coincidence of tuning.
2. **speed is `Q/(w*d)`, not the heightmap difference alone.** the draft's `speed ~ dH/ds` and `speed ~ 1/w` are kept as `v_eq ~ sqrt(S)` and `v ~ 1/w`, but `v` needs `Q` and depth, or every river on the same terrain runs at the same speed. `dH/ds` sets the target `v_eq`, not `v`.
3. **`w_eq` follows from the law.** `d ~ sqrt(Q)` and `v_eq ~ sqrt(S)` give `w_eq ~ sqrt(Q)/sqrt(S)`, which is the hydraulic geometry the draft asks for, with no separate formula to keep consistent.
4. **diffusion across the width is not needed.** the draft's `sin` law and its "differential speed across the width" problem are replaced by `k_eff = k/(1+(3kw)^2)` plus `k_max = 2/w`: migration peaks at `k = 1/(3w)` and decays for tighter bends, and a bend physically cannot be tighter than its inner bank. no `sin`, no across-width gradient, no special case.
5. **no distribution nodes is achievable in the two-curve modes, and the draft's instinct is correct.** a crossing exchanges no flow (both channels keep their `Q`), a cutoff has no supply (the loop is dead), a confluence is a join of the two curves, a split is a lake. `0.2` states this case by case; `0.3` gets it from pressure being local; only a split needs anything extra, and the draft itself allows a circle there. **the central-line mode keeps the circle node the draft asks for**, because one curve has no second shore to carry a crossing: that node is the exception the draft names, not a general entity.
6. **gas has no free surface.** the draft's `compressed gas` argument explains why a 2-D channel can carry more flow than a liquid sheet, and that is used for width and speed. it cannot carve a bed, because a gas has no depth. `0.3` is a water solver; bed and sediment stay in `0.2` / `0.4`. this is the one place where the draft's framing is stronger than what the mode can deliver.
7. **deposition is driven by speed, not by load.** the draft's `deposition ~ 1/speed` is exactly right and a tempting simplification (`deposition ~ load`) is wrong: a wide, clear channel would never narrow (prototyped: deposition gated on load leaves a 24 px channel at `w = 24` forever). `c` speeds deposition up to 2x, it never decides whether it happens.
8. **deposition must not add water.** raising a point bar into the channel raises the bed; the level stays. if a bar is created as new area at the water line, mass is invented. `0.4` makes the rule explicit because that mode manipulates the ground directly.
9. **`dH/ds` alone cannot decide direction at a junction.** a level that is monotone non-increasing downstream by construction (`0.2`) is cheaper and safer than a pressure solve; `0.3` is the only mode allowed to do pressure, and it pays for it with a forward substitution downstream.

## still open, deliberately

- **splits.** one river into two. two options in `0.2`: no splits ever, or a lake circle that splits `Q` and `load`. the draft's own text allows the circle only as a lake. the central-line mode already has that circle for crossings, so the split option reuses it rather than adding an entity.
- **which look wins `0.4`.** drawn shores from the wet region, or the spline+contour compromise. needs `0.2` running to compare against.
- **`0.3` scope.** if the gas mode is wanted as the main solver, the plan is ready; if it is a curiosity, it should land after `0.2` is right and not before.
- **bed carving in the wet mode.** `0.4` changes ground to move a shoreline; the bed depth model of the draft's `E1` is compatible but not required by it.
