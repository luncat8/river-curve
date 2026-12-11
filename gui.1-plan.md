# Plan gui.1 — Watershed Controls, Click-to-Spawn & Diagnostic Views

## Goal

Provide a compact browser control panel for the graph-based watershed simulation. Users can switch channel engines, sediment boundary behavior, tight-bend response, and diagnostic views; tune terrain-generation parameters; and add, inspect, or stop water sources directly on the map. New source channels use the graph's join-on-hit pioneer routing and stop at the first existing reach or the downstream map edge.

## Ownership and Files

- `gui.js` owns sidebar handlers, source selection and the floating discharge widget, canvas pointer actions, and the throttled simulation status line.
- `render.js` owns the stage-fitted 128×256 terrain canvas, viewport-to-map transforms, terrain/elevation pixels, and flow diagnostic overlays.
- `terrain.js` owns deterministic heightmap generation, its noise-amplitude multiplier, virtual map inclination, and terrain mass.
- `graph.js` owns persistent graph source creation and live discharge, join-on-hit, grade-potential refresh, and in-place channel-engine conversion for reaches.
- `main.js` owns only boot, simulation timing, and control wiring. `index.html` owns semantic UI markup and embedded styles.

## Controls

### Simulation

- **Channel model:** `Centerline segments` or `Two bank curves`. Convert every active graph reach in place; preserve source/lake/sink nodes, terrain, and discharge state.
- **Sediment boundary:** `Closed sediment loop` (`loop`), `Graded equilibrium` (`graded`), or `Clear water` (`clear`). Graph feed remains graph-owned while graph mode is active.
- **Tight-bend response:** `Damp and cut` (`dampCut`), `Elastic banks` (`elastic`), or `Sine law` (`sinLaw`).
- **Map view:** `Natural terrain`, `Elevation`, `Water speed`, `Suspended sediment`, `Water depth`, or `Channel curvature`.
- **Simulation speed:** `0–8×`, where zero pauses the fixed-step simulation.
- Erosion and deposition onset thresholds are adjustable. Keep `vDeposit <= vErode - 0.05` when either slider changes.

### Terrain generation

- **Map inclination:** `terrain.slope`, range `0.002–0.10`, default `0.020`. Recompute graph node potentials immediately so routing follows the new grade.
- **Heightmap noise amplitude:** multiplier `0–3×`, default `1×`. Apply the multiplier to each deterministic noise octave when generating terrain; changing it alone does not overwrite the current heightmap.
- **Seed / Generate map:** reset terrain from the selected unsigned seed and create a fresh default source-to-sink graph using the current terrain and engine settings.

## Source Interaction

- The graph is active at startup. Left-click an existing source to select it and place the floating `Q` widget beside it. Its `0–5.0` slider updates `qSrc` immediately; zero stops water without removing the source or curve.
- Left-click elsewhere inside the map to create a source with `Q=1.0`. Its pioneer path aims downstream and terminates at the first existing reach contact (joined through a shared lake node), otherwise at the map boundary. Select the new source immediately.
- Right-click a source or press **Stop water** to set its discharge to zero. Keep its source node, reach, and shores active so the channel contracts gradually and can be restarted.
- Dismiss the widget with Escape. Pointer conversion must account for the responsive stage bounds, letterboxing, and device pixel ratio; outside-map clicks do nothing.
- Draw source markers and the selected state in the map overlay. Display current engine, active source count, total discharge, and terrain-plus-sediment mass drift, refreshed every 15 animation frames.

## Diagnostic Rendering

- `Elevation` uses a shaded height ramp independent of the natural water/soil palette.
- `Water speed` colors channel centerlines relative to the erosion-onset velocity.
- `Suspended sediment` colors channel centerlines by load-to-capacity ratio.
- `Water depth` colors channel centerlines by depth; `Channel curvature` colors by absolute effective curvature.
- Diagnostic modes retain the channel banks and source/node overlays. Rendering reads preallocated channel arrays and does not allocate per channel station.

## Validation

- **L0:** Run `node --check` on changed JavaScript files. Confirm every HTML `id` is unique and does not shadow a top-level JavaScript binding.
- **L1:** Run a Node VM DOM smoke with canvas and controls stubbed. Verify startup in graph mode, map/screen transform round-trip, click-to-spawn and source selection, live `Q` mutation including zero, persistent curves, grade/feed/view controls, noise regeneration, and engine conversion without losing graph nodes.
- **L2 manual pass:**
  1. Generate the same seed twice at the same noise amplitude and confirm matching terrain; change the amplitude and confirm a visibly different generated terrain. Adjust inclination while running and confirm graph routing remains downhill.
  2. Click clear map: a new source appears with a `Q` popup; its channel joins the first river reached. Click the source and drag Q; verify only that source's discharge changes.
  3. Stop one source and confirm its channel contracts without disappearing while other sources continue to flow.
  4. Switch both engines while a multi-source graph exists; verify existing nodes and reaches remain and keep flowing.
  5. Cycle each sediment boundary, tight-bend rule, and all six views at normal and accelerated speed. Verify resize, narrow/mobile layout, and clicks in the map's letterboxed margins.
