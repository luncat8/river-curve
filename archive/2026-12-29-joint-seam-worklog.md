# Joint seam worklog (2026-12-29)

- plan: the width step and bank blob where a mouth docks (`plan-mesh-topology.md` defects 1–2,
  acceptance scene `experiments/seam_view.js`); next work `plan-lakes-central-line.md`
- changed: `river.js` — `shareJoints` asks `WATER.endTarget` (injected as `takes`) which end
  actually receives the outflow, instead of calling `handsOver` with a reach in the mouth slot;
  the geometry pool is bed and rest width only; the settled-flux gate and unread member fields
  are gone; added `jointPooled`, the seams pooled per pass
- changed: `water.js` — passes `WATER.endTarget` into the seam pass
- changed: `render.js` — `computeBanks` miters along the bisector with `BANK_MITER_CAP` and pulls
  in only the inner side (`BANK_INNER_RADIUS`)
- added: `experiments/long_balance_test.js` (6000 steps of the default scene), `seam_probe.js`,
  `seam_view.js`, `width_probe.js` from the scratch probes that traced the seam
- validation: suite 29/29; default scene (64x128, seed 7, tilt 0.2, X+Y wrap, Q=0.02) at t=8000:
  `qMax=0.1117 wMax=12.29 held=0 exported=0` — before this fix `qMax=8.17 wMax=929 held=3269`,
  first visible past t=5000; seam section `5.01 -> 4.90` (was `0.36 -> 4.92`)
- validation: the new fixture catches the regression — re-pooling `slopeRef` fails at t=6000 with
  `water stranded in a handover: 338`
- decisions: pooling an intensive state (amount per unit channel) is only right for a node the
  transport can drain, and river.js asks water.js what drains rather than deciding twice
- decisions: a seed or anchor (`slopeRef`, `qRef`) is history, not state — it is never averaged
  across a vertex, whatever shares the cross-section; the carved bed and rest width are shared
  even at a confluence, because both parties were dug into the same hole
- decisions: banks are asymmetric — cut bank keeps the full mitered offset, the point bar is
  shortened to stay inside the turn radius
- pitfalls: the wrong-argument predicate made the pool dead code, and a control run that changed
  nothing read as innocence — check `jointPooled` before believing a passing seam fixture (full
  note in findings); every other fixture is too short to see a growth that starts at t=5000
- next step: fuse the duplicated junction stations in topology (the seam still keeps two stations
  at one vertex, so the ratchet remains: joint `bed` 8.86 against ~1.55 upstream), the near-dry
  width collapse (`w=0` with `vol>0`), geometric turns of 40 degrees and more, then P3 lakes

## Session 2 (later the same day): the ratchet replaced, the pile chased

- shipped: the width law rewrite landed (`bed:=w` ratchet deleted; wet=(5/3)vol/(d·span),
  dry=bed||wRef||DEFAULT), fuseJoints identity seams with transit/impound pooling by owned
  arc, width-delta booking floored by MIN_SPAN, seed width anchored to reach grade,
  seedSections writes bed=w=wet from one width, landingStation staleness gate plumbing
  (dormant, LANDING_MAX=1e9)
- findings: the 31.68 joint bed was NOT a bed writer — it was width-delta booking dividing
  by a microscopic ds at piled stations; the seed wide-spot was referenceWidth dividing by a
  pooled-flat local slope; the t=6000 pile was a delivery loop (stem tail docked 21 rows
  upstream through a stale dock: tail→B→A→stem→tail)
- findings: fuseSeam as a two-party handover gate never fires in practice — real seams are
  mutual handovers or chains; pooling by "transit vs impounding" covers handovers, mutual
  rings, confluences and pass-throughs with one rule
- findings: landing() folds only X; a Y-lap mouth projects to garbage raw coordinates.
  Shortest-rep Y folding is wrong by itself (63 same-lap rows fold to −1 on a 64-row map);
  per-segment lap alignment fixes the geometry but breaks route()'s raw-coordinate node
  framing — landings must be fixed AFTER the stale-handover family
- validation: long_balance 6000 steps widest=20.26 qMax=0.1844 stored=36.5203 pooled=4
  seams=4 (pool fires; bed blowups gone); suite 27/29
- known RED (one family, both are an end holding water on a stale handover target):
  water_amount :85 balloon (cut piece's loopBackAt names a retired reach — endTarget null →
  held → vol 11.18 pile at a lap-2 tail), wrap case-5 :874 (trib routeQ decays to 0 during
  the cut cascade; chaotic, ulps move the failing assert)
- next: identity-validate loopBackAt/loopForwardAt/dockVisit in topology, then case-5 node
  framing, then LANDING_MAX=1.5 + lap-align fold, then seam_fusion_test.js per plan
