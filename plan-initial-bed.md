# Initial river bed generator plan

## Scope

Seed a fixed-bed river whose water surface has positive head from source to the open bottom sink before any lake or storage model exists. A seeded noise field under a live global tilt still has pits and rises; water cannot flow uphill, so the starting river needs a deterministic connection-map minimum path and a monotone channel bed. The generator is world initialization, not erosion: it runs with terrain regeneration and reach layout, keeps the virtual subsurface reserve intact and books no sediment. It changes the heightmap only when artificial digging is on; with the switch off the path is still traced on the existing surface and no cell is written.

## Path

- Start at the source cell (top-centre default). At the current cell, step to the lowest 8-neighbour whose live ground potential (heights + tilt) is strictly below the current level; repeat while a lower neighbour exists.
- At a pit (no strictly lower neighbour), find the nearest cell of the **draining set** in the ramp's downhill half-plane (rows at or below the pit on a plain map, rows toward the seam on a Y-wrapped map), by Euclidean distance with row-major order as the tie-break, and skip a candidate whose connecting line passes through an already visited path cell. A draining cell has a strictly descending path to the open boundary or to the Y seam; the draining set is built once per trace by a reverse sweep from those outlet cells (`BED.draining`). If no draining cell is reachable, the walk stalls — there is no gradient to connect to.
- Connect pit and target with an 8-connected straight line (`steps = max(|dx|, |dy|)`), never revisiting a cell, then resume the downhill walk. Stop at the bottom row (open sink). The connection is not required to be lower than the pit: the bed envelope below makes the dug bed fall from the pit to the gradient, which is what carries the water.
- Deterministic for a fixed seed, noise and tilt. The walk reads live tilt, so tilt changes the path only when the world (terrain and reach) is regenerated. With the mean-zero tilt ramp (`±A`, bottom row at `−A`) the bottom-row ground is negative; stored raw heights stay hover at or above 0 after the dig, and no step clamps ground to zero.

## Artificial digging is one switch

`BED.digToLower` is the `Dig to nearest lower point` control. It is the single gate for every
artificial dig: the initial bed, a preset or drawn channel, and a continuation grown from an end.

- **on** — a walk that reaches a local minimum connects the pit to the nearest cell of the draining
  set (a cell with a strictly descending path to the open boundary or to the Y seam). The connecting
  bed falls at `MIN_GRADE` per cell, so the dug channel has one monotone gradient from the pit to the
  gradient it joins; the walk then resumes downhill on that gradient.
- **off** — nothing artificial is dug. `BED.dig` writes no cell, books no material and leaves
  `BED.dug` at zero; `BED.generate` still returns the walked path, on the existing surface. A walk
  stops at its first local minimum (`BED.stalled`) and the reach's end holds its water there. The
  heightmap changes only through the water model's erosion and deposition rules.

The draining set has one entry point, `BED.draining(map)`: the outlet row is the downhill edge of a
plain map and the seam row of a Y-wrapped map (both `MAP.seamRow`); a cell joins when an 8-neighbour
already drains and lies strictly lower. X-wrap folds the neighbour column, Y never wraps inside the
sweep because crossing the seam is the next lap, not a neighbour. The sweep is `O(nx * ny)` and runs
once per trace, never per step.

The switch is live. Changing it changes what the next dig may do; it never regenerates the terrain,
the reach list or a stored continuation route. Already-carved relief stays, because there is no honest
un-dig. Paths nobody walked obey the same switch through `BED.stopAtPit(map, cells, digPits)`: the
preset sine meander and a drawn stroke are truncated at their first pit when the rule is off.
`BED.isPit(map, cell)` is the shared predicate: a cell with no strictly lower 8-neighbour, with the
X seam folded and the Y axis read as the tile's downhill side. The `Dig into sim` action is a dig and
therefore requires the switch; with it off the action changes nothing and reports that the rule is
off.

## Monotone bed

- `grade = MIN_GRADE = 1e-4`: the required drop of the bed envelope per cell. Live ground already includes the read-time tilt potential, so subtracting the tilt drop as well would force stored raw heights to be non-increasing and pin the bed to zero on any path that climbs the noise field.
- Bed elevation along path cells: `bed[0] = ground(path[0])`, `bed[k] = min(ground(path[k]), bed[k-1] - grade * stepLen)` with `stepLen = 1` or `√2`. The bed envelope of a cell is the lowest `bed[k]` over the path cells covering it: every cell within the channel band `max(1.5, w/2 + 1)` cells of the polyline (so the wet channel and the first strip outward of both virtual banks are dug, which gives the inner-bank deposition footprint fill headroom from the start).
- Carve the visible surface of every covered cell down to its envelope through the map's top-down carve with waterline equal to the envelope and demand `ground - envelope`. Book nothing: this is initial geometry, not shore erosion, so sediment load stays zero and the reserve stays `d` below the dug bed. Because every covered cell sits at or below the monotone envelope and the band is at least as wide as the bilinear stencil needs, the bilinear waterline sampled along the smoothed centreline is strictly decreasing even across diagonal steps.
- Cells already below the envelope are left untouched; the planned level follows them down. The terrain baseline for the mass ledger is the post-dig `MAP.total(map)`, and tilt stays a live read-time potential.

## Interface and acceptance

- `BED.generate(map, sx, sy, halfBand, digPits)` walks, digs and returns the path cells from source to sink on either `64×128` (default) or `128×256` maps; `BED.grade()` exposes the chosen grade; the path feeds `RIVER.create(map, path)` as the sampled source-to-sink polyline. Reach samples are placed at fixed arc spacing with pinned endpoints, smoothed once by a few convex Laplacian passes so the sampled centreline is not a cell staircase, then seeded with waterline `MAP.sampleGround` at the sample, slope from neighbouring waterlines, birth-anchored `slopeRef` (for later symmetric `Q`/roughness width deltas), boot width from the Manning reference width `w_ref` and virtual depth `d`.
- Fixed seed/noise/tilt reproduces identical cells and heights; another seed changes them. Every step is 8-connected, no cell repeats, the last cell is on the bottom row.
- After the dig, ground on every path cell is strictly decreasing by at least `grade * stepLen`, the bilinear ground along the sampled polyline is strictly decreasing, every reach sample slope is positive, the reserve of carved cells is unchanged and the terrain mass drop equals the measured visible dig.
- A flat map (zero noise, zero tilt) digs a straight column to the bottom sink at `MIN_GRADE`; a synthetic pit connects to the nearest draining cell, a candidate line crossing the path is skipped, and a pit with no draining cell in the downhill half-plane stalls.
- The dug bed is monotone by at least `grade * stepLen` from a pit through the connection to the joined gradient; a connection target higher than the pit still produces a falling dug bed.
- With the switch off the same synthetic pit stops the walk, a preset meander ends on its first pit, no height cell changes and `BED.dug = 0`; toggling the switch does not change the path, the reach list, the sample count or a single height (`experiments/initial_bed_test.js`, `experiments/dom_smoke.js`).
