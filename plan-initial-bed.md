# Initial river bed generator plan

## Scope

Seed a fixed-bed river whose water surface has positive head from source to the open bottom sink before any lake or storage model exists. A seeded noise field under a live global tilt still has pits and rises; water cannot flow uphill, so the starting river needs a deterministic connection-map minimum path and a monotone channel bed. The generator is world initialization, not erosion: it runs with terrain regeneration and reach layout, changes the heightmap, keeps the virtual subsurface reserve intact and books no sediment.

## Path

- Start at the source cell (top-centre default). At the current cell, step to the lowest 8-neighbour whose live ground potential (heights + tilt) is strictly below the current level; repeat while a lower neighbour exists.
- At a pit (no strictly lower neighbour), find the nearest cell whose ground is strictly below the current level, searching rows at or below the current row (never upstream) by Euclidean distance with row-major order as the tie-break, and skip a candidate whose connecting line passes through an already visited path cell. If none is found, the target is the bottom-row cell of the current column.
- Connect pit and target with an 8-connected straight line (`steps = max(|dx|, |dy|)`), never revisiting a cell, then resume the downhill walk. Stop at the bottom row (open sink).
- Deterministic for a fixed seed, noise and tilt. The walk reads live tilt, so tilt changes the path only when the world (terrain and reach) is regenerated.

## Monotone bed

- `grade = max(tilt / (ny - 1), MIN_GRADE)`, `MIN_GRADE = 1e-4`: the potential drop of the global tilt per cell, floored so a flat map still has head.
- Bed elevation along path cells: `bed[0] = ground(path[0])`, `bed[k] = min(ground(path[k]), bed[k-1] - grade * stepLen)` with `stepLen = 1` or `√2`.
- Carve the visible surface of every cell in the 3×3 box around each path cell down to `bed[k]` through the map's top-down carve at waterline `bed[k]` with demand `ground - bed[k]`. Booking nothing: this is initial geometry, not shore erosion, so sediment load stays zero and the reserve stays `d` below the dug bed. A path cell and its neighbours then sit at or below the monotone envelope; the cell set is dilated so a bilinear waterline sampled along the polyline between cell centres is also strictly decreasing (1-cell-wide digs let the bilinear surface rise across diagonal steps).
- Cells already below the envelope are left untouched; the planned level follows them down. The terrain baseline for the mass ledger is the post-dig `MAP.total(map)`, and tilt stays a live read-time potential.

## Interface and acceptance

- `BED.generate(map, sx, sy)` walks, digs and returns the path cells from source to sink; `BED.grade(map)` exposes the chosen grade; the path feeds `RIVER.create(map, path)` as the sampled source-to-sink polyline.
- Fixed seed/noise/tilt reproduces identical cells and heights; another seed changes them. Every step is 8-connected, no cell repeats, the last cell is on the bottom row.
- After the dig, ground on every path cell is strictly decreasing by at least `grade * stepLen`, the bilinear ground along the sampled polyline is strictly decreasing, every reach sample slope is positive, the reserve of carved cells is unchanged and the terrain mass drop equals the measured visible dig.
- A flat map (zero noise, zero tilt) digs a straight column to the bottom sink at `MIN_GRADE`; a synthetic pit jumps to the nearest strictly lower cell, falls back to the column's bottom cell when none is lower, and a candidate line crossing the path is skipped.
