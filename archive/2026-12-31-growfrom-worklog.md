# Step 2B worklog — growth from either end (`growFrom`), 2026-12-31

Plan: `plan-flow-ends.md` step 2, second half. Step 2A (spring as a station,
`section.inlet` + `reach.inletAt`) landed in `3f681d9`; this completes the step.

## What changed

- **Per-end continuation state.** The reach-level `wrap*` fields (`wrapFed`,
  `wrapDone`, `wrapPath`, `wrapAt`, `wrapJoin`, `wrapHost*`, `wrapLap`,
  `wrapEntry`, `wrapUx`, `wrapCx`, `wrapWRef`, `wrapBed`, `wrapQ`, `wrapDig`,
  `wrapSign`, `wrapStalled`, `wrapMouth`, `wrapSeam`, `wrapSettle*`) are gone.
  Each end owns one state object (`reach.growFirst` / `reach.growLast`, created
  by `RIVER.growState(reach, last)`): route, consumption, host, settle snapshot,
  ramp/rule stamps — the same fields, per end. `RIVER.resetGrow(st)` holds the
  field reset once.
- **`RIVER.growFrom(map, river, reach, last)`** replaces `startGrow`. Append and
  prepend share the pipeline: trace outward from the end's station (heading
  flipped for the first end), store the route in that end's state, grow chunks
  behind the wet front (`wrapFront(reach, last)`), prepend by `unshift` when the
  end is first. The `inletAt` cache is re-healed after a prepend.
- **Mirrored helpers**: `wrapTruncate` (drops the prefix for the first end),
  `foldNub`, `wrapMeet`/`wrapTouch` (dock on the growing side), `wrapSelfDock`
  (mirrored split: the loop piece is the prefix), `wrapFinish` (scan range per
  end), `wrapAgain`, `wrapSettle(reach, last)`, `buildWrap(..., last)` (defaults
  to the last end for existing fixtures).
- **`ensureWrap`** loops both ends: per-end re-arm (moved / gained flux / seam /
  dig-rule / ramp change), per-end `growFrom` + `growWrap`.
- **The spring end never grows.** The spring station is an inflow boundary:
  water enters there and flows inward, so growth behind it would move the
  source. `growFrom` settles and returns when the end station carries the
  `inlet` stamp — or, for unstamped reaches, when the reach is fed
  (`discharge > 0`) and `sourceIndex` resolves to that end (the position
  FLOWGRAPH injects at). Cut pieces with `discharge = 0` are not gated.
- **`cutPiece`** copies each end's state to a piece only when the piece kept
  that original end station; `reverseReach` swaps the two states with their
  physical ends and settles both, so no route resumes mid-flight after a flip.
- **`stripWrap` rewritten as a lap-span strip**: the lap-zero span is the body;
  lap>0 runs at either end are seam growth and fold their load/vol into the
  adjacent body station; a whole lap>0 piece returns its load to its `ringAt`
  junction (or the pending pool) exactly as before. Route abandonment is
  per-end (`fed && lap > 0`); in-frame routes keep running with Y-wrap off.
- `water.js` `migrateReach`: the growing tip that stays anchored is now read
  from `growLast.fed` (first station was already pinned).
- Tests migrated off the deleted fields (`wrap_test`, `water_amount_test`,
  `end_facts_test`, `dom_smoke`, `mesh_scene` display). New fixture in
  `wrap_test`: the bottom-exit scene reversed — spring at the last station,
  continuation prepended one lap down at the front, source identity preserved,
  strip on wrap-off leaves the body and its spring.

## Bugs found by the tests, fixed in-step

1. First-end growth behind the spring in unstamped fixture reaches
   (`flow_graph_test`, `routing_test`): the stamp-only gate missed reaches
   built without `inlet` stamps. Gate now also covers the fed fallback index.
2. `stripWrap` v1 truncated at the first lap>0 index — for a prepend-grown
   reach that is index 0, wiping the body. Caught while designing the reversed
   fixture (no pre-existing test strips a first-end-grown reach); rewrote as
   the lap-span strip above before the fixture was added.

## Validation

- L0 `node --check` on every touched file, every batch.
- Targeted: `wrap_test` (incl. new reversed fixture), `dom_smoke`,
  `end_facts_test`, `water_amount_test`, `ramp_direction_test`, `ring_flow_test`,
  `flow_graph_test`, `routing_test` — pass.
- Full suite: 33/33.
- 20000-step default-scene baseline (64x128, seed 7, tilt 0.2, X+Y wrap,
  dt 1/60, Q 0.08 for 240 steps then 0): stored frozen at 6.8403 (19000 and
  20000 steps identical), exported 0, held 0, widest station 9.25, ledger
  residual ~1e-13. Identical to the pre-2B baseline at probe precision.

## Remaining (plan order)

3. Seam pair in FLOWGRAPH. 4. Real split vertices for docks. 5. Delete the
lap-frame scanner. 6. Lakes. See `NEXT-SESSION.md`.
