# Initial river bed generator plan

## Scope

Seed a fixed-bed river whose water surface has positive head from source to the open bottom sink before any lake or storage model exists. A seeded noise field under a live global tilt still has pits and rises; water cannot flow uphill, so the starting river needs a deterministic connection-map minimum path and a monotone channel bed. The generator is world initialization, not erosion: it runs with terrain regeneration and reach layout, changes the heightmap, keeps the virtual subsurface reserve intact and books no sediment.

## Path

- Start at the source cell (top-centre default). At the current cell, step to the lowest 8-neighbour whose live ground potential (heights + tilt) is strictly below the current level; repeat while a lower neighbour exists.
- At a pit (no strictly lower neighbour), find the nearest cell whose ground is strictly below the current level, searching rows at or below the current row (never upstream) by Euclidean distance with row-major order as the tie-break, and skip a candidate whose connecting line passes through an already visited path cell. If none is found, the target is the bottom-row cell of the current column.
- Connect pit and target with an 8-connected straight line (`steps = max(|dx|, |dy|)`), never revisiting a cell, then resume the downhill walk. Stop at the bottom row (open sink).
- Deterministic for a fixed seed, noise and tilt. The walk reads live tilt, so tilt changes the path only when the world (terrain and reach) is regenerated. With the mean-zero tilt ramp (`±A`, bottom row at `−A`) the bottom-row ground is negative; stored raw heights stay hover at or above 0 after the dig, and no step clamps ground to zero.

## The pit rule is a switch

`BED.digToLower` is the "Dig to nearest lower point" control, and it is one rule for every dug
channel, not just the traced one:

- **on** — the walk jumps from a pit to the nearest strictly lower cell and continues to the sink.
- **off** — the walk stops at its first local minimum (`BED.stalled`), keeps the cells it walked and
  the trench it dug to that point, and the reach's tail pools there. A tail that cannot pass its pit
  settles (`RIVER.wrapSettle`) and re-arms only when the rule, the water it carries, its position or
  the ramp changes.

Paths nobody walked obey the same rule through `BED.stopAtPit(map, cells, digPits)`: the preset sine
meander (`BED.curvePath`) and a drawn stroke (`Draw` → `Dig into sim`) are truncated at their first
pit when the rule is off. `BED.isPit(map, cell)` is the shared predicate: a cell with no strictly
lower 8-neighbour, with the X seam folded and the Y axis read as the tile's downhill side.

The control is a terrain rule, so changing it rebuilds the world the way the noise controls do — the
terrain carries the channel the previous rule carved, and there is no honest way to un-dig it.

## Monotone bed

- `grade = MIN_GRADE = 1e-4`: the required drop of the bed envelope per cell. Live ground already includes the read-time tilt potential, so subtracting the tilt drop as well would force stored raw heights to be non-increasing and pin the bed to zero on any path that climbs the noise field.
- Bed elevation along path cells: `bed[0] = ground(path[0])`, `bed[k] = min(ground(path[k]), bed[k-1] - grade * stepLen)` with `stepLen = 1` or `√2`. The bed envelope of a cell is the lowest `bed[k]` over the path cells covering it: every cell within the channel band `max(1.5, w/2 + 1)` cells of the polyline (so the wet channel and the first strip outward of both virtual banks are dug, which gives the inner-bank deposition footprint fill headroom from the start).
- Carve the visible surface of every covered cell down to its envelope through the map's top-down carve with waterline equal to the envelope and demand `ground - envelope`. Book nothing: this is initial geometry, not shore erosion, so sediment load stays zero and the reserve stays `d` below the dug bed. Because every covered cell sits at or below the monotone envelope and the band is at least as wide as the bilinear stencil needs, the bilinear waterline sampled along the smoothed centreline is strictly decreasing even across diagonal steps.
- Cells already below the envelope are left untouched; the planned level follows them down. The terrain baseline for the mass ledger is the post-dig `MAP.total(map)`, and tilt stays a live read-time potential.

## Interface and acceptance

- `BED.generate(map, sx, sy, halfBand, digPits)` walks, digs and returns the path cells from source to sink on either `64×128` (default) or `128×256` maps; `BED.grade()` exposes the chosen grade; the path feeds `RIVER.create(map, path)` as the sampled source-to-sink polyline. Reach samples are placed at fixed arc spacing with pinned endpoints, smoothed once by a few convex Laplacian passes so the sampled centreline is not a cell staircase, then seeded with waterline `MAP.sampleGround` at the sample, slope from neighbouring waterlines, birth-anchored `slopeRef` (for later symmetric `Q`/roughness width deltas), boot width from the Manning reference width `w_ref` and virtual depth `d`.
- Fixed seed/noise/tilt reproduces identical cells and heights; another seed changes them. Every step is 8-connected, no cell repeats, the last cell is on the bottom row.
- After the dig, ground on every path cell is strictly decreasing by at least `grade * stepLen`, the bilinear ground along the sampled polyline is strictly decreasing, every reach sample slope is positive, the reserve of carved cells is unchanged and the terrain mass drop equals the measured visible dig.
- A flat map (zero noise, zero tilt) digs a straight column to the bottom sink at `MIN_GRADE`; a synthetic pit jumps to the nearest strictly lower cell, falls back to the column's bottom cell when none is lower, and a candidate line crossing the path is skipped.
- With the pit rule off the same synthetic pit stops the walk, a preset meander ends on its first pit, and the app's toggle rebuilds the terrain instead of only redrawing it (`experiments/initial_bed_test.js`, `experiments/dom_smoke.js`).
