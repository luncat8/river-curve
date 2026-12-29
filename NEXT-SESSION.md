# Next session: finish junction fusion — the stale-handover family

Branch: `arena/f084c6b7-river-curve`. The junction-fusion rewrite
(`plan-junction-fusion.md`) is committed on it. Suite 27/29: everything green
except the two fixtures below, which share one defect family — **an end of a
reach holds its water because its handover target went stale after topology
churn**. Fix that family, write `experiments/seam_fusion_test.js` (contract in
the plan), and junction fusion is done.

## The two RED fixtures

1. `experiments/water_amount_test.js:85` — `no ballooning discharge: 3.79`
   (default 64×128 scene, wrap both, pulse Q 0.08 × 300 steps then 0, then
   3000 more). One station piles the whole pulse: r1 i67 (x20.9, y165.9 —
   lap 2) holds `vol=11.18`, `w=354` while neighbours hold 0.04.
   Diagnosis: r1 is a cut piece (`cutFirst`, dock `toFirst=0`); `cutPiece`
   copied `loopBackAt` by reference from the retired `from` reach, so the
   station it names belongs to NO live reach. `WATER.endTarget` then finds no
   `backAt` in any reach, `isPeriodicLoop` is false, `freeEndHolds` returns
   true on a wrapY map → toL = null → the tail's outflow is HELD every step
   (`A.held += vol·frac`) → the pile. Fix direction: validate
   `loopBackAt`/`loopForwardAt` by identity each topology pass (station still a
   member of a live reach, still within tile `JOINT_R` of the mouth); on
   failure re-resolve the wrap re-entry geometrically (landing on the
   lap-below channel) or drop it and let wrap growth continue the channel.
   Same check for `dockVisit`. Probe recipe: rebuild `/tmp/balloon2.js`
   (replicate the pulse scene, after 3300 steps dump every sample's
   vol/ds/back/land/dockAt, watch one `WATER.stepRiver` phase-by-phase).

2. `experiments/wrap_test.js:874` (case 5) — `both springs enter the graph:
   0.02 != 0.05`. Two springs (stem 0.02 + trib 0.03) grow into one host on a
   flat wrapY map. The trib keeps `isSpring`, `discharge=0.03`, a live dock
   (`toLast=0`), but its `routeQ` decays to 0.000 during the cut cascade at
   t≈1200–1500 and the junction node stops routing its share. NOTE: chaotic —
   ulp-level seed changes move where this fails (it failed later at :905
   "zeroed branch dried" before the width-law rewrite). Probe recipe: rebuild
   `/tmp/case5_probe.js` (32×64 flat map, dig stem + trib path, dump
   reaches/dock/routeQ every 500 steps).

## What shipped in the fusion commit (all green)

- `RIVER.applyReachFlow`: one width law — `wet=(5/3)·vol/(d·span)`,
  `dry = bed>0?bed:(wRef>0?wRef:DEFAULT)`, `w=max(wet,dry)`,
  `wExcess=bed−wRef`. The `bed:=w` ratchet is gone; `wRef` never rises to
  terrain. `LAW.widthAfterReferenceChange`, `RIVER.WIDTH_SEED_BLEND`
  (+ presets/UI), report `widthEase` all removed; routing/initial_bed tests
  updated to the new law.
- `RIVER.fuseJoints`/`fuseSeam`/`jointMember` (replaced `shareJoints`):
  identity links = `dockAt`, `land`, bond pairs, `loopBackAt`/`loopForwardAt`,
  ring/periodic tail↔head, missing-landing fallback. `fuseSeam` pools bed
  over ALL members; pools vol+load over **transit** parties (an end impounds
  only when `endTarget` is null in the flowing direction) split by owned arc.
  long_balance: `widest=20.26 qMax=0.1844 stored=36.5203 pooled=4 seams=4`.
- Width-delta booking (`referenceCost`, deposit shrink) floors the divisor by
  `WATER.MIN_SPAN` — piled junction stations read microscopic `ds` and used to
  birth a 31.68 bed.
- Seed width anchors to the reach grade on local flats
  (`sampleSlopeRef` in `seedSections`); `seedSections` writes bed/w/wRef from
  ONE width (a 1-ulp bed>w used to snap `w` up on the next refresh).
- `FLOWGRAPH.landingStation` staleness-gate plumbing exists but is DORMANT
  (`LANDING_MAX: 1e9`): when enabled it rejects landings farther than the
  given radius and returns −1; guards for −1 are in at five call sites
  (`endTarget`, `returnExports`, the fuseJoints fallback,
  `releaseStaleJoints` dock revalidation, `landingStation` itself).

## The landing gate experiment (do NOT re-derive; results below)

With `LANDING_MAX = 1.5` AND a Y lap-align fold in `landing()`
(`sy -= ny·round((sy−dy)/ny)` per segment, segment deltas folded by shortest
rep, `dyOf` in `settleAt`): the stale-dock circulation died (trib
`G.total=0.05` held to t=3000) and mesh_flow stayed green — but
long_balance stranded 76.3 in a handover and case-5 blocked, because
`route()`'s lap/node framing still assumes raw-coordinate landings. Plain
shortest-rep folding (`deltaY` on the mouth delta) is WRONG on its own: it
maps a genuine 63-row same-lap distance to −1 on a 64-row map. Conclusion:
fix family (1)/(2) first, then set `LANDING_MAX = 1.5` and re-introduce the
per-segment lap-align fold together, re-running long_balance + case-5 +
water_amount immediately.

## Standing acceptance (user's terms)

Source Q to max for a few seconds, then 0: water propagates downhill by
height gradient, wraps the Y seam, keeps flowing to infinity with the amount
ledger closed; new rivers join existing ones as real seamless merged topology
(one station set per vertex, no width/angle steps). Old wrong tests may be
deleted; AGENTS.md house rules apply (single-tab indent, no hot-path
allocations, ≤600 lines/file, L0 every batch, L1 smoke, bisect-friendly
commits, worklog in `archive/`); `git push` "Invalid username or token" is
expected — the user applies it manually.

## Order of work

1. Probe + fix stale `loopBackAt`/`loopForwardAt`/`dockVisit` after cuts
   (water_amount balloon). Likely in `resolveTopology`/`releaseStaleJoints`.
2. Probe case-5 node routing (trib `routeQ` decay) — suspect
   `FLOWGRAPH.route` node framing when the landing station is inside a pile.
3. Enable `LANDING_MAX = 1.5` + per-segment lap-align fold; full suite.
4. Write `experiments/seam_fusion_test.js` per plan contract (bed ≤1.6×
   non-joint neighbours within 6 stations @3000 steps; `w ≥ bed` where water
   sits; no interior turn >40° at seams; pulse ledger closes, exported 0).
5. Full suite green → visual check with the user (archive/1.webp scene) →
   P3 lakes per the plan.
