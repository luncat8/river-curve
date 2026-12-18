# two-shores worklog

## selector + closed-polygon bank geometry (2026-12-18)

- plan: plan-two-shores.md tightened (shores = wet-region authority, closed polygon + in-map loops, sink out of map, selector spec), pushed separately as `d56ffc5`
- changed: ui.js — segment options honor `disabled`, disabled clicks never report selection
- changed: main.js — `MODES`/`MODE_LIVE` tables, `setMode` (reseeds pair, draws, never rebuilds terrain), `advance` holds non-central-line modes, `buildWorld`/dig seed `SHORES`, `scene.shores` handoff
- changed: render.js — `scene.shores` branch, `drawShores` (water polygon fill + bank strokes), hover/tooltip and balance-factor eval gated off shores
- changed: index.html (shores.js script, disabled segment CSS), AGENTS.md map entry
- changed: shores.js (new) — ±w/2 seed offset from the live reach, shared stations, sink extension past the bottom edge; experiments/shores_test.js (new), dom_smoke selector/pair/step-guard cases
- validation: L0 on all changed scripts; shores_test + dom_smoke L1; full suite `22/22` L2 (index.html/render/main shared)
- decisions: banks snapshot the live centerline (meander included) on mode entry and every `buildWorld`; sink cap extends along the end tangent to `y = ny` so the mouth sits out of the map; polygon winding is left-forward/right-backward
- pitfalls: shoelace sign flips under y-down screen coords — assert the winding, not "positive area"
- next: wet faces + paired-section hydraulics on `SHORES.pair`, then wire `LAW`/kinematic-wave flow and shore erosion (plan implementation steps 3–4)

## increment 3 — hydraulics on the pair, flow only (banks static)

- changed: shores.js — `SHORES.flow` built from `RIVER.section` per pair station (bank-pinned `w = pair.w`, `q = sourceQ` at the cap station), `seedFlow` refreshes it into `SHORES.river` + `LAW.updateReach`; `SHORES.step` = refresh → `WATER.advectFlow`/`LAW.updateReach` → `WATER.advectReach` (out-of-map sink export) → `LAW.setSuspended` source feed → global ledger booking, double w-stomp because refresh/advectFlow width-sync their sections; `setDischarge` mirrors the slider; no erode/deposit/migrate yet
- changed: main.js — `seedTwoShores()` helper (pair + `seedSediment` + `ledgerStart`), `setMode` re-baselines the active body's ledger, `advance()` two-shores branch runs `SHORES.step`, Source-Q slider calls `SHORES.setDischarge`, buildWorld/dig seed the pair only under the mode
- changed: river.js — `refresh` skips `buildFootprints` when `reach.skipFootprints` (the flow body never carves centerline strips; two-shore bank erosion later uses its own bank-front strips) → `SHORES.step` 0.80ms → ~0.12ms, shores_test 12.5s → 1.4s
- changed: render.js — `scanMetricRange` extracted from drawRiver's inline range block (preallocated, shared), `drawShores(ctx, scene, fit)` fills the closed polygon and strokes both banks per station with the active view's ramp + `lastRange`, balance views evaluate the flow body via `scene.shoreRiver`
- validation: L0 on shores.js/river.js/main.js/render.js/tests; shores_test (pair + wave + ledger + tilt-gate + bank-color fixtures) and dom_smoke (Step flip, flow tracks pair) L1; full suite `22/22` L2
- decisions: ledger Option A — `SHORES.step` books the global `WATER.ledger` like `stepReach`; the active body is re-baselined at mode entry and at `buildWorld` while in the mode, so scene and flow bodies can swap without carryover
- pitfalls: the flat fixture holds `q = 0` only while tilt is 0 — the tilt-driven wave fixture must raise discharge after `m.tilt = 0.2` or the wave never crosses in 6000 steps; `sink.speed = Q/(w*d)` must be asserted against `sink.q` (the arrival loop exits at the 1e-6 boundary, so `q` sits a hair under nominal)
- known gap: Data tab and Copy river stay scene-based in two-shores, and `REPORT.reconcileLedger` reads flow counters against the scene body — both need a report/data integration increment that points them at the active body (plan's report section)
- next: shore evolution — per-bank displacement along normals, erode/deposit into the shared terrain with `WATER.ledger` booking, bank sediment fields for the Data tab (plan implementation steps 4–5)
