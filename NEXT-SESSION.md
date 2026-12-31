# Next session: make the seam one topology (stages 3-4 of `plan-seam-topology.md`)

Branch: `arena/586179c9-river-curve`. Suite 33/33 green (all `experiments/*_test.js` plus
`experiments/dom_smoke.js`).

Done, in order:

- **Gravity dial.** `MAP.gravity` is the single direction+strength vector (`syncGravity`,
  `setGravityVec`, `dial` in `ui.js`): angle steers the plane ramp, radius is strength, centre is
  flat. `map.tilt` is the vertical (Y-lap) component, `map.gravX` the lateral one, so a direction
  change re-tilts the stored tile without rebuilding terrain. `render.js` `drawCompass` shows it,
  `applyPastedText` restores it from `header.tilt`.
- **Source tool** (click on the channel to add/remove a spring, slider edits the last added) now has
  covered `dom_smoke` cases on a wrapped ramp: add, step, ledger, remove.
- **Stage 1** (earlier branch): one end model `RIVER.endKind` = `ring|link|exit|missing|pool`,
  structural ring detection, `WRAP_SPAN: 1`, dormant `LANDING_MAX` gone.
- **Stage 2** (this branch): a ring is one closed section. Both pieces of a self-dock name the same
  contact station (`reach.ringAt`); `loopBack`/`loopForward`/`loopBackAt`/`loopForwardAt`/
  `dockVisit`/`loopHandStale` are gone. `FLOWGRAPH.fed`/`inlet` separate "has a source" from
  "welds shut", and a reach shorter than three stations is folded into the reach it docks to.

## What is still artificial, in the order to fix it

1. **The seam edge has no steady potential.** A lifted cycle cannot be one more pinned edge:
   `FLOWLEVELS` solves absolute levels, and a cycle with a one-lap drop has no fixed point. Give the
   ring edge a *forced* conductance: water that arrives passes, drop at least one `lapDrop`, no
   level unknown. Until then `FLOWGRAPH.addReach` returns before the outlet for `isPeriodicLoop`
   reaches, so a ring's share is inherited (`routeQ`) rather than solved, and the amount transport
   does the carrying. `experiments/ring_flow_test.js` + the 20000-step run are the fixtures.

2. **Docks are pseudo-junctions.** A docked mouth keeps two stations (mouth + host landing) and
   moves water with `divertFrac`/`handsOver`/`landingStation`. The real shape is a split host
   vertex: insert the junction station, bond the mouth to it, share one cross-section
   (`fuseJoints` already pools bed and transit amount). That retires `dock.to`, `land` and the
   `dockAt` identity (`plan-junction-fusion.md` defect 2; `plan-mesh-topology.md` items 2-3).

3. **The lap-frame meeting scanner** (`wrapScan`/`wrapHit`/`wrapMeet`/`wrapTouch`/
   `wrapSelfGraze`, `river.js:~947-1140`) exists because growth wanted a meeting the topology
   pass does not report to it. Measured on the default scene it fires once per run (`selfDock`)
   and never for cross-reach. Once the ring edge exists, the topology pass can be told to report
   the remaining case; then the scanner goes.

## Measured baseline (do not re-derive)

- Default scene 64x128, seed 7, tilt 0.2, X+Y wrap, dt 1/60, Q=0.08 for 240 steps then 0, 20000
  steps: `amount.held = 0`, `amount.exported = 0`, residual 2e-16, `stored` frozen at 6.8403 after
  the source stops, maxQ keeps circulating (0.017-0.096), widest station 9.25 cells.
- Same scene with the spring left on: `stored` grows linearly with the spring (nothing leaves a
  wrapped world), and the widest station grows with it - that is storage, not a seam defect.
- Before the two-station stitch rule the same run grew one station to 722 cells wide on a 64-wide
  map: a cross-reach cut left a two-station remnant, the level solve made it the drain, and the
  whole river poured into it.
- `WRAP_SPAN: 1` is a representation invariant, not tuning: a second lap retraces the same stored
  cells at one more lift. A 2-lap chain lands its head and tail on the same folded cell and
  `isPeriodicLoop` correctly refuses it (`pool`, not `ring`).

## Standing acceptance (user's terms)

Source Q to max for a few seconds, then 0: water propagates downhill by height gradient, wraps
the seam, keeps flowing to infinity with the amount ledger closed; new rivers join existing ones
as real seamless merged topology (one station set per vertex, no width/angle steps). Old wrong
tests may be deleted; AGENTS.md house rules apply (single-tab indent, no hot-path allocations,
<=600 lines/file, L0 every batch, L1 smoke, bisect-friendly commits, worklog in `archive/`);
`git push` "Invalid username or token" is expected - the user applies it manually.

## Order of work

1. Forced seam edge in `FLOWGRAPH` (+ `FLOWLEVELS`): a ring's cycle carries its solved share.
2. Real split vertices for docks; delete `divertFrac`/`handsOver`/`landingStation`/`land`.
3. Delete the lap-frame meeting scanner; `resolveTopology` reports the ring contact instead.
4. Full suite + the 20000-step run above, then a visual check with the user
   (`archive/1.webp` scene) -> P3 lakes per `plan-lakes-central-line.md`.
