# mesh-topology worklog

- changed: `flow_graph.js` (fix) — keep true unwrapped elevation frame (drop `+lap*lapDrop` folding and Y-wrap deltas in `landing`/`settleAt`), clear stale totals when `!docks`, guard `s.w === undefined` against `NaN` bed drag.
- changed: `river.js` (fix) — remove Y-lap folding in `buildTopoGrid`/`findTopoWeld`/`wrapScan`/`dockNear`/`distToPolyDock`/`bondSnap`/`polylineNear`/`snapWindow`/`releaseStaleJoints`/`applyCrossReachCut`, make `wrapRoute` occupancy lap-aware, skip already-docked mouth segments in `wrapScan`, enforce `WRAP_LAPS` on re-arm in `startGrow`.
- changed: `bed.js` (feature) — add `BED.meshPaths(map)` (flat tile, 2 across X + 2 down Y forming 4 crossings reaching the downhill Y seam for either tilt sign).
- changed: `main.js` (feature) — wire `Mesh` scene preset (`wrapX`/`wrapY`, `view: 'q'`, `banks: true`, springs `[0.01, 0.02, 0.01, 0.16]`, boot topology+route) and 2×3 `Scene` button grid with `Mesh`.
- changed: `experiments/mesh_scene.js` (fix) — reuse `BED.meshPaths(map)` (previous `nx*0.26`/`nx*0.78` missed the top crossing) and resolve+route in `wet()`.
- changed: `experiments/wrap_test.js` (cleanup) — remove obsolete cross-lap self-dock/moved-host tests; update single-curve empty-lap, wave-drain and stale-ref assertions.
- added: `experiments/mesh_flow_test.js` — verifies 8 reaches, `gTot=0.20`, `lost=0`, zero residual, exact node balance, all segments wet, seam crossings without cross-lap docks at tilt `±0.2`, and live tilt flip.
- validation: `node --check`, `experiments/dom_smoke.js` (pass), `experiments/*test*.js` (27/27 pass), GUI `Mesh` button + tilt flip smoke (pass), storyboard `/tmp/mesh.png` inspected at tilt `±0.2` (0 and 600 steps).
- decision: X remains periodic (tilt only varies with Y); Y is a helical ramp where distinct laps never intersect, cut, or dock.
- pitfalls: `s.w === undefined` on newly grown stations turned `s.bed` into `NaN` in `FLOWGRAPH.addReach` and poisoned the entire Newton solve; `wrapScan` truncated a host river at a tributary's already-docked mouth.
- next: P2 (`plan-water-conservation.md`) — per-station `s.vol` and `WATER.amount` ledger so pulses keep their size along the mesh.
