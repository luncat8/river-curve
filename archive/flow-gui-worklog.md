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

## suspended sediment, deposition and the mass ledger

- plan: plan-erosion, plan-flow-gui sediment terms
- changed: `water.js` — `erodeReach` books outer-bank carve into sample `load`; `depositReach`/`depositFootprint` with `fillAdvance`, `depositReach` narrows by deposited volume over the water column; `stepReach`/`stepRiver` pipeline; `ledgerStart`/`ledgerReconcile` closure; recycle/pending in `feedSources`; `applyWidth`; elastic gain helpers
- changed: `law.js` — `fillAdvance`, `depositionBudget`, `MIN_SLOPE`, `BAR_HEIGHT`, `DEPOSIT_RATE`, `MIN_SPEED`, `STRAIGHT_BEND`
- changed: `map.js` — `tiltAt`, `fillCost`, `fillCapped` (partial fraction of coverage-weighted headroom, next float at full coverage)
- changed: `river.js` — `refresh` keeps wet width persistent (reference bookkeeping only, slope floor), `setReachQ`/`setTilt`/`setRoughness` reference-delta responses, monotone `updateWaterline`
- validation: `node --check`; `sediment_ledger_test` (closed residual <1e-9 over 30 steps, D ≤ load, straight-bank split, clear water, recycle, pending), `curve_flow_test` + sediment block, section_step, erosion_ledger, hydraulics, noise, render, initial_bed, dom_smoke — pass
- decision: deposit target is `wl + BAR_HEIGHT` so carved channel ground has fill headroom — a zero bar height leaves zero fill cost everywhere and no deposition at all
- decision: deposition narrowing is `spent / (d · ds)` (bar volume fills the water column), not the fill rise — coupling width to the rise collapsed widths to zero when headroom shrank
- decision: `referenceWidth` keeps positive slopes tiny with `MIN_SLOPE` floor; `refresh` only recomputes `wRef` on explicit Q/tilt/roughness change, never per step from the noisy local slope
- pitfall: `updateBendGains` needs `ds > 0` guard on sample 0 or the pseudo-fixture bend gets an infinite turn and zero gain
- next: centerline migration (displacement smoothing + arc remap), then the GUI view for sediment and controls for thresholds

## playback controls and live Q/width

- plan: plan-flow-gui GUI terms
- changed: `ui.js` — `buttons(spec)` row helper storing button list under the spec id
- changed: `main.js` — `APP` sim clock (`speed`, `paused`, `steps`, `dt`, `maxCatchUp`), `advance`/`buildWorld`/`loop`/`startLoop`; playback buttons (play/pause label flip, step, reset), speed slider, live Q and roughness sliders
- changed: `water.js` — `stepRiver` loops reaches; per-step width from `applyWidth`
- changed: `dom_smoke.js` — slider/button counts, playback, live Q/roughness excess-preservation checks
- validation: `node --check`; full fixture suite — pass
- decision: boot starts running with the button showing the action label (`Pause`); reset rebuilds world and ledger but keeps noise/tilt settings
- next: centerline migration

## centerline migration

- plan: plan-central-line flow and migration
- changed: `curve.js` — `lagCurvature` (causal alpha = ds/(2.5w), zero-ds passes through), `bendGains` (same-sign run turn, squared taper to 0 at 100°)
- changed: `water.js` — `migrateReach` (Δc = (dnL−dnR)/2 along left normal, 2 convex Laplacian passes on the displacement only, endpoints pinned, per-step cap), `smoothDisplacement`; `erodeReach` drives from `kappaLag * gain`
- changed: `river.js` — `remap` in place (arc-length resample to `SAMPLE_SPACING`, geometry/width/load interpolated, interval-overlap mass distribution, `newTotal > 1e-12` renormalization guard, sample object recycling)
- changed: `experiments/migration_test.js` — lag peak, taper monotonicity, displacement sign/sum, remap conservation under stretch/compress/sparse load, moving-sine signed translation (positive downstream lag), weak vs strong seed, zero-width safety
- validation: `node --check`; migration, sediment_ledger, curve_flow, initial_bed, section_step, erosion_ledger, hydraulics, noise, render, dom_smoke — pass; 1000-step live run drift 5.5e-15, 0.68 ms/step, waterline monotone
- decision: smoothing is applied to the signed centre displacement field only (never positions), preserving deposition impulse sign
- decision: remap builds the new samples into the same array via a recycled pool; the old arc/w/load arrays are snapshotted before resampling so interpolation reads the pre-move grid (plan-erosion pre-move grid remap)
- pitfall: an amplitude-9 sine with wavelength 60 exceeds 100° total turn, so elastic gain stalls it; the translation fixture uses amplitude 10 / wavelength 140 to stay below the reference
- next: pixel-level sediment/width debug views and thresholds/capacity controls from the plan, then mode selector

## cursor probe tooltip

- plan: plan-flow-gui (debug views), review step "still no visible meandering"
- changed: render.js — `pointer`/`probe` state, `setPointer`/`clearPointer`, `samplePoint` bilinear height/ground, `probePoint` (stencil gradient + nearest section within 3 cells), `drawTooltip`
- changed: main.js — canvas pointermove/pointerleave wiring, redraw on move
- changed: experiments/dom_smoke.js, experiments/render_test.js — pointer stubs (`measureText`/`fillText`/`strokeRect`, rect left/top) and probe/tooltip assertions
- validation: L0 `node --check` ×2; dom_smoke and render_test pass; all 11 `*_test.js` pass
- decision: renderer owns hit-testing and the fit transform; the tooltip shows stored height, live ground (with tilt), gradient components/magnitude, then q/w/v/load/cap/sat/slope/wl/gap/kappa/lag of the nearest section — read-only diagnostics, no sim inputs
- next: use the probe to see why meandering is not visible (where kappa/lag/gain collapse and what the dry gap does)

## meander speed diagnosis

- plan: plan-central-line flow and migration; follow-up of "still no visible meandering"
- measured: 12k noise .1 after pooled-flow fix — centreline latMean 0.67 / latMax 1.80 cells, sinuosity 1.0075, wMean 7.35; heightmap edits stay in the centerline band (652 cells, max |Δh| 0.079, no NaN)
- measured: bend drive ≈1e-6 vs footprint cost ≈0.1 → dn ≈1e-5/step; deposit shrink ≈1e-4/step; displacement is deposit-dominated
- measured variants (12k, noise .1): ERODE_RATE 0.05/0.2/3 → travel 1.08/1.20/3.09, wMean 15/24/18.6 (blowup); TURN_MAX 400–800 no effect; bend scale ×100 → 1.93/4.57, wMean 9.3; ×300 → 3.84/8.49, wMean 11.8; ×100 with strip-depth deposit booking → 1.79/3.27, wMean 5.6
- decision: keep the tooltip as the diagnostic; do not change the law until the user picks a migration direction — variants are a bend-only drive scale (visible travel, width widens), the same plus a deposit width-booking fix, or leaving the rate as is
- pitfall: erosion widens a side by dn, deposit narrows by spent/(d·ds) = 0.5·dn for the half-depth strip, so bends net-widen whenever the bend drive is raised without fixing the denominator (findings)
- next: apply the chosen migration variant + a width-booking fixture, then browser-check movement

## bend drive, bed tilt and tooltip columns

- plan: plan-central-line flow and migration; follow-up of "still no visible meandering"
- changed: `law.js` — `BEND_DRIVE_SCALE = 100` law constant
- changed: `water.js` — `erodeReach` scales the bend-only drive, leaving the straight exchange and `erosionDrive` contract intact
- changed: `bed.js` — `BED.grade()` returns `MIN_GRADE` only; live ground already carries tilt
- changed: `render.js` — two-column key/value tooltip rows (reused array), live tilt row and total gradient slope angle
- changed: `experiments/initial_bed_test.js`, `experiments/dom_smoke.js` — bed grade/pinned-height fixture, tooltip row assertions
- validation: `node --check` ×4; all 11 experiment fixtures pass; 12k noise .1 run latMean 1.62 / latMax 4.69, wMean 10.4 (boot 8.6), ledger drift 4e-17, 0.25 ms/step
- decision: bend drive scale in `erodeReach` (not `erosionDrive`) keeps the fixture contract and leaves the straight exchange unscaled
- decision: bed envelope grade is the `MIN_GRADE` floor because `ground` already includes tilt; subtracting tilt again pinned raw heights to zero
- next: browser-check visible meandering and the two-column tooltip; watch `wMean` drift over long runs

## tilt units, total view, curvature sliders, copy reports

- plan: plan-flow-gui terrain/GUI, plan-erosion bend response; follow-up of the user's GUI batch
- changed: `map.js` — `tiltAt` is now an antisymmetric ramp in height units (`A·(1 − 2·row/(ny−1))`, default `A = 0.2`, mean zero: +0.2 top, −0.2 bottom)
- changed: `law.js` — `CURV_OPT = 0.02`, `CURV_LIMIT = 0.1`, `bendCurvature(kappa)` (linear to optimum, squared taper to zero at the limit)
- changed: `water.js` — `erodeReach` feeds curvature through `LAW.bendCurvature`; `erosionDrive` contract untouched
- changed: `render.js` — `MAP_VIEWS = ['height', 'total', 'gradient']`, `total` view maps height + tilt over `[−A, 0.15+A]`; `samplePoint` uses `map.groundAt`; tilt tooltip row reads `±0.20  0.045°`
- changed: `ui.js` — `setSliderValue(id, value)` so the panel label follows clamped writes
- added: `report.js` — plain-text settings and river reports (summary + per-section series + ledger), clipboard write with textarea fallback
- changed: `main.js` — tilt default 0.2 / step 0.01 label `Global tilt (±)`; curvature sliders (opt 0.005–0.06 step .001, limit 0.02–0.3 step .005, mutually clamped); `Report` buttons `Settings` / `River data` with a copied flash
- changed: `experiments/dom_smoke.js`, `render_test.js`, `section_step_test.js`, `hydraulics_test.js` — new source, 10 inputs / 12 buttons, tilt ramp and mean-zero asserts, total-view and curvature-law asserts, report text asserts
- validation: all 11 `*_test.js` + `dom_smoke` + `render_test` pass; 300-config boot matrix unchanged (1 worst dry, seed 11 noise .01 tilt 0); tilt 0.2 12k run: dry 0 flat 0, wMean 8.69 (boot 3.65), drift ~1e-16, 0 NaN, minGround −0.161
- decision: tilt = height units like noise (user: "same units as noise amplitude", mean 0, 0.2 top / bottom); total view ranges over the tilted span rather than clamping ground at 0
- decision: curvature response is a separate `bendCurvature` helper so `erosionDrive` keeps its fixture contract; optimum/limit are live sliders clamped against each other
- decision: copy format is plain text (`key=value` lines and space-separated series), no JSON, as requested
- next: browser-check the three map views, the tilt slider at 0.2 and the copy buttons; watch wMean over long runs at tilt 0.2
- measured: effective curvature (|kappaLag|·gain) during a 12k run peaks ~0.024 (p50 0.004–0.005 equivalent), so defaults CURV_OPT 0.02 / CURV_LIMIT 0.1 sit in the live range; tightening to 0.005/0.02 cuts latMean 1.69→1.24, eroded 40.5→31.0

## disjoint deposit strips, volume width, 30% clear default and curved preset

- plan: plan-central-line footprints, plan-erosion sediment exchange, plan-flow-gui source controls; batch-2 user asks
- changed: `river.js` — `section()` allocates four strips (`fpOutL/R`, `fpInL/R` no longer aliased); `buildFootprints` stamps outer strip cells and builds inner strips one cell outward skipping marked cells; `buildStrip(map, sample, side, start, fp, skipMarked)`; `section()` gains `dwL`/`dwR`
- changed: `water.js` — `erodeReach` books `dwL/dwR = material/(d·ds)` alongside `dnL/dnR`; `depositReach` books shrink on both `dn` and `dw`; `applyWidth` uses `dwL + dwR`; `stepReach` zeroes `dw` each step; open source feeds `LAW.SOURCE_SEDIMENT`, loop mode (`recycle: true`) adds no source input; `seedSediment(river, fraction)`
- changed: `law.js` — `SOURCE_SEDIMENT = 0.3`
- changed: `bed.js` — `BED.curvePath(map, amplitude, wavelength, drop)` preset sine path
- changed: `ui.js` — `checkbox(spec)` and `setDisabled(id, on)`; `main.js` — loop checkbox beside Source sediment (disables the slider when looped), `APP.recycle`, preset selection via `window.RIVER_PRESET`, `seedSediment(river, recycle ? 0 : LAW.SOURCE_SEDIMENT)`, report captures `scene` and `loop`; `index.html` — checkbox/disabled row styles; added `preset-curved.html`
- changed: `experiments/preset_scene_test.js` — new fixture (curved path connectivity, preset boot, migration keeps moving, disjoint per-step carve/fill, loop closed basin, DOM boot); `initial_bed_test.js` — disjoint footprint asserts; `sediment_capacity_test.js` — separate strips and `dw` booking; `sediment_ledger_test.js` — loop closed basin and disjoint strips; `dom_smoke.js` — 11 inputs = 10 sliders + 1 checkbox, 30% default, loop toggle disables the slider, `loop=0` in report
- validation: L0 `node --check` on all touched scripts; L2 all 12 `*_test.js` + `dom_smoke` + `preset_scene_test` pass; preset 30% clear 60k: mean travel 10.6 cells, wMean 6.6 (boot 6.0), drift 4e-15; loop 60k: travel 9.7, wMean 4.8, input 0, drift 1e-16; per-step carve∩fill cells 0/3000 (was 100%)
- decision: deposit strips are one cell outward and skip outer cells rather than aliasing the outer pair; area loss (~0.6 of strip) is accepted, no renormalization
- decision: width change is volume over depth·span on both banks, so one-sided bend exchange cannot inflate the hydraulic width; `dn` stays the centerline displacement
- decision: loop is a closed basin (no fresh slider input), open default is 30% clear; this fixes the 50% neutral stall at ~1k steps
- next: browser-check the preset page (`preset-curved.html`) shows the S-bend migrating with bounded width; watch `wMean` over very long runs
