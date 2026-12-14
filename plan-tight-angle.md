# Tight-angle rules plan

## Scope

Provide a selector for `Sin law | Elastic banks | Damp+cut`, with **Elastic banks** default. These rules are shared options, not separate water-solver modes. They can be implemented after the common flow/GUI contracts and used by compatible geometry modes.

## Rules

- **Elastic banks (default):** bending resistance grows softly as a bend’s total turn approaches about `100°`, damping erosion/deposition influence. It is separate from erosion and does not impose a width cap or local curvature saturation.
- **Sin law:** optional comparison rule with a maximum near `60°`, as described in the draft. Apply it to total-turn scaling, not as local curvature saturation; keep it opt-in.
- **Damp+cut:** optional turn damping plus topology cutoff. Use shared junction/contact logic when a neck reaches contact; preserve residual water and terrain history as an oxbow rather than deleting it. Do not import the older notes’ local curvature saturation or a positive minimum-width guard.
- Causal downstream curvature lag (`L_lag ≈ 2.5w`) is a separate migration stabilizer, not a tight-angle rule. Fable’s per-dot 45° anti-kink and 120° soap junction equilibrium are not river defaults.

## Implementation

1. Compute total turn over an arc-length bend; keep it separate from local curvature and numerical smoothing.
2. Apply the selected rule to migration/erosion/deposition influence without changing the shared flow or mass equations.
3. Use the same junction/contact handling for a cutoff; retain water/history in a zero-drop loop.
4. Expose the selector and elastic limit in the common GUI; default to Elastic banks.

## Acceptance

- Seeded bends remain smooth and do not form jagged kinks; no blow-up or hard width/curvature cap.
- Elastic resistance is soft near `100°`; Sin law remains an opt-in comparison; Damp+cut preserves mass and geometry/history at cutoff.
- The selected rule does not alter Q/sediment conservation or create a positive minimum width.
- Equivalent fixtures can compare all three rules without changing the underlying flow solver.
