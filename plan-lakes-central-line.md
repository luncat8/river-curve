# Lakes in central-line mode

Owner of the new state: `flow_levels.js` (node levels) and a new `lake.js` (basin fill state).
Touches: `river.js` (continuation trace), `water.js` (stepReach hold), `bed.js` (basin search), `render.js` (surface), `ui.js` / `main.js` (controls).

## Goal

A river that reaches a local minimum of the heightmap (plus global tilt) fills the minimum into a lake until the surface reaches the lowest outlet of its basin. Then the river continues from that outlet along the best natural route, with no artificial digging. Lakes replace the "dig to nearest lower point" shortcut as the default way through a pit; that shortcut remains an opt-in for comparison.

## Behaviour

1. **Pit detection.** A continuation or reach tail whose walk has no lower neighbour is at a local minimum. The minimum's basin is the connected set of cells below the lowest pass (spill point) on its rim, found by a priority flood from the pit.
2. **Filling.** Water arriving at the pit is stored in the basin as a lake volume. The surface level rises with volume, using the basin's stage-volume curve from the heightmap. Sediment that enters the lake settles on the lake bed by the existing deposition rule with zero velocity.
3. **Outflow.** When the surface reaches the spill point, the excess leaves through that point. The continuation resumes from the spill cell, and the trace follows the heightmap downhill from there. The route is the same route the walk would take without the pit.
4. **Stationary lake.** A lake whose inflow is zero keeps its volume and surface, and it keeps losing water only by seepage at a fixed rate (default zero).
5. **Merging.** Two lakes whose surfaces reach the same spill merge into one basin at that level.
6. **Rendering.** Lake cells draw as water at the surface level. Their outline is the shore contour at that level.
7. **Pit hold without lakes.** Where no basin state exists yet and digging is off, a tail stalled in a pit holds its water at the tip instead of exporting it: the pit reads as a pool waiting for a lake, never as a drain. Every free tail follows this rule alike — seam tails, in-frame tails, and cut pieces with a free tail (a cut head is where water arrives; it never stops tail growth).

## State

- Per basin: spill cell, surface level, volume, cell list (sorted by ground level), inflow (discharge into the basin this step).
- The basin set is rebuilt only when the heightmap or tilt changes, never per step.
- Hot path: volume update and surface lookup use preallocated arrays and an index into the stage-volume table. No per-step allocation.

## Ledger

Lake volume is water; lake sediment is load held in the basin. Both enter the existing closed sediment ledger as a lake bucket, so `WATER.ledgerReconcile` keeps its residual near zero. Outflow above the spill is counted as ordinary reach export into the continuation.

## Interaction with other rules

- The Y-wrap seam: a lake on the bottom band spills through the seam like any other outflow.
- Docking: a reach whose tail sits in a lake is docked to the lake, the same as a dock onto another reach. The lake is the host.
- Intersections across the seam: the topology grid carries lap copies of every segment, so a continuation crossing its own body one lap down resolves through the same cut/dock paths as a plane crossing, and a self-meeting continuation splits at the contact into an upstream piece and a loop piece docked back onto it. Proximity welds stay plane-only: a lap-1 channel running along its lap-0 channel in the same dug cells is overlap, not a pinch.
- Sources: a spring whose outlet is inside a lake reports its discharge to the lake, not to the reach.

## Validation

- Synthetic pit on a 16×32 tile with tilt: volume rises linearly with inflow until the spill; surface matches the stage-volume table within one cell.
- Spill: after the surface passes the spill, outflow equals inflow within 1% in steady state.
- Ledger closes (residual < 1e-8) with a lake present, with and without Y-wrap.
- Observed flow on the 64×128 default scene with the dig checkbox off: the river fills its first pit, and the tail continues downhill after spill with non-zero slope and q > 0 at the source.
- Compare ms/step against the same scene without lakes: no more than +20%.

## Non-goals

- Evaporation, seepage, and ice.
- Lakes in two-shores mode (its shore loops already close their own water).
- Automatic breach of the rim. Only a spill over the lowest existing pass counts.

## Open questions

- Whether a lake's surface should be drawn as the flat level or the shore contour at that level. Decision: the flat level, since it matches the existing waterline rule.
- Dock hosts are uniform: a tail meeting any host — another reach, its own body one lap down, or a lake surface — docks onto that host by the same mouth rule, and what the tail exports returns to the host's landing station. A self-meeting tail therefore never settles as a free end while a host lies within touch; the short-loop fold (arc ≤ `COLLAPSE_MERGE`) is decided before docking, whatever the host. A lake is a dock host on the same terms.
