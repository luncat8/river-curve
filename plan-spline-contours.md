# Spline flow path + contour-derived shores plan

## Scope

Use an internal spline per reach for migration and sediment math, while drawing and validating shores from the actual wet region. This is a compromise between explicit banks and full wet-region authority. It can be implemented in parallel after shared flow/GUI contracts are stable; the spline is not a visible centerline requirement.

## Representation

- Keep a spline path with stable reach IDs and arc-length samples for flow, curvature and migration. It is an internal path, not the one-curve centerline mode and not a stored centerline in the two-shore model. Preserve a stable arc grid and use displacement smoothing rather than repeatedly smoothing the path coordinates.
- Derive shores from wet-region contours (`ground < local water level`) each step. Smooth and validate them without crossings; wet-region topology handles collapse, split and merge. A contour or wet-region junction must not be replaced by an implicit centerline node.
- Reconcile the spline to the wet region: if a path leaves it, reanchor/route within wet geometry or mark the reach dry. Do not silently delete the path or stored water. Keep the path and contour IDs separate so a contour split/merge can transfer state without silently replacing the path.

## Flow and erosion

- Use shared Q, speed, sediment and source/sink contracts. Width and shore geometry come from contours; do not double-count width or erosion between the spline and contour representation.
- Apply shared curvature lag and outward bank displacements to migration/terrain changes. The spline retains meander tuning while contours respond to terrain/noise and junction topology.
- Junctions use a wet face/control volume derived from contours; no standalone distribution node. Retain oxbow water and terrain history when a loop loses flow.

## Implementation

1. Implement internal spline sampling and shared cross-section flow contracts.
2. Add wet-region contour extraction and a reconciliation step between path and shores.
3. Connect erosion/deposition to terrain cut/fill without double-counting; preserve stable IDs/history.
4. Compare equivalent fixtures with centerline, two-shore and full water-body modes.

## Acceptance

- Spline and wet-region shores agree; no crossings or hidden path/shore mismatch. The path may reanchor but must not carry its own bank geometry or a second width ledger.
- Terrain noise/tilt moves shores without rebuilding terrain; migration retains downstream bend behavior. Measure signed bend translation as well as sinuosity, and compare a weak and a strong seed so the filter cannot silently freeze migration.
- Q and sediment balance at junctions, source and sink; dry/blocked paths retain history and residual water. Resampling must conserve section mass even when stations are added, removed or the path is reanchored.
- The spline is not rendered as a required centerline; normal shores come from the wet region.
