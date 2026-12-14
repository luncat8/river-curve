# Two shores plan

## Scope

Two explicit left/right bank curves are the physical-bank model. No stored centerline, standalone distribution node or visible circle in normal operation. Junction flow uses a wet face/control volume derived from existing shores. This track can be implemented in parallel with the other modes after the shared flow/GUI contracts are ready.

## Geometry

- Represent banks as continuous curves sampled at arc length, with stable IDs and explicit topology. Only adjacent samples/edges are exempt from intersection tests.
- Resolve node-to-edge contact, strict crossings and parallel-edge fusion. A crossing becomes a shared junction, not an overpass. Zero separation is contact, not a positive width floor; preserve dry bank/history state rather than popping films. Exact contact is a valid topology state; do not reject it just because pairing or `v` would divide by zero.
- Use Fable’s planar graph, cubic midpoint subdivision, crossing sweep and cached face loops as references. Do not copy gas renormalization, sliver leakage or film deletion. Gemini’s acute degree-4 split is optional; do not impose 120° river junction angles. Rebuild faces only when topology changes; reclaim wall labels on each rebuild so stale IDs cannot lose state on the next one.
- Measure width from corresponding banks using normal/nearest-bank matching. Use a monotone, mutually consistent projection in flow order; store fractional segment positions and shared arc coordinates, not equal bank-array indices. A temporary medial/normal correspondence is allowed for shared curvature; it is not a stored centerline. Avoid bank-arc index drift and concentric-bank curvature bias. Do not coarsen the arc grid permanently when a few pairs are missing.

## Flow and erosion

- A wet face derived from the shores is the junction control volume; use source/sink boundaries and shared Q/load balances. Route by positive head difference and conductance; do not discard water at blocked contact or zero-drop loops. Keep the face’s through-flow rate separate from junction/loop storage and from a reach’s in-transit sediment; do not add a face rate again as a pool total.
- Apply shared outward bank displacements `dnL` and `dnR` along bank normals. Outer-bank erosion is curvature times actual speed; no width cap or curvature saturation. Keep elastic turn resistance separate and preserve eroded excess when Q decreases. For a junction mouth, embed paired shore positions away from the snap zone so a mouth chord measures a real cross-section; detect mouths from the boundary, not arbitrary ring indices.
- Wet width and dry bank/history are distinct: wet width may contract by the Manning-reference delta while the eroded excess remains. Retain residual water when a source is removed. A zero-drop oxbow is retained as a closed state; do not use a dry-film pop rule to delete it.

## Implementation

1. Implement bank sampling, correspondence, contact and crossing resolution.
2. Extract wet faces and junction flux interfaces without a standalone distribution entity.
3. Connect shared flow, erosion and sediment contracts; preserve IDs and history through topology changes.
4. Add deterministic contact, crossing, merge/split, narrow-width and nested/closed fixtures.

## Acceptance

- No unresolved crossings; contact can reach zero without a positive floor or NaN. Validate a candidate against the previous committed coverage, not its own shortened shores; preserve source/outlet coverage and reject/halve an invalid update without losing load.
- Junctions conserve Q and sediment; no visible distribution circle or stored centerline in normal operation. Split/merge rollback must restore topology and parent lifetime erosion/deposition; transfer load once and scale retry erosion/deposition by the accepted displacement factor.
- Banks and residual water survive dry/blocked states. Clear constant-Q curves widen without a cap and their rate tends toward zero. Remapping must retain sediment on pruned sections rather than silently dropping it.
- Equivalent centerline fixtures agree on shared flow and mass behavior; geometry differences are explicit and testable. A forced neck and an evolved neck are separate acceptance fixtures; a true neck is not a perpendicular unrelated-bend pinch.
