# flow-gui worklog — shared flow math and GUI (plan-flow-gui.md)

plan id: flow-gui (shared flow math + GUI)
changed:
- index.html — layout + classic script load order (map, law, curve, water, river, render, ui, main)
- map.js — new owner: 128×256 heightmap, value-noise, live tilt head, fractional measured cut/fill
- law.js — new owner: constants/defaults, v/w_ref/conductance/gain formulas
- curve.js — new owner: section series, 2ds curvature, causal lag, bend runs, displacement smoothing, resample, advection
- water.js — new owner: step pipeline, cross-section rates, head routing, junction fixed-point Q/load
- river.js — new owner: river/sources/reaches, ledger, recycle/pending, split/merge, reset
- render.js — new owner: canvas fit/dpr, pointer map/capture, arc terrain, reach fill by metric, overlay
- ui.js — new owner: right-side panel row table, source list with live Q slider
- main.js — boot/frame loop only

validation:
- L0 `node --check` on all changed scripts: pass
- fixtures.js: 62 checks pass (section law, Q drop, sub-grid advect, resample, 0/1/2-pt, gain tails, junction chain/split/blocked, split/merge mass, width-not-erosion, recycle/pending, terrain cut/fill, deterministic reset, clear/recycle drift)
- smoke.js: straight reach Q steady 12, downhill only, v=Q/(w·d), flat head holds; clear drift 3e-7
- migration.js: strong seed shifts downstream (corr .99985, Δ1 row), sinuosity 1.028, drift 4.5e-7
- dom_smoke.js: boot, frames, 17 rows, 5 modes, 6 debug views, pointer add/drag, tilt/seed sliders, buttons
- long run 6k steps: 0 NaN, drift ~6e-9, 0.33 ms/step

decisions:
- head = ground + tilt*(1 - y/ny): tilt lowers elevation toward the bottom sink (downstream = larger y)
- exported sediment counted once at feedSink; advect returns the amount, feedSink books it (was double-counted)
- Q decrease width: w += w_ref_new - w_ref_old on positive reference; flat/blocked head holds stored width (no zero reference contraction)
- deposition fills only to base ground (measured float cap), so terrain + suspended stays conserved; clear source deposits only where eroded load exists
- lateral rate uses LAW.RATE × migration × curvature×v×gain; deposition potential 1/v scaled by capacity overshoot if load > C
- center shift = (dnOut+dnIn)/2 along outer normal; 2-pass convex Laplacian (alpha .25) smooths displacement only
- junction weights = conductance × positive head drop; all-zero weights retain; fixed point is damped Jacobi over chained faces
- flat-head/dry sections keep w_ref until a positive S returns; no artificial epsilon drop

pitfalls:
- advectAndResample + feedSink both added ledger.exported initially (residual 3%); fixed to a single owner
- tiny law.js edits were silently lost when a python replace didn't match (RATE/DEPOSIT_COEF missing → NaN); verified with grep before rerun

next step:
- implement plan-central-line.md migration/filter tuning on the one-curve mode (already default mode here), then parallel water modes on shared contracts
