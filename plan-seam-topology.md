# Seam topology: one section per vertex, one answer per end

Scope: `river.js` (reaches, ends, growth), `water.js` (amount hand-off), `flow_graph.js`
(which ends carry water). Applies to X-wrap and Y-wrap alike.

## Two ways to hold a lift

A wrapped world repeats the stored tile. Whatever the model, something has to remember how
many tiles the river has crossed — the *lift*.

- **Torus graph, lift on the edge** (`water-graph-nodes`): node positions are canonical and
  a segment stores its unwrapped displacement `(dx, dy)`. Every cross-seam query pulls the
  other object into the query frame (`nearXY`, `deltaWrap`), so no caller ever adds `±nx` or
  `±ny` itself. Elevation is a global ramp, so a segment's drop is `g·(dx, dy)`; a shared
  node's elevation cancels between its segments, which is why the solver needs no level field.
- **Lifted chain, lift on the station** (here): the terrain is one stored tile with periodic
  relief plus a monotone ramp, so a station reads the tile at its lift
  (`shift = lap·lapDrop`, `MAP.flowGround`) and the waterline is a single-valued field along
  the chain. This is forced by the physics, not a style choice: a monotone waterline over one
  stored tile cannot be closed without the lift riding on the station.

The two models cannot be swapped wholesale. What transfers is the discipline:

1. **one fold helper** for every cross-seam query (`MAP.deltaX`/`MAP.deltaY`, canonical cell);
2. **identity is a place, not an index** — two stations that meet on a lift are one
   cross-section, whatever reach or lap they were born in;
3. **an edge may carry the lift** (the seam edge) instead of every station carrying a copy of
   the whole network.

## The seam rules

- A **vertex** is one cross-section. A **ring** is one cross-section that meets itself; `closed`
  says so explicitly, and growth creates one when its tail lands back on its body.
- Both ends of a reach are **exactly one** of five things (`RIVER.endFacts`), decided in one place. The query is symmetric: the last station and the first station run the same code, and only the map beyond the end differs:

| kind | meaning | water |
|---|---|---|
| `ring` | both ends are one section one lift apart | each end lands on the paired station |
| `link` | dock, cut joint or loop partner hands over | to the named station |
| `exit` | free end on the downhill edge row of a plain map | the only genuine loss |
| `missing` | cut/closed end whose hand-off is gone | reported (`WATER.amount.held`), never guessed |
| `pool` | any other free end | holds what it has, grows while a current feeds it |

Every other seam decision reads this: `WATER.endTarget`, the sediment hold, the growth order,
the growth re-arm and `seam` continuation. `endKind`, `openMouth`, `seamExit`, `tailQ`,
`tailWater` and `freeEndHolds` are gone; no second predicate re-derives the same rules.

## Why the previous shape stranded water

A closed reach is a ring, but `endTarget` returned `null` for it: the tail pooled forever while
the amount ledger counted the water as stranded. On the default scene (64×128, seed 7, X+Y
wrap, tilt 0.2, q 0.02) that is `held = 1099.8` at t=8000 and `10666` at t=12000, every short
fixture green. A ring now hands its tail to its head, and a cut end without a target is
*reported* instead of silently absorbing the flow.

## Representation invariant: one lap

A chain may wind **at most one lap** beyond its head (`WRAP_SPAN`). A second lap retraces the
same stored cells at one more lift: there is one terrain, so that geometry is a duplicate, and
a ring that winds further would hand its tail water to a head more than one lap higher —
uphill — while the ledger still closes. Ring detection therefore requires the tail to be
**exactly one lap down** the hill from the head (`RIVER.isPeriodicLoop`), never up and never
two laps. Both are structural tests on the fold, not distance heuristics.

## Remaining stages

1. **Ring at any station** (`reach.ringAt`). `wrapSelfDock` splits the reach in two and joins
   the pieces with `loopBack`/`loopForward` identity links; one closed reach whose ring station
   is an interior index removes the two-stations-per-vertex family and the links with it.
2. **Seam pair, not a level edge.** A lifted cycle has no steady potential, so `FLOWLEVELS`
   cannot carry the ring's flow as an ordinary pinned edge. The graph registers the closure as
   a pair (the end, and the station it re-enters one lap down): no union, no invented drain, no
   level unknown. The amount transport recovers the water at the paired station and keeps
   `held` and `exported` at zero. Design: `plan-flow-ends.md`.
3. **Real split vertices instead of dock pseudo-junctions.** A mouth that lands on a host is a
   junction: split the host at the landing and share one station set. This retires `dock.to`,
   `landingStation`, `land`, `dockAt`, `handsOver` and `divertFrac` (one section per vertex).
4. **Delete the lap-frame meeting scanner** (`wrapScan`, `wrapHit`, `wrapMeet`, `wrapTouch`,
   `wrapSelfGraze`) once the topology pass reports the same meetings. Growth then stops because
   the tail *became* a joint, not because a separate scan said so.

## Validation

- `experiments/ring_flow_test.js` (new): the default wrapped scene — no end of a live network
  holds water without a target at any sample point of an 8000-step run, both ring ends resolve
  each other, `link` ends resolve a station, `missing` ends are reported and never guessed,
  amount and sediment ledgers close, nothing is exported.
- Full suite; the wrapped fixtures (`wrap_test`, `seam_fusion_test`, `long_balance_test`,
  `mesh_flow_test`) stay green through the change.
