# Next session: water amount (P2) — the pulse has to keep its size

Branch: `arena/1cadc583-river-curve`. Shipped: investigation
`plan-pulse-investigation.md`, design `plan-water-conservation.md`, P1 (the lap
return is gone, the graph total is the live springs, a wrapped pit no longer
digs to the bottom row, a source at Q=0 is removable) and P1.5 (the seam is
direction-neutral: the ramp falls with the live tilt, negative tilt works and
wraps at the top edge). Full suite 28/28. Proven by
`experiments/ramp_direction_test.js` and a `--tilt=-0.15` probe/storyboard whose
channel climbs three laps with `massRes` 0 and `edgeX` 0.

## Settled question

The user answered the A/B/C question: **neither a mode nor a gate.** What a free
tail does is emergent from the amount of water arriving at it — enough force
extends the front downhill, too little pools — and the world may be tilted
either way, so the ramp direction follows the computed `map + tilt` gradient and
the seam re-enters at either edge.

## P2 (next)

Per `plan-water-conservation.md`:

- `s.vol` per station, carried by the existing upwind wave, width follows it;
  a dry station draws no water. Today `q` is a prescribed discharge and `w` a
  formula of it, so a pulse has no size to keep — that is the user-visible bug.
- `WATER.amount` ledger: springs in, genuine exits out, pooled at hold nodes;
  `amountReconcile` stays at round-off; Data tab prints it.
- Growth and hold read one edge rule, gated by `tailQ` against the settle
  threshold; no wrap test anywhere in the water path.
- `FLOWGRAPH.apply` must stop writing the solved share to every station: a node
  owns its share and the wave carries it downstream
  (`plan-pulse-investigation.md` case 6b). Today a source change floods the
  whole curve in one step.
- `experiments/water_amount_test.js` with the pulse fixture (case 1 of the
  investigation) plus the X/Y wrap combinations, run on a positive *and* a
  negative ramp.

## Then

`plan-lakes-central-line.md` (P3): hold nodes become basins with stage–volume
fill; `pooled` becomes lake volume.

## Standing rules

- Wrap is never special: free ends and segments behave alike.
- Water is conserved: the graph total is the live springs, never more.
- A ramp direction is state (`MAP.lapSign` from the tilt), never a mean of the
  tile's own noise; one signed helper for laps, seams and edges.
- AGENTS.md style/validation law; plans are standalone artifacts; worklog at end.
