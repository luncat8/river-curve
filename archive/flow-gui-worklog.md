# Shared flow and GUI worklog

- plan: shared hydraulics foundation
- changed: `law.js` — speed, Manning reference width and reference-delta wet width.
- changed: `experiments/hydraulics_test.js` — isolated Node and classic-script fixtures.
- changed: erosion, flow, geometry and validation plans — local sediment availability and virtual subsurface conservation.
- validation: `node --check law.js`, `node --check experiments/hydraulics_test.js`, `node experiments/hydraulics_test.js` — pass.
- decision: count virtual-depth material separately from visible terrain, preserving carved history and preventing double-counting; Q-only width changes do not erode it.
- next: choose and test a finite displacement solver on exhausted terrain, then implement the virtual-reserve terrain ledger before coupling erosion.

## renderer, view modes and terrain controls

- plan: plan-flow-gui
- changed: `map.js` — multi-octave gradient/fBm noise with quintic fade; per-field normalization keeps the amplitude slider meaningful; `groundAt` exposes the live tilt potential to consumers.
- changed: `render.js` — new owner: canvas sizing, aspect-preserving world fit, map views (`height`, `total gradient`) and river views (`speed`, `sediments`, `curvature`).
- changed: `ui.js` — new owner: right-side panel, slider rows and segmented view selectors.
- changed: `main.js` — new owner: boot, terrain seeding, live tilt/noise wiring, resize redraw.
- changed: `index.html` — load order adds render.js, ui.js and main.js after the shared math; panel layout sits below the canvas on narrow screens.
- changed: `experiments/noise_test.js`, `experiments/render_test.js`, `experiments/dom_smoke.js` — noise range/smoothness, renderer aspect/view fixtures, and a DOM-stub boot/control smoke.
- validation: `node --check` on all six scripts; noise, render and DOM smoke fixtures; existing erosion-ledger, hydraulics and section-step fixtures — pass.
- decision: one renderer owns both layers but keeps separate palettes; river views consume reach samples' own `speed`, `load` and `kappa` and never recompute hydraulics. The shared layer does not invent a curve, so `scene.river` stays null until the curve owner supplies it.
- pitfall: single-octave value noise leaves axis-aligned seams; gradient noise plus fBm removes the block lattice, and min/max normalization prevents the amplitude control from becoming a nearly invisible contrast change.
- next: curve owner supplies `scene.river` samples; then feed real curvature and speed into `erodeSection` from the same reach metrics the river view reads.

## curve and hydraulics to section erosion

- plan: shared curve/hydraulic metrics into the first erosion section chain
- changed: `curve.js` — owns signed three-point curvature for open reach samples, including short/degenerate safety.
- changed: `law.js` — computes each sample's actual `Q/(w·d)` speed from local hydraulics.
- changed: `water.js` — recomputes both owner metrics and passes each sample's curvature/speed/footprint into `erodeSection`; validator receives its sample context.
- changed: `index.html`, `AGENTS.md`, `experiments/curve_flow_test.js` — script order, owner map and curved-reach integration fixture.
- validation: `node --check` on changed scripts; all experiment fixtures (`curve_flow`, erosion ledger, hydraulics, noise, render, section step, DOM smoke) — pass.
- decision: erosion consumes the sample metrics owned by curve/hydraulics, not renderer-derived or duplicated estimates; geometry still owns the footprint and waterline.
- next: add source-driven routing and map-derived cross-section footprints before migration is coupled to the live reach.

## central-line geometry bootstrap

- plan: plan-central-line, implementation step 1
- changed: `river.js` — owns one deterministic arc-sampled central-line reach and initializes shared section metrics.
- changed: `main.js`, `index.html` — boot the reach before rendering; load after curve/law owners.
- changed: `experiments/dom_smoke.js` — boot verifies sampled geometry, finite curvature/speed and visible rendering.
- validation: `node --check` on changed scripts; all seven experiment fixtures — pass.
- decision: initialize a single clear upstream-to-downstream path as geometry scaffolding only; routing, sediment, migration and terrain footprints remain out of scope until their contracts exist.
- next: add source-driven discharge routing and cross-section footprint generation, then connect validated erosion to the live sections.

## initial bed generator and live sections

- plan: plan-initial-bed, plan-flow-gui section footprints, plan-erosion deposition
- changed: `bed.js` — new owner: 8-connected downhill walk with pit jumps, monotone bed envelope, band carve through `MAP.carve`
- changed: `map.js` — bilinear `sampleGround`, `justAbove` next-float32 helper
- changed: `curve.js` — `updateNormals` central-difference unit tangents and left normals
- changed: `river.js` — path resampling/smoothing, live waterline/slope/`w_ref` seeding and refresh, four bank footprints with clipped cell coverage
- changed: `main.js`, `index.html`, `AGENTS.md` — boot path + BED load order, owner map
- changed: `experiments/initial_bed_test.js`, `experiments/dom_smoke.js` — path/monotone/footprint/reach fixtures, new script order
- validation: `node --check` ×6; initial_bed, dom_smoke, curve_flow, erosion_ledger, hydraulics, noise, render, section_step, advection — pass
- decision: the band dig is a nearest-path-cell envelope over a `w/2 + 4`-cell band, not a 3×3 dilation — cell-centre digs leave the bilinear waterline non-monotone across diagonal steps; 0 violations on the seeded map
- decision: smoothing the raw sample polyline shortens corner spacing (ds 4.0→2.0), so the smoothed polyline is resampled again to `SAMPLE_SPACING` with endpoints pinned
- pitfall: `curve.js` tangent/normal uses `samples[i].nx`/`ny`; footprint corner test must skip banks whose `w/2 + strip` leaves the map (clipped strips are not full-area)
- next: wire erosion/deposition into the live section and the mass ledger, then playback controls
