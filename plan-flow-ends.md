# Central-line flow: ends are peers, the flow law decides

Water moves by the flow law over the live ground. A reach is a stored station list; a node exists
only where water can pass. No station, end or node carries a semantic role: source, mouth, uphill
end and direction of travel are all derived from the solved state and the terrain beyond.

## Invariants

- **Station order is storage order.** Nothing stored depends on it being a canonical flow direction.
  `FLOWGRAPH` writes `station.back` from the sign of the solved edge flow; transport, sediment and
  topology read direction from there. No pass reverses a reach to keep it "in flow order".
- **Both ends are peers.** `RIVER.endFacts(map, reach, last)` takes `last = true` for the last
  station and `false` for the first; both run the same code and read the same map facts.
- **The spring is a station** (`reach.inletAt`), not `sourceIndex() === 0`. Inserting stations ahead
  of it moves the index, never the source.
- **A free end is a place where the channel stops**, not "the tail". It can hold, grow or export
  depending on the water there and the ground beyond it.

## The end query

One derived query answers everything a caller needs to know about an end:

	RIVER.endFacts(map, reach, last) -> {
		at, station, kind, flux, wet, drop, seam, level, beyond
	}

- `kind` is a small closed set, computed the same way for both ends:
  - `missing` — no stations, or a cut/closed end whose hand-off died. Never guessed.
  - `ring` — the reach closes on itself one lift away; both ends answer `ring`.
  - `link` — the end is docked or welded to a station of another reach (or its own body).
  - `exit` — a plain map end on the downhill edge row (`MAP.seamRow`), the only genuine loss.
  - `pool` — any other free end: dry, holding, growing, or pooling.
- `flux` is outward discharge at the end: the solved flow on the edge that touches it, with
  `station.back` deciding whether that flow leaves the reach. Before a solve, the last end reads the
  seeded discharge and the first end reads zero, which is what the seeded station order means.
  The routed share and the spring feeding from the opposite end are included; a spring at this end
  injects inward and is not outward flux.
- `wet` is water standing at or arriving at the end: `station.vol > 0` or `flux` above the front
  threshold. A dry end never orders a dig.
- `drop` is the end's water level minus the live ground just past it in the end's outward direction,
  read one `lapDrop` lower when the probe crosses a Y seam.
- `seam` is true when Y-wrap is on, the end is free, and it sits on the downhill band of its lap:
  the channel continues across the seam, one lap down.
- `level` and `beyond` expose the water surface and the probed ground for pooling and lakes.

The query returns a reused scratch record: read it before the next `endFacts` call. Callers that
need two ends at once copy the fields they use, as `WATER.endTarget` does.

## What the query replaces

| Derived fact | Read from | Replaces |
| --- | --- | --- |
| direction of travel along a reach | sign of solved edge flow (`flow`, `station.back`) | "stations are kept in flow order", reversing a reach |
| outward flux at an end | solved flux on the edge touching that end | `tailIn`, `tailQ`, "the tail carries" |
| drop beyond an end | end level minus ground probed in the outward direction, lap-shifted | `seamExit`'s row-band test, `endKind`'s `last` shortcut |
| where the spring sits | the station the user put it on (`reach.inletAt`) | `sourceIndex() === 0` |
| whether an end may grow | outward flux > 0 and (positive drop beyond it, or the dig rule allows a connection) | `openMouth`, "tail only" |
| whether an end pools | water at the end with no positive drop beyond it | `freeEndHolds` |

`endKind`, `seamExit`, `openMouth`, `tailQ`, `tailWater` and `freeEndHolds` are gone once every
caller reads `endFacts`; no second predicate may re-derive the same rules.

## The three outcomes at an end

- **Discharge** — outward flux > 0 and the ground beyond is lower than the water there. The channel
  continues: a free end grows a continuation; on a plain map the downhill edge exports.
- **Pool** — water stands at the end and nothing lower is reachable. The amount stays in the end
  station. With lakes this becomes a basin with a surface and a spill saddle
  (`plan-lakes-central-line.md`); without lakes it holds and waits.
- **Nothing** — no water, no growth, no pool. A dry end never orders a dig.

## Digging is a continuation rule

`BED.digToLower` is the `Dig to nearest lower point` control. It gates artificial digging, not the
flow law (`plan-initial-bed.md`):

- **on** — a walk that reaches a local minimum connects the pit to the nearest cell of the draining
  set: a cell with a strictly descending path to the open boundary, or to the Y seam. The connection
  follows the shortest clear line and the bed envelope falls at `MIN_GRADE` along it, so the dug
  bed has one monotone gradient from the pit to the gradient it joins. The walk resumes there.
- **off** — no artificial digging anywhere: no initial channel, no grown channel, no pit connection.
  The heightmap changes only through the water model's erosion and deposition. A walk follows the
  existing surface and stops at its first local minimum; the end holds its water there.

The switch is live. Moving it changes what the next dig may do; it never regenerates the terrain,
the reach list or a stored continuation route, and there is no un-dig of relief already carved. A
stored route records the rule and the ramp it was traced under (`wrapDig`, `wrapSign`); either moving
re-traces the route from the end. That is a geometry cache rule, not a direction rule.

## Growth works from either end

Growth is one operation parameterised by the end it leaves from:

	RIVER.growFrom(map, river, reach, end)

The append path is `end = last`: trace outward from the last station and `samples.push`. The prepend
path is the same walk with the outward direction flipped and `samples.unshift`; `reach.inletAt` moves
by the inserted count, so the source stays on its station. New stations are born dry, take the
reference width and bed of the end they leave, and read the tile lowered by one `lapDrop` per lap.
The dig rule is read at trace time; the water orders each chunk, so growth stays a lead ahead of the
wet front.

This is what makes a tilt change a non-event: nothing is reversed, because nothing stored a canonical
direction. The flow law re-solves on the new ramp, outward flux at each end follows, and growth
carries on at whichever end now discharges.

## The seam is a continuation, not a level edge

On a Y-wrapped tile `MAP.flowGround` reads the tile one `lapDrop` lower per lap, so the world is a
helix and a station's lap is part of its elevation. Around a loop the levels are single-valued, so
per-edge head losses would have to sum to zero, while the ramp hands the loop one `lapDrop` of free
energy per lap. No level assignment satisfies both, so a closure may not become a level edge:

- the graph registers the closure as a pair (the end, and the station it re-enters one lap down) and
  creates **no level unknown** for it;
- a component that owns a closure gets **no invented drain** — `openBasins` marking a contact as an
  outlet is what silently turns a ring into a chain that empties at its own contact;
- the water that leaves the end is recovered by the amount transport through `WATER.endTarget`, which
  already resolves a ring end to its paired station and keeps `held` and `exported` at zero.

What circulates on a closed loop is amount, a stock; a settled loop *rate* is undefined. Re-injecting
the tail's solved rate at the head doubles the loop flux every step — arithmetic, not solver error.
`WRAP_SPAN = 1` is a representation invariant: a second lap retraces the same stored cells at one
more lift.

## A ring is an end fact, not a mechanism

`RIVER.isRing` reports a reach whose ends are one cross-section one lift apart: `reach.ringAt` from a
topology split, `reach.closed` for an explicit closure, or `RIVER.isPeriodicLoop` for a chain whose
folded tail meets its head exactly one lap down. Both ends then answer `ring`; `WATER.endTarget`
resolves the paired station, and `fuseJoints` pools the shared section's bed and transit amount. No
head/tail pair of fields, no loop-back links and no second closure machinery.

## Migration, in bisectable steps

1. `RIVER.endFacts(map, reach, end)` and `RIVER.endFlux(reach, end)` (flux without a map for the
   settle bookkeeping); every caller reads them, and the six role predicates are deleted. Behaviour
   is identical for the last end; the first end gets the symmetric answer.
2. `RIVER.growFrom(map, river, reach, end)`; `RIVER.sourceIndex` becomes `reach.inletAt`, kept valid
   across insertions, removals, cuts and folds.
3. The seam pair in `FLOWGRAPH`: no union, no invented drain, no level unknown, nothing added to
   `FLOWLEVELS`.
4. Real split vertices for docks; delete `divertFrac`, `handsOver`, `landingStation`, `land`.
5. Delete the lap-frame meeting scanner (`wrapScan`, `wrapHit`, `wrapMeet`, `wrapTouch`,
   `wrapSelfGraze`); `resolveTopology` reports the remaining meeting instead.
6. Pooling ends get a surface and a saddle: `plan-lakes-central-line.md`.

## Acceptance

- A wrapped scene and a plain scene agree on the same laws: an end discharges when water stands above
  the ground beyond it, pools when it does not, and does nothing when it is dry — asserted for both
  ends of every reach (`experiments/ring_flow_test.js`, `experiments/wrap_test.js`,
  `experiments/end_facts_test.js`).
- The last end's facts match the pre-refactor behaviour on the default wrapped scene; the first end's
  facts are symmetric, not a fixed `pool`.
- Turning the gravity dial keeps the river running: the flow re-solves, direction along each reach
  follows, and growth continues at the end that now discharges. No reversal pass, no station-order
  invariant.
- The dig switch off leaves the heightmap bit-identical through a toggle and through a run whose walk
  reaches a pit; with it on, the dug bed is monotone from the pit to the joined gradient.
- 20000-step baseline (64x128, seed 7, noise 0.1, tilt 0.2, X+Y wrap, dt 1/60, Q = 0.08 for 240
  steps then 0): `held = 0`, `exported = 0`, amount residual < 1e-12, `stored` frozen at 6.8403,
  widest station 9.25 cells, ~2 ms/step.
