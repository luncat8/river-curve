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
by angle at each vertex, `next` pointers, cycle tracing — never stored as links between curves.
When a merge or collapse changes the mesh, faces are re-derived and stored quantities transfer to
the new faces by shared-wall length voting: a new face claims the old bodies behind its walls in
proportion to wall length, and each old body's `Q` and sediment are divided among its claimants in
proportion to their area. A merge therefore conserves water and sediment exactly.

## figure merging

Contacts come in three shapes and each resolves into connected curves, with no node anywhere
(adopted from `prototype/curve/soap-bubble-simulation/a`):

1. **touch** — a vertex within `touchDist` of a foreign edge: snap to the near endpoint when one
   lies within `snapDist`, otherwise split the foreign edge at the projection and share the
   vertex. The two figures now meet at one junction point.
2. **cross** — two foreign segments properly intersect: split both at the intersection into one
   shared degree-4 vertex. The intersecting lines connect into proper curves; no crossing
   remains.
3. **graze** — a degree-4 vertex with two opposite wedges acute (`< 64°`) and the alternating
   pair obtuse (`> 112°`) is a contact collapsed to a point: split it into two degree-3
   junctions joined by a short bridge wall (`|x|` resolves to `|v| |^|`). The bridge inherits the
   side labels of the wedges it separates.

Guards: a vertex never merges with its own curve within a 5-hop neighborhood; a snap is refused
when the two vertices already share a neighbor, so no duplicate edge and no 2-gon can appear; a
crossing within `2.2` px of an endpoint reuses that endpoint instead of creating a near-duplicate
vertex; each pass resolves at most a few contacts, so a heavy contact zone settles over several
steps.

## collapse and pop

Segments shorter than `segmentMin` collapse with topological guards: a dangling tip deletes; two
chain vertices merge at their midpoint (a 3-vertex triangle never collapses to a 2-gon); a chain
vertex next to a junction rewires into the junction when no duplicate edge results; two junctions
closer than a quarter segment merge only when every shared triangle is sliver-small, dissolving
the duplicate sliver wall. Segments longer than `segmentMax` subdivide at the midpoint.

A closed chain of at most `loopMaxVerts` points with area below `loopMaxArea` pops entirely: a
figure with no water disappears and its walls go with it. Zero separation is contact, not a
positive width floor; a channel may close to zero width.

## junction angles

Junction vertices relax their incident angles toward `2π / degree` (120° at a Y), the equilibrium
of equal tension. Shoreline shape stays with the bank law: erosion and deposition smooth angles
gradually, and the tight-angle damping selector (`Sin law | Elastic banks | Damp+cut`) applies as
in the draft.

## virtual lake

The water near a junction has no width — no cross-section corresponds to it. Those cells count as
a virtual lake with inputs and outputs: the channel bodies whose mouths touch the blob. It is
derived from the geometry at routing time, not a node, and it draws no picture of its own.

Output discharge follows the junction rule of `node.js`:

```
Q_out_e = Q_in * (S_e * L_e * w_e) / sum(S * L * w)
```

the height difference an outlet spans times its width. A zero-drop outlet takes nothing. Sediment
follows `Q`.

## channel bodies

A channel body is a face whose two shores correspond point by point — the medial spine of
`spine.js` over the pair. Width, curvature, speed, erosion and deposition are per cross-section
exactly as in the current shore engine; `LAW.section` is shared unchanged. `Q` changes rescale wet
width by the Manning reference-width ratio. A tributary mouth opens into the junction blob; the
spine covers only the corresponding part of the shores.

## files

```
topo.js    owns the curve mesh: touch merge, crossing connect, acute-junction resolve,
           length adapt, loop pop. edit for merge thresholds, collapse guards, bridge length.
```

Existing owners keep their parts: `law.js` the bank law, `spine.js` the shore correspondence,
`shore.js` one channel body's curves and step, `river.js` sediment on a body, `node.js` the
junction rule — used by virtual lakes and by central-line mode nodes alike.

## validation

- two figures touch: one shared junction vertex, the loops form one connected mesh, and
  `firstCrossing` finds no proper intersection anywhere.
- graze: two degree-3 junctions and one bridge; the bridge sides match the wedges it separates;
  the degree sum grows by exactly the bridge.
- cross: one degree-4 vertex; the four half-edges leave it in angular order; no crossing remains.
- collapse: no duplicate edge and no 2-gon ever appears; a sliver triangle between two junctions
  dissolves, a real one does not; a 3-vertex triangle survives.
- pop: a tiny closed chain disappears with its edges; a large loop and an open chain stay.
- face transfer: `sum(Q)` and `sum(sediment)` after re-derivation equal the totals before, to
  `1e-12`.

## not in this plan

- gas pressure mode P1: compressible gas between shores driven by pressure and gravity — its own
  plan; its junction rule needs no virtual lake because gas distributes itself along the walls.
- dynamic river bed (E1): digging the bed instead of fixed bed with virtual depth.
- the central-line mode keeps its distribution nodes; this plan does not change it.
