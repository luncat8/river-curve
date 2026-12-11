# River Curve — design draft

## Goal

A self-balancing river simulation with smooth, persistent shores. A river is a pair of bank curves; an optional centerline-plus-width representation may remain as a comparison engine. Water amount controls channel width. Erosion, deposition, terrain inclination, and bend geometry shape the watercourse over time.

## Physical direction

- Flow speed follows water-surface slope and available water amount; speed also responds to cross-section area.
- Concave outer shores exposed to moving water erode. Inner/shore-facing concavities receive sediment and deposit. Wider/faster or narrower/slower reaches should settle naturally rather than being snapped to a forced width.
- Shores are persistent water boundaries. Do not remove or retire curves because Q reaches zero, a branch starves, or a bend cuts off. Stopping a source removes its water; its channel should collapse gradually. A later increase in Q can expand that same channel again.
- Disconnected lakes are allowed. A closed curve can have zero through-flow while remaining represented as water geometry.
- Elastic, sine, and damped bend forces are candidates for smooth response. A bend angle is measured across a meaningful curve length/run, not between adjacent resampled segments. The suggested ~100° is an example to investigate, not a hard local angle limit.
- Curve samples are resampled by arc length. Split/merge points as geometry changes so average spacing remains useful.
- Any force that improves the desired smooth bend shape may allow faster migration; forces opposing the desired shape reduce migration toward zero. Avoid local kinks and shore crossings.

## Terrain and controls

- Heightmap: 128×256, deterministic seed, noise, and a global inclination.
- Erosion mode may be fixed-bed/virtual-slope or dynamic heightmap carving.
- Source discharge is live state. Noise amplitude is generation-time only: changing noise mid-run must not regenerate terrain, erase carved channels, or break mass accounting.
- GUI: source creation and selection, live discharge slider including zero, map inclination, generation seed/noise, simulation speed, erosion/deposition thresholds, and useful diagnostics.
- Confluences, crossings, and separate lakes are possible; they need sensible water routing but do not justify destroying shore curves.

## Architecture direction

- `terrain.js`: generated heightmap, slope, fractional cut/fill and mass accounting.
- `spline.js`: arc-length resampling, tangent/normal/curvature and spatial queries.
- `hydro.js`: shared discharge, cross-section, bank response, sediment and width relaxation.
- `channel-center.js` / `channel-banks.js`: interchangeable geometric representations using the same hydraulic response.
- `graph.js`: persistent sources, reaches, lakes and junction flow; no flow-triggered reach retirement.
- `gui.js`: source discharge controls; zero means stop water, not delete geometry.

A 100° turn limit is not the desired relation between adjacent vertices. Tune and measure bend response over a width-related arc length, then validate the effect on erosion/deposition and shoreline smoothness before treating it as a constraint.
