# Next session: rewrite the central-line river-flow continuation (no pinned tail)

Branch: `arena/386bffdd-river-curve` (pushed to origin). HEAD `1d02190`.
Working tree was clean at end of exploration — NO code changes were made this session; all work was reading + design. Start from the current tree.

## Goal (user-confirmed)

Rewrite the central-line river-flow continuation **from zero** so water does NOT disappear / stop in nothing. The previous agent's "tail pinned" architecture is explicitly rejected as a hallucination not present in the draft.

## Hard requirements

1. **Proper Y-wrap**: an open mouth on the bottom band re-enters at the top, one lap down, at finite current speed. Follow the draft's intersection rules.
2. **Water passes through local minima using existing dig features** and continues gradually downhill until it meets another river curve or wraps again.
3. **"Dig to nearest lower point" checkbox** (heightmap + global map tilt): since there are no lakes yet, this is how the river crosses a local minimum — dig to the nearest lower cell. Wire it as a UI checkbox and a flag consumed by the continuation's route tracing.
4. **The tail is just a normal water segment** — it flows down and meanders like any other. NO special "pinned"/"tail-pinned"/docked-and-held treatment. Remove every special case.
5. **Growth is driven by water force at the tail**: every river segment can "grow" downhill if there is enough water force (no nearby stream that takes all the water). Big water streams naturally flow downhill.
6. **Write a next plan** (`plan-lakes-central-line.md`) to implement lakes in central-line mode — to fill a local minimum until the river can continue in the best natural way without artificial digging.
7. **Rewrite the tests** (`experiments/wrap_test.js`, and the one assertion in `experiments/dom_smoke.js:298`) to assert the NEW behavior. Do NOT trust green tests as proof — validate by observed flow behavior (run the sim, check the tail keeps flowing, slope series is non-zero, q0 > 0 at the source, no load spikes at the terminal samples).
8. Keep AGENTS.md rules: zero-alloc hot path, owner-per-file (no junk drawers), plan*.md as standalone design artifacts, L0/L1/L2 validation scope.

## What to KEEP (the "existing dig features")

- `BED.trace()` + `BED.dig()` in `bed.js` — the downhill walk with pit-jumps to the nearest lower cell, and the monotone bed envelope. This is the local-minimum crossing.
- `BED.lowerTarget()` — nearest cell below the pit level (heightmap + tilt). Maps directly to the "dig to nearest lower point" checkbox.
- `MAP.lapDrop()` / `MAP.flowGround()` in `map.js` — the stored tile repeats as an endless downhill ramp; water re-enters at the top one lap down. Keep this.
- `RIVER.wrapScan()` / `RIVER.segCross()` in `river.js` — true-crossing detection against every reach in the lap frame; the first true crossing ends the continuation at the crossing point. This is the draft's intersection rule. Keep.
- `RIVER.wrapTruncate()` + `RIVER.wrapMeet()` for docking onto OTHER reaches — correct and natural. Keep.
- `WATER.advectFlow` / `WATER.advectReach` finite-speed wave traversal — keep.

## What to REMOVE / REPLACE (the rejected "pinned tail")

In `river.js`:
- `reprojectWrapTail()` (~lines 1000–1030) — delete.
- `wrapHandX` / `wrapHandY` / `wrapDone` / `wrapLanding()` — delete.
- The `wrapMeet()` branch that sets `wrapHandX/Y` when `host === reach` — replace with a natural dock/split.
- `wrapFinish()`'s hand-off paths that set `wrapHandX/Y` + `reprojectWrapTail` — replace.
- `refreshWrapMetrics()` calling `reprojectWrapTail` — remove.
- `cutPiece()` copying `wrapHandX/Y` — remove.
- `stripWrap()` clearing `wrapHandX/Y` — remove.

In `water.js` `stepReach`:
- The `reach.wrapFed && !cutLast && !dockedLast` branch (water waits at the tip) — replace with the natural behavior: a growing continuation is a normal reach whose tail is the wet front; its export is held at the tip only as a transient while the next chunk is dug, then flows on. Reconcile with the ledger.
- The `reach.wrapHandX !== undefined` branch (export returns to a fixed landing station) — delete. The continuation docks naturally (or wraps again), so the export follows the dock/flow-graph rules like any other reach.

## Recommended replacement design (self-rejoin without pinning)

When the continuation's grown segments cross the reach's OWN body (the case that used to pin):
- **Split the reach at the crossing** using the existing topology machinery (`RIVER.resolveTopology` / `cutPiece` / `setDock`, see `river.js` ~lines 2190–2280). The continuation piece docks onto the body piece at the crossing station — a normal dock, exactly like meeting any other reach.
- The tail is then the last station of a normal docked reach: it flows, meanders, erodes, deposits like any other segment. No re-projection, no fixed landing.
- If the continuation wraps again (meets nothing) keep wrapping up to `WRAP_LAPS`, then close the loop by the same natural dock/split (NOT a hand-off to a pinned landing).

For growth driven by water force:
- `growWrap` already grows a chunk ahead of the wet front (`wrapFront`/`WRAP_LEAD`). Keep that gate, but make the route tracing respect the "dig to nearest lower point" flag: when the trace hits a local minimum, jump to the nearest lower cell (via `BED.lowerTarget`) only when the checkbox is on; otherwise the river pools/stops there naturally (no lakes yet).

## Files to touch

- `river.js` — rewrite the wrap continuation (remove pinning, add dock/split self-rejoin, add dig-to-lower flag).
- `water.js` — remove the `wrapFed`/`wrapHandX` special cases in `stepReach`.
- `bed.js` — possibly expose `lowerTarget` for the continuation's local-minimum jump (already exists; may need a flag).
- `main.js` / `ui.js` — add the "Dig to nearest lower point" checkbox; wire it to a flag the continuation reads.
- `experiments/wrap_test.js` — rewrite all pinned-tail assertions to the new behavior.
- `experiments/dom_smoke.js:298` — update the one assertion.
- `plan-lakes-central-line.md` — NEW plan artifact for lakes in central-line mode.

## Validation

- Run `node experiments/wrap_test.js` and the full suite; fix failures by rewriting tests to the new behavior (do not weaken them).
- Run the sim on the `default`/`curved`/`cross`/`rings` scenes with wrapY on; verify by OBSERVED FLOW: the tail keeps flowing (non-zero slope series, q0 > 0 at source, no terminal load spikes), water does not disappear, the seam station carries the source discharge, and source-zero recession crosses the seam at flow speed.
- Confirm the ledger closes (`WATER.ledgerReconcile` residual < 1e-8) on wrapped scenes.
- Compare ms/step against the previous commit.

## Key evidence the current architecture is broken

Snapshot from the user (sim speed=32, steps=28356, world 64x128, wrapY=1):
- `river q=0.000 source=0.00` — no active source discharge.
- slope series mostly zeros (flat/stopped sections).
- load series ends with spikes 63.51, 31.50 at terminal samples → water not continuing, "disappears / stops in nothing".
