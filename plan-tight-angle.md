# Tight-angle rules plan

## Scope

Provide a selector for `Sin law | Elastic banks | Damp+cut`, with **Elastic banks** default. These rules are shared options, not separate water-solver modes. They can be implemented after the common flow/GUI contracts and used by compatible geometry modes.

## Rules

- **Elastic banks (default):** bending resistance grows softly as a bend’s total turn approaches about `200°`, damping erosion/deposition influence. The reference is a horseshoe, not a quadrant: a bed path's own S turns 90-118°, and a 100° reference parked the gain near zero on every bend the initial reach already had, which reads as a frozen river. It is separate from erosion and does not impose a width cap or local curvature saturation. Use the same-sign bend arc, not one vertex angle or a width-only bias; a taper must not recover as the bend tightens beyond its reference. Two forms that satisfy this: a squared `(1−u)²` taper with `u = min(|turn|/turnMax, 1)` clamped so the tail stays exactly zero at and past the limit, and a smooth stall `κ·(1−(κ/κ_cap)²)` where `κ_cap = bendRef/max(runLen, 3w, 12)` — both are bounded and go to zero at the reference, and the stall term pushes back past it by changing sign. Clamp `u` (or use the stall); an unclamped `(1−u)²` rises again past the limit and violates the no-recovery rule. A floor such as `max(0.2, …)` violates it too and must not be the default.
- **Sin law:** optional comparison rule with a maximum near `60°`, as described in the draft. Apply it to total-turn scaling, not as local curvature saturation; keep it opt-in. Define the falling side explicitly: rise to the peak at `60°`, fall monotonically to zero at the `200°` limit, and stay exactly zero beyond it. Historical warning: a gain that peaks at the reference and recovers past it re-accelerated a seeded bend into runaway (sinuosity 2.64, 63-cell fold in 3k steps); any sine-shaped comparison must still taper to zero and stay there past the tight reference.
- **Damp+cut:** optional turn damping plus topology cutoff. Use shared junction/contact logic when a neck reaches contact; preserve residual water and terrain history as an oxbow rather than deleting it. Do not import the older notes’ local curvature saturation or a positive minimum-width guard. A true neck needs aligned limbs (parallel for a chute, anti-parallel for an oxbow); a nearby perpendicular bend is not a cutoff.
- Bend measurement is a run, not a vertex pair: smooth signed curvature with a short box window to fix the bend sign, sum the total turn over the whole same-sign run using raw arc length, and use the run's arc length as the scale. The stall form `κ·(1−(κ/κ_cap)²)` with `κ_cap = bendRef/max(run, 3w, 12)` works because `κ·κ_cap⁻¹ = κ·max(run,3w,12)/bendRef ≈ turn/bendRef` over the run: a long shallow arc has `turn ≪ bendRef` and stays free; a short coil exceeds it, stalls and reverses sign. The floor `max(run,3w,12)` keeps a tiny kink from getting a meaningless scale; a run with `turn = 0` gets gain 1.
- Causal downstream curvature lag (`L_lag ≈ 2.5w`) is a separate migration stabilizer, not a tight-angle rule. Fable’s per-dot 45° anti-kink and 120° soap junction equilibrium are not river defaults. Apply numerical smoothing to displacements/curvature, not to positions at every step; it must not freeze bend migration. A run-length-scaling knob (`bendRunWidths`, ~10 default) sets the budget in widths and doubles as the neck-cutoff control: too small (6) ran away to a folded mess; too large (14) nearly straightened; 10 gave sinuosity ~1.17 at 6k steps with one neck. Choose by eye on a fixed seed and assert the stall. A long straight run of stations has no bend sign; give it `turn = 0` and gain 1 rather than an arbitrary reference.

## Implementation

1. Compute total turn over an arc-length bend; keep it separate from local curvature and numerical smoothing.
2. Apply the selected rule to migration/erosion/deposition influence without changing the shared flow or mass equations.
3. Use the same junction/contact handling for a cutoff; retain water/history in a zero-drop loop.
4. Expose the selector and elastic limit in the common GUI; default to Elastic banks.

## Acceptance

- Seeded bends remain smooth and do not form jagged kinks; no blow-up or hard width/curvature cap. Check weak and strong seeds and the downstream translation of a fixed bend, not just a sinuosity snapshot.
- Elastic resistance is soft near `200°`; Sin law remains an opt-in comparison; Damp+cut preserves mass and geometry/history at cutoff. Validate gain on the loose and tight sides of the reference and require that gain does not recover as the bend tightens.
- The selected rule does not alter Q/sediment conservation or create a positive minimum width. A neck that swaps bank sides must be represented as a topology transaction, not spliced into one curve.
- Equivalent fixtures can compare all three rules without changing the underlying flow solver.
