# Water body + extracted shores plan

## Scope

Water is the wet region of the heightmap. Extract each body’s shores from that region each step; no lake nodes for geometry. This is the largest rewrite and can proceed in parallel after shared flow/GUI contracts are stable.

## Wet-region model

- Use deterministic `128×256` terrain and a per-body water-surface elevation profile. `wet = ground < local water level`; the profile must be monotone non-increasing downstream. No uphill flow. There is no global waterline: separate a true flat head (storage/no flow) from an artificial slope or a terrain noise pit that is not connected to the river.
- Extract contours from the wet mask (for example, marching squares), with subcell interpolation and smoothing that cannot introduce crossings. Collapse, shrink, split and merge are wet-region topology changes, not manual curve deletion. Keep connected wet components distinct from disconnected pits; preserve residual water explicitly when a region becomes isolated.
- Each body carries its own profile and storage; sources and the bottom sink are explicit boundaries. Inclination sets descent; terrain noise moves shorelines in/out. Changing terrain or a global tilt must not silently discard existing bodies, residual water or carved history.
- Use a derived wet face/control volume at junctions; no standalone lake/distribution node for geometry. Preserve residual water in blocked or isolated bodies.

## Flow and terrain

- Use common Q, speed, sediment and source-boundary contracts. Water storage is explicit; `source Q - sink Q = storage_change` plus any inter-body transfer. A wet-bed guarantee must be checked against the wet band, not inferred from carving only the centerline or from a width value.
- Extract shores after updating the local water profile. Do not infer flow from a uniform gas pressure or a hidden centerline.
- Fractional terrain-cell cut/fill accounts for shore erosion and optional bed incision. Keep shore/bed controls separate; preserve carved history and wet oxbows.
- If contour resolution is too coarse, interpolate and smooth; do not silently switch to a stored centerline or a positive width floor.

## Implementation

1. Implement wet mask and monotone per-body water profiles.
2. Extract and smooth contours, preserving topology and stable body/shore IDs where possible.
3. Connect wet faces to common flow/sediment contracts and source/sink boundaries.
4. Add terrain-noise, split/merge, blocked-water and monotone-profile fixtures.

## Acceptance

- Every downstream profile is monotone non-increasing; no uphill flow or NaN at zero depth/width. Flat head retains water; it must not get an artificial positive drop from a numerical epsilon or a width-only fallback.
- Wet mask and extracted shores agree; no crossings or disappearing wet water. A nearby disconnected noise pit must not be classified as connected river water solely because it is below a global threshold.
- Noise/tilt moves shorelines without rebuilding terrain. Split/merge and source/sink balances conserve water and sediment; an isolated component keeps its residual storage explicitly.
- A body can retain water without a source; dry/abandoned geometry remains as history rather than silently disappearing. Explicit terrain reset and live noise/tilt are separate operations; preserve river IDs and water state across live changes.
