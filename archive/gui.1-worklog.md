# gui.1 worklog

plan id: gui.1 click-source (landed: click spawn/remove + speed defaults; open: showings, cursor readout, circle nodes)

changed: river.js (feature: sources[] + rivers[], spawn/remove/pick/click, per-source Q, deferred seed); water.js (feature: multi-river step loop, per-river Q); render.js (feature: canvas pick mapping, source markers + hover ring, one union fill for all bands, per-river geometry/v refresh); main.js (feature: pointer wiring, Q onChange sync); ui.js (fix: simSpeed default 8, max 32); experiments/ (adapt: `rivers[0]` in settle/meander, vm `arc` stub); plans/gui.1-plan.md (doc: speed row 0.25-32 / 8)

validation: L0 node --check all changed files; settle 10 runs + meander 3 runs bit-identical to HEAD on this machine (w_err <= 0.84%, overshoot 0.00, Q 3->12 gives 6.00->12.07, S x4 gives 3.00, Q 32 gives 19.73, step_ms 3.1 = baseline); click smoke 1->2->1->2 with nan=0

decisions: click registers a source and the next step's network seeds the reach (the plan's "never spawns a river directly"); the Q slider syncs every source live (riverSetQ) while spawn snapshots it for provenance — a slider that only affects future spawns reads as dead; hover prefers a source (removable) over the medial curve; simSpeed default 8 / max 32 is a user override of the plan table, table updated

pitfalls: wtr/geo step scratch holds only the last river stepped — the renderer recomputes geometry per river and refreshes v per river, or river A draws river B's numbers (full note in findings)

next step: 0.2 two shores (in this same pass), then gui.1 showings + cursor readout
