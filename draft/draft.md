# River Curve — design draft

## Goal

A self-balancing river simulation with smooth, persistent shores. A river reach is one water curve with a per-station width; its two shores are the edges of that water. Water amount controls channel width; erosion, deposition, terrain inclination and bend geometry shape the watercourse over time.

## Physical direction

- A river reach is one **water curve**: a centerline with a per-station water width. The two shores are the edges of that water, so they are derived and cannot end up on the wrong sides.
- Flow speed follows water-surface slope and available water amount; speed also responds to cross-section area.
- Concave outer shores exposed to moving water erode. Inner/shore-facing concavities receive sediment and deposit. Wider/faster or narrower/slower reaches should settle naturally rather than being snapped to a forced width.
- Shores are persistent water boundaries. Do not remove or retire curves because Q reaches zero, a branch starves, or a bend cuts off. Stopping a source removes its water; its channel collapses gradually. A later increase in Q expands that same channel again.
- Disconnected lakes are allowed. A closed curve can have zero through-flow while remaining represented as water geometry.
- A bend angle is measured across a meaningful curve length/run, not between adjacent resampled segments. The suggested ~100° is an example of a bend budget, not a hard local angle limit.
- Curve samples are resampled by arc length, so a growing curve gains points and a collapsing one loses them.
- A force that improves the desired smooth bend shape keeps migration; a bend past the desired shape reduces migration toward zero, so it stalls instead of closing on itself.

## Terrain and controls

- Heightmap: 128×256, deterministic seed, noise, and a global inclination.
- Erosion mode may be fixed-bed/virtual-slope or dynamic heightmap carving.
- Source discharge is live state. Terrain generation is not simulation state: a new heightmap re-carves the live river into it, so noise and seed can change mid-run without erasing channels or breaking mass accounting.
- GUI: source creation and selection, live discharge slider including zero, map inclination, generation seed/noise, simulation speed, erosion/deposition thresholds, and useful diagnostics.
- Confluences, crossings, and separate lakes are possible; they need sensible water routing but do not justify destroying shore curves.

## Architecture direction

- `terrain.js`: generated heightmap, slope, fractional cut/fill and mass accounting.
- `spline.js`: arc-length resampling, tangent/normal/curvature and bend runs.
- `hydro.js`: discharge-to-depth/width law, cross-section balance, scale-aware bend response, sediment advection.
- `channel.js`: the water curve and its derived shores.
- `graph.js`: persistent sources, reaches, lakes and junction flow; no flow-triggered reach retirement.
- `gui.js`: source discharge controls; zero means stop water, not delete geometry.

A 100° turn is a bend budget over a width-scaled arc run, not a relation between adjacent vertices. Tune and measure it over a bend's own run, then validate the effect on erosion/deposition and shoreline smoothness before treating it as a constraint.
