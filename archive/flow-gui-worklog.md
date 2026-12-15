# Shared flow and GUI worklog

- plan: shared hydraulics foundation
- changed: `law.js` — speed, Manning reference width and reference-delta wet width.
- changed: `experiments/hydraulics_test.js` — isolated Node and classic-script fixtures.
- changed: erosion, flow, geometry and validation plans — local sediment availability and virtual subsurface conservation.
- validation: `node --check law.js`, `node --check experiments/hydraulics_test.js`, `node experiments/hydraulics_test.js` — pass.
- decision: count virtual-depth material separately from visible terrain, preserving carved history and preventing double-counting; Q-only width changes do not erode it.
- next: choose and test a finite displacement solver on exhausted terrain, then implement the virtual-reserve terrain ledger before coupling erosion.

## GUI rows: noise amplitude and live tilt

- plan: plan-flow-gui — terrain baseline, cross-section step, then the controls that exercise them
- changed: `render.js` — new owner: canvas fit, DPR cap and aspect-preserving heightmap draw
- changed: `ui.js` — new owner: settings panel DOM and row table
- changed: `main.js` — new owner: root, `$`, the shared `APP` object and boot wiring
- changed: `index.html` — load order plus stage/panel layout
- changed: `experiments/gui_test.js` — DOM-stub smoke for row wiring, live tilt and explicit regeneration
- validation: `node --check` ×6; `node experiments/gui_test.js`; existing erosion, hydraulics and section-step fixtures — pass
- decision: noise amplitude is a generation parameter; the slider only queues it, and Regenerate applies `MAP.generate`, so dragging cannot wipe carved terrain or the virtual reserve; tilt is written straight to `map.tilt`, which `ground()` reads at sample time and `MAP.total` never sees
- decision: `ui.js` builds and exposes its DOM refs while `main.js` attaches listeners and owns `APP`; terrain generation stays out of the panel
- pitfall: headless Node has no 2D canvas; `gui_test.js` stubs `getContext`/`createImageData` and checks wiring and backing sizes, not pixels — browser smoke is still required for paint and layout
- next: feed real curvature and speed from the curve and hydraulics owners into `WATER.erodeSection`; render the first reach once curve sampling lands

## Smoother noise and gradient view

- plan: plan-flow-gui — terrain baseline and GUI controls
- changed: `map.js` — four-octave fBm with quintic interpolation; normalized weights keep amplitude a hard bound
- changed: `render.js` — separate height and gradient painters; gradient samples `MAP.ground` so global tilt contributes
- changed: `ui.js` — view selector with map views grouped separately from river data views
- changed: `index.html` — select styling; the view row pairs its label and select without inheriting the slider row's baseline layout
- changed: `experiments/gui_test.js` — view-switch, gradient ground-sampling and default-mode assertions
- validation: `node --check` ×6; erosion, hydraulics, section-step and GUI fixtures pass
- decision: quintic interpolation removes the C1 cell-edge ridge left by smoothstep; fBm adds detail without raising the amplitude ceiling
- decision: the gradient view uses the read-time ground potential, not raw heights, so tilt is part of the displayed slope
- next: curve sampling, then feed real curvature and speed into `WATER.erodeSection`
