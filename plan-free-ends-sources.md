# Free ends grow alike, and sources on the map (central-line)

## Model

The map is an endless strip. Along Y the stored tile repeats one lap down, `lapDrop` lower each lap, under one monotone global tilt; along a wrapping X the tile repeats at the same level. Live stations carry unwrapped coordinates and read ground through that ramp, so the seam is an ordinary place: nothing about a station's physics changes there. The visible canvas folds unwrapped Y home; the river does not stop at the fold.

A reach end is in one of four states, all decided by topology, never by where on the tile it sits:

- **Spring**: the first end of a reach that was never cut (`FLOWGRAPH.isSpring`). It adds its discharge, and only that.
- **Cut**: an end made by a topology cut. It hands water to the piece across the joint.
- **Docked**: an end lying on another reach (itself included, one lap down, after a split). It hands water to the host at the landing station, and what it lets out returns there.
- **Free**: any other open tail. This is the wet front of a river that is still running downhill.

Docked, cut and spring ends are bookkeeping. A free tail is water looking for a downhill path, and every free tail is treated the same way, in-frame, at the bottom band, or one lap down.

## Free-tail growth (`river.js`)

1. **Water orders the dig.** A free tail grows only while water is present at it: the tail station's discharge, the reach's routed share, or a live spring discharge feeding it. The wet front (`wrapFront`) and the lead (`WRAP_LEAD`) pace the dig as today: stations are appended dry a chunk ahead of the arriving wave, born at the mouth's reference width.
2. **The route is one downhill walk.** From the mouth's own cell the walk follows the live ground (heightmap plus tilt, lap-shifted on the endless ramp) to the lowest neighbour, never revisiting a cell. Across the seam the walk continues in the next lap at the same unwrapped heading; per-lap traces are the same walk shifted by one lap, not a separate mechanism. The walk stops at the first channel it reaches — another reach's, or the own body's copy one lap down.
3. **Pits.** When the walk has no lower neighbour it is at a local minimum. With "Dig to nearest lower point" on, the walk jumps to the nearest cell below the pit level (live ground: heightmap plus tilt; on a wrapping map the search continues into the next lap) and the monotone bed dig cuts through, so the water falls gradually along the dug bed. With the checkbox off the tail pools at the pit and holds its water (see Lakes) until digging is turned on or the tail moves or gains water.
4. **Meeting a channel is a dock, decided at the meeting point.** Growth appends segments; every appended segment is tested for a true crossing against every reach in its own lap frame. The first crossing ends the tail exactly on the host line (truncate at the crossing, fold the removed load into the crossing station, anchor a bonded joint visit, dock). A tail that ends within touch of a host without crossing meets at the nearest approach of its end segment — for the own body that is the same meeting, resolved by splitting the reach at the contact into upstream and loop pieces, the loop docking its head onto the upstream piece. No meeting is ever recorded as a hand-off to a fixed landing, and no tail is re-projected onto a body after it settles; a junction is a topology fact (dock, joint visit, loopBack station), so flow, sediment and migration follow it like any other junction.
5. **Very short leftovers do not grow into a nearby stream.** A reach whose whole arc is at most `COLLAPSE_MERGE` and whose route reaches a channel within that same short span does not start a route: the existing leftover measures (fold on contact, absorb, collapse) own it, and growing a nub to the host and docking it only feeds the cut–regrow cycle. Its water is held at the tail (rule below) rather than exported, so refusing growth strands nothing. A longer reach, or any reach whose water grows, still grows and docks as in (4); the finish-time fold for a grown arc at most `COLLAPSE_MERGE` ending on a host remains.

## Settling and re-arming

A free tail stops growing when its route ends: it docked, it stalled in a pit with digging off, it folded, or it ran out of laps without meeting anything. Settling is a pause, not a verdict. The tail is remembered by its settle point (position and discharge). It re-arms — stores a fresh route from its current cell — when any of these is true:

- the tail has moved more than `WRAP_BAND` cells from the settle point (migration carried it somewhere new),
- the discharge arriving at the tail has grown past the settle discharge (a source was raised, a source was added upstream, a junction share changed),
- the world changed under it: Y-wrap or the dig checkbox was toggled, or a source was added or removed on its reach.

Until then the settled tail is an ordinary free end: it carries its water, migrates, erodes and deposits like any station. In particular a tail that ran out of laps without meeting does not become a drain: with no meeting found it holds its water at the tip (below) and waits for (1)–(3) to give it somewhere to go, instead of exporting it out of an endless world.

## Water at a free end (`water.js`)

One rule for sediment at every free tail, decided by the world boundary and the tail's state, not by the wrap machinery:

- A docked, cut or junction-closed tail returns its export to its host/junction (`returnExports`) and never reports a loss.
- A free tail that is still growing, stalled in a pit, or settled short of a world edge holds its arriving load at the tip station; the load leaves with the next chunk as the channel extends.
- On a wrapping axis there is no world edge: a free tail never exports sediment off the map, across the seam exactly as in-frame. This is what "water does not disappear at the wrap" means in the ledger: `ledger.exported` stays 0 on wrapped maps whatever the route does.
- On a non-wrapping axis a free tail that has reached the sink row is the one genuine map exit, and it exports there.

Discharge itself is amount, not a gate. A spring adds its discharge at its head station whenever that discharge is positive — a pooled, flat or pit reach accepts it and holds it as still water where no downhill gradient exists (the wave celerity's anchored-slope floor still creeps a recession through). Setting a spring to zero releases only its head station; every other station keeps its in-transit discharge until the recession wave arrives at the flow speed, so a switched-off reach dries gradually from the head down, on flat ground exactly as on a slope. No reach-level head test zeroes a whole reach's water in one step, and no head test refuses a live spring.

## Digging on the endless ramp (`bed.js`, `water.js`, `map.js`)

Terrain is stored once, in the tile frame. Every terrain write — the monotone bed dig, erosion carves, deposition fills — is computed in that frame: tilt is included exactly once (through the live ground), and a lap shift is a reading, never a target. A footprint that straddles the Y seam carves each cell against the waterline of that cell's lap: the stored-frame waterline of the station plus one `lapDrop` per lap the cell lies below the station. Without the per-cell lap, a station above the seam digs the folded row below it one lap too deep. The bed envelope of a dig descends by `MIN_GRADE` per step from the previous path cell, so a channel dug one lap down is the lap-0 channel's bed read one lap lower — never a fresh dig toward zero.

## Growth meets the flow graph

A grown continuation is ordinary geometry. When it docks or splits, the junction enters the same graph as any other (`FLOWGRAPH`): one solve balances every junction, and the arriving water splits between all connected streams by level and conductance — a continuation that rejoins its own body one lap down splits there exactly like a plane crossing. A closed lap is internal circulation: what arrives at the lap outlet returns to the springs, shared by live discharge, only while external inflow is live; at zero total inflow the lap drains at its outlet and the in-transit water recedes. Springs are additive: the graph total is the sum of live spring discharges (plus that gated return), on wrapped and unwrapped maps alike, and no wrap path creates or destroys discharge.

Turning Y-wrap off still cuts lap-down stations at the seam (their load returns upstream), because without the ramp those stations have no ground to read; in-frame growth is untouched.

## Sources on the map (`main.js`, `render.js`, `river.js`)

The Pointer tool gains a **Source** tool.

- **Left-click** with the Source tool adds a water source at the clicked cell: a channel is traced downhill from that cell (respecting "Dig to nearest lower point"), dug, and a new reach is seeded dry along it with the current Source Q slider value at its head. The arriving wave fills it gradually, and its free tail then grows downhill like any other — across the X seam, across the Y seam, into a pit (where it pools), or into a neighbouring stream (where it docks and splits its water by the graph).
- **Left-clicking an existing source marker removes that source**: its discharge goes to zero through the same path as the slider, the marker disappears, and the channel it fed drains gradually as the recession wave passes — the water already there flows away, it does not vanish. The source itself is the spring head station; removing it does not delete geometry.
- **The Source Q slider controls the last added source.** Adding a source sets the slider to that source's discharge; moving the slider writes that source only (through `RIVER.setReachQ`). After the last added source is removed, the slider falls back to the most recent remaining source, and with none remaining to the scene's first spring. The slider never rewrites every spring at once.

A source record is `{ station, q }`: the head station object of its reach. Topology splits preserve station objects, so the record resolves to the spring piece holding that station whenever it is needed; if the station was folded away, the record is dropped. The boot scene's spring is registered as the first source, so the slider's historical behaviour (it drives the boot river) is the fallback case of this rule, not a special case.

Sources are drawn as markers at their head stations (folded home on wrapped axes), in every central-line view, and only there. Source Q set to zero keeps the marker (it is still a source point, now dry) until it is clicked away.

## Conservation

Every path that moves or creates water books it once: springs add discharge, docks and junction tails return exports to their host station, growing tails hold load at the tip until the channel below exists, lap circulation returns only gated on live inflow, and the one genuine exit (a free tail at the sink row of a non-wrapping map) is the only place sediment leaves the ledger as exported. With sources on a wrapped map the exported term stays 0 and the mass residual stays at round-off, whatever the routes do.

## Investigation cases

Each case is a scene plus the behaviour the rules above predict; the fixtures assert them.

1. **Pit source.** A spring whose channel ends in a local minimum, digging off: the head station keeps the discharge, the tail pools and holds its load, nothing exports, and the ledger closes. Digging on: the same tail digs out to the nearest lower point and continues downhill.
2. **Seam dig.** Flat tile with tilt and Y-wrap: grown lap-down stations erode and deposit for thousands of steps; stored heights in the seam band stay at their lap-0 bed (no lap-deep trench at the fold), the pooled waterline never rises across the seam, and the folded drawing rejoins the body.
3. **Settled tail re-arms by amount.** A free tail settled mid-map (pit, digging off) gains discharge (spring raised): it stores a fresh route and grows. The same tail with neither movement nor more water stays settled and exports nothing.
4. **Short leftover near a stream.** A cut piece at most `COLLAPSE_MERGE` long beside a live channel does not grow a stub to it; over a long run the reach count stays bounded and its load is held, not exported.
5. **Two sources, one stream.** Two sources on separate channels whose tails grow into one host: the graph total is the sum of both discharges, the host below the junction carries the sum, and each branch carries its solved share. Turning one source to zero: its branch dries from its head at wave speed while the other branch and the host keep flowing.
6. **Source at the X edge.** A source traced across the X seam on a wrapping map: the channel crosses seamlessly, its tail grows in unwrapped coordinates, and discharge is conserved (no export, ledger closed).
7. **Source zero.** Any source set to zero (slider or removal click): the head releases at once, downstream stations keep their water until the recession arrives, and the reach ends dry — on a slope and on flat ground alike.
8. **Lap limit.** A route that meets nothing for two laps settles holding its water (zero exported on a wrapped map) and re-arms only by the settle rules; a route that grazes its own body without crossing splits at the touch instead of settling.

## Ownership

- `river.js` — free-tail growth, route tracing on the ramp, settle/re-arm points, dock/split on meeting, source reach seeding. Edit for growth gates, route rules, leftover guard.
- `water.js` — the free-end hold rule, spring input against the amount rule, per-cell lap waterlines in erosion. Edit for export/hold decisions.
- `bed.js` — the downhill walk and nearest-lower-point jump on live ground (tilt included), the monotone bed dig in the stored frame. Edit for trace rules.
- `flow_graph.js` — unchanged contracts: springs are additive, junction splits balance, the lap return stays gated on live inflow. Edit only for junction bookkeeping.
- `main.js` — the Source pointer tool, source records, the Source Q slider's last-added routing. Edit for pointer rules.
- `render.js` — source markers. Edit for how they look.
- `plan-lakes-central-line.md` — the next step: pits fill into lakes instead of pooling at a tip.
