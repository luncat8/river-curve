# Two shores plan

## Scope

Two explicit left/right bank curves are the physical-bank model. No stored centerline, standalone distribution node or visible circle in normal operation. Junction flow uses a wet face/control volume derived from existing shores. This track can be implemented in parallel with the other modes after the shared flow/GUI contracts are ready.

## Geometry

- Represent banks as continuous curves sampled at arc length, with stable IDs and explicit topology. Only adjacent samples/edges are exempt from intersection tests.
- Resolve node-to-edge contact, strict crossings and parallel-edge fusion. A crossing becomes a shared junction, not an overpass. Zero separation is contact, not a positive width floor; preserve dry bank/history state rather than popping films.
- Use Fable’s planar graph, cubic midpoint subdivision, crossing sweep and cached face loops as references. Do not copy gas renormalization, sliver leakage or film deletion. Gemini’s acute degree-4 split is optional; do not impose 120° river junction angles.
- Measure width from corresponding banks using normal/nearest-bank matching. A temporary medial/normal correspondence is allowed for shared curvature; it is not a stored centerline. Avoid bank-arc index drift and concentric-bank curvature bias.

## Flow and erosion

- A wet face derived from the shores is the junction control volume; use source/sink boundaries and shared Q/load balances. Route by positive head difference and conductance; do not discard water at blocked contact or zero-drop loops.
- Apply shared outward bank displacements `dnL` and `dnR` along bank normals. Outer-bank erosion is curvature times actual speed; no width cap or curvature saturation. Keep elastic turn resistance separate and preserve eroded excess when Q decreases.
- Wet width and dry bank/history are distinct: wet width may contract by the Manning-reference delta while the eroded excess remains. Retain residual water when a source is removed.

## Implementation

1. Implement bank sampling, correspondence, contact and crossing resolution.
2. Extract wet faces and junction flux interfaces without a standalone distribution entity.
3. Connect shared flow, erosion and sediment contracts; preserve IDs and history through topology changes.
4. Add deterministic contact, crossing, merge/split, narrow-width and nested/closed fixtures.

## Acceptance

- No unresolved crossings; contact can reach zero without a positive floor or NaN.
- Junctions conserve Q and sediment; no visible distribution circle or stored centerline in normal operation.
- Banks and residual water survive dry/blocked states. Clear constant-Q curves widen without a cap and their rate tends toward zero.
- Equivalent centerline fixtures agree on shared flow and mass behavior; geometry differences are explicit and testable.
