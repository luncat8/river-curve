# Next session: water amount (P2) — the pulse has to keep its size

Branch: `arena/1cadc583-river-curve`. This session: investigation
`plan-pulse-investigation.md`, design `plan-water-conservation.md`, P1 shipped
(the lap return is gone, the graph total is the live springs; a wrapped pit no
longer digs to the bottom row; a source at Q=0 is removable). Full suite 26/26.

## The open question (blocking P2)

On a map wrapped in Y, what should happen to water that reaches the bottom of
the tile while a source has just been switched off?

- **A. Endless ramp.** The water flows on, one lap lower, and never comes back
  to the same viewer position a second time. The channel behind the pulse dries
  from the source down, the tail pools, and the amount on screen falls to the
  pooled remainder. This is what the code does today.
- **B. Closed circuit on screen.** The stretched water keeps circling: the
  amount on screen stays constant forever and the channel never dries at all.
- **C. Hybrid.** The circuit circulates while any source is live, and drains
  when every source is zero. That is the gate the user has already rejected as
  "wrap being special".

The user's test description asks for B ("keep water amount, because no source
or sink of water enabled") and for drying at Q=0 in the same breath; P2 cannot
start before that is settled.

## P2 (once settled)

Per `plan-water-conservation.md`:

- `s.vol` per station, carried by the existing upwind wave, width follows it;
  a dry station draws no water.
- `WATER.amount` ledger: springs in, genuine exits out, pooled at hold nodes;
  `amountReconcile` stays at round-off; Data tab prints it.
- Growth and hold read one edge rule; no wrap test anywhere in the water path.
- `FLOWGRAPH.apply` must stop writing the solved share to every station: a node
  owns its share, the wave carries it downstream (`plan-pulse-investigation.md`
  case 6b). Today a source change floods the whole curve in one step.
- `experiments/water_amount_test.js` with the pulse fixture (case 1 of the
  investigation) plus the X/Y wrap combinations.

## Then

`plan-lakes-central-line.md` (P3): hold nodes become basins with stage–volume
fill; `pooled` becomes lake volume.

## Standing rules

- Wrap is never special: free ends and segments behave alike.
- Water is conserved: the graph total is the live springs, never more.
- AGENTS.md style/validation law; plans are standalone artifacts; worklog at end.
