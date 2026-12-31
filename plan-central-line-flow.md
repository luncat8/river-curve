# Central-line mode: flow between connected curves

Goal: water entering at the springs leaves at the outlets, whatever the curves between them look like. How much each curve carries follows from the ground it runs over. An old curve that touches the river again gets water again.

## Contracts

1. **Water balance.** At every junction inflow = outflow. Sum of outlets = sum of springs, in every scene, after every cut.
2. **A spring and an outlet survive a cut.** The piece that holds the spring keeps its discharge, the piece that holds the outlet stays the outlet. Neither is a leftover, so neither shrinks nor merges away.
3. **Resistance comes from the heightmap.** Ground raised by deposits along a curve lowers its share; ground above the water closes it; lower ground opens it.
4. **Water runs downhill.** A curve may be fed from either end. Station order is storage order only; direction of travel and the outward flux at an end come from the solved edge flow (`station.back`, `RIVER.endFacts`).
5. **Width does not decide its own share.** With erosion and deposition off, the split between two curves settles and stays.
6. **Sediment follows water.** A branch with 5% of the water takes 5% of the sediment.
7. **A curve with one open end holds still water.** It keeps its width and carries nothing.
8. Mass ledger closed, no allocations per step once the graph has grown to size.

## Graph (`flow_graph.js`, `FLOWGRAPH`; levels in `flow_levels.js`, `FLOWLEVELS`)

- Node: an end of a reach, or the station of another reach where an end is docked. Ends docked to the same station share a node. The landing station is the nearest one, at any distance: being docked is decided by the topology, not here.
- Edge: the stations of one reach between two neighbouring nodes.
- Spring: a station with a positive discharge. A reach keeps its spring on `reach.inletAt`, so inserting stations at either end moves the index, not the source. Outlet: a free end whose water stands above the ground beyond it (`RIVER.endFacts`). `cutFirst`, `cutLast` close a hand-off; `closed` = both ends cut. Neither end is a role: either may hold the spring, either may be the outlet.
- A connected part with a spring but no outlet drains at its lowest end.
- A reach that touches no other is not solved: its discharge is its spring.

## Resistance

The bed lies `d` below the ground under the curve: `z = ground - d`. Water of level `H` at a station is `h = H - z` deep. Manning between two stations:

	q = B * h^(5/3) / n * sqrt((H_up - H_down) / L)

Running water keeps its bed. Where its line moves onto higher ground, the bed is cut down to the lowest ground the water has already passed (`WATER.holdBed`, `cut` on a station, rate `BED_RATE`, fading with speed). A bed left dry goes back to the ground.

`L` = distance plus the bend budget `BEND_LOSS * turn * B`. `h` is the upstream depth.

`B` is the width of the carved channel (`bed` on a station), not the wet width. It grows with measured erosion, shrinks with measured fill, follows the wet width upward, and does not answer to discharge. That breaks the loop width -> share -> width.

An edge is evaluated for a given `q` and downstream level by walking upstream and solving one scalar equation per station. This gives the upstream level and its slope in `q` and in the downstream level. The walk is exact on steep ground, over sills and in backwater, where lagged conductances oscillate.

## Solve

Unknown: level per node. Newton on the node balances with the edge slopes, dense, warm-started from the flow stored on the stations. An edge never carries more than all springs together. Outlets hold the ground level. Around a half-closed section full Newton steps can go in circles, so late iterations are damped.

Then one downhill sweep hands each node's inflow to its outgoing edges in the solved proportion. The balance is therefore exact even when the solve stops early.

## On the reaches

- No pass reverses a reach. An edge that runs against the station order sets `station.back` on its stations; transport, sediment and the sediment hand-off at either end read that flag. A curve fed in its middle therefore has one section flowing each way without rewriting its storage.
- The spring station takes its discharge; every other station derives `q` from its stored amount, and the existing discharge wave carries inlet changes. An end's outward flux is the solved flux on the edge touching it, read through `RIVER.endFacts`.
- Junction sediment: what leaves the landing station in this step splits by water share. What a docked end exports lands on its landing station.

## Free ends grow alike (the seam is ordinary)

Every free end — in-frame, on the bottom band, or one lap down, at either side of the station list — grows by the same rules; the Y seam is a place, not a mechanism. Full design: `plan-flow-ends.md`. The parts that touch this graph:

- Growth is ordered by outward flux at the end (`RIVER.endFacts`) and paced by the wet front; a route is one downhill walk on live ground (heightmap plus tilt on the endless ramp), stopping at the first channel it reaches. Stations are born dry and read the tile lowered by `lapDrop` per lap, so the pooled waterline falls across the seam. `RIVER.growFrom(map, river, reach, end)` appends or prepends the same walk; the dig switch decides whether it may cut a channel or connect a pit to the nearest gradient (`plan-initial-bed.md`).
- A grown tail meets a channel at a true crossing (or a touch) and ends exactly on the host line: another reach takes the water through a dock, the own body through a split at the contact whose loop piece docks back and returns its export to the junction station. Either way the meeting enters this graph as an ordinary junction node, so the arriving water splits between all connected streams by the same solve — there is no hand-off station outside the graph.
- A free end that settles (docked, stalled in a pit with digging off, folded, or out of laps) holds its sediment at the end station and exports nothing on a wrapping map; it re-arms only when it has moved or its outward flux has grown. The one genuine sediment exit is a free end on the downhill edge row of a non-wrapping map.
- Springs are additive and unconditional on reach head: a spring's discharge enters at its head station whenever positive, zero releases only that station, and the recession travels at wave speed.

## Source changes travel as waves, including to zero

The spring station takes a new discharge at once; downstream stations keep the water they hold until the change arrives at the flow speed. This must hold when the settled share becomes zero: zero has no wave factor to scale, so non-junction stations keep their in-transit discharge and the recession advects from the spring. Multiplying by the settled share instead drains a routed network in a single step. The wave travels at the dQ/dA celerity: eroded excess width is a static area offset, so the reference-width derivative (the normal-flow velocity at the anchored slope) stays finite as Q recedes, instead of the celerity dying with particle speed in the total width.

## Old curves

- A leftover, or an archived remnant that meets the river again, docks each end to its own nearest reach.
- With water at both ends it opens at its carved width at once.
- A small piece between two curves is kept while another curve is docked on it, and folded away otherwise (`RIVER.isLink`).
- Without flow the wet width holds; it is not recomputed for `q = 0`.

## Validation

- `experiments/flow_graph_test.js`: symmetric split 50/50; longer branch less; silted branch less, sill above the water zero; reversed curve; curve between two reaches; three-way network against a brute-force solve; a bed kept over a hump; a small piece kept while it feeds a curve; random networks; sediment share = water share within 2%; dead end zero.
- `experiments/wrap_test.js`: seam never rises; dig through a rim only as the wave arrives; dock at the true crossing with the reached curve, the host resolved as an object after array renumbering and after the host moved into the path; self-rejoin bounded stations with the loop piece's export returned to its junction; wave traversal; a closed lap adds nothing — the seam carries at most the live source discharge lap after lap, and the loop drains back to zero at source zero; a routed network switched to zero keeps its water in transit instead of draining in one step.
- Scenes `cross`, `rings`, `curved`, `default` to 30000 steps (faults showed after 16000): outlets = springs, ledger residual < 1e-7, no closed loop narrower than its carved bed allows.
- Existing suite. ms per step compared with the previous commit.
- Manual pass: `cross` and `rings` in central-line mode, one cutoff in `curved`, an old curve met again.
