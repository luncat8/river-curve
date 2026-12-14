# Central-line mode plan — one curve

## Scope

Central-line is a simple reference/debug mode: **one clean centerline curve per reach**. Width is virtual; the two shores are virtual, may intersect and are not drawn or topology-resolved by default. No physical shore pair, no bank collision work and no requirement to draw virtual shores. This mode can be implemented in parallel with the other modes after the shared flow/GUI contracts are ready.

## Representation

- Store arc-length samples with `x`, `y`, `w`, `d` and `load`; Q, speed and slope come from the shared solver. Samples are numerical points, not separate river segments or physical shores.
- A single river is rendered as one clean curve. Optional debug may show virtual shore outlines or junction circles; neither is part of the normal river geometry.
- Virtual shore overlap is allowed and ignored. Do not run bank intersection, welding, contact or remeshing logic on virtual shores. Centerline crossings may create flow bookkeeping nodes; they do not create additional river curves.

## Flow and migration

- Use the common hydraulic and sediment contracts. A crossing node may split Q and sediment by positive head difference and conductance; optional circle rendering is debug only.
- Shared cross-section physics computes virtual outward displacements `dnL` and `dnR`. Apply `delta_center = normal * (dnL - dnR)/2` and `delta_width = dnL + dnR`. Width may be zero for dry/blocked sections; do not divide by zero or add a positive floor.
- Use causal downstream curvature lag and elastic bend resistance from the shared rules. Do not cap width or saturate curvature. Combine the lag with a width-scaled, non-local curvature measure and an explicit stabilizer that works on displacements, not repeatedly smoothed positions; keep arc spacing constant as length changes. Preserve the curve/history when dry; removing a source stops future input, not stored water.

## Implementation

1. Implement one-curve sampling and rendering, with optional virtual-shore debug only.
2. Connect the samples to shared flow and sediment contracts; add flow-junction bookkeeping for crossings.
3. Apply shared migration/width updates; preserve stable reach IDs and deterministic reset.
4. Compare equivalent straight, curved and Y-junction fixtures with the two-shore mode where geometry permits.

## Acceptance

- Normal rendering shows one clean curve per reach; no physical shore pair or forced bank topology.
- Virtual shores may cross without affecting flow or geometry; optional debug can reveal them without changing behavior.
- Q, sediment and width updates match shared formulas. A zero-width section is safe and retains the curve/history; short 0/1/2-point reaches must not produce NaN or a fictitious bend.
- A crossing conserves Q and load; junction circles are optional debug, not required for rendering. For migration, measure signed downstream translation of a detrended shape and inflection-based wavelength separately from amplitude/sinuosity; an in-place bend or a static sinuous shape is not a pass.
