# prototypes

The browser GUI is a file-friendly classic-script application with a seeded terrain map, shore-reach graph, and headless experiment suite.

```
map.js     owns seeded terrain, sample-time gradient, and erodibility.
law.js     owns hydraulics, section rates, sediment supply, and bend damping.
curve.js   owns centerline resampling, Q-driven width scaling, advection, cutoffs, and ledger.
spine.js   owns two-shore correspondence, paired widths, and arc-length spine sampling.
shore.js   owns two shore curves, resampling, section displacements, cutoff candidates, and pair-gap scan.
river.js   owns one shore reach's suspended sediment: source feed, advection, ledger, retirement, face binding, and slice/split/cut transfer.
node.js    owns directed graph ordering, node flow, reach binding, and transactional splits.
topo.js    owns the shore-curve mesh: contact merges with parallel-edge fusion, junction resolve, cubic-midpoint remesh, loop pop, relax.
faces.js   owns the water bodies and shores-mode step: face trace, wall-length voting, junction routing, reach sync, neck cutoff, and crossing resolve.
water.js   owns engine step dispatch (`centerline`, `shores`, `graph`) and centerline-to-shore conversion.
render.js  owns the canvas, terrain, view modes, and diagnostic overlays.
ui.js      owns the row-driven settings panel and source-placement control.
world.js   owns the live scenario, mesh/graph sources, reset, and animation stepping.
main.js    owns browser boot and event wiring.
```

## run

```
node experiments/law_probe.js             # fixed-key scenario metrics
node experiments/law_probe.js clear      # clear-water scenario only
node experiments/width_behavior.js       # regression checks for widening and Q response
node experiments/spine_pairing.js        # correspondence, crossings, and spine resampling
node experiments/shore_geometry.js       # shore motion, Q scaling, and conversion
node experiments/shore_long_run.js        # 10k clear and low-discharge geometry stability
node experiments/river_ledger.js          # shore-reach feed, advection, ledger, retirement
node experiments/node_graph.js            # graph ordering and conservative routing
node experiments/node_reach.js            # reach split, sediment transfer, coupled steps
node experiments/shore_cutoff.js          # cutoff transaction and ledger
node experiments/shore_neck.js            # open-reach neck splice and ledger
node experiments/topo_merge.js            # mesh contact merge, collapse guards, loop pop
node experiments/face_vote.js             # bodies, wall voting, junction split, settle cycle
node experiments/engine_compare.js        # step-5000 engine switch, width and ledger continuity
```

## spine

`SPINE.pair(lx, ly, ln, rx, ry, rn, spine, window, ds)` returns the number of paired sections.
`ds` is optional; without it the output is capped at the denser shore's count. `leftPos` and
`rightPos` hold continuous shore positions for each section. `unmatched`, `maxGap`, and
`minSeparation` report the latest attempt; a failed attempt preserves the previous spine and
sets `valid = false`.
`SPINE.fromCenterline` offsets a centerline into shores; `SPINE.toCenterline` builds the paired
spine without re-simulating. `SPINE.scaleWidth` scales the paired separation about its midpoint.

## shores

`SHORE.initLine` builds a reach, `SHORE.step` applies the shared law to independent shores, and
`SHORE.setQ` applies the Manning width ratio. Failed geometry updates halve displacement and
retry; `rejected` counts steps that could not be committed. A second-difference filter acts only
on shared bank motion, smoothing the centerline without changing the law's differential width
motion. The 64-section monotone projection window preserves correspondence through long-run
shore drift. `SHORE.step` reports erosion and deposition totals plus per-section `eroAmt`/`depAmt`
in the density-sum unit, scaled by the retry factor on commit.

## river reaches

`RIVER.create` wraps a `SHORE` state with suspended load on its spine sections. Each `RIVER.step`
passes that load to `SHORE.step` (so deposition is load-capped), applies the committed
`eroAmt`/`depAmt` on the old spine, advects there with the same source-ghost and sub-cycled flux
form as `curve.js`, then remaps the sediment by arc length onto the committed spine and
renormalizes the `i>=2` sum. A rejected shore step changes no sediment and no ledger term.
`RIVER.cutoff` removes the candidate loop from the paired spine, rebuilds both shores around
the shortened centerline, validates that geometry, then retires interior load and remaps the
remainder. `shore_neck.js` verifies an open spiral reach with approaching banks. Automatic scans
remain disabled (`RIVER.cutoffEvery = 0`) until evolving reaches produce and survive necks.
`WATER.toRiver` converts a centerline reach whole — shores via `WATER.toShores`, sediment adopted
by remap, `sumIn`/`sumOut`/`sumRetired` carried over — and `WATER.step('shores', reach)` dispatches
to `RIVER.step` when handed a reach instead of a bare shore state.

## width behavior

- With clear-water supply (`supply = 0`), deposition has no incoming sediment budget. A curved
  channel can widen by erosion, but cannot narrow at constant Q.
- Erosion is proportional to actual water speed and bend curvature. As a clear-water channel
  widens, speed and the positive erosion rate fall; there is no width cap or width-dependent
  cutoff. The elastic bend rule still acts on turn angle.
- `CURVE.setQ(ch, q)` scales wet width by the Manning reference-width ratio. A Q decrease narrows
  the channel hydraulically, independent of sediment deposition.
- `supply = 1` enables graded source sediment and inverse-speed, load-capped settling. The
  ledger is kept in one density-sum unit, including advection and outflow.

The straight scenario is a control: zero curvature means zero bank erosion. A seeded curve is
used for the clear-water widening check.

## node routing prototype

`NODE.create`, `addNode`, and `addReach` build a directed graph; `compile` rejects cycles
and computes flow order. `route` distributes source flow and load by outlet drive (the height
difference an outlet spans times its width) and records inputs with no driving outlet as
`retainedQ` and `retainedLoad`. These are rates for the current routing pass; `step` additionally stores a lake's incoming sent load whenever
it has no conducting flow path. Stored load is released by `holdFraction` only when a path
conducts. Algebraic `route` remains a read-only query and never drains or adds to storage.

`addReach(..., reach)` binds a shore reach. `NODE.step` refreshes outlet drive from that
reach, walks in flow order, and injects each node's inlet from upstream `sent` (this step's
export), not from the algebraic `load`. Bound reaches ignore `LAW.p.supply`; `sourceLoad` is
the inlet. `NODE.split(graph, edge, at)` cuts the banks at a spine index, moves sediment
only after the new chain compiles, and leaves the graph and the parent load unchanged on
failure. `WATER.step('graph', graph)` dispatches to `NODE.step`.

### necks

`NODE.cut(graph, edge, i, j, bridge)` detaches a neck into three spans: upstream to the
approach point, the ring between `i` and `j`, and the rest downstream. The lake sits at the
throat with the upstream reach entering it; the ring and the continuing reach both leave it.
The ring's one edge is a self-edge whose geometry is the throat (`slope = 0`), so it takes
`Q = 0` and is skipped by `pull`. A self-edge constrains no topological order.

A ring that has stopped flowing holds load it can never deliver. `NODE.drainLoops` books that
load as the ring's export and parks it at the node as `settled`; the node's next routed inlet
adds it to the pass, so it leaves with the outlet. `NODE.detach` finds the throat with
`SHORE.neckScan` every `NODE.cutoffEvery` steps; a pair spanning more than
`NODE.loopSpanMax` of the spine is refused, because that is the reach's own free ends and
would turn the whole reach into one dead ring. `RIVER.cutoffEvery` remains `0`: the splice in
`RIVER.cutoff` rebuilds one spine and cannot express a ring.
