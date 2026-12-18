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
