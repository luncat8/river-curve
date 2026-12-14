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
- `w_ref` seeds reaches and responds to Q/tilt changes; do not snap live width to equilibrium. Track eroded `w_excess` separately (the excess above reference, when present). For a Q decrease, apply `w_wet = max(0, w_wet + w_ref(new) - w_ref(old))` rather than resetting to `w_ref` or multiplying by a reference ratio; zero is contact. Keep dry bank/history and residual water distinct from wet width.
- Source sediment selector: `clear | Recycle sink sediment to sources`, default `clear`. Clear: `E = D + exported + delta_suspended`. Recycle: return sink sediment to active sources weighted by Q; if no source is active, retain it in an explicit pending ledger. No graded source option in the current GUI. A route pass may stage load, but the next pass must not also count the same grain as a reach export or storage entry.
- Define section sediment as conserved mass (`m_i`), not a density mixed with a volume ledger. Use `m` consistently in advection, remap and transactions; if concentration is exposed, derive it as `m/(w*d*ds)` where those quantities are positive. Terrain cut/fill is measured from actual `Δh` and must not also be booked as an estimated geometric volume. Include staged junction load, pending recycle and removed-parent history in the global ledger.
- Outer-bank erosion and deposition remain shared formulas: curvature times actual speed; deposition potential inversely proportional to speed, capped by incoming load. No width cap or curvature saturation. Thresholds default off; elastic bend resistance is separate.

## Terrain and GUI

- Deterministic `128×256` `Float32Array`, values `0…1`; baseline 0 plus noise (~0.1) for fixed bed/global tilt. Global tilt is live and does not rebuild terrain; avoid double-counting local slope.
- Right-side panel on horizontal layouts; below canvas on narrow screens. Source add/remove/select with a nearby Q slider that updates the selected live source immediately, not just future spawns; simulation speed, pause/step/reset; thresholds, tilt/noise, roughness, capacity exponent, migration and elastic limit; separate shore/bed erosion controls. The renderer must read each reach's own geometry/metrics instead of the last reach left in shared scratch.
- Mode selector: central-line, two shores, gas pressure P1, water body + extracted shores, spline flow path + contour-derived shores. Debug views: speed, sediment, width, Q, slope and optional pressure. Centerline renders one clean curve by default; virtual shores and junction circles are optional debug only.

## Acceptance

- Straight reach: steady source Q equals sink Q; `v = Q/(w*d)`; flat head gives no flow; no NaN at zero width.
- Y junction: Q and sediment balance; no uphill route. A blocked reach retains water. Clear and recycle settings conserve mass, including no active sources in recycle mode, pending load when a source later returns, and a zero-drop outlet that must not draw Q.
- Test the section law, Q change, advection and junction routing separately before combining them. Include flat/negative head, 0/1/2-section geometry, a sub-grid sediment blob, and a topology split/merge with ledger and retained water checked before/after; stage upstream export exactly once. Do not rebaseline mass at a topology event to make a failed transfer appear conservative.
- GUI works from `file://`; source controls, live tilt, mode selector, pause/step/reset and debug views respond without rebuilding terrain. Fixed-seed reset is deterministic. Keep mode/geometry state separate from explicit terrain reset; a live noise change must not erase the watershed.
- Headless Node fixtures validate equations and ledgers in the same classic-script scope/order as `index.html`; browser smoke separately validates controls and aspect-correct input/resizing. Mode geometry is not required to validate this common layer.
