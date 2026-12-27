# Water conservation worklog (2026-12-27)

- plan: `plan-water-conservation.md` (P1 and P1.5 done), investigation `plan-pulse-investigation.md`
- changed: `flow_graph.js` — removed the lap return (`planWrapReturn`, `noteWrapReturn`, `returnShares`, `returnNode`, `isWrapLoop`); the graph total is the live springs only
- changed: `bed.js` — a wrapped pit has no sink row (`lowerTarget` returns `y = -1`, the walk stalls); the walk now ends at the downhill edge and the pit search scans downhill only, so a negative ramp pools instead of trenching
- changed: `main.js` — the Source tool removes a registered source at any Q; the tilt slider spans `-0.2 … 0.2`; the boot source sits at the uphill end of the row
- changed: `map.js` — the ramp direction is state: `lapSign` from the live tilt, signed `rowStep`/`lapDrop`/`flowGround`, new `lapRow`, `seamRow`, `entryRow`, `lapOf` (pure arithmetic, never `-0`), `mod` normalised against `-0`
- changed: `river.js` — `bottomExit` became `seamExit` (band flips with the sign); every lap/row computation reads `lapOf`/`lapRow`/`entryRow`, so a tail leaves at either edge and re-enters at the other
- changed: `flow_graph.js`, `water.js` — both lap shifts are signed by `lapOf`, so cross-seam readings are right on a ramp falling toward `-Y`
- added: `experiments/ramp_direction_test.js`; `pulse_probe.js` / `pulse_frames.js` take `--tilt=`; `wrap_test.js` fixtures replaced by the conservation contract
- validation: `node --check` on every touched file; full suite 28/28 files pass; default 64x128 X+Y wrap pulse: `gTot` 0.08 exactly at source 0.08, 0 after switch-off, no per-lap growth (was 0.16 → 0.555 → width 59); `--tilt=-0.15`: the channel climbs from row 102 to row 1 then three laps up (`y = -289`), `massRes` 0, `edgeX` 0, storyboard shows the water climbing and reappearing at the bottom
- decisions: a wrapped lap is ordinary geometry, never a spring — water the seam "returns" is the water the source injected, so injecting it again doubles it
- decisions: the ramp direction is the world's inclination (the tilt), not the tile's own mean grade — a few eroded cells must not flip the seam under a running river; the tile's relief still adds to the drop and decides what is locally downhill
- decisions: reaching a downhill edge is an exit, not a stall — the seam re-entry owns the next lap; only a pit with nothing lower pools. A reach with no junction stays unrouted by the graph; the graph owns junctions, the source owns the head boundary
- pitfalls: `lapOf` must not test `map.wrapY` (the strip runs after wrap is off and must still see the laps); signed lap math returns `-0` and `assert.equal(-0, 0)` fails; `BED.trace`'s loop bound and `lowerTarget`'s row scan were `+Y` assumptions; the user-visible "nothing changes" is width being a formula of Q with no stored amount (P2). Full notes in findings
- next step: P2 — stored amount per station (`vol`), the wave carries it, width follows it, the water ledger closes, and growth is gated by the amount at the tail; then P3 lakes
