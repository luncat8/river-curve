# Central-line mode plan — one curve

## Scope

Central-line is a simple reference/debug mode: **one clean centerline curve per reach**. Width is virtual; the two shores are virtual, may intersect and are never topology-resolved. Initially draw one curve; later draw the water silhouette with an SDF or another fast overlap-safe technique. No physical shore pair or bank collision work is required. This mode can be implemented in parallel with the other modes after the shared flow/GUI contracts are ready.

## Representation

- Store arc-length samples with `x`, `y`, `w`, `d` and `load`; Q, speed and slope come from the shared solver. Samples are numerical points, not separate river segments or physical shores.
- Initially render a single clean curve per reach. A later water silhouette may cover overlaps using an SDF or another fast method; it must not create physical shore geometry. Optional junction circles are debug only.
- Virtual shore overlap is allowed and ignored. Do not run bank intersection, welding, contact or remeshing logic on virtual shores. Centerline crossings may create flow bookkeeping nodes; they do not create additional river curves.

## Flow and migration

- Use the common hydraulic and sediment contracts. A crossing node may split Q and sediment by positive head difference and conductance; optional circle rendering is debug only.
- Shared cross-section physics computes virtual outward displacements `dnL` and `dnR`. Apply `delta_center = normal * (dnL - dnR)/2`; update hydraulic width separately from measured terrain-cut/fill volume (`dwL + dwR`) and the Manning-reference response. Width may be zero for dry/blocked sections; do not divide by zero or add a positive floor.
- Seed every reach with a long-wave meander: a normal offset of about two cells over a 96-cell wavelength, applied to the sampled polyline and resampled again so the arc spacing stays uniform. A straight channel has no curvature-driven asymmetric migration (though clean-water exchange may widen it), so without a seed a flat world cannot start meandering; the seed is geometry, not sediment, and books nothing.
- Use causal downstream curvature lag and elastic bend resistance. The lag is a downstream alpha blend `κ_lag[i] = κ_lag[i-1] + (κ[i] − κ_lag[i-1])·ds/(2.5·w)`; the bend turn is the running signed curvature integral over the same-sign run. With `TURN_SCALE = 200°`, the gain is `1/(1 + 2·|turn|/TURN_SCALE)²`: straight runs keep gain 1, while tight bends are resisted without a hard zero. The effective drive curvature is `κ_lag·gain·|κ|/(|κ| + 0.1|κ_lag|)`, with zero at zero local curvature; bend-curvature response also eases from a low-curvature knee toward a live scale instead of shutting off. There is no width cap or hard curvature cutoff. Keep arc spacing within the remapping range as length changes, and preserve curve/history when dry; removing a source stops future input, not stored water.
- Local-curvature migration (`center += n·κ`) is anti-diffusive: use causal lag and smooth turn resistance, and stabilize the displacement field rather than repeatedly smoothing positions. The implemented form applies 2 passes of a convex 3-point Laplacian (`alpha 0.25`) to the signed centre displacement `Δc = (dnL − dnR)/2` along the arc (endpoints held), then applies `Δcenter = n·Δc`. Hydraulic width changes separately from measured cut/fill volume through `dwL + dwR`; it is not inferred from centerline movement. Convex weights preserve an impulse's sign. Never smooth the positions every step — that freezes meanders.
- Fable's curve-stability kit is a good reference for sampling: 4-point cubic midpoint subdivision keeps curvature smooth when adding samples; a fourth-order (bilaplacian-style) smoothing term leaves broad bends alone; tangential spacing equalization moves a sample only along the tangent; an anti-kink term acts only where a sample is sharper than ~45°, so fast bends round off without flattening drawn shapes. In Fable these act on node displacement each substep alongside the driving force (with an over-damped speed cap and small frictional threshold), so "never smooth positions" is not violated by a weak, broad-scale smoothing force that cannot outrun the migration drive; the failure was a position pass strong enough to cancel migration at bend wavelengths. Use them as forces/displacements with constants tuned to river scale, verify versus a no-smoothing run (sinuosity and translation), and never let the anti-kink threshold raise a floor on bend gain.
- Keep spacing inside half to one and a half times the target with local operations, not a whole-reach resample: a long span gains a station at a 4-point cubic midpoint (c52's splitMid — chord midpoint plus tangent-continuation offset, clamped), a short span folds one station away (never an endpoint, never a joint), and existing stations never move, so no corner cutting and no lost geometry. Sediment transfers by exact midpoint-cell overlap on every split and merge; a meandering curve gains samples as it lengthens and a collapsing one loses them. A curve with fewer than 3 samples has no bend: zero curvature/theta rather than reading an index that wraps to NaN.

## Implementation

1. Implement one-curve sampling and rendering, with optional virtual-shore debug only.
2. Connect the samples to shared flow and sediment contracts; add flow-junction bookkeeping for crossings.
3. Apply shared migration/width updates; preserve stable reach IDs and deterministic reset.
4. Compare equivalent straight, curved and Y-junction fixtures with the two-shore mode where geometry permits.

## Acceptance

- Initial rendering shows one clean curve per reach; later water silhouettes tolerate virtual overlap, with no physical shore pair or forced bank topology.
- Virtual shores may cross without affecting flow or geometry; optional debug can reveal them without changing behavior.
- Q, sediment and width updates match shared formulas. A zero-width section is safe and retains the curve/history; short 0/1/2-point reaches must not produce NaN or a fictitious bend.
- A crossing conserves Q and load; junction circles are optional debug, not required for rendering. Migration acceptance must include a seeded curve whose curvature is strong enough that it beats the resampling/grid zigzag from the start (a weak seed loses its sign flips, collapses its bend run, and appears frozen); measure signed downstream translation of a detrended shape by cross-correlation (with a known moving-sine sign fixture) and wavelength from inflection spacing separately from amplitude/sinuosity. An in-place bend or a static sinuous shape is not a pass.
