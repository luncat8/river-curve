# Central-line flow: ends are peers, the flow law decides

Water moves by the flow law over the height gradient. Reaches and nodes exist only so water can
pass and continue; no station, end or node carries a semantic role. Everything the code used to
decide from a role — source, mouth, uphill end, which way the station list runs — is derived from
the solved state instead.

## What replaces the roles

| Derived fact | Read from | Replaces |
| --- | --- | --- |
| direction of travel along a reach | sign of the solved edge flow (`flow`, `station.back`) | "stations are kept in flow order", reversing a reach |
| outward flux at an end | the solved flux on the edge that touches that end | `tailIn`, `tailQ`, "the tail carries" |
| drop beyond an end | the end station's level minus the ground just past it, in the end's outward direction, lap-shifted on a wrap | `seamExit`, the row band test, `endKind`'s `last` argument |
| where the spring sits | the station the user put it on (`reach.inletAt`) | `sourceIndex() === 0` |
| whether an end may grow | outward flux > 0 and a positive drop beyond it | `openMouth`, `endKind === 'pool'`, tail only |
| whether an end pools | water standing at the end with a non-positive drop beyond it | `freeEndHolds` |

One query answers the last three for either end:

	RIVER.endFacts(map, reach, end) -> { flux, drop, wet, kind }

`kind` stays a small closed set — `ring` (the end closes on the reach one lap away), `link` (the end
is docked to a station of another reach), `export` (a plain map's sink row), `open` (a place that
must continue or pool) — but it is computed the same way for both ends. Today `endKind` returns
`pool` for every non-last end without looking at the map, which is the head/tail special case in its
purest form.

## The three outcomes at an end

- **discharge** — outward flux > 0 and the ground beyond the end is lower than the water there. The
  channel continues: the tail grows a continuation, digging through a local minimum when the pit
  rule allows it, and a plain map's sink row exports instead.
- **pool** — water stands at the end and nothing lower is reachable. This is a lake in the making:
  the surface is the water level, and it spills over the lowest saddle when the level reaches it
  (`plan-lakes-central-line.md`). With lakes absent the amount is held and the end keeps growing
  only when the pit rule digs it out.
- **nothing** — no water, no growth, no pool. A dry end never orders a dig.

## Growth works from either end

Growth is one operation parameterised by the end it leaves from, not a tail-only pipeline:

	RIVER.growFrom(map, river, reach, end)

Station order stays however it happened to be built; `end` says which side the new stations are
inserted at and which way `MAP.delta` is read while tracing. The existing append path becomes
`end = last`; the prepend path is the same walk with the outward direction flipped and
`samples.unshift` instead of `push`. The spring is a station (`reach.inletAt`), so inserting ahead of
it moves its index instead of moving the source.

This is what makes a tilt change a non-event: nothing is reversed, because nothing was stored that
depends on a canonical direction. The flow law re-solves on the new ramp, the outward flux at each
end follows, and growth simply carries on at whichever end now has water and nowhere to put it.

## The seam is a continuation, not a level edge

On a Y-wrapped tile `MAP.flowGround` reads the tile one `lapDrop` lower per lap, so the world is a
helix: a reach that lands on its own head is the same tile one lap down. Around such a loop the
levels are single-valued, so the per-edge head losses must sum to zero, while the ramp hands the
loop one `lapDrop` of free energy per lap. No level assignment satisfies both, so a closure may not
become a level edge:

- the graph registers the closure as a pair (the end, and the station it re-enters one lap down) and
  creates **no level unknown** for it;
- a component that owns a closure gets **no invented drain** — `openBasins` marking a contact as an
  outlet is what silently turns a ring into a chain that empties at its own contact (measured on the
  default wrapped scene: 3 nodes, 2 edges, `outlet[2] = 1`, no cycle edge);
- the water that leaves the end is recovered by the amount transport, which already resolves a ring
  end to its head station and keeps `held` and `exported` at zero.

What circulates on a closed loop is amount, a stock; a settled loop *rate* is undefined. Re-injecting
the tail's solved rate at the head doubles the loop flux every step — arithmetic, not solver error.

## Route caches know the world they were built in

A generated continuation path records the pit rule (`wrapDig`) and the ramp (`wrapSign`) it was
traced under; either moving makes it stale and it is re-traced from the end. This is a cache rule,
not a direction rule: the path is geometry, the direction comes from the solve.

## Migration, in bisectable steps

1. `RIVER.endFacts(map, reach, end)` — one derived query for both ends, replacing `endKind`'s
   `last` shortcut, `seamExit`, `openMouth`, `tailQ`, `tailWater`, `freeEndHolds`. Behaviour must be
   identical for the last end; the first end gets the symmetric answer.
2. `RIVER.growFrom(map, river, reach, end)` — the append pipeline generalised; `RIVER.sourceIndex`
   becomes `reach.inletAt` (an index kept valid across insertions, removals, cuts and folds).
3. `WATER.endTarget` and the ledger read the same facts: a station, `'export'`, or `null`.
4. Pooling ends get a surface and a saddle: `plan-lakes-central-line.md`.
5. Delete what the roles left behind: `reverseReach`'s growth re-arm, the head-only guards, and the
   `last ? … : …` branches that survive only because an end used to be the tail.

## Acceptance

- A wrapped scene and a plain scene agree on the *same* laws: an end discharges when water stands
  above the ground beyond it, pools when it does not, and does nothing when it is dry — asserted for
  both ends of every reach (`experiments/ring_flow_test.js`, `experiments/wrap_test.js`).
- Turning the gravity dial keeps the river running: the flow re-solves, the direction along each
  reach follows, and growth continues at the end that now discharges. No reversal pass, no
  station-order invariant.
- 20000-step baseline (64x128, seed 7, noise 0.1, tilt 0.2, X+Y wrap, dt 1/60, Q = 0.08 for 240
  steps then 0): `held = 0`, `exported = 0`, amount residual 2e-15, `stored` frozen at 6.8403,
  widest station 9.25 cells, ~2 ms/step.
