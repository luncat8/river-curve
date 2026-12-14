# Shared flow math and GUI plan

## Scope and order

Implement common flow math and GUI first. Use a small fixture geometry to validate the contracts; do not implement a full water mode as a prerequisite. After these contracts are stable, all water-mode plans can proceed in parallel.

## Shared contracts

- Sources have stable IDs, position and Q; the bottom boundary is an open sink. Removing a source stops future input without deleting stored water.
- Reaches/sections expose `s`, `Q`, `w`, `d`, `v`, `S`, `load` and optional curvature. Geometry adapters provide cross-sections and junctions; a physical-bank junction is a wet face derived from shores, not a standalone node.
- The renderer consumes geometry from each mode; it does not own hydraulics. The UI and mode selector stay common. Classic-script owners: `water` for flow, `river` for sources/network, `law` for formulas, `map` for terrain, `curve` for sampling, `ui` for controls, `render` for views and `main` for wiring only.

## Hydraulics and sediment

- `v = Q/(w*d)` for `w > 0`; zero-width contact has no local through-flow. Virtual `d` is fixed and shared in the baseline. Head difference drives discharge; flat/negative head does not flow uphill. `w_ref = Q*n/(d^(5/3)*sqrt(S))` is a Manning starting point for positive `S`.
- Junctions balance `sum(Q_in) = sum(Q_out) + storage_change` and the same for sediment. Candidate conductance is `G ∝ w*d*sqrt(S)/max(L,w)`; distribute sediment in proportion to outgoing Q. Preserve water in blocked/zero-drop loops.
- `w_ref` seeds reaches and responds to Q/tilt changes; do not snap live width to equilibrium. Track eroded `w_excess` separately; Q decrease changes wet width by the reference-width delta.
- Source sediment selector: `clear | Recycle sink sediment to sources`, default `clear`. Clear: `E = D + exported + delta_suspended`. Recycle: return sink sediment to active sources weighted by Q; if no source is active, retain it in an explicit pending ledger. No graded source option in the current GUI.
- Outer-bank erosion and deposition remain shared formulas: curvature times actual speed; deposition potential inversely proportional to speed, capped by incoming load. No width cap or curvature saturation. Thresholds default off; elastic bend resistance is separate.

## Terrain and GUI

- Deterministic `128×256` `Float32Array`, values `0…1`; baseline 0 plus noise (~0.1) for fixed bed/global tilt. Global tilt is live and does not rebuild terrain; avoid double-counting local slope.
- Right-side panel on horizontal layouts; below canvas on narrow screens. Source add/remove/select with nearby Q slider; simulation speed, pause/step/reset; thresholds, tilt/noise, roughness, capacity exponent, migration and elastic limit; separate shore/bed erosion controls.
- Mode selector: central-line, two shores, gas pressure P1, water body + extracted shores, spline flow path + contour-derived shores. Debug views: speed, sediment, width, Q, slope and optional pressure. Centerline renders one clean curve by default; virtual shores and junction circles are optional debug only.

## Acceptance

- Straight reach: steady source Q equals sink Q; `v = Q/(w*d)`; flat head gives no flow; no NaN at zero width.
- Y junction: Q and sediment balance; no uphill route. A blocked reach retains water. Clear and recycle settings conserve mass, including no active sources in recycle mode.
- GUI works from `file://`; source controls, live tilt, mode selector, pause/step/reset and debug views respond without rebuilding terrain. Fixed-seed reset is deterministic.
- Headless Node fixtures validate equations and ledgers; browser smoke validates controls and aspect-correct input/resizing. Mode geometry is not required to validate this common layer.
