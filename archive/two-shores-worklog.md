## plan-two-shores — mode boundary scaffold (2026-12-18)

- changed: `mode.js`, `index.html`, `main.js` (feature) — added Central-line/Two shores selection and a thin step adapter; Central-line remains default, and the scaffold-only Two shores selection freezes the existing scene with an explicit status note.
- changed: `AGENTS.md` (map), `experiments/mode_selector_test.js`, `experiments/dom_smoke.js` (ownership and coverage).
- validation: L0 `node --check` passed; mode adapter and DOM smoke passed; L2 full `experiments/*_test.js` plus `dom_smoke.js` passed (22 scripts; topology, sediment ledgers, render and UI fixtures clean); `git diff --check` clean.
- decisions: kept the river/terrain state untouched across selection; exposed the future mode without presenting the Central-line solver as a Two-shore solver.
- pitfalls: Two shores is deliberately scaffold-only at this checkpoint; its geometry and water solver are not implemented.
- next: add independently owned bank geometry, candidate validation, and shore rendering without changing Central-line math.

## plan-two-shores — explicit initial bank geometry (2026-12-18)

- changed: `shores.js` (feature) — seeded per-reach left/right coordinate arrays from sample normals and half-width; `mode.js`, `main.js`, `render.js`, `index.html` (feature) — refresh seed on world rebuild and render explicit banks without rendering the central-line path in Two shores.
- changed: `AGENTS.md`, `experiments/dom_smoke.js`, `experiments/mode_selector_test.js` (ownership and fixtures).
- validation: L0/L1 plus full L2 suite passed; explicit bank offset equals `w/2`; Central-line still uses its existing step/render path; `git diff --check` clean.
- decisions: keep bank geometry as independent typed-array polylines; Two shores currently has seeded, static banks only, with flow/topology evolution deliberately not claimed.
- pitfalls: seed projection is a starting correspondence only; contact welding, crossings, stable identities, and conserved flow/sediment remain open.
- next: implement constant-arc sampling and transactional crossing-free bank updates, then route shared Q/load onto those sections.

## plan-two-shores — source/map-exit closure (2026-12-18)

- changed: `plan-two-shores.md` (design) — defined closure at actual source and map-exit cross-sections; `shores.js`, `mode.js`, `main.js`, `render.js` (feature) — closed the polygon at those sample pairs with no terrain-margin extension.
- changed: `experiments/dom_smoke.js` — asserted bank offsets and both endpoint connector widths at both supported map sizes.
- validation: L0/L1 and full L2 suite passed (21 test scripts + DOM smoke); `git diff --check` clean.
- decisions: source injection and sink export remain boundary fluxes; closed geometry adds no terrain cells or storage.
- pitfalls: the seed only closes a single reach; multi-reach face loops and crossings still need graph topology.
- next: constant-arc remeshing and transactional contact/crossing resolution over the complete closed boundary.

## plan-two-shores — paired resampling and crossing rollback (2026-12-18)

- changed: `shores.js` (feature) — resampled both banks on a shared medial arc grid, retained endpoint sections, rejected proper self-crossings before replacing committed geometry, and left endpoint contact valid.
- changed: `experiments/shore_geometry_test.js`, `experiments/dom_smoke.js`, `AGENTS.md` (fixtures and ownership).
- validation: L0 plus targeted geometry and DOM fixtures passed; full L2 `experiments/*_test.js` and `dom_smoke.js` passed (22 test scripts + DOM smoke); `git diff --check` clean.
- decisions: use the existing `RIVER.SAMPLE_SPACING` and central-line-seeded medial coordinate only as initial correspondence; no permanent centerline is stored in `SHORE`.
- pitfalls: strict crossing guard is not node-on-edge welding or collinear parallel-edge fusion; geometry evolution is not enabled until those topology transactions exist.
- next: add deterministic node-on-edge contact, endpoint snapping, edge splitting/fusion, then test rollback through actual bank displacement.

## plan-two-shores — contact projection primitive (2026-12-18)

- changed: `shores.js` (feature) — added a reusable tolerance-bounded node-to-segment projection that snaps endpoint hits exactly to the endpoint and reports interior segment `t`; no ±WELD displacement.
- changed: `experiments/shore_geometry_test.js`, `AGENTS.md` (endpoint/interior/out-of-tolerance fixtures and ownership).
- validation: L0 and targeted geometry + DOM smoke passed; endpoint snap, interior `t`, strict crossing and rejected-candidate rollback asserted.
- decisions: geometry projection remains scratch-only until edge splitting and graph weld transactions exist; do not claim topology contacts are fully resolved yet.
- pitfalls: endpoint projection alone does not update a bank graph or transfer reach history.
- next: wire projection into a transactional node-on-edge weld that splits the foreign edge and preserves paired arc coverage.

## plan-two-shores — transactional weld and shared Q/sediment contracts (2026-12-18)

- changed: `shores.js` (feature) — per-station node ids, transactional node-on-edge weld (interior split with paired-station insert, exact endpoint snap, corner/multi-incidence pinning, crossing/coverage rollback), seeded sections and `SHORE.step`.
- changed: `water.js` (feature) — extracted `sourceInput` and ledger-parameterized `feedSources`; `mode.js`, `main.js` (feature) — Two shores runs the shared step loop, forwards the source-sediment fraction, `stepping()` owns loop start/cancel.
- changed: `experiments/shore_geometry_test.js`, `experiments/shore_flow_test.js` (fixtures) — weld identity/snap/rollback/weldPass; steady source Q = sink Q, open/recycle/dry-source ledgers, ledger isolation, weld-then-step; `mode_selector_test`, `dom_smoke` updated to the running mode.
- validation: L0 on all changed scripts; L1 targeted (geometry, flow, selector, DOM smoke); L2 full `experiments/*_test.js` + `dom_smoke.js` passed (23 scripts); commit 1 re-verified standalone against stashed contract files; `git diff --check` clean.
- decisions: the edge-side node survives a merge so endpoint identity is preserved; both banks gain the split station so pairing and source/exit coverage hold; a welded-in section inherits hydraulics but takes no load; the shore ledger stays separate from `WATER.ledger` until terrain cut/fill joins the shared invariant.
- pitfalls: `weldPass` is an O(n²) scan not yet wired into the step (banks are static until erosion); seed normals put the left bank along −n, so fixture displacements must aim at the real opposite bank.
- next: wire the weld pass into the shore step behind bank displacement, then wet-face extraction for junction Q and the halve-and-retry shore erosion loop.

## plan-two-shores — multi-curve seed expansion and cross-reach welds (2026-12-18)

- changed: `shores.js` (feature) — seed expands every source curve (dry curves get a `DRY_WIDTH` corridor with zero wet width) and drops zero-arc/self-crossing curves per reach so a bad curve never leaves stale state; weld scans all reaches so a node can split or snap onto another loop's bank and share one junction id; `resamplePair` reports arc length and carries per-station wet width.
- changed: `experiments/shore_flow_test.js`, `experiments/shore_geometry_test.js` (fixtures) — wet/dry/zero-arc/crossing seed mix, never-stale empty seed, multi-curve step alignment; cross-reach split (shared junction, foreign section, corners intact) and cross-reach snap (foreign vertex id, no foreign mutation).
- changed: `plan-two-shores.md` (plan) — seed expansion/drop rule, cross-reach welds as the only (emergent) multi-reach connection, matching acceptance clause.
- validation: L0 on changed scripts; L1 targeted (geometry, flow); L2 full `experiments/*_test.js` + `dom_smoke.js` passed (23 scripts); `git diff --check` clean.
- decisions: connection between reaches stays emergent — geometry-only welds, no explicit junction plumbing; dry corridors are visible and weldable geometry but keep zero wet width so hydraulics stay dry.
- pitfalls: section wet width must resample from the source curve's `w`, never from bank distance (a dry corridor would then read wet); a cross-reach split must not shift the mover's station grid.
- next: wire `weldPass` into the shore step behind bank displacement, then wet-face extraction for junction Q and the halve-and-retry shore erosion loop.

## plan-two-shores — transactional bank evolution on the shared erosion pass (2026-12-18)

- changed: `water.js` (feature) — behavior-neutral splits of the shared math (`proposeSection`/`carveSection`, `erosionDrives`, `depositIntent`) so an immediate central step and a transactional shore step read one implementation; central path re-verified by L2.
- changed: `shores.js` (feature) — `evolveBanks` probes each halved gain against a terrain shadow (heights+reserve swap), commits carve/fill/width/bank motion together at the accepted factor, materializes the width pair as corridor opening and the migration pair as lateral shift with pinned endpoints, then `weldPass` runs; ledger gains `eroded`/`deposited`, `stepResult` gains `rejected`.
- changed: `experiments/shore_erosion_test.js` (fixtures) — evolution (terrain move, bank motion, `sep === w` on pristine corridors, dry corridor frozen), refusal atomicity (map/reserve/banks/width/ledger untouched), half-gain scaling; `shore_flow_test` conservation now carries the terrain exchange; `mode.js` note + selector test say banks erode and weld.
- validation: L0 on changed scripts; L1 targeted (erosion, flow, geometry, selector); L2 full `experiments/*_test.js` + `dom_smoke.js` passed (24 scripts); 300-step multi-reach run: no NaN, no crossings, conservation drift 1.8e-15; `git diff --check` clean.
- decisions: bank motion mirrors the central `(migrateReach, applyWidth)` contract around the implicit midpoint — no stored centerline; erosion is erosion-neutral at saturation 0.5, so evolution fixtures seed at 0.25; measured carve output is gain-linear to ~1e-4 (shared strip cells), the demand itself scales exactly; `shores.js` stays one owner file past 600 lines because splitting the transaction would share its state across files.
- pitfalls: `proposeSection` takes the full `(kappa, speed, …)` preamble — dropping arguments silently yields `dn = 0`; the deposit intent must read post-erosion load, so the simulate pass augments and rolls load back per attempt; after a cross-reach weld `sep` and `w` are distinct contracts again — the `sep === w` invariant holds only for never-welded corridors.
- next: wet-face extraction for junction Q, then the spacing `[min,max]` and crossing-sweep topology passes.

## plan-two-shores — per-bank displacement for meandering evolution (2026-12-18)

- Review: banks evolved symmetrically and did not meander as the draft said; the shared
  pair math averaged both sides (`(dwL+dwR)/2` on both banks), discarding the asymmetry.
- `moveBanks` now applies each bank's own side cut along the section normal: the `+n`
  bank (`rightX`) retreats by `dwL`, the `−n` bank (`leftX`) by `dwR`; `candidateOk`
  mirrors the exact displacement; endpoints stay pinned for source/exit coverage.
- `plan-two-shores.md` bank statement: per-side cut/fill, outer-bank erosion migrates
  the corridor instead of mirror widening; no width cap or curvature cutoff.
- `shore_erosion_test.js` meander fixture: curved spine, 40 steps — sections migrate
  laterally, banks move different distances, crossing-free, basin closes.
- Measured: drives 3.7e-3 vs 2.5e-4 across the bend, dwL 10× dwR at the apex; full L2
  (24 + dom_smoke) and diff-check pass.

## plan-two-shores — wet faces and junction Q flux (2026-12-18)

- new `shore_faces.js`: id→port adjacency rebuilt from the boundary arrays each step; a
  shared id is a junction face; its mouth chord steps away from the snap zone until it
  measures real width (wet flag from the mouth section).
- `SHORE.step` hoists the waterline refresh, re-derives junction dips, then routes: positive
  head only, series conductance capped by the donor's min qBase — exact zero-sum dips with
  no floor; in-transit load crosses once with the q/qFace share; effective Q projects
  through applyReachFlow, no ledger face term (the face rate is a flux, never a pool).
- fix: cross-reach snaps whose mover already shares the target id re-fired forever and spun
  the 32-guard; `weld` returns 'unchanged' (weldPass: 32 → 4 real welds then 0).
- fixtures (shore_flow_test): welded A×B corridors, boundary-detected mouths, zero-sum dips
  + exact q projection, receiver export, zero-drop block (reset bed: carved fixtures flip head).
- validation: L0 ×4, L2 24 + dom_smoke, 300-step junction run (faces 4, junctionQ 0.02,
  rejected 0, conservation 4.7e-15). next: spacing [min,max] pass.

11. 2026-12-18 spacing [min,max] pass: Fable order integrate → weld → spacing → sweep.
- spaces (shores): bankSpan walk in step after weldPass; >1.5×SAMPLE_SPACING splits once
  per pass at splitSpan's bounded four-point midpoint (bankMid mirrors its tangent rule);
  <0.5× folds a station via foldable+dropStation arc transfer, cursor never moves back so
  an edge created this pass is never re-split; shared-id stations are junction-protected,
  same-id survivors fuse (labels+position of the survivor, pooled load, never the exit).
- validate-then-commit each op (spaceClone → crosses + pinned ends → applySpace); load
  snapshot restored on a rejected split. quiet on healthy grids: 300-step junction run
  spacingOps 0, faces 4, junctionQ 0.02, conservation 9.8e-15.
- fixtures (shore_geometry): split + no-resplit (11.75 tail tangent), fold arc loads,
  exit pin, junction skip, fuse (8 pooled), refused fuse at the pinned end.
- validation: L0 all files, L1 ×3, L2 24 + dom_smoke, diff-check/indent/todo clean.
  next: crossing sweep pass.

12. 2026-12-18 crossing sweep: step order is now weld → spacing → sweep.
- sweep (shores): pooled bucket grid over every bank edge; strict interior pairs only —
  shared-node, parallel and endpoint-parameter pairs skip (endpoint hits stay the weld's).
  insertStation splits both edges at the intersection (same-reach second insert framed),
  crossing sides share one junction id, siblings fresh ids; candOk gates commit because
  crosses() is invariant under in-place subdivision and would deadlock a crossing loop.
- pipeline: the paired insert's sibling node turns the other side's crossing into
  node-on-edge contact for the next weldPass — X fixture sweep 2 → weld 2 snaps →
  sweep 0, four shared junction ids.
- fixtures (shore_geometry): X pair n pins, endpoint-touch 0, parallel overlap 0,
  mutated self-crossing → 2 + shared node + n 9.
- validation: L0 all, L1 ×3, L2 24 + dom_smoke, scans clean; 300-step junction run
  sweepOps 0, faces 4, JQ 0.02, conservation 9.8e-15. shores.js 1278 (~2× guideline,
  this-coupled — extraction next round). next: rebuild faces only while dirty.

13. 2026-12-18 seed joins self-crossing expansions: user saw no connection where segments
- report: pasted Copy-river output (central-only) with wMax 6.3 / kappa 0.554 and expected a
  detached part to connect into a closed loop at segment intersections; speed 0 while viewing.
- diagnosis: reproduced seed 7 headlessly — central reaches 3 (78/18/15) at step 10087, but
  Two shores seeded only the two loops: half-width 3.1 > bend radius 1.8 makes the main
  corridor's offset curve self-cross, and seed dropped the whole river (crosses → continue).
- fix (shores seed): drop only zero-arc curves; weld → spacing → sweep now run on the
  candidate before commit, so tight-bend pinches and loop-over-channel contacts join into
  shared nodes; commit still rejects if any reach crosses, returning the previous state.
- plan line: self-crossing expansions are kept and joined before commit, not dropped.
- fixtures: hairpin w5/r1.5 seeds crossing-free; flow seed pins 3-of-4 + seed-welded
  junction contacts + zero-arc-only rejection; geometry/flow L1 pass.
- validation: L0, L1 ×4, L2 fails=0 + dom_smoke, scans clean; repro SEEDED 3 of 3 with
  sweep 3 / welds 35 / sweepLeft 0 / candFail 0 over 8000 steps. next: faces while dirty.

14. 2026-12-18 seed never collapses to nothing: user warned the self-crossing case
- typically collapses the main river to nothing; repro found two real mechanisms:
  dry residue w≈8e-13 is truthy so `wets || DRY_WIDTH` seeded a zero-width sliver,
  and a closed loop's kinked mouth X-crossed — mouth chords are invisible to weld and
  sweep, so commit rejected the whole seed and current went null (nothing rendered).
- fix (shores): sub-1e-9 residue counts as dry (DRY_WIDTH corridor, zero wet width);
  expandCurve fuses a closed source's seam (copy last cross-section onto first when the
  ends sit within a corridor width) so the seam coincides instead of X-crossing; seed
  now drops only uncleanable reaches per curve — one bad curve never rejects the seed.
- validation: L0, L1 ×4, L2 fails=0 + dom_smoke, scans clean; repro: 3 of 3 seeded,
  all-pairs strict crossings 0 (mouth chords included), main n=109 span 1.11–6.21
  area 460 stable 8000 steps, dry loop area 0 → 37. next: rebuild faces only while dirty.

15. 2026-12-18 sweep no longer skips id-shared pairs: user reported intersected shores
- not merging; variant scan (seeds at central 2000..13906, +500 steps each) found the
  class: welded ring×main edges share ids, bank motion drifts them apart, they then
  strictly cross — findCrossing's id-equality skip hid them (4 at switch 8000, 5 at 13906).
- fix (shores): drop the id-equality skip; adjacency is geometric — the t/u endpoint
  margin already excludes pairs meeting at a shared node, which is what the plan means
  by "skip segments sharing a node" (ids drift, positions do not lie).
- validation: L0, L1 ×4, L2 fails=0 + dom_smoke, scans clean; variant scan now 0 strict
  crossings at every switch time (seed and +500); @8000: sweep 7 ops in the first 100
  steps then flat (no churn), weld 25, candFail 0, reaches 118/26 stable.
  next: rebuild faces only while dirty.

16. 2026-12-18 join scenes: cross + rings prove the merge end to end
- user asked for deterministic scenes: two straight rivers at 90° must render a cross
  with water inside the joined shores; two concentric circles must render one circular
  river. bed.crossPaths/ringPaths + main.js shape presets (noise 0) build them;
  buildWorld pins uniform width and feeds discharge where a self-meeting path grades
  its own head away at the seam; preset_scene_test + experiments/scene_join_test.js
  assert two centerlines, >=4/>=1 shared ids, 0 strict crossings, wet center/ring.
- fix (shores): the sweep now scans mouth chords (cross-reach mouth×bank contacts were
  invisible to findCrossing and to the per-reach crosses()); resolveMouth splits only
  the bank side — a mouth has no station to split; seed seam fusion also fires when the
  ends sit within one resample step (a ring's seam), not only for closed sources.
- validation: L0, L1 ×4, L2 fails=0 + dom_smoke; rings after 300 steps: 0 strict,
  n 454→96 (un-swept mouth contacts re-split each step), shared 89; cross shared 20,
  wet center. next: rebuild faces only while dirty.

17. 2026-12-20 face extraction is now dirty-only
- changed: shores.js invalidates cached face topology on scene replacement, committed bank
  motion, and accepted topology geometry; SHORE.step extracts only after invalidation.
- changed: shore_faces_dirty_test covers first extraction, clean reuse, and bank-motion rebuild.
- decision: flow heads/Q are refreshed on every route; only topology and mouth geometry are
  cached, since those are the expensive part that changes only with bank geometry.
- validation: L0, L1 ×4, L2 27/27, including dom_smoke; diff --check clean.
- next: profile long two-shores runs and reduce repeated topology churn around joined mouths.

18. 2026-12-20 long two-shores runs: profile + join-mouth topology churn
- headless profiling (experiments/shore_profile.js): both join scenes froze at step ~4
  (cross rejected 594/600, rings 969/1000, ms_step 2.0→4.0). Churn mechanism: mouth
  inserts leaked id-0 stations; shared junction knots drifted apart each step (moveBanks
  moves each reach's copy independently) so contacts re-crossed; resolveCrossing split at
  near-endpoint t and piled sub-floor stations — the normalizer's central diff reads
  i-1/i+1, so a triple within 0.25 poisons n and every gain-halving attempt rejects.
- fix (shores): mouth inserts grow real ids; relandMouth absorbs a landed node onto the
  chord (WELD radius, candOk-paired) else inserts; all split/snap placements refuse the
  0.25-cell floor (0.125·SAMPLE_SPACING); buildShared/pinnedSide pin shared-id knots in
  moveBanks, candidateOk and commitSim; cross-reach crossings split only when both pieces
  clear the floor and the near endpoint's outer neighbour is free, else the endpoint is
  pulled onto the hit (2-station pairs are normal-safe, triples are not).
- validation: L0, L1 ×5, L2 27/27 incl dom_smoke; 5000-step profile: cross rejected 0
  ms_step 1.51 ops only in window 1 then 0; rings rejected 0 ms_step 2.61 weld 21→~0
  faces 53→56 n 147→155 id0 constant; steady-state churn gone (was n454→96 re-split).
- next: idle weldPass O(n²) full scan ≈30% of ms_step at 0 ops — dirty-flag skip candidate.

19. 2026-12-20 distance-cached weld scans
- changed: shores.js caches far stations and bounds cumulative relative bank travel;
  welds, spacing, sweep, scene commits and tolerance changes invalidate the cache.
- changed: shore_geometry_test checks skip, cumulative movement, tolerance and invalidation.
- decision: keep exact contact tolerance for snapping; measure unsnapped squared distance
  separately. Per-step maximum displacement accumulates until a complete scan.
- validation: L0, L1 shore geometry, L2 27/27 incl dom_smoke, diff --check clean.
- 5000 steps: cross 1.05 ms/step, rings 2.37; cross 0 ops after window 1, rings 56
  faces and 155 stations, 0 rejects. Sequential baseline/optimized: cross 1.54/1.03,
  rings 2.31/2.43 ms/step; rings did not improve despite unchanged topology counts.
- pitfall: nearby edges dominate rings, so most stations cannot be safely skipped.
- next: investigate spatial indexing or adaptive caching for dense joined scenes.

20. 2026-12-20 dense-scene weld profiling
- reviewed: added a conservative segment-AABB nearest-distance bound in `scanEdges`; it
  preserves exact projection and contact semantics while skipping provably farther segments.
- validation: L0 `node --check shores.js`, L1 `shore_geometry_test.js`, 5000-step profile,
  diff-check; rings remain 56 faces/155 stations, no rejected steps.
- measured: rings averaged 2.76 ms/step in this run; timings are noisy and the bound does
  not establish a speedup. Cross averaged 1.29 ms/step. Dense-ring weld scanning remains
  dominant; accumulated weld time about 0.8 ms/step in profile windows.
- decision: retain the exact AABB prune as a safe low-risk broadphase; do not claim speedup.
- next: build a reusable spatial edge index and compare on identical long-run fixtures.

21. 2026-12-20 weld candidate ranking avoids square roots
- changed: `scanEdges` compares squared contact distances after projection; strict nearest
  ordering and endpoint/snap behavior are unchanged. Segment AABB remains a lower-bound prune.
- validation: L0 `node --check shores.js`; L1 geometry and flow fixtures; 5000-step profile;
  diff-check clean. Cross 1.29 ms/step, rings 2.70, curved 0.85; topology/rejection
  counts unchanged from the prior profile. Variance prevents claiming a timing win.
- decision: retain squared-distance ordering because it is equivalent and avoids `hypot`
  for candidate ranking; continue to profile before claiming optimization.
- next: spatial edge index for joined scenes; establish same-process baseline/post comparison.

22. 2026-12-20 weld broadphase equivalence fixture
- changed: `shore_geometry_test.js` compares `scanEdges` nearest edge, ranking distance and
  farness distance against a direct segment scan on mixed orientations and offsets.
- validation: L0 `node --check` on both changed scripts; L1 `shore_geometry_test.js`;
  diff-check clean.
- decision: preserve the endpoint-snapped ranking semantics in the reference calculation;
  raw projection distance is only the farness metric.
- next: same-process benchmark and reusable spatial edge index for dense joined scenes.

23. 2026-12-20 reusable spatial edge index for the weld scan
- changed: shores.js (feature) — probeEdge extracted from scanEdges (behavior-neutral); grow-only
  uniform grid over committed bank edges; scanEdgeGrid marks cell-shared edges, then probes them in
  the direct scan's j order; dirty on applyGeometry/moveBanks/commit, rebuilt on scene swap;
  useEdgeIndex forces the direct-scan baseline.
- changed: shore_geometry_test (committed-reach equivalence: interior, endpoint tie, skip, opposite
  bank, far sentinel/flag); weld_index_bench.js (new: same-process off/on, warmup, exact count gate).
- validation: L0, L1 x6, L2 27/27, diff-check; bench 5000 steps x3 scenes — rings ms_weld 1.15→0.50,
  ms_step 3.09→2.48, cross ms_weld 0.093→0.060, curved neutral; all six topology counts identical.
- decisions: probe order must mirror the direct scan's j order — bucket-order probing diverged on
  prune/tie decisions and the bench gate caught rings weld 25 vs 24; farness is exact within
  tol+slack, a sentinel beyond: only the far flag is promised outside the radius.
- pitfalls: bucket slots, not edge count, drive capacity — an under-sized next[] loops forever on
  undefined; seed can leave the grid clean, so commit marks dirty for later direct fixture writes.
- next: index the sweep's findCrossing buckets, or profile the remaining ms_step phases.

24. 2026-12-20 meander revival: per-bank retreat, exact probe mirror, elastic shear killer
- diagnosis: two-shores banks travelled ~0.06 over 5000 steps (central-line solved earlier travels
  ~3.6); the probe rejected nearly every step. Chain: moveBanks' per-side cut/fill could push a pair
  through itself past the probe's one-sided cap, elastic ran unvalidated (duplicate station → OP-NEG
  at i=1), and the seeded endpoint pair never re-orthogonalized, so the end trapezoid twisted to 105°
  until its corner edges crossed and every gain was refused (freeze ~step 2468).
- changed: shores.js — moveBanks contracts to opening (half the sum), a capped smoothed lateral
  shift, and a both-pinned skip; candidateOk mirrors moveBanks+squareBanks exactly (shiftScratch,
  inversion guard) and bakes the endpoint swing at the probed gain; squareBanks interior only (shear
  kill); squareEnds rotates the endpoint pair toward the live normal by the probed/accepted gain
  around its own midpoint — gain scaling lets the gate shrink a swing that would cut a ring seam,
  which is what a full-gain rotation did outside any transaction; validateCand coverage checks anchor
  midpoints (rotation allowed, translation blocked, epsilon on the summed corners); elasticBanks
  snapshots mids+banks and restores them when its product crosses; spaceFold `&&` gate (cursor-bounded
  fold→split keeps the relaxed gate safe).
- changed: water.js — elasticDisplace/elasticReach split; shore reaches must never elasticReach
  (remesh desyncs them).
- validation: L0, L1 x3 (weld_index_bench needs ~150 s), L2 26/26 incl. scene_join rings strict=0
  shared=47; meander travel default 0.063→3.360, curved →3.755 (~94% of central 3.570/4.142),
  rejected 0-2, n 62→84/92, eroded healthy.
- decisions: any frozen-pair/rotating-line boundary accumulates twist until it wedges — the endpoint
  must follow the normal, but only inside the transactional gate with the identical swing in probe
  and commit (the one-sided mirror was the ring-seam cut); srcPlaneDot is identically ~0 (normal ⊥
  chord by construction) and useless as a plane metric; a strict-crossings replica must include the
  mouth chords or it under-reports the fixture.
- pitfalls: elastic unvalidated runs past the gate (duplicate station → OP-NEG); gain-0/1 early
  returns silently skip restores; strict t/u endpoint tolerance hides sub-1e-9 corner crossings that
  the orientation test catches; weld shared knots cannot fold, so a dense seam stays dense — never
  swing mouths into it; kEff=NaN persists at transient zero-span stations (bendCurvature clamps,
  local pause only).
- next: none — meander investigation closed; deferred optimisation stays deferred.

25. 2026-12-21 wrong merge shores: carried-snap refusal, right-angle weld guard, whole-pair knot pins
- diagnosis: previous agent's "rings@3000=0 after relaxation" did not reproduce — measured 14
  unmatched endpoints (first corruption at step 1907), cross 2, curved 2; their perf numbers
  (3.04/2.93/1.05 ms/step) do not reproduce either — the relaxed base itself measures
  4.20/4.68/1.56 on this machine. Chain: weld endpoint snap onto a foreign edge endpoint the mover
  already carries (r1.s1 station 2 t=1.000) → self-loop of shared-id stations → spaceFold's
  sharedNode blocks every drop → outline V/h/V flip pairs can't match (2 gaps per frozen jut);
  moveBanks then sheared the free bank of half-anchored knots (per-side pinnedSide) around the
  anchored copy into 2.0-2.9 rad juts that later welds shared and froze for good.
- changed: shores.js — weld() refuses a snap whose mover already carries the target (geometric
  0.25 floor away from the three neighbouring stations + snap-branch id check): 'carried'.
  newKink()/kinkSide() beside bankReversed(): a weld whose snap folds its own bank past a right
  angle is refused before applyWeld — the donated shared id would make the kink unfordable.
  bankReversed() is now a right-angle test (dot < 0, squared zero-span guard); reversed() = section
  hairpin (foldable > 2) OR bank past right angle. moveBanks skips the whole cross-section when
  either bank's id is shared (was: per-side, skip only when both) — half anchoring let the free
  bank shear around the pinned copy; candidateOk mirror and commitSim's dw booking follow the same
  whole-pair rule (mirror must match commit exactly: a `||` moveBanks with an `&&` mirror
  over-validates a motion the commit never makes).
- changed: experiments/shore_join_audit.js — mouth chords probe along the channel axis
  (s[n-1]-s[n-2] / s[0]-s[1]); hardcoded (1,0) misreported ring mouths as gaps. shore_spike_diag
  flaps() detector wired into report().
- validation: L0 on every edit; L2 29/29 (all experiments/*_test.js + dom_smoke +
  weld_index_bench flag=0); audit progression TOL=0.12 — rings 500/1000/1500/2000/3000/5000 all 0
  (base: 0/0/0/4/14/…), cross 500/3000 both 0, curved both 0, visible+raw crossings 0 at every
  checkpoint; rejected=0 all scenes; ms/step rings 4.12, cross 4.15, curved 1.56 (base
  4.20/4.68/1.56 — no regression); final PNGs visually continuous at rings 3000/5000 and cross 3000.
- decisions: the kink guard belongs on the weld path only — putting it in validateCand made
  evolveBanks reject (513 kink failures, cross window frozen at rejected=500/500) because a
  junction legitimately wants turns at the threshold; evolve-side kinks stay unshared and the next
  spacing pass folds them, so creation needs no guard. Right angle (π/2) is the bank line because
  measured free stations never exceed 1.5 rad in any scene — every sharper turn was a shared-knot
  shear artifact, and the outline probe slips under juts sharper than ~1.98 rad. Keep the relaxed
  spacing gate (strict leaves permanent >hi edges).
- pitfalls: both-or-nothing pinning boxes free neighbours into min<lo pairs the fold cannot drop —
  rings spacing churn 0→487 ops/window (accepted: ms_step flat, the same split≈fold churn is
  pre-existing in cross 2657 and curved 429 on the base); fold/split at one index alternating is
  motion-vs-topology limit cycle, not a single bad pair; WELDCTX fmt hardcodes b.lx/b.ly so chains
  disagree with dup coords (WELD line itself is trustworthy); hand-computed probe raycasts were
  wrong twice — trust polyContains/DETAIL only; probe scripts live in /tmp, not the repo.
- next: watch the rings spacing churn if ms_step ever regresses (candidate: relax whole-pair pinning
  to a turn-aware rule); the audit's 0.2-offset section-secant probe could be re-derived from edge
  normals if shared-knot juts ever return.

## 26. default@10000 acceptance: self-approach buffer + validation grid + station cap
- changed: shores.js — segmentCrosses(eps): proximity violation iff gap in [WELD*0.5, eps),
  shared-coincident-endpoint pairs (weld nodes) exempt, exact test unchanged; SELF_EPS=0.4 on
  candidateOk/spacingOk/reroutePinch/elasticBanks, crosses() default back to exact (commit/seed/tests
  keep the historical contract, seed commits at eps 0). validation grid: buildValidGrid/validCell/
  validRange/gridPairs with prefix sums — crosses/firstCrossing walk midpoint cells (cell=2*SAMPLE,
  query bbox+maxLen+eps) instead of O(n^2) pairs; pairs joined by <0.5*SAMPLE boundary path
  (micro-edges, join stubs) run exact only. spaceReach: split gate min>=2*floor, fold min<lo,
  CAP_N=150 folds the longest pair when n runs away.
- changed: render.js shoreEdge dual-normal probe (mid +/- 0.2 * edge normal, 4 call sites pass r);
  experiments/shore_join_audit.js mirrors it.
- validation: L0 every edit; L2 29/29; grid-vs-brute equivalence 39 checks 0 bad (4 scenes +
  synthetics); audit default 5000/10000/15000 = 0/0/0 (base: 6@10000), rings/cross/curved
  500/3000 all 0; profile default 15000: ms/step 1.16 -> plateau 3-7 (win29 3.1), n pinned 150,
  rejected 0 all windows (base: 41.6@win19 climbing, n->290); 4 renders visually continuous.
- decisions: the buffer owns only the dead zone [0.25, 0.4) — deeper pairs belong to the pinch
  machinery, blocking them froze shore_pinch outright; short-boundary-path pairs are local squiggles
  the outline crosses continuously (the cross scene's 0.036 join stubs froze 600/600 steps without
  the exemption); spacing must use the same buffer as evolution — OP_EPS let spacing create a
  0.3998 neck that candidateOk then refused in every inheriting candidate (pinch scene last window
  640/640 rejected, eroded 0); CAP_N bounds the squareBanks split-parity net that ran n 59 -> 290.
- pitfalls: env-guard bisection must patch the candidateOk mirror AND commit together — NO_SQ's
  freeze was a mirror mismatch, not evidence squaring is needed; /tmp snapshots restored over newer
  work twice (grid lost twice) — snapshot forward only; a zero-filled Int32 head makes empty grid
  cells walk edge 0 forever (use -1); crosses() must stay exact by default — tests encode it.
- next: churn still oscillates with squareBanks' along-arc slide (split~fold 50-1500 ops/window,
  win23 spike 6.7 ms/step) — candidate: span-neutral squaring or turn-aware pinning.

## 27. junction-true folds: relaxed fold guard + adopt/merge/slide + welded-pair re-snap
- changed: shores.js spaceFold — the both-long fold guard is gone (a merge chord over the
  long bound is allowed: the split's half-floor clamp makes the follow-up split safe and it lets
  folds heal weld-placed sub-lo edges beside a protected junction — the non-shared neighbour is
  the only foldable side there). Junction ids never orphan and junctions never move: dropSafe
  admits a shared station when its survivor is interior and within WELD; the survivor's side
  slides onto the dropped position and keeps the id — its own (same-id), the dropped one adopted
  over an unshared side, or the merge of both when the survivor side is busy (two junctions at
  one point are one junction: remapId after commit). A fuse-conditioned pair only fuses (never a
  plain drop — the survivors' shared id would land on a self-loop edge) and fuseSafe requires
  every consumed shared id to sit on a survivor within WELD.
- changed: shores.js weld — the 'unchanged' short-circuit only skips when geometry already sits
  on the contact point; a drifted same-id pair falls through and re-applies the snap. Evolution
  slides welded pairs apart and no other pass put them back (the seam opened into an outline
  gap: cross@30000 nearest=0.288, cross@15000 nearest=0.366 — both welded pairs, not crossings).
- changed: experiments/shore_geometry_test.js — junction fixtures to the new contract: adoption
  within WELD, busy pairs merge, ids beyond WELD block the fold, the exit-eating fuse refused.
- validation: L0 every edit; L2 6/6 shore tests pass (pinch final_window_eroded=1.2833);
  audit TOL=0.12 all clean (0 unmatched, 0 visible, 0 raw): cross/rings/curved/default @15000,
  cross/rings @30000 (base failed cross@30000 with 2 gaps), curved/default @30000, cross @50000;
  solo profile 5000-step averages cross 2.770 / rings 6.310 / curved 1.758 ms/step (base
  2.188/7.285/2.377 — rings −13%, curved −26%, cross +27% all in the merge window: win10
  spacing=338 split=170 fold=168 at the crossing's junction formation, n stays bounded
  137/153/95).
- decisions: the fold contract is "the junction never moves" — any id handoff slides the
  survivor's side onto the dropped position (exactly the weld's mover snap), so the outline
  never opens at a fold regardless of distance ≤ WELD; the merge direction is drop's id →
  survivor's id and runs after applySpace (the commit overwrites idL/idR). Adoption without the
  slide is what made the earlier adoption variant fail: the welded partner stayed behind, the
  weld's 'unchanged' guard never re-snapped it, and the audit saw a permanent 0.37 seam.
- pitfalls: remapId before applySpace is silently lost; a fold of a fuse-conditioned pair via
  plain drop leaves survivors' shared id on a self-loop edge (blocked); profile numbers taken
  under parallel audit runs are CPU-contaminated (2-3x) — profile solo; the busy-pair merge can
  grow one id to 3 occurrences until the partner reach's same-id fold consumes its duplicate —
  benign, ids are topology not geometry.
- next: rings ms_route grows with junction count (win10 676ms/500 — route cache + dirty flags
  candidate, same for per-step junction-dip refresh); cross merge-window churn (split≈fold 1:1 at
  the crossing) — watch if ms_step regresses (candidate: span-neutral squaring); smooth junction
  rendering for merged shores (prototype/curve/soap-bubble-simulation is the reference for
  blending the seam, not for topology) remains the visual follow-up.

## plan-two-shores — closed shores rewrite (2026-12-23)

- changed: `shores.js` (rewrite) closed loops, contact, spacing; `shore_flow.js`, `shore_solver.js`, `shore_spill.js`, `two_shores.js` (feature) water, solver, overflow, forces; `render.js` one fill and one outline; `map.js` `settle`; `mode.js`, `main.js`, `index.html` wiring.
- removed: `shore_faces.js`, 14 shore scripts in `experiments/`; `elasticDisplace` merged back into `elasticReach`.
- validation: L2 24 scripts pass; 5 scenes at 5000/16000/30000 steps: crossings 0, |residual| <= 2e-10, outflow within 0.5% of Q; 20000-step run per scene never cut off. ms_step at 4000 solo: cross 2.3 -> 1.06, rings 5.5 -> 1.05, curved 1.2 -> 0.75. No browser in the sandbox: manual pass open.
- decisions: no left/right, reach or junction objects, because every wrong merge came from pairing; water on a half-cell grid of exact coverage; forces `GRAVITY_RATE` 0.02, `GRADIENT_REACH` 8, `PRESSURE_RATE` 0.04 chosen by eye from three sets.
- pitfalls: see `findings-pitfalls.md`, closed-curve section.
- next: river views and hover readout for Two shores; meander amplitude in long runs.

## plan-two-shores — terrain erosion and downstream sediment (2026-12-23)

- changed: `shore_land.js` (new) terrain exchange; `two_shores.js` cut and closing limited by land and sediment, arms part below a fifth of the weakest spring; `shore_flow.js` clears the raster rim; `shore_view.js` (new, from `render.js`) river views, hover, old-bed tint; `experiments/` scene `oxbow`, contracts, several ages per dump.
- validation: L2 27 scripts pass; `stall_profile.js` (41390-step central-line diagnostic, no shore code) not finished in 600 s. 6 scenes to 30000 steps: crossings 0, |residual| <= 2e-11. Land +0.15: cells taken 115 -> 62. ms_step solo 64x128: cross 1.59, rings 1.15, curved 0.75, default 0.67, wave 0.56; 128x256: 5.10, 3.08, 2.31, 1.95, 1.48. No browser in the sandbox: manual pass open.
- decisions: load stays in the water body; load per shore segment is experiment 1 of `plan-shore-experiments.md`. `DRYING` 0.02 and `HOLD_SHARE` 0.2 chosen on `oxbow`; faster settling of overload changed nothing and was dropped.
- pitfalls: see `findings-pitfalls.md`, two-shores section.
- next: user look; then experiment 5 or 2.

## plan-two-shores — calm colours and Balance views (2026-12-23)

- changed: `shore_metrics.js` (new) view numbers, scales, captions; `shore_view.js` draws water or bank bands; `shore_land.js` spreads cut mass over nearby water; `shore_flow.js`, `two_shores.js` fades and margins instead of switches, mixing by water area; a river without discharge closes slower (18% -> 32% of its area left after 2000 steps), because piles of sediment no longer hurry it; `balance.js`, `ui.js`, `main.js` view list per mode.
- validation: L2 27 scripts pass (`stall_profile.js` skipped: slow central-line diagnostic). 5 scenes, 1000 steps, cells jumping > 0.15 of the scale: curvature curved 1467 -> 0, default 1757 -> 0; q cross 11577 -> 0; saturation curved 268 -> 70. ms_step within 5% (rings 14%). 6 scenes to 30000 steps: crossings 0, |residual| <= 1.2e-11, outflow within 0.1% of Q. No browser in the sandbox: manual pass open.
- decisions: views a centre line needs are hidden, not greyed out; bank forces are drawn on the bank.
- pitfalls: see `findings-pitfalls.md`, two-shores section.
- next: user look; then experiment 5 or 2.

## Deposition height limit, both modes (2026-12-24)

- changed: `map.js` `landAround`; `shore_land.js`, `water.js` fill toward the mean of the solid land around; `water.js` speed cap in `advectReach`; `shore_flow.js` opens closed outlets within the same solve.
- validation: L2 27 scripts pass (`stall_profile.js` skipped). Cells above all neighbours of the first terrain by > 0.04 depths: Two shores up to 713 (max 2.7 depths) -> 0; central-line up to 73 (max 0.28) -> at most 17 (max 0.10). 6 scenes to 30000 steps: crossings 0, |residual| <= 3.1e-11, lowest outflow 0.958 of Q. No browser in the sandbox: manual pass open.
- decisions: central-line keeps a lip of 0.05 depths. Without it deposition drops to a fifth and `source_deposition_test.js` fails; with it about half remains.
- pitfalls: see `findings-pitfalls.md`.
- next: central-line flow graph, resistance and split.
