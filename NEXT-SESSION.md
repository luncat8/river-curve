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

1. **The seam edge is a continuation, not a level edge.** Measured, and the reason stage 3 must
   stay out of `FLOWLEVELS`: on a Y-wrapped tile `MAP.flowGround` reads the tile one `lapDrop` lower
   per lap, so the world is a helix. Around a ring the levels are single-valued, so the per-edge
   head losses must sum to zero, while the ramp hands the loop one `lapDrop` per lap: no level
   assignment satisfies both, and a solved loop *rate* is undefined. What circulates is stored
   amount. Concretely, re-injecting the tail's solved rate at the head doubles the loop flux every
   step — arithmetic, not solver error. So: register a **seam pair** `(tail node → head node)`,
   never union the two nodes, never let `openBasins` pick a drain inside a component that owns a
   seam, and keep the tail a recovery boundary (`outlet` set, `drains` clear). Water leaves the lap
   there and re-enters at the head through `WATER.endTarget`, which already does it.
   Design: `plan-flow-ends.md`. Fixtures: `experiments/ring_flow_test.js` +
   `experiments/flow_graph_test.js` + the 20000-step run.
   Current graph for the default wrapped scene: `nodes=3 edges=2 cyc=false`, both reaches
   `kind=ring/ring`, `routeQ=0.0000`, node 2 `outlet=1 drains=1` — the ring drains at its contact.

2. **Docks are pseudo-junctions.** A docked mouth keeps two stations (mouth + host landing) and
   moves water with `divertFrac`/`handsOver`/`landingStation`. The real shape is a split host
   vertex: insert the junction station, bond the mouth to it, share one cross-section
   (`fuseJoints` already pools bed and transit amount). That retires `dock.to`, `land` and the
   `dockAt` identity (`plan-junction-fusion.md` defect 2; `plan-mesh-topology.md` items 2-3).

3. **Ends are peers in facts and in growth; the spring is a station.** `RIVER.endFacts` answers
   both ends from the same code, and `RIVER.growFrom(map, river, reach, end)` continues either
   end by prepend or append behind its own per-end route state (`reach.growFirst`/`growLast`).
   The spring is the stamped station (`section.inlet`, cached as `reach.inletAt`), so it can sit
   at either end; the spring end itself never grows — it is the inflow boundary. The target in
   `plan-flow-ends.md` stands: an end that has water and no downhill path continues the curve
   (dig when the pit rule allows it, pool and spill once lakes exist). The tilt facts are covered:
   ground is read live and each end's stored route records the ramp it was walked on, so a dial
   turn re-traces in place with no reversal pass.

4. **The lap-frame meeting scanner** (`wrapScan`/`wrapHit`/`wrapMeet`/`wrapTouch`/
   `wrapSelfGraze`, `river.js:~1075-1400`) exists because growth wanted a meeting the topology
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

1. Seam pair in `FLOWGRAPH`: no union, no invented drain in a component that owns a closure, no level
   unknown. Nothing added to `FLOWLEVELS`.
2. Real split vertices for docks; delete `divertFrac`/`handsOver`/`landingStation`/`land`.
3. Delete the lap-frame meeting scanner; `resolveTopology` reports the ring contact instead.
4. Full suite + the 20000-step run above, then a visual check with the user
   (`archive/1.webp` scene) -> P3 lakes per `plan-lakes-central-line.md`.

## Done on 2026-12-31 (this branch)

- `Dig to nearest lower point` is one rule for every dug channel: preset meander and drawn stroke
  pass through `BED.stopAtPit`; the toggle itself rebuilds nothing and changes no relief
  (`archive/2026-12-31-dig-rule-worklog.md`).
- A stored continuation route records the ramp it was walked on; a dial turn re-traces it.
- **Step 1 of `plan-flow-ends.md`:** `RIVER.endFacts`/`endFlux` — one peer-end query (kind, outward
  flux, wet, drop, seam) from the same code at either end; `endKind`/`seamExit`/`openMouth`/`tailQ`/
  `tailWater`/`freeEndHolds` deleted and every caller migrated. Plain-map exits follow `MAP.seamRow`
  at either end, so a reversed ramp exits at its downhill row. Suite 33/33 (`experiments/end_facts_test.js`).
- **Step 2 of `plan-flow-ends.md`:** the spring is a station (`section.inlet` stamp, `reach.inletAt`
  cache healed by the `sourceIndex` scan; `FLOWGRAPH.fed`/`isSpring`/`isOutlet` end-relative), and
  growth is per-end (`RIVER.growFrom`; `growFirst`/`growLast` route state replaces the `wrap*` reach
  fields). Either end digs, appends or prepends behind the wet front; the spring end never grows.
  `stripWrap` removes lap>0 runs at either end. Suite 33/33; the 20000-step baseline is unchanged
  (stored frozen 6.8403, exported/held 0).
