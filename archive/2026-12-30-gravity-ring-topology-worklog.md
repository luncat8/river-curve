# 2026-12-30 gravity dial + ring topology worklog (plan-seam-topology stages 1-2)

- Changed: `map.js` gravity vector + plane ramp (`gravity`, `syncGravity`, `setGravityVec`,
  `planeRange`, `map.gravX`), `ui.js` circular `dial`/`setDial`, `index.html` dial CSS,
  `main.js` `applyGravity` + dial wiring, `render.js` `drawCompass` and total-height view;
  `river.js`/`water.js` ring hand-off by one shared contact station (`reach.ringAt`) replacing
  `loopBack`/`loopForward`/`loopBackAt`/`loopForwardAt`/`dockVisit`; `flow_graph.js`
  `fed`/`inlet` split from `isSpring`; `river.js` absorbDegenerate folds two-station stitches.
- Validation: L2 suite 33/33 (`experiments/*_test.js` + `dom_smoke.js`). Default scene 64x128,
  seed 7, tilt 0.2, X+Y wrap: `ring_flow` held=0 stored=46.520 spring=40.000; 20000 steps with
  Q=0.08 for 240 steps then 0 -> held=0, exported=0, amount residual 2e-16, stored frozen at
  6.8403, maxQ still circulating 0.017-0.096, widest station 9.25 (was 722 before the stitch rule).
- Decisions: a dial replaces the tilt slider (angle = plane ramp direction, radius = strength;
  0 up / 90 right / 180 down / 270 left, dead zone 10 px, max 60 px); vertical component drives
  `map.tilt` (the Y lap), lateral component `map.gravX` (stored-tile tilt) so a direction change
  needs no terrain rebuild. A ring is one closed section: both pieces of a self-dock name the same
  contact station, so water and sediment cross by identity instead of by pointer pairs that can go
  stale. `closed` (topology) is no longer the same question as "has a source", so a ring can carry
  a spring; topology still never welds shut a head fed from outside its own course (`inlet`).
- Fix in place: the "dig to nearest lower point" checkbox looked dead because a continuation
  already traced kept walking the old walk; a route now records its rule (`reach.wrapDig`) and
  `growWrap` re-traces from the mouth when the checkbox moves (`experiments/wrap_test.js` fixture).
- Pitfalls: compass and dial must paint with fills only - `render_test` counts strokes per segment;
  a two-station remnant reads as a reach with a free tail and the level solve makes it the drain
  (unbounded widening); `RIVER.setReachQ` on a captured reach object is silently lost after a cut.
- Next step: stage 3 of `plan-seam-topology.md` - forced seam conductance for the lifted cycle, then
  real split vertices for docks (`divertFrac`/`landingStation`/`land` retirement).
