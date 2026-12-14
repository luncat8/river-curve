# 2shores.1 — curves-only two shores mode

Two shore curves enclose the water and nothing else: no centerline, no junction entities, no
distribution nodes. The state is one mesh of points; the figures it draws combine, collapse, and
subdivide like droplet or soap-film boundaries. Curves that intersect connect into proper curves,
so no crossing survives.

## the mesh

Vertices are points, edges are straight segments between them. Every edge stores the water body
on each side (`sideA` left of `v0 -> v1`, `sideB` left of `v1 -> v0`; `-1` is land). Shore curves
are chains in this mesh; a chain runs open from source to sink, or closes around an island or
oxbow.

Water bodies are the faces the mesh bounds. Faces are derived from the mesh — half-edges sorted
by angle at each vertex, a ring walk that keeps the left side inside the same face, cycle tracing —
never stored as links between curves. Half-edges that wind positive enclose a body; the ones that wind
negative are the land outside, and a half-edge belongs to exactly one of the two, so a face's walls
are disjoint from every other face's walls.

Every edge and vertex carries the body on each side (`sideA` left of `v0 -> v1`, `sideB` left of
`v1 -> v0`, `-1` for land). After a re-derivation each new body claims the old bodies behind its walls
and divides them by wall length: a new face's `Q` is the sum over the old bodies it borders of
`Q_old * wall / total wall that body has`. Wall length is symmetric, so every old body is claimed and a
merge, a split, or a dissolve conserves `Q` and sediment exactly; the drawn body is the biggest
claimant. `FACES.claim` writes the labels back, which is what lets the next rebuild vote again, and a
popped bubble's walls are released to land.

Face ends are the two spots where a body pinches or stops: a double sweep anchored at the boundary
point farthest from the centroid, which starts the sweep at one mouth instead of at an arbitrary
vertex (a bend beside a long straight wall otherwise reads as an end). Mouth width is the chord the
end's neighbours span, not the arc along the walls.

## figure merging

Contacts come in three shapes and each resolves into connected curves, with no node anywhere
(ported from `prototype/curve/soap-bubble-simulation/claude-fable-5.2-xhigh`, commit `517c248`):

1. **touch** — a vertex within `touchDist` of a foreign edge: snap to the near endpoint when one
   lies within `snapDist` (`nodeOnEdge`), otherwise split the foreign edge at the projection and weld
   the two at their average position. Merging two vertices fuses any parallel edge that appears —
   the cell squeezed between them vanishes and its two outer bodies survive, picked by the cross sign
   of `(p->o, p->q)` — so a touch never leaves a 2-gon or duplicate wall.
2. **cross** — two foreign segments properly intersect: split both at the intersection into one
   shared vertex and merge the two new vertices (`resolveCrossings` safety net). A crossing within
   `snapDist` of an endpoint reuses that endpoint instead of creating a near-duplicate vertex.
3. **graze** — a degree-4 vertex with two opposite wedges acute (`< 64°`) and the alternating
   pair obtuse (`> 112°`) is a contact collapsed to a point: split it into two degree-3 junctions
   joined by a bridge wall (`|x|` resolves to `|v| |^|`), the bridge kept at `0.55 * segmentMin` so
   the remesh does not undo it. The bridge inherits the side labels of the wedges it separates.

Guards: a vertex never merges with its own curve within a 5-hop neighborhood (`hopGuard`); keyed
nodes (`source`, `sink`, `junction`) are pinned and never absorbed by `mergeNodes` (only an
unkeyed vertex can be dropped into a keyed one); every remesh collapse refuses to fuse two
degree-2 vertices sharing a neighbour (no 2-gon) and never dissolves a 3-vertex triangle unless it
is a sliver; a short dangling tip deletes outright. The merge pass is bounded (`maxMerges`,
`maxCross`, `maxAcute`), so a heavy contact zone settles over several steps.

## collapse and pop

`TOPO.adapt` keeps spacing inside `[segmentMin, segmentMax]`: segments longer than `segmentMax`
subdivide at a **4-point (cubic) midpoint** — the midpoint is pulled by the neighbouring differences
(each / 16), clamped to `0.2 * len` — so curves stay smooth; segments shorter than `segmentMin`
merge their two nodes with the guards above (`kind` nodes pinned, 2-gon and triangle guards,
dangling-tip drop). Nodes left without an edge are dropped.

A closed chain of at most `loopMaxVerts` points with area below `loopMaxArea` pops entirely: a
figure with no water disappears and its walls go with it. Zero separation is contact, not a
positive width floor; a channel may close to zero width.

## junction angles

Junction vertices relax their incident angles toward `2π / degree` (120° at a Y), the equilibrium of
equal tension. `TOPO.relax` moves only vertices of degree three and above: their total wall length has
a gradient equal to the sum of unit vectors to the neighbours, zero exactly when the spacing is equal,
so a damped step on that gradient with a per-step turn cap settles the junction without touching the
shores. A degree-2 point is a curve point and belongs to the bank law, which keeps smoothing shoreline
angles as in the draft (`Sin law | Elastic banks | Damp+cut`).

## virtual lake

The water near a junction has no width — no cross-section corresponds to it. Those cells count as
a virtual lake with inputs and outputs: the channel bodies whose mouths touch the blob. It is
derived from the geometry at routing time, not a node, and it draws no picture of its own.

Each pool at a vertex splits what reaches it among the bodies whose upper end is there, by the same
rule as `node.js`, with `S * L` replaced by the height the outlet actually spans (pool height minus the
outlet's own lower end):

```
Q_out_e = Q_in * (drop_e * w_e) / sum(drop * w)
```

A zero-drop outlet takes nothing, and a pool with no conducting outlet holds its input
(`poolRetainedQ`) instead of dividing by zero. Sediment follows `Q`. A body is a conveyor, not a tank:
its inflow leaves at its lower end in the same pass, so `face.q` is the rate it carries and storage
belongs to the pools. Pools are processed from the top of the network down, so an outlet is never fed
after it has already been read. A face with fewer than three boundary vertices — a lens left by two
crossings — has no ends, and its inflow is held in place.

## channel bodies

A channel body is a face whose two shores correspond point by point — the medial spine of
`spine.js` over the pair. Width, curvature, speed, erosion and deposition are per cross-section
exactly as in the current shore engine; `LAW.section` is shared unchanged. `Q` changes rescale wet
width by the Manning reference-width ratio. A tributary mouth opens into the junction blob; the
spine covers only the corresponding part of the shores.

Each reach carries `faceId`, `inV`, and `outV` on the mesh. `FACES.sync` embeds the paired shore
chains (`s.leftPos` and `s.rightPos` starting at `mJoint` past multi-reach junctions) into mesh
edges, runs `TOPO.merge` / `adapt` / `popLoops` / `relax`, re-derives faces, votes `Q` and sediment
by shared wall length, and binds each reach to its face. `FACES.route` routes `Q` and exported
sediment top-down through virtual lake pools, sets reach `Q` via `RIVER.bindFace` -> `RIVER.setQ`,
and steps channel bodies (`FACES.deliver`). Neck cutoffs (`FACES.detachAll` via `RIVER.cutAt`) and
inter-reach contacts (`FACES.crossAll` via `SHORE.pairGap` and `RIVER.splitAt`) resolve on the mesh,
while `WORLD.mesh` spawns sources as mesh vertices and `RENDER.draw` fills the union of `mesh.faces`
and strokes only outer water-to-land walls in `shores` mode (`NODE` remains for `centerline` mode).

## files

```
topo.js    owns the curve mesh: touch merge, crossing connect, acute-junction resolve,
           length adapt, loop pop, junction relax. edit for merge thresholds, collapse guards,
           bridge length, relax gain and turn cap.
faces.js   owns the water bodies and shores-mode step: half-edge face trace, wall-length voting,
           end finding, top-down routing, reach-to-face sync, neck cutoff, and crossing resolve.
```

Existing owners keep their parts: `law.js` the bank law, `spine.js` the shore correspondence,
`shore.js` one channel body's curves, neck scan, and pair gap, `river.js` sediment on a body plus
`bindFace` / `splitAt` / `cutAt`, `node.js` the central-line directed reach graph.

## validation

- two figures touch: one shared junction vertex, the loops form one connected mesh, and
  `firstCrossing` finds no proper intersection anywhere.
- graze: two degree-3 junctions and one bridge; the bridge sides match the wedges it separates;
  the degree sum grows by exactly the bridge.
- cross: one degree-4 vertex; the four half-edges leave it in angular order; no crossing remains.
- collapse: no duplicate edge and no 2-gon ever appears; a sliver triangle between two junctions
  dissolves, a real one does not; a 3-vertex triangle survives.
- pop: a tiny closed chain disappears with its edges; a large loop and an open chain stay; a dry loop
  inside water is a neck cutoff and is kept, while the same loop off the water pops.
- face transfer: `sum(Q)` and `sum(sediment)` after re-derivation equal the totals before, to
  `1e-12`; a merge of two bodies into one keeps the sum, a divider that splits one body hands each
  half its share.
- junction routing: a pool with two outlets splits by drop times mouth width, the wider mouth takes
  more, the split sums to the input to `1e-12`, a flat map hands out nothing and holds instead, and a
  pool without an outlet is booked as retained.
- cycle: merge, adapt, relax, re-derive and vote over many steps keeps `sum(Q)` and no fed step loses
  water; the settled mesh reports no crossing.
- shores wiring: sources spawn as mesh vertices on `WORLD.mesh`; `FACES.route` binds face `Q` to
  reaches through `RIVER.setQ`; neck cutoffs detach oxbow loops and island rings on the mesh;
  crossing reaches split at a mesh junction and conserve total `Q`; `RENDER.draw` fills the union of
  `mesh.faces` and strokes outer water-to-land walls in `shores` mode.

## not in this plan

- gas pressure mode P1: compressible gas between shores driven by pressure and gravity — its own
  plan; its junction rule needs no virtual lake because gas distributes itself along the walls.
- dynamic river bed (E1): digging the bed instead of fixed bed with virtual depth.
- the central-line mode keeps its distribution nodes; this plan does not change it.
