# River investigation worklog

- `river.js`, `water.js`: conditional geometry remap, locally tapered lag, straight-flow deposition, live neighboring-cell targets.
- `map.js`, `law.js`, `report.js`: remove historical-bank target, default to clear source, report live terrain comparison.
- `experiments/`: stationary geometry, source balance, tilted/live neighbors, ledger and long-window regressions.
- Validation: all `experiments/*test.js`, `dom_smoke.js`, changed-script syntax and `git diff --check` pass.
- Clear-water seed 7, 0.2 noise/tilt, erosion 0.05, capacity 0.76, 41,390 steps: mean path travel per 10k-step window 5.17, 2.26, 1.76, 1.40 cells; ledger residual -9.1e-13. Last 1,390 steps: 0.19 cells.
- With unconditional remapping under otherwise identical settings: 1.94, 1.07, 0.82, 0.68 cells per 10k steps; residual zero. This is one numerical scene, not a visual-quality guarantee.
- Stationary 1,000 unconditional remaps changed the sine profile by 0.00015 cells; conditional remapping kept it fixed for 10,000 zero-motion steps. Real movement and spacing changes amplify the difference.
- A prototype moved both exchange strips to the displayed centerline and excluded eroded cells from filling; it suppressed the clear-water downstream deposition fixture. It was not retained. Defining overlap/ownership at centerline pixels remains open.
- Next: design centerline-adjacent cut/fill ownership, then inspect multiple seeds and source concentrations visually.

## Second pass — curve-adjacent cut/fill and the stall (2026-12-16)

- plan-river-investigation.md: footprint design rewritten — cut strips on the centreline band, fill strips one cell out with reach-wide ownership; wet-edge positioning and the open ownership question removed; remap scratch `max(n, m)` rule added.
- river.js: `buildFootprints` cut `start = 0`, fill `start = STRIP_DEPTH * 2`; `remap` computes length/`m` before `scratchFor(max(n, m))` (fixes the out-of-bounds mass write that leaked the ledger).
- water.js: `erodeSection` reports visible cut separately; `dwL`/`dwR` book visible cut/fill only — a virtual carve no longer widens the channel.
- experiments/: `scene_dump.js` (PNG of terrain + curve + footprints, env NOISE/ERODE) and `stall_profile.js` (per-window travel/drive/saturation/width + edit-locality histogram).
- Validation: full suite (17 fixtures + dom_smoke) pass; ledger drift 0 at 5k/41k; footprint cells within 3.6 cells of the curve in every scene (was 7.8–12.7); clear-water travel per 5k window now sustains ~1.5 cells instead of decaying 7.8 → 0.5; flat scene wMean 5.97 → 5.99 over 12k; source-sediment 20k: curved 20.7 vs straight 16.1 cells/sample (baseline stalled ~1).
- Decisions: visible-only width booking (virtual carve deepens the bed, cannot widen the channel — the previous `material` booking fed the speed decay); fill targets the old bank one pixel beyond the fill cell, which also removes the pillar-above-trench deposit hill; `start = STRIP_DEPTH * 2` rather than `0.5` keeps cut and fill cell-disjoint for every sub-cell curve position.
- Pitfalls: remap scratch OOB → `undefined` load → NaN massOf → renormalize guard silently drops mass; full note in findings.
- Next: visual pass across seeds/source concentrations; watch width in the `ERODE_RATE = 0.05` scene (grows 5.8 → 10.5 from real bank cuts — confirm it asymptotes); Fable anti-kink kit if strong-erosion zigzag reads badly.

## Third pass — topology: necks, crossings, oxbows (2026-12-16)

- plan-river-investigation.md: new "Topology" section — weld/junction/bridge passes, joint anchors, bonded visits, absorb rules, parameters, validation.
- river.js: topology block — persistent CSR grid (cell 4), kind1 weld (straddle → intersection + always-detach + duplicate-visit collapse, small-loop clean, already-cut joint guard), kind2 junction (bonded joint visits; touch = endpoint within 0.75 with joint on the other line), kind3 cross-reach (dock tips ±1, absorb split ≤6), absorb-on-cut for small closed leftovers, absorbDegenerate sweep at both ends of resolveTopology, bondSnap, joint-anchored remap preserving head/tail joint flags, cloneStation copies joint, setReachQ zero for closed reaches.
- water.js: advectReach floors section length at MIN_SPAN 0.25 — bonded visits sit microscopically apart after migration and speed/span demanded ~1e13 CFL substeps (an 8-second physics stall at step 26216).
- experiments/topology_test.js: neck weld → detach + closed ring; interior-crossing straddle → detach with the station on both lines; cross-reach dock; 2500-step run with ledger/spacing/fixpoint asserts. scene_dump.js: ds metrics exempt joint-adjacent pairs.
- Validation: suite 19/19 pass; scene_dump NOISE 0.1 cross 0 at 15k/30k (reaches 3/9, dsMin ≥2.35, drift ~0); topodiag NOISE 0.2 cross 0 at every checkpoint through 60k (reaches 8→17, cap/skip 0, 2.8 ms/step); topology share 0.075 at N=30000 (was 0.129 at 15k).
- Decisions: one op per pass with a fresh grid; never splice a pure crossing (kind2 insert-only); fragments (closed, ≤6 stations, at most one non-joint station) fold eagerly because they are operationally inert; the reach cap stays 256 and a blocked cut leaves a pinch, not an X.
- Pitfalls: blanket joint exemptions left old-joint crossings uncut (need joint AND on-line epsilon); re-cutting a breach churns the same waist (a candidate within 0.25 of a joint was already cut); junction visits drift apart by curvature and re-fire forever (bond + snap); tiny fragments fill the cap, and the cap-skip then blocks every other pair (sweep at both ends).
- Next: visual pass of scene-topo-15k/30k PNGs; re-check width asymptote; crossing-node feature stays optional per draft.

## Fourth pass — local subdivide/merge replaces the whole-reach remap (2026-12-16)

- Reported defect: the spacing repair still glitched — any uneven interval rebuilt the whole river by arc resample, re-interpolating every station (weird angles, lost geometry, old parts disappearing). Refactored to the c52 prototype's remesh shape per plan-two-shores: subdivide long spans with a 4-point cubic midpoint, merge short ones, never remesh between fixed endpoints.
- river.js: `needsRemap`/`remap`/`distributeMass`/`scratchFor`/`resizeSamples` removed; `adaptSpacing` (one bounded pass, spans in [0.5, 1.5] x spacing), `splitMid` (tangent-continuation midpoint clamped to 0.2 x span; endpoints never move; load from exact midpoint-cell overlap), `mergeShort` (drop the second station, endpoints and joints never go; cell load passes by arc ratio), recycled `spare` pool — no hot-path allocation.
- Joint gaps subdivide (a stretched span beside an anchored joint built a footprint strip half its length wide — fpMaxDist 8.09); merges stay joint-exempt. `mergeShort` also refuses a joint directly.
- water.js: migrateReach now calls `adaptSpacing` instead of the remap; the four topology appliers and dockFollow likewise.
- Metrics: the crossing detectors in scene_dump/topodiag now mirror the resolver's touch rule — an intersection within TOUCH of an anchored joint is a constructed node (docked mouth, junction), not an X; the raw sign test counted those as crossings while the finders correctly skipped them.
- Fixtures: migration_test, sediment_capacity_test (spacing 5.2 → 2.5 so splits actually fire) and remap_stability_test rewritten to the local ops — subdivide must never move or drop an existing station (the old test asserted the remap DID lose geometry), mass and concentration conserved, repair idempotent.
- Validation: suite 19/19; scene_dump NOISE 0.1 cross 0 at 15k/30k (fpMaxDist 3.75/3.71, ds in bounds, drift 0); topodiag NOISE 0.2 cross 0 through 30k (reaches 24, cap/skip 0, 3.5 ms/step).
- Next: visual pass of scene-topo PNGs in the live GUI; watch the width asymptote.

## Fifth pass — remesh + elastic smoothing, then junction flow routing (2026-12-17)

- Reported defect: subdivide still produced a jagged centreline (curved 40k: maxTurn 139°, zigzag 27.2 °/station, 18,379 remnants, crossReach 19,967 — the curve degenerated into detached loops), and every detached loop stood at Q = 0, so retired water read as a dead line. Two user decisions bound the fix: smooth the geometry with weak angle/erosion-dependent "elastic" forces and more points (prototype c52 behaviour, without moving rivers in unphysical directions), and split flow at a junction node so a detached loop keeps carrying water while the through path keeps the rest; all water paths render and behave like active water.
- river.js: `subdivide` → `remesh` (one band pass — split spans above 1.5×SAMPLE_SPACING, fold below 0.5×, cap 4n+64; `foldable` returns −1 for endpoints and joints else |turn|; `foldSpan` picks the foldable candidate with the smallest merged span that stays ≤ hi, tie → gentler |turn|; load transfers by exact midpoint-cell overlap, sum preserved). `resolveTopology` rebuilds the topo grid after its final absorb — an outside findTopoWeld/findTopoCross used to read the pre-absorb layout and crash on the shifted reach index — and now ends in `finishRouting`.
- water.js: `elasticReach` after `migrateReach` — bilaplacian (`l[i] − ½(l[i−1]+l[i+1])`), anti-kink past 45° (KINK_C0 = tan² 22.5°), tangential chord slide; joints skipped, endpoints pinned, clamped to map; `activity = (0.25 + 0.75·balanceFactor)·speed/(speed+MIN_SPEED)` so a saturated or dry section is left alone; grow-only scratch, no hot-path allocation. Constants: ELASTIC_SCALE 0.001, ELASTIC_KINK 0.3, ELASTIC_TANGENT 0.05.
- river.js routing: `routeFlow` — one pass per dock level, `channelConductance` = w·d^(5/3)/(n·√L) (LAW.referenceWidth solved for Q over one unit of head), loop against the target's own channel between the mouths floored at WELD, `routedQAt` subtracts dips already taken, and the target gets a pooled `routeDip` over [up, down−1]. `unroute` drops only the index-based dip — the scalar `routeQ` survives a splice so cuts refresh with live water. `finishRouting` (route → refresh the reaches whose water moved → unroute) runs at both exits of resolveTopology so a reach born this frame renders live instead of waiting for the next step. `refresh` lets routeFlow own q for a routed reach (a mouth's own head is flat by construction) and keeps discharge-behind-positive-head for everything else; wet width responds only when head > 0. `setReachQ` no longer zeroes closed reaches.
- river.js topology: `detachCut` keeps both mouths at pa and pb — the shared midpoint made the ring a zero-length parallel path with no head to split. `dockFollow` projects each end independently (the single-point ring branch is gone). The cross-reach touch test is now a windowed distance to the other polyline at JOINT_R over ±TOUCH_SPAN stations: a projected mouth sits at float precision on the segment it landed on but ~8e-4 off the line of the segment it got paired with (the turn at the vertex), so the old per-segment JOINT_EPS = 1e-6 never saw the touch — the same crossing re-fired every step (crossReach 300/300; each fire split a 2-station fragment that absorbDegenerate folded straight back).
- water.js sediment: `divertInlets` moves share × (target load at the upstream mouth) into the loop before anything advects; `returnExports` returns the loop's export to the target at the mouth, re-found by geometry after any remesh; `stepReach` stores `lastExport` and a docked reach neither feeds itself nor reports to the ledger, so the split never double-counts.
- Fixtures: new `experiments/routing_test.js` (a crossing leftover carries a share and moves water; the two-mouth junction dip — upstream full, the span between the mouths gives up exactly the loop share, downstream restored, nothing created; two crossed reaches keep their halves flowing; an undocked reach keeps its own discharge and is never routed). `topology_test.js`'s neck case now asserts the invariant that matters (the waist is cut, and the loop survives as a leftover or a remnant) because the fold shrinks peeled slices below ABSORB_MAX and absorbDegenerate cleans them; `migration_test.js` asserts the fold itself (station count shrinks, mass to 1e-12, survivors are a subset of the original positions, every span inside the band).
- Validation: L0 `node --check` on every script; L1 all 19 fixtures plus dom_smoke pass. Curved 40k: reaches 1, closed 0, remnants 0, every topology counter 0, maxTurn 45.0°, meanTurn 19.9, mainLen 238 → 435, ledger drift 1.4e-16. Visual: `node experiments/dump_curve_png.js <steps> <out.png> curved` → tmp-dump/B_25k_routed.png and B_40k_routed.png are smooth meanders with real loop development (the base at 25k was three detached loops plus a jagged main).
- Decisions: ELASTIC_SCALE is 0.001, not the 0.006 that first looked best — at 0.006 the bilaplacian held the curve so smooth that bends never sharpened into point bars and source_deposition_test's curved/straight deposition contrast fell to 1.09× (it asserts 1.5×; the jagged base gave 4.14×). 0.001 gives 1.99× with zero topology churn and no visual zigzag; the scale-independent anti-kink term is what caps station turns at 45°. Reaches that are not docked are never routed, so the UI discharge path behaves exactly as before.
- Pitfalls: a stale buildTopoGrid is only safe while the reaches it was built from are unchanged — resolveTopology's final absorbDegenerate ran after the last build, which is what made the fixture's assertSettled throw. Routing state splits into index-based (dip, mouth) and scalar (routeQ); only the index-based half may be dropped across a splice. Smoothing strength and the deposition fixture are one knob: damping curvature damps bend deposition proportionally.
- Next: visual pass of the 45° cap and the meander pinch points in the live GUI; junction-angle relaxation at tight (< 60°) joint arms still deferred; the `closed` → `leftover` rename is still pending.

## Sixth pass — density, one entry page, and why old water read as deleted

### What was asked
1. more meandering and 2x more points;
2. what differs between `index.html` and `preset-curved.html`, and why two entry pages instead of a selector;
3. junction-angle relaxation must come out of the natural erosion/sedimentation balance — any
   change to junction geometry uses that mechanics (so the deferred `<60deg` geometric rule is
   **dropped**, not implemented);
4. old water curves are seen deleted — wrong: every water path is simulated as a network of
   connected curves (centreline mode draws the curves, other modes the shores).

### Density: 2x stations
- `river.js` `SAMPLE_SPACING: 4 -> 2`. One station per 2 cells; `remesh` band follows it
  (`[1, 3]` cells), `TOUCH_SPAN` unchanged (6 stations = 12 cells of mouth window).
- Every elastic term scales with the span, so `water.js` re-quotes the constants for SP = 2:
  bilaplacian displacement `x ds^4`, anti-kink factor `q x ds^2`, tangential ratio `x ds`
  -> `ELASTIC_SCALE 0.0035` (was 0.001), `ELASTIC_KINK 1.2` (was 0.3), `ELASTIC_TANGENT 0.1`
  (was 0.05): x3.5 / x4 / x2 of the 4-cell values, SCALE held under the equivalent x4 so the
  channel is free to wander further.
- `source_deposition_test` ceiling moves with the density: at SP = 4 it failed at
  `ELASTIC_SCALE 0.0015`; at SP = 2 it passes all the way to `0.03` and fails at `0.05`
  (ratio 1.46). The 1.5x deposition contrast therefore no longer binds the density change —
  the spacing-scaled constants sit far under it.
- Fixtures that quoted the old density: `initial_bed_test` spacing assertion now
  `sp * 0.4 .. sp * 1.7`; `remap_stability_test` builds its sine at `RIVER.SAMPLE_SPACING`;
  `preset_scene_test` derives the expected station count from the reach's own arc length.

### One entry page: scene selector instead of `preset-curved.html`
- Difference was only a flag: `preset-curved.html` was `index.html` plus
  `<script>window.RIVER_PRESET = 'curved';</script>` before `main.js`; `main.js` read the flag
  in `buildWorld`. No other difference.
- `APP.sceneId` (seeded by `window.RIVER_PRESET` for deep links) + `setScene(id)` rebuild the
  world in place; `wire()` adds a `Scene` segment (Default / Curved) to the Simulation section;
  `captureSettings` reports `scene: APP.sceneId`.
- `preset-curved.html` deleted; `README.md` and `findings-pitfalls.md` updated;
  `preset_scene_test` now reads `index.html`, asserts `main.js` boots last, asserts the file is
  gone, and drives `setScene('default'|'curved'|'nope')` through the vm instead of the flag;
  `dom_smoke` asserts the panel has 14 buttons and clicks Curved -> Default.

### "Old water curves deleted" — root cause
Two independent display faults, both measured with a 40k default-scene run
(`/tmp/vis_check.js`, speed ranges over main / leftovers / remnants):

| build | main | leftover | remnant |
|---|---|---|---|
| SP=4, as shipped | 0.03..0.24 | ~0.007 (10x slower) | 0 |
| SP=2, routed-respond only | 0.03..0.24 | 0 .. **2.34** | 0 .. 1.25 |
| SP=2, + width seed/floor (shipped) | 0.030..0.222 | 0 .. **0.206** | 0 .. 0.255 |

1. **Remnants were born dark**: `preserveChannel` wrote `speed: 0`, so every retired path
   rendered at the bottom of `SPEED_RAMP` (18,42,82) — invisible. It now snapshots
   `speed` and `kappa` (still never `load`, so the ledger never counts a copy).
2. **Leftovers were 10x too slow, then 10x too fast**: a leftover inherited the parent's
   width while carrying its junction share, so `q/(w*d)` fell to ~0.1 of the through
   channel — dark. Answering its width to its own discharge (the routed `respond`) fixed the
   dimming but opened a second fault: `applyWidth` fills banks by absolute volume, and a
   low-discharge reach has a tiny `wRef`, so `w = wRef + wExcess` reached ~0 while `q` was
   still positive -> `speed = q/(w*d)` spiked to 2.34, which resized the global `maxSpeed`
   until **every** path rendered at t ~ 0.1 — the whole river read as deleted.
   Fix in `refresh`: a `closed` reach the junction drives is seeded once to its own
   reference width (the inherited excess belonged to the channel it was cut from) and is
   never allowed below that reference. Speed is then Manning `d^(2/3)*sqrt(s)/n`, the same
   formula the through channel uses, so leftovers land in the same colour band instead of
   dimming or blowing the ramp.
- Leftovers still docked by `routeFlow` carry flow; an undocked leftover stays at q = 0 and
  renders as the dry oxbow it is (the routing fixture pins that behaviour).

### Numbers after the pass
- 40k `curved`, SP=2: `reaches=20 closed=19 remnants=174 mainLen=479 totalLen=1074`
  (was `reaches=1 closed=0` at SP=4 — the denser channel now meanders far enough to pinch
  necks and keep them as routed leftovers; `cap=0`, ledger `residual -4.6e-13 drift -1.4e-16`).
- 40k `default`, SP=2: `reaches=15 closed=14 remnants=140 mainLen=736`.
- All 19 `experiments/*_test.js` + L0 + `dom_smoke` pass after the pass.

### Next
- Watch the long-run leftover count: 19 cutoffs by 40k on the curved scene is far above the
  SP=4 build (0 by 40k). If it reads as clutter rather than meandering, raise
  `ELASTIC_SCALE` toward the equivalent 0.004 or widen the anti-kink before touching density.

## Seventh pass — does the junction split follow hydraulic resistance?

### Question
Does water distribution between channels correspond to hydraulic resistance built from
length, dH, curvature and width — and did the sixth pass's width work break or
overcomplicate the connection?

### What the node does today (`routeFlow` + `channelConductance`)
`share = C_loop / (C_loop + C_span)` with `C = w·d^(5/3)/(n·√L)` — `LAW.referenceWidth`
solved for Q over one unit of head. Two branches between the same two mouths see the same
node head, so `Q_i = C_i·√dH` and **dH cancels in the share**: the split is already a pure
resistance ratio. `dH` was previously only implicit; it is now in the arithmetic
(`river.js` routeFlow) with the cancellation documented and a flat/adverse node head
falling back to the same ratio rather than inventing one.

Resistance inputs, before this pass: width ✓, depth ✓, roughness ✓, arc length ✓,
**curvature ✗ (only via arc length)**, dH — cancels by construction ✓.

### What was added
`RIVER.BEND_LOSS = 0.5`: `channelConductance` now accumulates the total absolute turn of
the span and prices it at `BEND_LOSS × w` of equivalent length per radian —
`L_eff = L + BEND_LOSS·turn·w`. A curly branch of the same arc now conducts less than a
straight one, which is the form loss a meander makes the water pay for.

Measured effect on the default scene (same seed, 30k steps, one junction tracked over
time): the first junction's share fell 0.0221 -> 0.0162, another 0.2475 -> 0.1929 —
curly loops give up flow exactly as intended.

### Did the sixth pass break the connection? (measured: no)
- `share === C_loop/(C_loop+C_span)` to 4 decimals in every probed junction — the split is
  exactly the conductance ratio, before and after.
- The width **seed** (a cut channel takes its own discharge's width) is the user's own
  principle, low discharge -> small width. The width **floor** at that reference binds at
  0-2 stations out of 13 probed — it is a safety net, normally inactive, and it exists
  because `applyWidth` fills banks by absolute volume, which drove a low-discharge reach to
  `w ~ 1e-35` and `speed = q/(w*d)` to 2.34 (10x the through channel), which resized the
  global `maxSpeed` until every path rendered dark.
- Long-run health (`/tmp/health.js`, default scene, 60k steps, curvature build):

  | step | reaches (open/closed) | junctions | maxShare | throughMinQ | speed | ledger |
  |---|---|---|---|---|---|---|
  | 0 | 1/0 | 0 | - | 2.00e-2 | 0.046..0.180 | 0 |
  | 20000 | 1/3 | 1 | 0.016 | 2.00e-2 | 0..0.281 | 4.6e-13 |
  | 30000 | 1/14 | 5 | 0.925 | 1.58e-2 | 0..0.338 | 4.6e-13 |
  | 40000 | 1/15 | 5 | 0.260 | 1.85e-2 | 0..0.250 | 4.6e-13 |
  | 60000 | 1/24 | 8 | 0.171 | 1.94e-2 | 0..0.214 | -4.6e-13 |

  Exactly one open reach (source to sink) survives with essentially its full discharge at
  every checkpoint, 24 docked leftovers carry their shares, speeds stay inside the through
  channel's band (no ramp blow-up), and the ledger closes to 1e-12. The `maxShare 0.925`
  row was a transient on an internal reach, not the main path; it fell back to 0.17-0.26.

### Fixture
`routing_test` case 5: equal-arc curly vs straight branches (curly conducts less), twice
the arc (conducts less), and two loops on one junction where the shorter, straighter one
takes the bigger share while the through path gives up exactly what the two loops took.

### Open question for the next pass
The absolute discharge is still imposed (source slider + shares); only the *split* is
head/resistance derived. Also, a mouth's waterline does not match the node it docks to:
the probed spans showed `dH_span ~ 0.0000` while the loop beside them showed 0.03, so the
loop's own waterline is not the node head. That cancels out of the share today, but it
means `dH` cannot yet drive the absolute flow — making `Q = C·√dH` at each node would need
the mouth waterlines to agree first.

### Design decision (user): the source is a vent, not a budget
The absolute discharge stays vent-driven — a value on the top river segment that water
takes down the canal — and the junction only divides what arrives, by conductance. A
whole-river water amount was explicitly rejected: it would be global bookkeeping with
unexpected failure modes and no profit. So `Q = C·√dH` as an absolute law is **not**
wanted; `dH` stays where it is useful, in the resistance the split already uses (and it
cancels between two branches of one node anyway).

What exists today matches that and is unchanged by this pass:
- water: `reach.discharge` on the source reach (`feedSources`/`refresh`), propagated
  downstream, split locally at each node — the dip removes exactly the share the branch
  took, so no node creates or loses water. That is per-junction bookkeeping, not a
  global budget.
- the only ledger is sediment/bed mass (`input/eroded/deposited/exported/recycled`),
  which is what the bed needs and is not a water amount.

---

## Eighth pass — small leftovers merge over time (collapsing fragments)

**Question:** "small leftovers with small gaps and weird angles — need to merge points
without glitch — smoothly move and collapse over time. see result geometry — it contain a
lot of intersections now" (Report at steps=60294, Source Q=0.060: `samples=175
wMean=23.83 wMax=113.4 kappaMax=0.870`, `series slope` many `0.0e+0`, ledger
`drift=1.4e-16`).

### Why station-by-station folding cannot collapse a leftover

`collapseFold` was written first: drop the interior station whose chord deviates least, so
every retained station keeps its exact position (a merge, never a jump). It cannot work:

* `remesh` re-splits any span wider than `1.5 * SAMPLE_SPACING` (3 cells at SP=2). A fold
  of a normally-spaced station leaves a ~5-cell span, so the next `remesh` puts a station
  straight back — measured: `n` returned to its pre-fold value between ticks.
* The smoothest fold (least deviation) has ~zero deviation on a smooth curve, so the arc
  barely shrinks either. Instrumented run: `fires=200 folds=60`, arc pinned at `52.0`
  across 25 consecutive ticks.

Folding is only ever a tie between "too smooth to shrink" and "shrinks by glitching".

### What actually collapses a leftover

It merges back into the channel it was cut from. `preserveChannel` keeps the geometry as a
remnant and `render.js` draws remnants in the same loop as live reaches from the same
per-sample `speed/load/w/kappa`, so the line stays exactly where it was — nothing
disappears, no station moves, no jump. `absorbReach` returns the load to the junction.

### Shipped

* `RIVER.COLLAPSE_LEN = 72` (cells of arc; a main reach runs past 300), `COLLAPSE_PERIOD
  = 200` steps, `COLLAPSE_LINGER = 12` ticks.
* `RIVER.collapseSmall(river)` called from `stepRiver` before `resolveTopology`: a closed
  leftover under `COLLAPSE_LEN` counts ticks while it lingers, then absorbs into its dock
  target (fallback reach 0, same rule as `applyJunction`). A leftover over the length resets
  its counter and is never touched.
* Width guard: the respond block and the leftover width seed now require
  `slope >= LAW.MIN_SLOPE` instead of `> 0`. A station whose slope is only positive through
  the floor is a pool; sizing it off the floor asks for a 79-cell channel at q=0.06 (their
  `wMax=113.4` and the 79.1/79.2/79.3 `series w` spikes are exactly
  `referenceWidth(0.06, …, MIN_SLOPE)`). Near-flat stations keep the width they have.

### Evidence (scene=default seed=7 tilt=0.20 noise=0.10 q=0.06, 60k steps)

| | before | after |
|---|---|---|
| step 40000 | 3 reaches / 2 closed (20, 21 st) | 2 / 1 (21 st), absorb=1 |
| step 60000 | 5 / 4 closed (7, 20, 21, 21 st) | 2 / 1 (8 st), absorb=4 |
| segments | 193 | 144 |
| intersections (geometric) | 0 | 0-1 transient |
| kappaMax | 0.727 | 0.905 |
| w mean/max | 11.2 / 25.9 | 12.3 / 26.0 |

Fixture: `topology_test.js` case 6 — a 15-station ring lingers `COLLAPSE_LINGER - 1` ticks
without moving a single station, merges on the next tick with its geometry preserved as a
remnant and mass conserved, while a ring over `COLLAPSE_LEN` survives `4 x LINGER` ticks
untouched.

Not reproduced: the report's `wMean=23.83 / wMax=113.4` and its `samples=175` — the same
seed/scene/q set at boot gives 11-12 mean, 25.9 max, 140 samples. The slider applies
`setReachQ -> refresh(..., true)`, so dragging Source Q after the channel has gone flat is
what sizes stations against the slope floor; the new guard stops that.

---

## Ninth pass — the copy carries every path, and small circuits shrink before they merge

**Requests:** (1) fetch and read the new `prototype/curve/river-central-line-data-view.html`;
(2) "current save data seems not contain all river path. improve it"; (3) "investigate can
we detect small closed cirquits and add some forces that shrink them to center and merge".

### 1. Data view

`prototype/curve/river-central-line-data-view.html` rebuilds a river from a pasted Report:
it integrates `series kappa` into a heading to get the centreline, then offsets banks by
`series w`. Two problems: only one path was available, and curvature integration drifts.

### 2. Report now carries every path

`REPORT.river` wrote only `reaches[0]`. It now emits:

* `river samples=…` first (unchanged first line — `dom_smoke` asserts it), then
  `river reaches=N open=K closed=J`, then `reach r=0 open|closed samples=… dock=…`;
* `series x=` / `series y=` for reach 0 — real station coordinates, so no integration
  drift;
* one `reach r=N …` block per remaining reach with `series#N x/y/w/v`.

Fixture: `report_test.js` pushes a second (closed) reach and asserts both blocks, both
coordinate series and no `NaN`.

The viewer was rewritten to match: `parseReaches` splits `reach r=N` blocks (unindexed
`series …=` lines still fall back to reach 0, so old reports load), `centerline` uses x/y
when present and falls back to kappa integration, all paths are fitted into the canvas
together, one global speed colour scale, dashed centreline + `rN closed` label per
closed circuit. Round-trip checked against a real run: at step 29764 (2 reaches, 1
closed) the report is 9483 chars and the view's own parser returns 2 paths with exact
coordinates.

### 3. Shrink force for small closed circuits

Detection already exists: `reach.closed` (the cut machinery marks it) plus the arc test
`< COLLAPSE_LEN`. What was missing was motion — a small leftover sat at full size until
it merged.

`RIVER.shrinkSmall(map, river)`, called every step from `stepRiver`:

* interior stations only (index `1 … n-2`) — the two mouths are docked on the channel
  and never move, so the dock cannot break;
* displacement toward the circuit's own vertex-mean centre, `SHRINK_RATE = 0.001` of the
  remaining distance per step, hard-capped at `SHRINK_MAX = 0.03` cells/step (sub-cell,
  so the line glides rather than snaps — a bounded force, not a smoothing pass);
* `refresh` after the move, so wl/slope/kappa stay true.

Merge is now size-driven as well as time-driven: `collapseSmall` absorbs as soon as the
circuit reaches `samples <= ABSORB_MAX` or `arc <= COLLAPSE_MERGE = 16`; the
`COLLAPSE_LINGER = 12` ticks remain only as the timeout for a circuit the shrink cannot
finish (2400 steps).

Measured (scene=default seed=7 q=0.06, 60k):

| step | closed leftovers |
|---|---|
| 30000 | n=19 arc=39.0 |
| 30500 | n=17 arc=23.4 (shrinking) |
| 31000 | absorbed (absorb=1) |
| 39000 → 40000 | n=20 arc=35.8 → n=18 arc=22.2 → absorbed |
| 50000 → 51000 | n=15 arc=30.1 → n=15 arc=20.9 → absorbed |
| 60000 | 0 closed, 1 reach, absorb=5, 43 remnants |

Lifetime ≈1000–1500 steps, arc falling monotonically — the collapse is visible, then the
merge happens with geometry preserved as a remnant (still drawn) and mass conserved.
Fixture: `topology_test.js` case 6 asserts every interior station moves inward by at most
`SHRINK_MAX`, both mouths and a over-length circuit never move, then linger → merge →
remnant position → mass.
