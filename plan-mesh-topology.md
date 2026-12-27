# The mesh: crossings, seam crossings and the share at a node

Scope: `river.js` (cuts, docks, wrap continuation), `flow_graph.js` (nodes, shares, applied readings), `bed.js` (scene geometry), `water.js` (carrying the share). Acceptance scene: `experiments/mesh_scene.js`.

## The scene

A flat tile (every stored height equal, so the only relief is the live tilt), both axes wrapped, and four curves:

- two curves across the tile (X from `0` to `nx-1`, gentle sine in the row),
- two curves down the tile (Y from an uphill head to the seam, gentle sine in the column),

seeded as four springs with `0.01`, `0.02`, `0.01` and `0.16`. Each curve is cut where another channel crosses it, so the scene is a connected mesh: four nodes in the tile, and the two down curves cross the Y seam and reappear one lap lower. Every segment carries water because every curve has its own source; the `0.16` segment is the one big amount that has to run the mesh.

The scene is a measurement, not an assertion of current behaviour: `node experiments/mesh_scene.js --steps=600` prints the reach table and the graph edges, `--out=mesh.png` writes the four-panel storyboard (tilt `±`, boot and after N steps).

## What the curves have to do

1. **Downhill is the total gradient.** With tilt `+0.2` the water runs toward `+Y`, with `-0.2` toward `-Y`, on the stored tile and across the seam alike. A curve seeded crossways is not "flat": the tilt is its grade.
2. **A crossing is a node with four arms.** Two arms are the trunk of each curve; water arriving at the node divides between the outgoing arms by the levels the solver finds, and the two incoming arms add up to the two outgoing ones exactly.
3. **A cut keeps both halves.** Cutting a curve where another crosses it produces an *upstream* piece that ends at the node and a *downstream* piece that starts at it. The downstream piece is a live branch of the mesh, not a leftover: it must be fed by the node's share and continue to the next node or the seam.
4. **A seam crossing is not a node.** A tail that leaves the tile at the downhill edge re-enters at the other edge one lap lower. Its continuation is the same chain, carries the same share and is never a special case; it must not dock with its own upstream body, which occupies the same stored cells one lap *higher* — a different elevation.
5. **No segment is dry while a source feeds the mesh.** A branch with no source of its own reads the share the graph gives it, uniformly along the piece between two nodes.

## What the scene shows today

`node experiments/mesh_scene.js --steps=600`, 64×128, tilt `+0.2`:

| reach | what it is | stations | q head → tail | graph edge |
|---|---|---|---|---|
| 0 | across-top spring, 0.01 | 49 | 0.010 → 0.007 | `i=[0..48]` carried 0.0100 |
| 1 | across-bottom spring, 0.02 | 71 | 0.027 → 0.000 | five edges, 0.0272 → 0.0314 → **0.1998** |
| 2 | down-left spring after the cut | 12 | 0.010 → 0.010 | `i=[0..11]` carried 0.0100 |
| 3 | down-right spring after the cut | 9 | 0.160 → 0.160 | `i=[0..8]` carried 0.1600 |
| 4 | down-left continuation, one lap down | 49 | 0.000 → 0.006 | `i=[0..48]` carried **0.0000** |
| 5 | down-right continuation, one lap down | 50 | 0.000 → 0.094 | `i=[0..49]` carried **0.0000** |

So the junction solve works — reach 1's share rises from `0.0314` to `0.1998` where the `0.16` arm joins, and the totals reconcile (`gTot` 0.20000, `lost` 0, ledger residual 0). What fails is everything after that:

- **The big arm is not passed on.** Reach 3 ends at the node with `cutLast` and its whole `0.16` goes into reach 1; the vertical's downstream half does not exist as a fed branch. The water turns 90° instead of dividing.
- **The continuation is orphaned.** Reaches 4 and 5 carry `0.0000` in the graph although their heads sit at the node, and their docks point at reach 0 — a channel they never touch. The nearest-polyline dock rule picks a wandering neighbour over the node they were cut from.
- **The tails read zero.** Reach 1's tail is `0.000` at the station where the share is `0.1998`, and reach 4's head is `0.000`: stations outside an edge's `i0..i1` range keep whatever they had, so a piece between two nodes is only partly written.
- **The seam continuation is not lap-aware.** A continuation that reaches a stored cell its own upstream body occupies docks into it, although that body lies one lap higher. On a mesh that repeats through the seam this cuts the loop that should keep going.

A tilt of `-0.2` mirrors the same defects (reach 3 still holds `0.160` at its head and `0.000` at its tail, reach 4 carries nothing) and additionally shows a spring reach (`0`) growing across the seam twice — so the direction work is right and the topology is what is missing.

## The fix, in order

1. **One reading per reach, written everywhere.** A node's share applies to the whole piece between two nodes, so every station of that piece carries it: no station keeps a stale value, and a piece between two nodes is not half-written. Station water that arrives later is the wave's business, not the graph's.
2. **A cut always leaves a downstream branch.** When a reach is cut at a node, the part after the cut becomes a reach whose head is at the node and whose `dock` is the node's host reach; the node's share feeds it. If the host is the reach itself (a self-crossing), the branch docks to its own head and the mesh closes the loop.
3. **Dock by node, not by nearest polyline.** A mouth created by a cut knows which reach it was cut against; a mouth created by geometry keeps the nearest rule. Re-projection may move a mouth along its host, never onto a different reach.
4. **Lap-aware occupancy.** The continuation route test compares the stored cell *and* the lap: a cell occupied one lap higher does not block the walk, and a cell at the same lap does.
5. **A share never disappears.** After `apply`, the sum of the shares of all arms leaving a node equals the sum of the arms entering it, on the station readings (not only on the edge arrays). This is the assertion the mesh test makes at every node.

## Validation

`experiments/mesh_flow_test.js` on top of `mesh_scene.js`:

1. Four springs, `gTot` = `0.20` exactly, `lost` 0, ledger residual at round-off, at both tilts.
2. Node balance at every node of the mesh: incoming shares equal outgoing shares within `1e-9`, read from station `qBase`.
3. The `0.16` arm divides: the two outgoing arms of its node are both above `0.01`, and the sum is `0.16` plus whatever the host trunk already carried.
4. No reach between two nodes is dry: every station on such a piece carries its share (`min qBase > 0`).
5. The two down curves cross the seam: at least one reach has a lap span of one, its stations read one `lapDrop` lower, and the stations after the seam carry the same share as before it.
6. Mirror: the same assertions at tilt `-0.2`, with the seam at the top edge.

## Order of work

Rework in this order, keeping the mesh test as the gate: (1) one reading per reach, (2) the downstream branch of a cut, (3) dock by node, (4) lap-aware occupancy, (5) the node-balance assertion.
