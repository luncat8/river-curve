# River implementation review — findings and pitfalls

## Scope and evidence

All three supplied attempts were abandoned after eventual failure. The plans, worklogs, findings and important source functions below were inspected from Git objects; the branch was not switched and historical suites were not rerun. Two isolated reproductions extracted from `e40` confirmed the recycle allocation and split-load defects described below. Local passing fixtures are evidence for only the behavior they assert, not proof that an attempt succeeded. The current plans are design artifacts; this file records branch-specific cautions and reusable methods.

| Supplied commit | Branch identification | What it tried | Value for the current design |
| --- | --- | --- | --- |
| `922e5e54ef84573c8c20ca7f3d6e4fb1273fde32` | `922e5e5`; not an ancestor of the fetched named branch tips; name unverified | Explicit two-bank curves, temporary correspondence spine, a centerline engine for comparison, reach/graph ledgers, and a wet-face mesh | Closest to the current physical-bank model; reusable geometry, transactional and mass ideas; automatic cutoff remained unreliable |
| `0fb49854fc3b15d3017b76deaec694c65172c446` | Ancestor of `b` (`10045ead`); that tip changes only `draft/draft.md` relative to the supplied commit | Central and two-shore modes; paired medial resampling, network links, and a mid-body mixing pool | Good paired-frame, migration-metric and flow-order ideas; legacy width targets/floors, flat routing fallback and destructive junction handling are not reusable |
| `e40e752deedcd95e757f6437e2814c96f0d8788f` | Tip of `plan5`; not an ancestor of the fetched `a` tip (`7944ab2`) | `0.5` single water curve + derived shores; `0.6` growth/live terrain; `0.7` absolute terrain, with derived shores and centerline comparison | Useful bend, endpoint, terrain and headless-loader methods; its shores implementation explicitly refuses mid-body contacts and still has width/curvature caps |

The current implementation target is different: shared flow/GUI first, then parallel modes; a single clean centerline per reach in centerline mode; explicit banks and shore-derived wet-face junctions in physical-bank modes. The historical commits are references, not a merge or an implementation baseline. Paths below are relative to each commit; inspect them with `git show <full-sha>:<path>`.

## `922e5e5` — explicit banks, graph and mesh

### Reusable skills

- `prototypes/spine.js:279–415,418–485`: bounded, monotone bidirectional projection, reverse arc-distance tolerance, fractional segment positions, a spatial-hash crossing check and arc-length output. `SHORE.resampleCandidate`/`SHORE.step` validate into a trial before committing; retries halve displacements. Keep the temporary medial as a correspondence only; it is not a stored centerline in physical-bank mode. The grid must stay tied to arc length when paired samples are sparse: the old fallback doubled `ds` from `0.5` to `1.05` permanently.
- `prototypes/shore.js:143–235`: causal lag plus a centered width-scaled average, and a separate common-displacement stabilizer; local curvature migration is anti-diffusive. The centerline implementation also used an explicit diffusion sweep and constant `ds` (`prototypes/curve.js:80–94,167–248`). Do not replace this with repeated position smoothing, which a later attempt showed can freeze meanders. Keep differential bank motion (width) separate from smoothed common motion (migration).
- `prototypes/river.js:57–140,183–280`: one sediment unit throughout; snapshot the old grid, apply erosion/deposition and advect there, then remap by arc length and renormalize the conserved sum. Scale section erosion/deposition by the accepted retry factor, not just totals; a refused step must leave load/ledger untouched. Do not erode the refilled source ghost. Report absolute residual separately from a ratio that can divide by a tiny income.
- `prototypes/node.js:106–195,213–375`: build replacement geometry before dropping a parent; move sediment only after the graph compiles; restore edge order on rollback; archive parent `sumEro`/`sumDep`. Feed downstream this step's upstream `edge.sent` exactly once, not algebraic `edge.load` plus in-transit mass. Skip self-edges in indegree, and park dead-ring load once in explicit storage. A global ledger measured a bounded `6.38e-3` residual (relative `4.9e-7` at 5k) from section pruning, not routing: remap by integration/coverage if a loaded section disappears, instead of merely interpolating samples.
- `2shores.1-plan.md` and `prototypes/faces.js:46–170,385–453`: face walk takes the ring **predecessor** of a half-edge twin (left side inside); reclaim wall labels after every rebuild; anchor farthest-boundary mouth discovery at the point farthest from the centroid; use paired shore positions at multi-reach junctions (`mJoint = round(max(8, 0.9*wMean)/ds)` in this attempt) so mouth chords are true sections rather than diagonals. Wall-length voting is useful for face identity/transfer, not proof of physical Q distribution. `FACES.route` separates face rates from pool retention; do not add `face.q` to pool totals again.

### Pitfalls / non-adoptions

- `archive/0.2.0-worklog.md:49–91` explicitly disabled automatic shore splices (`RIVER.cutoffEvery = 0`). A synthetic straight splice passed; four natural 10k-step runs produced no neck candidate; a sampled U-neck failed `SHORE.fromCenterline`. A later apparent open-spiral success was corrected: it dropped 143 of 295 bank points (49%), left a 65-point source hole and bridged a 90-degree switchback, not a neck. `SHORE.preserves` must compare to the previous committed end coverage, not the shortened candidate. A true oxbow swaps bank sides; a single spine cannot express it (`inv=161` on a U-neck). An aligned chute is not the same topology. Later graph detach fixtures passed, but do not infer natural cutoff success from those synthetic tests.
- `SPINE.validPair` at `prototypes/spine.js:279–289` rejects `width === 0`; `SHORE.validate` and `SHORE.setQ` also reject/scale based on that path. Current zero separation is valid contact, not a positive-width floor. Keep contact geometry separate from the no-flow hydraulic state, and do not import the old `Q`-dependent depth or ratio-based Q rescaling as the current fixed-depth/delta-width baseline.
- `TOPO.popLoops` (`prototypes/topo.js:478–514`) removes dry small closed chains; `TOPO.relax` uses the soap `2π/degree` (120° at a Y) as an equilibrium. Do not transfer either to river history or physical junction angles. Fable/Gemini prototypes are separate references and do not implement river flow, sediment or erosion.
- `prototypes/river.js:57–79` and `findings-pitfalls.md:120–122`: pruning a loaded section lost a bounded constant, and a remap that renormalizes surviving samples cannot recover mass from a section that has vanished. Treat this as an open conservation pitfall, not as an acceptable baseline. `FACES.transfer` allocates maps/arrays while rebuilding; reuse scratch and run topology only when dirty if borrowing the algorithm.

## `0fb4985` — paired shores and mid-body contacts

### Reusable skills

- `plans/0.2-plan.md` and `curve.js:74–110`: interpolate both shores at the same medial arc parameter `(j,t)`, not independently; `water.js:66–77,160–174,188–204` derives the medial and applies a width-rate half to each shore. `law.js:8–24` separates width balance from migration. A sign/mirror fixture must show the same physical outer bank, and a pure migration fixture must preserve width. Independent left/right indices still drift in more general bank geometry; prefer the current temporary-correspondence design rather than assuming equal index is sufficient.
- `curve.js:142–184` and `findings-pitfalls.md:5–25`: a causal downstream lag is required for translation; local `m ~ k` is in-phase (grows/flattens rather than translating). The reported clean-sine migration was `7–16 px/100s`; a coarse single bend has no inflection pair and autocorrelation reports `0`, so measure wavelength from inflection spacing and signed translation from detrended cross-correlation. The `n < 3` guard prevents `theta[-1]`/`0*NaN` from spreading through resampling.
- `river.js:243–275,593–629` and `plans/0.5-plan.md`: fixed-point Q propagation (one array-order pass left chained pools at `Q=0`), normalized slope×mouth-width shares, and cycle/shared-reach guards are useful ideas. At the current requirement, a flat head must retain rather than use the old width-only fallback; a physical junction still comes from shores rather than a standalone node.
- `water.js:29–63` re-derives speed on post-apply widths before transport. `river.js:170–200` fixes a sub-grid advection bug (`advArc[j] > s`, not `advArc[j-1]`). Validate this with a seeded blob that moves less than one grid spacing, and use the same width and `v` for transport and its mass weights. `archive/gui.1-worklog.md` also found that a Q slider must sync existing sources and that a renderer must recompute metrics per reach; global `wtr`/`geo` scratch otherwise draws the last river's data for every river.

### Pitfalls / non-adoptions

- `plans/0.2-plan.md` explicitly said mid-body crossings exchange no Q; `plans/0.5-plan.md` reversed that to a mixing pool. `river.js:517–591` implements the latter but `riverMakeJunction` discards B's duplicate interior without explicitly transferring its suspended section load; `riverTrimOuts` drops short tails and `riverCascade` removes unsupplied reaches. The current requirement is to preserve water/history and transfer all affected load once, not delete curves or load to simplify topology.
- `river.js:593–629` falls back to width alone when all head drops are zero, contradicting current flat/no-uphill behavior. `water.js:176–185,206–221` has hard central width limits `[3,40]` and a physical floor of `1`; `curve.js:163–183` clamps/saturates local curvature; `law.js:15–24` also has a `0.2` turn floor in its default/other branch. Do not import these. `findings-pitfalls.md:7–10` also documents that `thr_e=0` settled wider than `w_eq` and a depth cap silently changed `w_eq`; these are historical width-target behaviors, not current acceptance.
- `archive/0.2-worklog.md` reports a `21%` ledger error on `noise1-loop`: moving-grid resampling was not flux-form. Passing straight mass fixtures (`ledger_err <= 0.00003`) and `0.5` junction tests do not establish moving-grid or real-network conservation. The `0.3` gas and `0.4` wet-body plans are design material; `water.js` dispatches only central/shores at this commit.

## `e40e752` / `plan5` — derived shores and growth

### Reusable skills

- `spline.js:94–189`: total turn and arc length across a whole same-sign bend run; causal lag is a separate stage. `channel.js:282–335` smooths the **displacement field**, not positions; earlier position smoothing froze sinuosity at `1.000` vs `1.196` without it. A gain that recovers past its reference is unstable; historical seed 3 reached sinuosity `2.64` with 63 cells of amplitude in 3k steps when gain peaked at the reference. Keep a monotone tight-side taper and test weak/strong seeds separately; the historical `10` widths stalled, `5` produced a neck, and a `GROW_WAVE` amplitude of `4` beat migration zigzag whereas `1` froze at about `1.029`.
- `terrain.js:149–239` measures fractional cell cut/fill from stored float deltas; `hydro.js:91–115,260–286` uses Kahan summation and sender-side, not receiver-side, CFL transfer; `graph.js:332–344` separates explicit terrain regeneration from watershed reset. `channel.js:178–235,305–335` highlights endpoint width response and a bed guarantee after displacement/resampling. `graph.js:543–635` guards growth from attaching to its own junction; `contacts.js:218–272` transfers staged boundary load through split. Treat these as implementation patterns, not a claim of final success.
- `experiments/harness.js:8–20`: load classic scripts in page order and one shared function scope; the historical finding reports `0.5 ms/step` vs `7.5–8.7 ms/step` for separate VM contexts. A real `file://` browser pass remains distinct: `archive/gui.2-worklog.md` left clipboard, URL restore and mobile checks open. The commit uses per-file IIFEs in several sources, unlike current `AGENTS.md`; borrow methods, not that architecture. Its findings also flag the browser binding for `<canvas id="canv">`: do not declare a colliding top-level `let`/`const`.

### Pitfalls / non-adoptions

- `contacts.js:182–211` explicitly returns `false` for non-centerline mid-body contacts. The `0.7.1` plan says shores are the only geometry and no guard is needed; this does not implement physical-bank junctions or prove distant/offset shores cannot cross. The commit's `channel.js` derives shores from a single centerline and width; that is not a replacement for the current explicit two-shore model. The 0.7 braided/tidal plans are not implemented as separate modes at this commit (`createChannel` recognizes only centerline vs shores).
- `hydro.js:126–147,240–257` and `channel.js:338–345` impose curvature-dependent width/radius caps, a `1.6×` nominal cap and a positive minimum width; `bendCurvature` saturates and reverses `kappa` past a cap. The current plan forbids width caps and local curvature saturation. Deriving opposite shores at each station is not proof against distant/self crossings; `experiments/harness.js:30–48` also skips low-width stations, so it is not a zero-contact acceptance fixture.
- `graph.js:684–701` has a directly reproducible recycle bug: `allocated += node.loadIn` adds prior staged load to the current allocation, then the last source receives `totalOut - allocated`. A minimal evaluation of that exact function with two Q=1 sources, prior staged load `1`, and current sink export `2` returned `2` instead of `3` (`[2,0]` instead of `[2,1]`). Track only this export's allocation separately from staged load; if no source is active, retain pending export instead of discarding it. The commit's `sourceFeed` default is `loop` and it also exposes `graded`; the current GUI is `clear | Recycle sink sediment to sources`, clear by default, with no graded option.
- `contacts.js:237–261` interpolates `nodeLoad` and writes it to **both** child endpoints for an interior split. A minimal evaluation of the historical function on four unit-load stations produced two three-station children (`6` total instead of `4`). `graph.js:846–850` rebaselines `graph.initialMass` after a contact; that can hide a transfer defect in a drift metric. Partition/transfer a shared section once and assert absolute mass before/after a topology change without rebaselining it.
- `channel.js:139–175` manufactures a `1e-3` downstream surface drop even when terrain is flat; `surfaceGrade` clamps to `1e-5`; `hydro.js:60–82` also floors grade and has a depth/width clamp differing from `channel.updateDepths`. Do not infer real downhill flow from a numerical epsilon or maintain two hydraulic formulas. `graph.js:507–529` scores global `−slope·py` rather than actual noisy local descent; `0.7.0` itself reports 25 of 224 stations ascending under the earlier detrended convention. Preserve one consistent elevation/head convention, and do not adopt the global-score shortcut without a no-uphill terrain fixture.
- `channel.js:182–199` calls `terrain.carveBed` once using the centerline's `need` and a weighted delta; `terrain.js:207–239` does not directly enforce `hBed` across all cells. The available `terrain.carveCrossSection` is not called in `channel.js`/`hydro.js` at this commit. A wet-bed guarantee must test the band rather than infer it from a call or from a centerline sample.
- `archive/0.6.0-worklog.md:29` flagged that the earlier `hydro.bendScales` comment claimed `tanh(curvature×width)` while code used `tanh(2*width)` (constant left bias). The function is absent at `e40`'s `0.7` hydro version, so this is an earlier warning, not a claim that the exact defect still exists at `e40`. `0.7.1` also uses a width cap and `contacts.applyContact` refusal; its reported 30k bit-exact ledger does not establish current requirements or natural junction behavior.

## Fable prototype — methods worth borrowing (`claude-fable-5.2-xhigh/src/sim/Sim.ts`)

The Fable prototype is the primary curve/topology reference (see `plan.md`). Its constants are for soap films at UI scale; borrow the operators and their order, not their values.

- Topology order in `Sim.substep`/`frame`: integrate (over-damped, friction threshold, speed cap, internal displacement clamp of 3 px) → `collide()` (node-on-edge weld using a spatial grid, snap to endpoint within 4 px, split at the projection otherwise) → `remesh()` (split edges longer than `H_MAX` with a 4-point cubic midpoint whose offset is clamped to 20% of the segment; merge edges shorter than `H_MIN`, skipping wall-wall) → `resolveCrossings()` (segment-segment sweep in the grid; split both at the intersection parameter and merge the two new nodes) → `rebuildFaces()` only when dirty, checked every 4th substep and at frame end. This order — weld, then spacing, then crossing safety net — is what keeps the graph planar without deleting geometry.
- `mergeNodes(p,q)`: keep the higher-degree node's position (average only when degrees match or both <3); when a merge creates two edges between the same pair, fuse them and choose the surviving `eL`/`eR` from which side of the surviving edge the removed node lay; re-raise each incident edge's rest length to at least its current length so merging does not inject tension; report `dirty` unless the nodes were already adjacent.
- `nextHalf`: at degree 2 next is the other edge; at degree ≥3 pick the edge whose outgoing angle is immediately clockwise from the twin's, walking clockwise around the vertex. The face walk needs exactly this ring successor/predecessor; a wrong turn direction either leaks faces into the outer boundary or merges two bodies.
- `rebuildFaces()`: collect positive-area loops as cells, attach negative-area loops as holes of the smallest enclosing cell (point-in-loop test), compute inheritance weights from the old `eL`/`eR` labels along each new boundary by edge length, normalize each old label's total claim so state is conserved, give the largest heir the old id (free the rest), give brand-new cells fresh state. Off limits for rivers: the global `boxArea/total` renormalization, sliver gas leakage, and popping a film whose two sides carry the same cell.
- Face loops are cached against a topology counter (`loopTopo === topo`) and recomputed only when topology changes; the face fill uses even-odd on all loops (handles holes).
- Integration caps: dry friction threshold so resting shapes hold; separate `V_MAX`, tip retraction speed and an angle-relaxation speed cap `V_ANG_MAX`; per-step displacement clamped to 3 px so a fast brush cannot tunnel a film through another. For rivers the analogue is a per-step displacement/velocity cap, never a width or curvature cap.
- `splitEdge(e,t,x,y)` splits both the geometry and the `erest` rest length proportionally (`rest*t`, `rest*(1-t)`), and carries `eL`/`eR`/`ewall` to the new edge. If river sections carry per-section state besides sediment (historical markers), split it by the same parameter, not all-or-nothing.
- Cursor/scratch discipline: all hot loops use preallocated typed arrays (`vx,vy,ex,ey,ux,uy,lx,ly`), a reusable bucket grid (`gstart,gcur,gitems`) built in two passes counting then filling, and free-id lists for recycled nodes/edges/faces. This matches the repo's no-hot-path-allocations rule.
- UI details from `App.tsx`/`render.ts`: aspect-preserving fit with `dpr = min(devicePixelRatio, 2)`, pointer mapping from `getBoundingClientRect` into world units via the same scale/offset, `setPointerCapture` on pointer down, `preventDefault` on wheel/context/aux click, hover-face locate for the status readout, and a lite-quality render fallback (squares instead of arcs for dots) when FPS is low. Follow repo layout instead: settings go on the right, below the canvas on narrow screens.

## Gemini prototype — optional extras (`gemini-4-hydrogen-xhigh/src/sim/`)

- `topology.ts`: sort outgoing half-edges at each vertex by angle, then link `next` as the predecessor of `h.twin` in that cyclic list — the same ring walk as Fable, a useful independent check of the turn direction. Nested loops are resolved by sorting positive cycles smallest-first and recording a parent; cells below a minimum area are dropped (do not copy the drop for river history).
- `remesh.ts`: `adaptEdgeLengths` caps split/collapse counts per step (28 splits, 20 collapses) to bound frame cost, uses hop-neighborhood exclusion before a collapse (so a collapse cannot fold nearby geometry), and rejects unsafe collapses. A per-step cap is worth borrowing for the river remesh when point counts are large.
- `cleanupDrainedCells` deletes standalone small loops with low gas — off limits for river oxbows/history. Acute degree-4 contacts as two Y junctions remain optional, not a river default.

## How the current plans changed

- Shared flow/GUI: explicit units, source/recycle ownership, no flat fallback, Q-decrease reference delta (not ratio), separate geometry/flow and browser/headless validation.
- Centerline and tight-angle: one clean path; causal lag and displacement filtering; run-based turn gain; signed translation and inflection-based wavelength rather than sinuosity alone.
- Two shores: monotone paired positions, zero-width contact, prior-coverage checks, retry/transaction/section-pruning mass, mouth geometry and face-rate vs pool-storage separation.
- Water body/spline/erosion: local water profiles, disconnected pits and residual state; independent path/contour IDs; measured terrain mass without double-booking; no false wet-bed or width-target guarantees.
- Gas: reference-state calibration and explicit gas vs water units; no width-only flat fallback or gas renormalization to conceal conservation errors.
- Second review pass (after inspecting the three implementations against the Fable prototype):
  - `plan.md`: Fable's topology order (integrate → weld → spacing → crossing sweep → dirty-only face rebuild), parallel-edge fusion keeping side labels and the higher-degree node's position, fixed-point junction discharge across chained faces, run-based tight-angle turn, displacement-only smoothing, width relaxation kept out of the mass ledger, measured terrain deltas with monotone surface profile and separate regeneration vs reset.
  - `plan-flow-gui.md`: recycle feeds the same step's sink export once and tracks this export's allocation separately from staged load; structural changes transfer staged load once and shared-section load once; fixed-point junction Q; sender-side sub-cycled advection with sub-grid blob test and resample renormalization guard; pruned loaded section must transfer; canvas pointer mapping/DPR/pointer-capture and the DOM-id global collision note; `D <= load` and width-change-is-not-terrain assertions.
  - `plan-central-line.md`: explicit anti-diffusion stabilizer (diffusion sweep `k <= 0.25` or 2-pass convex displacement Laplacian `alpha 0.25`), Fable curve-stability operators as displacement tools (clamped cubic midpoint subdivision, 4th-order smoothing, tangential equalization, sharp-only anti-kink), fixed arc spacing, `n < 3` zero-curvature guard, and a seed-strong-enough fixture for migration.
  - `plan-two-shores.md`: full Fable topology pass order and guards, spatial-grid node-on-edge/crossing primitives, the `922` bidirectional bounded projection + reverse-tolerance + scratch-validate + previous-coverage contract, paired `(j,t)` alternative, concentric-bank curvature bias and limb-alignment rule, conservative face-state transfer by wall length with fresh initial state for new faces and farthest-centroid mouth ends, per-step trial/halve-commit with per-section erosion/deposition scaling, spine-resident sediment step order with source ghost, archive parent history on rollback, and the warning that `e40`'s centerline contact path is not a physical-bank junction (natural necks failed historically).
  - `plan-gas-pressure.md`: area floor only for the pressure division, conserved gas as a ratio (no per-step renormalization; explicit ambient term if open), velocity/displacement caps instead of pressure caps, Fable geometry kit restricted so it cannot alter gas amount, wall-length/area-share transfer to heirs, no dry-film popping of history-carrying water.
  - `plan-water-body.md`: no manufactured epsilon drop, coarse-to-fine convex contour smoothing, band bed-guarantee with measured cut booked before advection, float-rounded waterline plus one ulp, `sum(heights)+sum(load)` invariant, regeneration vs reset semantics and live noise preserving bodies.
  - `plan-spline-contours.md`: centripetal Catmull-Rom with clamped midpoint, 2ds curvature stencil with `alpha = ds/(2.5w+ds)` lag and run-based turn, width response not double-booked as erosion, topology-neutral reanchor carrying load by coverage, seed-strength and sub-grid-blob/interior-split acceptance.
  - `plan-erosion.md`: width response not erosion, deposition capped by load present and only measured fill booked, pre-move-grid advection then remap, the float-sum invariant, dynamic-bed E1 monotone surface with `bedNeed` fold on the whole band.
  - `plan-tight-angle.md`: squared `(1−u)²` elastic taper reaching zero and the `κ(1−(κ/κ_cap)²)` stall with `κ_cap = bendRef/max(run,3w,12)`, sine-law runaway warning, run-based measurement, `bendRunWidths ≈ 10` default with cutoff consequence, zero-turn gain 1.
  - `skills/river-validation.md`: contact weld/sweep primitive fixtures and face-state conservation after rebuild, rejected-step byte-identity and half-retry per-section scaling, terrain float-sum and waterline-ulp fixtures, monotone profile/flat-ground checks, chained-face fixed-point Q and retention checks, seed-strength and weak/strong migration fixture, operator-isolation advice.
  - `findings-pitfalls.md`: added Fable and Gemini method inventories (topology order, `mergeNodes` fusion rule, `nextHalf` ring walk, `rebuildFaces` inheritance and holes, topology-counter caching, integration caps, split-edge state, scratch/grid/free-list discipline, UI pointer/DPR details, Gemini per-step remesh caps and hop exclusion) with the off-limits items restated.

Reusable fixture procedure: [River geometry and ledger validation](skills/river-validation.md).

## Central-line erosion and sediment saturation (2026-12-15)

The earlier bank-footprint diagnosis treated `sample.w` as a physical channel width. That is incorrect for this mode: central-line mode has one curve; width is hydraulic state, not a rendered pair of shores. Do not position terrain edits at `±w/2` or use a width halo as a physical boundary. The terrain-edit band is one cell wide centered on the curve, split into two half-cell strips; the renderer draws only the curve. Angle-of-repose soil relaxation is optional and stays off until a profile shows it can fit the frame budget.

The old curvature-only law made a straight reach permanently static. The revised central-line sediment exchange uses current section saturation `s = clamp(load / (capacity·ds), 0, 1)`: clear water (`s=0`) erodes both sides symmetrically, half-capacity (`s=0.5`) has no straight-flow exchange, and full capacity (`s=1`) suppresses erosion and drives deposition on both sides. Curvature retains an outer/inner-bank exchange to create migration around the neutral point. Source sediment fraction is an external input and must be included in the mass ledger. Capacity is a transport/material amount, never a geometric width.

The single-cell band resolves the reported off-curve terrain edits, but its geometry is not a two-bank model and must not be described as one. The half/full-saturation fixtures and `experiments/sediment_capacity_test.js` isolate the new behavior; `experiments/erosion_visibility.js` provides a long-run view of width state, centerline travel and ledger closure. If the hydraulic width state grows, do not confuse that with the displayed terrain footprint or claim that a physical channel has widened.

## Width view and sediment bottleneck (2026-12-15)

- The width-as-color view is a normalized hydraulic diagnostic, not a bank outline. It maps each section's `w` against the widest section on the current reach; it is useful for spotting local width collapse/flare, but absolute width remains available in `sample.w`.
- A 12,000-step boot at source sediment 50%, capacity 0.1, erosion rate 0.01 and tilt 0.05 had centerline travel 3.1 cells (noise 0.01) and 1.6 cells (noise 0.1). About 30–39/61 sections had `Q=0` at the end; these pooled/blocked sections cannot advect load or erode (`speed=0`). Reported suspended load was 63 and 1320 respectively, with local maxima 30 and 1057 against a typical per-section capacity near 0.4. Much of the apparent sediment is trapped in no-flow sections, not moving downstream.
- The dominant migration limiter is the small curvature drive (`ERODE_RATE 0.01`, `|κ| ≤ 0.08`) combined with a large symmetric exchange (`Σ|dnL+dnR|` ≈ 287–324 versus asymmetric displacement sum ≈ 67–79). When water reaches a flat/adverse section, Q is set to zero, so the centerline loses the speed factor that drives migration. Next investigation should separate pool retention from mobile suspended load, then decide how the existing monotone waterline can route flow through those pools without violating no-uphill flow.
- Arc remap has two coordinate grids: sample positions stay at uniform targets `s·spacing`, while mass boundaries lie at midpoints. Using midpoint boundaries as sample positions halves the first spacing and repeatedly concentrates mass at the source endpoint. Keep the two grids distinct; `sediment_capacity_test.js` checks uniform concentration through a count-changing remap.

## Pooled flow and retained sediment (2026-12-15)

- Pooling self-reinforces: deposition at the inner bank raises ground until the section has no fall left, the running-minimum waterline pins that section's surface at the upstream level, slope goes flat, and `Q=0` traps that section's load. The load it keeps can no longer advect or erode, so the next section down does the same. At 12k steps (noise .1) 30–39 of 61 sections were stuck and 1319 of the 1332 suspended mass sat in them; only ~1 was mobile.
- Three independent defects produce it; fix all three together. (1) `advectReach` drained mass by `v·dt/ds`, but section mass spans the midpoint-to-midpoint length (`WATER.sectionLength`): the end sections are half-span, so the source drained at half the rate its own concentration demands, stayed saturated, deposited on itself and narrowed until `v = Q/(w·d)` exploded (w → 0.0002, speed 900–2000). Use the span for both the CFL cap and the sender fraction. (2) One section at `Q=0` was enough to stall the chain; discharge is a reach property and only needs the reach head (`wl[0] − wl[last]`) to be positive, so pooled sections keep it. Flat local slope must not zero Q. (3) Inner- and outer-bank strips were both placed on the same two cells: `buildFootprints` built `fpInL` on the +n strip and `fpOutR` on the −n strip, and the deposit booking subtracted the same `dnL`/`dnR` side the erosion had just added. A bend therefore eroded and filled its own strip instead of moving material across the centerline. Make `fpInL`/`fpInR` aliases of `fpOutL`/`fpOutR` and pick inner as the opposite sign of curvature.
- Do not cap the deposition target at the waterline to cure dry crests: with `BAR_HEIGHT = 0` the fill cost is zero wherever ground sits on the waterline, so deposition stops and the exchange dies (eroded .7, deposited .3, travel .08 cells). The bar height is what gives deposition a cost. Accept dry crests on the deposited bank as visible bar topography.
- Residual drift after the three fixes is ~1e-16 relative; pooled-flow and side fixtures live in `initial_bed_test.js` and `sediment_capacity_test.js`.

## Meander speed and width booking (2026-12-15)

- After the pooled-flow fixes, a 12k-step run at noise .1 moves the centreline 0.67 cells mean / 1.80 max; sinuosity stays 1.0075. Migration exists but is ~100x below visible.
- Per-step ingredients on a seeded S bend (`|κ| ≈ 0.05`, gain ≈ 0.2): bend drive `|κ|·v·step·ERODE_RATE` ≈ 1e-6, footprint cost ≈ 0.1 (strip area `ds·STRIP_DEPTH` times reserve 0.05), so eroded `dn ≈ M/c ≈ 1e-5` cells/step. Deposit budget `DEPOSIT_RATE·factor·step/v` gives shrink `spent/(d·ds)` ≈ 1e-4 cells/step. Centerline displacement `(dnL−dnR)/2` is deposit-dominated at ~1e-4 cells/step.
- Levers measured (12k, noise .1): global `ERODE_RATE` 0.05→3 raises travel to 1.4–3.1 cells but width mean balloons 15–27 (`wMax` 36–91) because the straight exchange widens too. Elastic `TURN_MAX` 200°→400–800° changes nothing (latMean 0.60–0.61). Deposit rate ×10 alone doesn't help until the bend drive rises.
- Bend-only scale ×100 gives latMean 1.93 / latMax 4.57, wMean 9.3 (boot 7.35); ×300 gives 3.84 / 8.49, wMean 11.8. Width still drifts up because erosion widens a side by `dn` while deposit narrows by `spent/(d·ds) = 0.5·dn` for a half-depth strip (strip cost = `STRIP_DEPTH·ds·reserve`); booking the shrink at `STRIP_DEPTH·ds·d` removes the 0.5 mismatch and holds wMean 5.6 at ×100.
- Heightmap locality after 12k steps (noise .1): 652 cells changed, 640 reserves, max `|Δh|` 0.079, no NaNs; farthest edited cell is 2.96 cells from the nearest sample (strip half-span `ds/2` along the tangent), all edits stay inside the centerline band.
- Probe tooltip hit-testing must use `RENDER.fit` exactly (the same scale/offset as the draw) or the reported cell drifts from the cursor; `sample.ds`/`wl`/`slope` are only current after `RIVER.refresh`.

## Bed dig tilt and meander drive (2026-12-15)

- `BED.grade` subtracted the global tilt drop per cell (`tilt/(ny-1)`) while `bed[k]` was compared against `MAP.ground`, which already contains `tiltAt`. The tilt cancelled: the envelope became a running minimum of stored raw height, so any path that climbed the noise field was cut down to its previous raw minimum. At seed 7, noise .1, tilt .05 this pinned 1,124 of 2,471 dug cells below raw 1e-4, and the bed read as a trench at zero while the terrain kept its tilt. The envelope needs only the `MIN_GRADE` floor; live ground carries tilt.
- Validation after the fix: same map dug 2,439 cells, cut volume 23.3 (was 30.2), 48 dug cells below raw 1e-4, valley depth p50 0.0324 (was 0.0347) and waterline samples all descend with positive slope. A cross-seed matrix (6 seeds × 5 noise × 5 tilt × 2 source rows = 300 cases) shows no dry or flat boot samples, the same worst case as before (one dry sample at seed 11, noise .01, tilt 0 — pre-existing flood-plain dip).
- The bend-only drive scale is a separate law constant (`BEND_DRIVE_SCALE = 100`) applied in `WATER.erodeReach`, not inside `LAW.erosionDrive`: the drive formula keeps its `|κ|·v·step·ERODE_RATE` contract for fixtures, and the symmetric straight exchange is unscaled (scaling `ERODE_RATE` widens the hydraulic state to `wMean` 15–27).
- Tooltip layout is two columns (key left, value right) fed from a reusable row array so per-frame allocation stays zero; the live tilt row and the `|grad|` slope angle make a flat tilted plateau read as its nonzero angle instead of a near-zero magnitude alone.

## Tilt units, map views and curvature sliders (2026-12-15)

- Tilt belongs in height units, same as the noise amplitude: `MAP.tiltAt = A·(1 − 2·row/(ny−1))` (default `A = 0.2`, was a 0…0.05 drop-to-zero ramp). Before, the slider read 0.05 as a total top-to-bottom drop, which was neither the same scale as noise nor centered: the top got all of it and the bottom none. Now the top row is `+A`, the bottom row is `−A`, mean zero; the per-row drop is `2A/(ny−1)` (0.2 → 1.57e-3, 0.0449°). Remember the bottom row's ground is negative (minGround −0.16 at A = 0.2) and the Total map view maps `[−A, 0.15+A]` accordingly (clamping negatives washes the tilt out).
- Curvature response: the bend drive peaked at raw `|κ|` with no upper limit, so very tight bends kept eating the bank. `LAW.bendCurvature` is linear to `CURV_OPT` (0.02) and then a squared taper `opt·(1−u)²` to zero at `CURV_LIMIT` (0.1); past the limit it is exactly 0. Both live on sliders and the panel clamps `opt < limit`. The straight exchange and `LAW.erosionDrive`'s contract are untouched (the scale lives in `water.js`, as before).
- The renderer's bilinear probe now derives ground via `map.groundAt` (same `tiltAt`), not a private tilt formula; a fixture stub that computes its own `groundAt` must match the antisymmetric ramp or probe tests drift.
- Copy buttons: `report.js` owns two plain-text reports (settings, river series + ledger) and a clipboard write with a `textarea`/`execCommand` fallback for `file://` (the async clipboard API rejects outside secure contexts). `main.js` flashes the label on click so the copy is visible.

## Disjoint deposit strips, volume width and the clear-water default (2026-12-15)

- `RIVER.section` aliased `fpInL = fpOutL` / `fpInR = fpOutR` (one pair of half-cell strips), so a section eroded and deposited the same cells: at boot 372 of 1064 same-sample left/right strip cells overlapped and a leading sample eroded and filled its own cell every step. Outer strips now stay on the centreline (`start = 0`) and the deposit strips sit one cell farther out on the same bank (`start = 1`, same half-cell depth), skipping every cell any outer strip of the reach already owns (reach-wide `Uint32Array` mark with a stamp). Result: zero same-sample outer/inner overlap, zero same-step cell edited by both carve and fill over 3000 steps on the default and preset scenes, deposit strips cover ~0.6 of the full strip area (they skip the outer cells). Update fixtures that asserted `fpIn === fpOut` or that inner strips carry full `ds·STRIP_DEPTH` area.
- Width booked from the geometric bank move (`Δw = dnL + dnR`) while erosion and deposit used different cost units: erosion widened by `dn` (geometric), deposition narrowed by `spent/(d·ds)`. Deposit on the inner bank only ever narrows when the fill spend outruns erosion, but bend drive is lopsided (erodes one side, deposits the other), and a 30% clear source leaves erosion behind: width inflated from 7 to 600+ cells over 60k steps while saturation collapsed from 0.65 to 0.43 and speed from 0.06 to 0.013. Booking `Δw = material/(d·ds)` on **both** erosion and deposition (`dwL`/`dwR` accumulated alongside `dnL`/`dnR`) fixes the mismatch: preset 30% clear 60k keeps `wMean` 5.9–6.6 while centreline travel keeps growing (mean 10.6 cells from the initial curve), ledger drift ~1e-15.
- A zero-cost footprint is not free: `LAW.displacement(dnMax, M, 0) = dnMax` (fixture contract) and `MAP.advanceCost` returns 0 once a cell's reserve is exhausted and its head is zero. A gate that returns early on `cost == 0`, or zeroing the reserve-based cost, does not help the width runaway — measured identical results with/without, because every `dn > 0` call was already material-backed (`material > 0`). Do not retry gating zero-cost displacement as a balance fix.
- Source sediment default is 30% clear water (was 50%): at 50% clear the reach is near neutral (saturation ~0.99, straight exchange stops) and migration stalls after ~1k steps; at 30% clear the bent sections keep eroding and the centerline keeps moving (preset 30k mean travel 7 cells, wMean 6.0). Loop mode should close the basin: with `recycle: true` the source gets **no** fresh slider input (`sourceWant = 0`), only the sink export fed back; seeding a loop reach with `seedSediment(river, 0)` starts it clear. Loop at 30% with fresh input saturates to `sat 1.0`, w 2.5 and stalls (travel stops at 5.5 cells) — do not feed a loop from the slider.
- The curved test scene is picked in the panel (`UI.segment` Scene -> `setScene(id)` -> `APP.sceneId` -> `buildWorld`); `window.RIVER_PRESET` only seeds the initial selection. The scene itself: `BED.curvePath(map, 16, 120, 0.2)` (sine, amplitude 16, wavelength 120, source drop 0.2) then `BED.dig(map, path, RIVER.BAND)`. Boot curvature max ~0.047, raw mean ~0.021 (centres on `CURV_OPT 0.02`). Raw 0.024–0.052 sinusoids all migrate (mean 7–8 cells by 30k) but `amp 12, wave 140` sits mostly below `CURV_OPT` (eff mean 0.007), so prefer the slightly tighter S. `BED.curvePath` must push the cell below and then walk horizontally (`lastX` from the previous row) to stay 4-connected without duplicate cells.

## Centreline-adjacent footprints and the wet-edge stall (2026-12-16)

- Positioning cut/fill strips at the virtual wet edges (±w/2, fill one cell inboard) detaches terrain edits from the drawn curve as width grows: after 41k clear-water steps the footprint cells sat up to 7.8 cells from the curve (baseline GUI scene: 9.2), and in strong-erosion scenes the two flanks' strips merge into a detached ring that crosses itself — the reported "erode far away and finally intersected". Width is hydraulic state and must never position an edit: cut strips start at the curve (`start = 0`, the two halves tile the one-cell centreline band) and fill strips one cell out (`start = STRIP_DEPTH * 2`), which keeps the two bands cell-disjoint for any sub-cell curve position.
- The meander stall had three cooperating causes; fix all three together. (1) Width booked `material/(d·ds)` including virtual reserve, so in-channel carving (head ≈ 0, reserve only) inflated width with no visible cut: wMean 11 → 20 over 41k steps, speed ∝ 1/w fell with it, every drive ∝ speed decayed, and travel per 5k window fell 7.8 → 1.4 → 0.5. Booking only the visible cut/fill (a virtual carve deepens the bed; it does not widen the channel) holds width — flat scene 5.97 → 5.99 over 12k. (2) At the wet edge the fill cell targeted the eroded outer strip (≈ waterline), so deposition had no headroom (eroded 17 vs deposited 1.7 per 5k window); one cell out it targets the untouched old bank and spends again. (3) The fill cell sat between the curve and the erodible strip, so when the strip later cut to the waterline the filled cell remained as a pillar above the trench — the reported deposit hill above the old bank. With erosion owning the curve pixels and deposition the next pixels outward, a cell is cut before migration can carry a filled cell's target past it, so no pillar can form.
- `RIVER.remap` sized its scratch with `scratchFor(n)` for the old station count while a stretched reach remaps to `m > n` stations: out-of-bounds `boundary`/`mass` reads return `undefined`, `samples[s].load` becomes undefined, `massOf` returns NaN, and the `total > 1e-12` guard silently skips the renormalize — the ledger leaks exactly the eroded mass (drift −3.6e-3 at 5k steps) while every per-step load balance still closes. Symptom: `eroded − deposited ≠ suspended + exported`. Compute length and `m` first, allocate for `max(n, m)`.
- Under a sediment-rich source the old layout left curved sections nearly frozen (bend drive ∝ (1−sat)) while deposition asymmetries wandered the straights. With adjacent footprints and stable width, curved sections out-move straight ones at both 0.3 and 0.8 source (fixture margin ×1.5 over 5k; long-run 20k at source 0.5: curved 20.7 vs straight 16.1 cells/sample, where the baseline stalled at ~1).

## Close-segment collapse and stale joints (2026-12-17)

- `sample.joint` was set in `insertVisit` and copied in `cloneStation`, but never cleared when `cleanCut`, `absorbReach`, or `absorbDegenerate` removed a loop: orphaned joints disabled `WATER.elasticReach`, blocked `RIVER.foldable`, forced repeated `detachCut`+`absorbReach` cycles, and hid nearby segments/crossings behind `JOINT_R`, `TOUCH`, and `mid.joint && mid2.joint` (causing pinned `150°` hairpins at step 21466 and uncollapsed same-cell crossings by step 23000). `RIVER.releaseStaleJoints` now clears every `joint` and orphaned `bond` not backed by a live bonded pair (within `BOND_R`) or a live docked mouth (within `DOCK_R`) and remeshes released reaches inside `resolveTopology`.
- `RIVER.WELD` is now `Math.SQRT2` (one heightmap-cell diagonal) so two non-adjacent segments sharing a single cell cannot stay separate; `findTopoWeld` skips non-reversing endpoint-to-endpoint `iB === iA + 2` pairs (`dot > 0`, owned by `remesh`) and fixes `hit.tB = g1 / (g1 - g2)` on straddling crossings. `shrinkSmall` and `WATER.elasticReach` now call `RIVER.remesh`, `preserveChannel` drops coincident duplicates and sub-cell stubs (`len <= WELD`), and `foldSpan` delegates to `dropStation` (handling `merged === 0`). Do not unzip sharp hairpins recursively inside `remesh`: it silently erases detached narrow oxbows before `preserveChannel` can archive them.
- Reconnecting leftovers & remnants: `dockFollow` re-docks free mouths of `closed` reaches within `DOCK_R` (with `dockReaches` cycle guard), `findCrossReachWeld` connects grazing `closed` interiors within `WELD`, `applyCrossReachCut` preserves existing dock ends, and `absorbReach` repoints child docks to the surviving target instead of dropping them. `applyCut` immediately absorbs tiny `<= ABSORB_MAX` mouth caps left after `detachCut` on a closed loop; **guard `findTopoWeld` against non-straddling hits at a closed loop's own `(s[0], s[last])` endpoints within `JOINT_R`**, otherwise absorbing the cap causes the undocked loop to peel identical copies off its own mouths 64×/step (`TOPO_PASS_CAP`). `reconnectRemnants` arms retired remnants once every active reach clears `DOCK_R`, then consumes tiny stubs or revives longer remnants as live docked/T-split `recaptured` reaches (`load = 0`); `render.js` draws remnants via dashed `drawRemnants` even when `banks: false`.

## Remnant breeding and dual-end bridge oscillation (2026-12-17)

- **Symptom**: After tightening cut-off loop shrinkage (`f790193`, `Tight` preset), live `reaches` stayed small (`5–6`), yet `river.remnants` bred `2–5` near-identical `2–4`-station copies per step on `64×128` default (`seed=7, noise=0.1, tilt=0.2, dt=0.25`) starting at step `16044` (`25` at `s=16000` → `582` at `s=16736`, only `63` unique rounded shapes — `89%` duplicates, up to `64` copies of `49.3,90.6|46.7,91.5`). Because each 3-op oscillation stayed well below `TOPO_PASS_CAP = 64`, `topoStats.cap` remained `0` while report exports grew toward `~3–4 MB` (`~153 bytes/remnant` × `20–27k`) and `reconnectRemnants` scanned the full list every step.
- **Root causes (4 cooperating defects, plus 2 churn cousins found during verification)**:
  1. **Single-target `reach.dock` (`{ to, first, last }`)**: a bridge reach spanning two different reaches (e.g. `r=5` bridging `r=0` and `r=2` at `s=16053`) could only hold one `to`. Updating one end dropped the other; `releaseStaleJoints` cleared its `.joint`, so `findTopoCross(river, true)` saw a bare endpoint touching the other reach at `tB = 0` and split it again.
  2. **`applyCrossReachCut` `±WELD` offset on endpoint cuts**: splitting within `TOUCH` of a mouth created a zero/tiny stub and displaced the surviving mouth `±1.414` cells sideways along the through reach — straight across a sibling reach (`r=4`) sharing the same triple junction, shaving off a second stub; `dockFollow` + `remesh` then stretched `r=5` right back to its original length.
  3. **`findCrossReachWeld` penultimate-vertex gap**: checking only `iB === 0` / `iB + 1 === lastB` against `DOCK_R` (`1.5`) missed `iB = lastB - 2, tB = 1` (vertex `sb[lastB - 1]`, e.g. `1.69` cells from `sb[lastB]`) and `iB = 1, tB = 0` on acute-angle mouths, and the `2 * DOCK_R` clearance guard only checked `dock.to` (ignoring the bridge's second target).
  4. **Archiving degenerate shavings without dedup or cap**: `absorbDegenerate` passed `preserve = true` through `absorbReach` → `preserveChannel`, archiving every `2–4`-station all-joint junction shaving with `len > WELD` (`1.414`), even though `reconnectRemnants` discards `n < 4 || len <= 2 * WELD`. Because each stayed touching active reaches (`ready: false`), `river.remnants` grew without bound.
  5. **Closed-loop non-straddling mouth-segment weld (`findTopoWeld`)**: guarding `atF && atL` only at `JOINT_R` (`0.25`) missed `iA = 0, tA = 0` paired with `iB = last - 1, tB = 0.56` (`1.29` cells from `s[last]`) on `64×128` curved at `s=13119`, firing `detachCut` + cap-absorb + `dockFollow` `64×/step` (`cap = 229`, `weld = 14677`).
  6. **Over-strict cycle guard on geometric bridge pins**: running `dockReaches` across both `toFirst` and `toLast` rejected mutual cross-connections between two sibling branches (e.g. `r=1` and `r=5` both docked to `r=0` and touching each other), forcing `applyCrossReachCut` to leave `toLast = -1` and churn `64×/step` (`Tight` `s=14007`, `Off` `s=18155`).
- **Possibilities evaluated**:
  1. *Storage-only guard (drop shavings + dedup + cap)*: bounds memory/report size immediately, but hides the live `crossReach`/`weld` CPU churn and destroys bridge connectivity every step (demonstrated when `small-curved` still hit `weld=14677` and `Off` hit `crossReach=118175` despite `rems <= 7`).
  2. *Full dual-end rewrite replacing `reach.dock` + multi-node `routeFlow`*: cleanest long-term hydraulics for cross-bridges, but breaks `dock = { to, first, last }` across `routeFlow`, `report.js`, and existing fixtures, and requires a Kirchoff solver inside the live step (unlike `network.js`'s overlay).
  3. *Backwards-compatible independent `toFirst`/`toLast` pins + acyclic primary `dock.to` + endpoint guards + shaving/dedup/cap (chosen)*: keeps `{ to, first, last }` synced via `dockFirst`/`dockLast`/`setDock` so `routeFlow`, `report.js`, and all fixtures stay unchanged; separates **geometric mouth pinning** (`toFirst`/`toLast`, unrestricted `ti !== r`) from **primary routing parent** (`dock.to`, lowest-index end that keeps `dock.to` acyclic via `dockReaches`); adds `2 * DOCK_R` mouth clearance in `findCrossReachWeld` and `DOCK_R` / end-segment mouth guard in `findTopoWeld`; snaps & docks closed-reach endpoint hits within `TOUCH` directly in `applyCrossReachCut` instead of splitting/shifting `±WELD`; passes `preserve = false` from `absorbDegenerate`; adds bidirectional Hausdorff dedup (`REMNANT_DEDUP_R = 0.5`) and FIFO `REMNANT_CAP = 256` in `preserveChannel`. Note: a cross-bridge's `routeFlow` discharge still uses only its primary `dock.to` mouth until `routeFlow` becomes a full multi-node graph solver.

## `Source Q` width explosion/ratchet and instant global `Q` (2026-12-17)

- **Symptom**: Nudging `Source Q` up or down on an evolved `64×128` run (`s=11023`, `Tight`, `Q=0.020`) ballooned river width across the entire map on the same frame and shifted every segment immediately instead of entering at the source node:
  - `+1` tick (`0.020 → 0.025`): `r0` `wMax` jumped `6.63 → 24.37` (`+823%` at `i=44`), `r2` `9.06 → 16.09`, dry `r3` (`routeQ=0, wMax=0.01`) `0.01 → 12.38`.
  - Dragging back `0.025 → 0.020` after 1 step left `r0` stuck at `19.65` and ratcheted `r3` **up** to `18.30`.
  - Raising `0.020 → 0.080` pushed `r0` to `wMax = 76.25` (wider than the 64-cell map) and `r2`/`r3` to `~48`; **lowering** `0.020 → 0.005` widened `r0[44]` from `2.64 → 5.50` and `r3` from `0.01 → 2.48`.
- **Root causes**:
  1. **Stale `s.wRef` + `1/sqrt(MIN_SLOPE)` (`2e-5`) blow-up**: normal steps ran `RIVER.refresh(map, reach, false)`, leaving `s.wRef` frozen at an older steep slope (e.g. `1.86` at `S ≈ 4e-3`) while erosion/meandering flattened local `s.slope` to a pool lip (`3.9e-5`). Calling `refresh(..., true)` subtracted `oldRef = 1.86` from `ref(0.025, 3.9e-5) = 23.60` (and `ref(0.005, 3.9e-5) = 4.72` — wider even when `Q` fell!). `setRoughness` and `setTilt` shared the same bug, and `render.js` draws `sample.w` directly with no cap.
  2. **`Source Q` overwrote every closed reach**: `main.js` looped every reach in `river.reaches` and `setReachQ` wrote full `reach.discharge`, cleared `routeQ = undefined`, and wiped `routeDips` — turning every docked/dry leftover into a full-discharge river until the next `routeFlow`. Paired with `WIDTH_SEED_BLEND < 1` overwriting `s.wRef = ref` before `s.w` finished easing, toggling `Q` ratcheted closed loops upward every step.
  3. **Steady-state `Q` broadcast**: `RIVER.refresh` wrote `samples[i].q = q` across all stations every frame, while `WATER.advectReach` only transported `load`. `plan-flow-gui.md:18` (*"A reach carries its discharge through every section while its head is positive, pooled or zero-slope sections included"*) originally existed so flat pooled sections (`S = 0`) do not zero out `Q` and freeze sediment — not to mandate instantaneous propagation of `Source Q` changes.
- **Possibilities evaluated — downstream `Q` propagation**:
  1. *CFL-subcycled upwind kinematic-wave advection of undipped `s.qBase` (chosen)*: `WATER.advectFlow` advects persistent `s.qBase` at Kleitz-Seddon celerity `c = (5/3)*v` (`WATER.WAVE_CELERITY`, capped by `FLOW_SPEED_CAP = 10`), using monotone upwind interface speed `max(c_{i-1}, c_i)` so flood waves enter dry (`q = 0`) sections and recession waves drain smoothly, with zero-work early exit in steady state and zero hot-path allocations (`WATER.celScratch`). `routeFlow` reads undipped `target.samples[sUp].qBase` via `routedQAt` (never post-dip `s.q`, avoiding compounding `(1-share)^k` decay), and `RIVER.applyReachFlow` projects `s.q = max(0, s.qBase - sum(dips))`. Boot-seeded reaches start pre-filled (`qSeeded = true`); unseeded unit fixtures/revived remnants still fill uniformly on first `refresh`.
  2. *Full variable-depth water-volume storage (`dV/dt = Q_in - Q_out`, diffusive/flat-pool surface coupling)*: physically captures dynamic backwater, pool filling/draining, and variable water depth `d`, plus delayed re-entry of a loop's tail discharge downstream of `sDown`. Deferred because the baseline shares a fixed virtual `d` across all hydraulic/erosion/ledger laws; note also that downstream of `sDown` the through reach currently keeps its own `qBase` rather than delaying re-entry by the loop's tail transit time.
- **Possibilities evaluated — width response on `Q`/`n`/`tilt` changes**:
  1. *Pure erosion-only width (`s.w` unchanged on `Q`/`n` changes)*: completely immune to `1/sqrt(S)` blow-ups and ratchets, keeps `w` strictly tied to carved/filled sediment, and makes a `4×` `Q` surge jump `v` `4×` (`0.21 → 0.82`) to drive faster natural widening. Not chosen because `w` stays frozen on clear-water `Q` drops (and takes thousands of steps to visibly widen on surges), breaks the fixed-`d` Manning `w = wRef + wExcess` / `Roughness n` contract (`plan-flow-gui.md:20`), and pushes `v` far outside the calibrated erosion/deposition balance.
  2. *Additive `Δref(Q, max(s.slope, sReach))`*: eliminates pool-lip spikes on `Q` increases, but on `Q` drops (`0.020 → 0.005` at `s=11023`) over-subtracts at stations carved steeper than `sReach` (`zeros = 5`, `vMax = 2.4`). Rejected.
  3. *Sub-linear power law (`w ∝ Q^0.5`)* or *full linear `w ∝ Q`*: the former invents a synthetic exponent (violating fixed-`d` Manning and `w_excess` additivity); the latter ignores `w_excess` (`wMax = 26.5` at `Q = 0.08`) and freezes `v`. Not chosen.
  4. *Symmetric Manning delta at anchored `s.slopeRef` floored by `sReach` + `s.qRef` + open-reach-only `setReachQ` (chosen)*: `RIVER.syncWidthForFlow` shifts `s.w` and `s.wRef` only by `ref(qNew, nNew, sRef) - ref(qRef, nOld, sRef)` with `sRef = max(s.slopeRef, sReach)` (`s.slopeRef` seeded at birth / lazily inverted from `wRef`, never overwritten by erosion flattening). Because `max(invSlope, sReach) >= invSlope`, it never over-subtracts (`zeros = 0` at `Q = 0.005`), is strictly symmetric on round-trip `Q` drags, preserves `wExcess`, visibly swells/shrinks the ribbon as the wave passes, caps `Q = 0.08` to `wMax ≈ 12–14` (instead of `76.25`; `11.89` across a 20k wave replay and `13.85` at `s=16024` after 5k steps at `0.08`), and holds stored `w`/`wRef`/`qRef` during zero-head open-reach excursions so returning head never double-adds width. `setTilt` scales `slopeRef` by the pre-tilt/post-tilt slope ratio (both floored by `sReach`, skipping flat sections) so tilt round-trips cleanly even on flat closed loops. `setReachQ` and the `Source Q` slider/paste handler skip `reach.closed`.
- **Rendering pitfalls caught right after the physics fix**:
  1. **`needsOverlay()` hijacked `Q (discharge)` view (`main.js`)**: keeping `RENDER.riverView === 'q'` in `needsOverlay()` switched every pure-live river to `drawOverlay()` (`NETWORK.solve` steady-state Kirchhoff using `reach.discharge`), painting the entire river one flat color (`0.02 → 0.08` instantaneously) and ignoring per-station `s.q`. Fix: drop `'q'` from `needsOverlay()` so live/pasted rivers render per-station `s.q` via `drawRiver()` unless strokes, pinned nodes, inlet/outlet tools, or `'dq'` are active.
  2. **Auto-ranging colorbar flash on `q` and `width` (`render.js`)**: normalizing `[0, max(s.q)]` or `[0, max(s.w)]` snapped `cmax` the instant `samples[0]` moved (`0.02 → 0.08` or `2.63 → 7.79`), recoloring every untouched downstream segment on frame 0 and mimicking an instant global jump. Fix: anchor live `q` to `[0, max(0.08, cmax)]` and `width` to `[0, max(10, cmax)]`.
  3. **Stale `Source Q` slider on reset**: `buildWorld()` now syncs the `Source Q` slider to the built reach's discharge, and the `Wave` scene preset (`noise = 0`, straight tilted channel, `0.010 → 0.060` step injected at node `0`, auto-selecting `Q` view + `Banks`) provides an isolated visual verification scene.
- **Thin-stream over-erosion via `Q`-independent sediment capacity (`law.js`, `water.js`)**:
  - Under fixed-`d` Manning (`w_ref ∝ Q / √S`), equilibrium speed `v = Q / (w·d)` is independent of `Q`. Because `capacity = SEDIMENT_CAPACITY * span` also ignored `Q`, a `Q = 0.0005` stream held `38.1×` its own water volume in sediment (vs `1.0×` at `Q = 0.02` and `0.2×` at `Q = 0.08`), and `divertInlets` (`cut = src.load * mouth.share`) dropped a thin side branch off a saturated main stem straight back to near-clear water. On `Default 64×128` (`s = 14800..15000`), a `q = 0.00003` cutoff loop (`667×` less water than `r0`) sat at `sat = 0.17`, eroding `1.62×` as fast per station and migrating `3.38×` faster than `r0`; on `Curved 64×128` (2k steps), `Q = 0.0005` eroded `12.15` vs `18.68` at `Q = 0.02` and `16.83` at `Q = 0.08`.
  - Options evaluated:
    1. *Scale capacity by `Q / REF_DISCHARGE` alone (`CapQ`, leaving `DEPOSIT_RATE` unscaled — rejected)*: fixes almost all small-`Q` erosion, **but** at ultra-low `Q` (`1e-6`), unscaled `DEPOSIT_RATE` exceeds the entire section capacity (`~33×/step`), dumping the whole load in one step and collapsing `w → 0` (`v = 0`). Advection then piles sediment behind the choked nodes (`load / cap = 135.7×`, `16.5×` spurious erosion, `47×` spurious deposition). Also leaves `Q = 0.08` deposition dropping (`7.63 → 3.79` on `Default 10k`).
    2. *Scale capacity by cross-sectional area `w·d / A_ref` (`CapA` — rejected)*: because flat slopes and eroded `wExcess` widen `w` at constant `Q`, flatter or freshly widened reaches gain free capacity and erode harder (`tilt = 0.05` rose `14.22 → 18.57`; `Curved Q = 0.002` inlet `dxMax = 2.36` vs `1.02` under `CapQ`).
    3. *Scale capacity, source feed, seeding, and `DEPOSIT_RATE` by `Q / REF_DISCHARGE` (`CapQ + DepQ`, chosen)*: `LAW.flowScale(q) = q / 0.02` (`1` when omitted for legacy callers, `0` for `q <= 0`), leaving `LAW.erosionDrive` and `Q = 0.02` single-reach behavior unchanged. Thin streams naturally saturate and stop eroding (`Curved 2k`: `Q = 0.0005` `12.15 → 0.76`, `0.002` `15.87 → 2.51`, `0.005` `16.95 → 5.76`, `0.02` `18.68`, `0.08` `16.83 → 29.65`; `Q = 1e-6` drops `0.392 → 0.00093` with `max load/cap = 2.0` and zero `w = 0` plugs; `Default s = 14800..15000` cutoff loops drop to `e/stn = 0`).
    4. *Also multiply `bendDrive`/`straightDrive` by `Q / REF_DISCHARGE` (`CapQ + DepQ + DriveQ`, future option)*: pushes `Q = 0.0005` slightly lower (`0.46` vs `0.76`) and scales detachment-limited high `Q = 0.08` further (`65.84` vs `29.65` on `Curved 2k`), at the cost of extra drive scaling beyond pure saturation and faster straight-channel widening at high `Q` (`Wave` pulse `14.18` vs `6.38`). Kept out so erosion stays purely driven by local speed, curvature, and concentration.
- **`BALANCE.alloc` buffer-length key collision (`balance.js`)**: `BALANCE_KEYS` includes `'cap'` (the `bal_cap` `Float64Array`); storing the allocated buffer length on `out.cap` overwrote that array with an integer, hiding `bal_cap` values until renamed to `out.bufCap`. Keep container metadata keys disjoint from `BALANCE_KEYS`.

## Join-scene freezes: id leaks, knot drift and sub-floor piles (2026-12-20)

- **Sub-floor station piles freeze a reach instantly.** A split/snap at near-endpoint t that lands stations closer than the normalizer floor (0.25 = `0.125 * SAMPLE_SPACING`) poisons the tangents: `updateNormals` central-diffs `i-1`/`i+1`, so a **pair** of near-coincident stations is safe (the coincident neighbour is skipped) but a **triple** within noise yields garbage `n` → `widthN < 0` at every gain-halving attempt → all `candidateOk` attempts rejected from the next step (the join scenes froze at step 3–4 with rejected ≈590/600). Guard every placement (`weld` mover+split, `resolveMouth` insert, `relandMouth`, `resolveCrossing`) with the floor; when a cross-reach split would breach it — edge under `2 * floor`, or the near endpoint already tight with a non-corner outer neighbour — pull the movable endpoint onto the hit instead of inserting (a moved endpoint donates its id so a knot's partner elsewhere keeps its face). Do not guard `resolveCrossing` with a blanket tight() refusal: its comment is right that crossing-checking subdivision deadlocks, and cross-reach crossings are invisible to either reach's `validateCand`.
- **Shared junction knots must be pinned.** A welded id lives as one independent copy per reach; `moveBanks` advanced both, so the copies drifted apart every step, re-making mouth contacts and strict crossings (weld/sweep/spacing re-fired around joined mouths — worklog 16's `n 454→96` re-split). `buildShared` counts id occurrences once per step; `pinnedSide` then gates `moveBanks` displacement, the `candidateOk` probe (dw = 0 at pinned sides) and `commitSim`'s `s.dw` booking, so width state (`applyWidth` → `wExcess`, the only consumer) follows the anchored geometry instead of drifting away from it.
- **Mouth reland rule**: a landed mouth node is absorbed when a real bank node sits within `RIVER.WELD` — paired with `candOk`, not `spacingOk` (a pre-existing own-loop crossing makes `spacingOk` refuse forever and deadlocks the mouth) — else fall through to the insert path with real fresh ids (the old `growIds` zero slot leaked id-0 stations whose garbage tangents froze rings at step 5).
- **Distance-cached weld scanning**: preserve the original contact tolerance (endpoint snapping depends on it) and measure true point-to-segment distance separately. Accumulate the per-step maximum bank displacement, invalidate after topology or tolerance changes, and rescan before twice the accumulated travel consumes the slack. A 5000-step sequential comparison reduced cross from 1.54 to 1.03 ms/step, but rings rose from 2.31 to 2.43: only ~28% of rings stations were far enough to skip, versus ~92% of cross. Dense junctions need a different optimization; a no-op topology pass does not imply its nearby contacts can be skipped.

## Two shores — what the closed-curve model taught

Notes above on paired shores, medial grids, wet faces and transactional welds describe earlier implementations; the live design is `plan-two-shores.md`.

- Left/right pairs were the root of wrong merges: per-reach polygons that share node ids are never one body of water. Old audits passed while 68 of 246 shore edges in `rings` ran through another reach's water. A test that checks ids cannot see this.
- Width pressure must compare speed with the valley's own speed. Comparing water level with the ground beside the shore runs away into lakes.
- A bank next to low ground costs nothing to cut, so any erosion rate that is linear in speed lets a lake dig itself. Grip must fall with v².
- A shore held by a wall must not exchange sediment either: `rings` had moved 202 of 306 mass units of terrain that way with a perfect ledger.
- Overflow aimed at the lowest shore nearby gets trapped in a pit. Flood the map backwards from its outlets and follow that order.
- Storage in the level equation starves the tail of a growing river, which then closes. Keep it tiny and make the solve accurate.
- Cholesky alone needs 26-39 iterations on long rivers; numbering cells in flow order plus an exact coarse solve needs 5-19.
- Terrain must follow the change of wet area per cell, not the force that moved the shore. Per-force bookkeeping leaves out rounding, remeshing and reconnection.
- An area grid built by running sums leaves fragments one column past the last wet cell. Clear them, or mass is booked into cells no one owns: total load looked closed inside every function and still drifted by 5e-3.
- Closing slow water at a fixed rate thins a dead arm evenly into a thread. Closing must wait for sediment, and the thread must part once it carries a minor share of the flow.
- The tip of a narrow arm is always sharper than any kink limit. Rounding it in still water eats the arm from the end like a fuse.
- To test a cutoff, start with the short way already open: a drawn neck is smoothed apart by the seed.
- Colours that blink are usually the model switching, not the drawing. Three hard switches did it: the side of the flow as a sign, the fullest of three cells picked on a rounding difference, and a velocity component dropped below an opening of 0.05. Each flipped 60-120 cells every 4 steps while the shore stood still. Use a fade or a margin.
- Averaging over cells must weigh them by water. One sliver of a rim cell that got wet slowed its full neighbour by 20%.
- Neighbour mixing with a factor near 0.25 keeps a checkerboard alive; 0.2 removes it.
- Rounding makes a full cell's wet share wobble around 1. Taking that for new land dropped a pile of sediment into one cell: the saturation pops.
- Measure flicker as colour change per step, as a mean and as a count of jumps. A picture of one step cannot show it.
- "Not above the water" is no height limit on sloping ground: the next cell uphill always offers room, and bars grew into walls. New land closes in on the mean of the solid land around it.
- The outlet only drains, so which edge cells drain depends on the level. Deciding that before the solve can leave a moved mouth without any outlet for a whole solve; check again after it.
- Speed in a loop shrunk to nothing is a ratio of two tiny numbers. Anything that counts substeps from it needs the speed cap (one reach asked for 8e10 substeps).

## Central-line flow graph — what connected curves taught

- `routeFlow` in the notes above is gone; `flow_graph.js` and `flow_levels.js` solve all junctions together.
- Lagged conductances oscillate over sills and in backwater. Walk each edge from its lower end up and solve one depth per station.
- Resistance from the wet width feeds back into the share until a loop starves. Use the carved width.
- Purely quadratic friction stalls the solver on idle curves; keep a small linear part.
- A bed fixed to the ground under the centre line blocks a river that wanders onto higher ground. Tying the bed to the water line instead made the split flip every other step, because reversing a reach changed the water line. The bed must not depend on the order of the stations.
- A solve can stop early; the water balance must not depend on it. The downhill sweep makes it exact.
- NaN passes `Math.abs(x) > limit` as calm. Test for rest, not for movement.
- Side curves that carry water also migrate and cross each other. Keeping every small wet piece between two curves grew the clear-water scene to the 256-reach cap; keeping only pieces another curve hangs on brought it to about 100. Folding pieces that lie inside their host's water did not lower the count.
- `rings` in open mode ends with dry circles: its spring and outlet are two cells apart, so the circles touch the river at one point and have no drop.
- 8000-step runs passed while faults waited at 16657 and 22099 steps. Run 30000, and `stall_diagnostic.js` as well.

## Terrain scale

- Default noise scale 64 -> 16 (2026-12-25) changes every seeded field: two-shores on scale-16 terrain ponds behind sills (curved wet area 471 vs 282 after 400 steps; a no-discharge close needs ~16k steps, not 4k, and the closed-mouth share reads 1.99, not 1.00). The shore fixtures pin scale 64 in `shore_world.js`; do not read that as two-shores covering the live default terrain.
- Wrap keeps station coordinates unwrapped and folds only at map access/render. The topology grid clamps buckets to the map, so a seam-crossing pair from different reaches simply never shares a bucket: contacts across the seam are missed, never cut at a phantom crossing. Y-wrap appends real continuation stations after the mouth, one lap down: the trace starts at the seam entry at the mouth's x, digs the heightmap downhill through pits and rims like any channel, and stops at the first occupied cell — its own head one lap down closes the loop (`wrapIn` feeds back at station zero), another reach takes the water through a dock, the sink row stays open. One global `MAP.lapDrop` per tile (largest column top-to-bottom relief plus one `rowStep`) makes every column re-enter at least a row below the row it left while the stored relief repeats unchanged lap after lap; continuation stations read the tile lowered by their lap shift, so the pooled waterline keeps falling across the seam. Turning wrap off strips the continuation at the seam and returns its load to the mouth. Total water grows while the source is on and holds at source 0; do not return mouth discharge to the springs. Measure stored water as wet width × depth × section length, not discharge summed over stations, or remeshing looks like accumulation. Renderer ghosts cover banks, centerlines and arrows per lap.

## Y-wrap seam and source follow-up

- The user source is always station zero; geometry passes never see a virtual prefix. `sourceIndex` returns 0.
- `lapDrop` is floored by `rowStep` and may exceed it where border relief demands; the per-column fall is at least one row everywhere, which the random-seam fixture pins.
- The old prepend-a-virtual-run architecture froze in the GUI: head gates zeroed `qBase` and the prefix was lost on topology edits, leaving `q=0, v=0` with a live source slider. Appended stations removed the whole failure class; keep source-at-zero invariant in mind before reintroducing seam virtuals.

## Y-wrap wave continuation (2026-12-25)

- Born-wet continuation stations are the old wrong architecture: the route is stored (`startWrap`), then dug and appended a lead ahead of the wet front (`growWrap`, `WRAP_LEAD`/`WRAP_CHUNK`), born dry at the mouth's reference width. Water crosses the seam at finite speed through the existing `advectFlow` + `waveAt` gating; any path that fills `qBase` on a fresh station instantly reintroduces teleporting.
- `growWrap` must no-op once the route is complete and the seam laid (`wrapAt >= wrapJoin && wrapSeam`). Topology can release the dock after completion, and re-growing resamples a single point: `resample` read `px[1]` past a count-1 input and appended a NaN station that collapsed the whole reach. Degenerate resample inputs need a `j1` guard.
- A docked-last reach's shared graph node is a through-junction, not an outlet. Marking it `outlet`/`drains` in `addReach` leaks the junction share out of the graph and the host starves (flow decayed to exactly 0 over ~29 steps while the dock stayed set).
- `waveAt` has two callers with opposite needs: `arriving()` (sweep balance — `carried[]` must stay balanced) and `apply()` (gates `qBase` to the arriving wave). The own-arrival gate (never-settled station reads its own `qBase`) belongs to `apply()` only, and must pass at once for closed reaches, head-docked mouths, and stations already holding `q > 0` — carved channels carry their solved share immediately. Missing that pass-through deadlocks loops and cut pieces at `qBase = 0` with `settled > 0` forever, because the ratio branch then keeps returning 0.
- Fixture determinism: `BED.generate`'s trace is attracted by pre-dug neighbour channels, so the source shape depends on the host dig. Use explicit `curvePath` sources and pre-dug top channels when the trace must be deterministic. A mouth at `y >= ny - 0.5` rounds into tile row 0 and the wrap trace self-joins at k=0 (`wrapJoin = 0`, one-station continuation) — probe mouth/y/entry/join before asserting on continuation length. A source body that crosses the host row is a legitimate topology crossing-cut, not a wrap bug; keep the body clear of the host.
- Ledger property for a docked handover is residual ≈ 0, not `exported === 0`: the host's own free tail legitimately exports once wet. Only the docked route's export must be 0 (it is handed to the host by `returnExports`).
- Never run two parallel edits on the same file: this session one edit silently overwrote the other and another mangled a line in splitSpan (`(a.shift ||= false;`). `node --check` after every batch and a `git diff` skim caught both; verify the edit landed with grep before trusting it.
- Scratch PNG dumps: colortype 2 (RGB) previews where RGBA does not; write a plain bitwise CRC32 (a copied table version produced `ffffffff` CRCs); pixel indices must be integers — a float radius made loop bounds fractional, the buffer index fractional, and every write a silent no-op while counters still incremented.
- The Terrain-scale bullet above describes the appended-continuation design; the mechanism (trace from seam entry at the mouth's x, one global `lapDrop`, load returned on strip, source-at-zero) is unchanged, but stations are now appended dry and flooded gradually as described here.
- A wrap trace joins a channel by occupied **cell**, not by geometry: stations resampled along the trace can stop ~2 cells short of the reached polyline or curl past the crossing and end beside it, which reads as the river ending in nothing. At completion the end segment must be intersected with the host polyline (lap-offset): truncate the continuation at its first crossing, folding removed load into the crossing station; project onto the nearest segment only when there is no crossing. A gap past `DOCK_R` additionally lets `dockFollow` release a wrap dock and strand the water — endpoint-on-polyline is what makes the dock survive.
- Endpoint pinning has a lifetime: pinning the wrap tip in `migrateReach` is right only while the route is still growing. After completion the tail must migrate with its neighbours, and a self-closed tail needs re-projection onto the (migrating) body each metrics pass, or the junction gap reopens within hundreds of steps. Sink-row closures (`wrapHost < 0`) have no junction to maintain.
- In folded (ghost-lap) rendering, a lap-down continuation legitimately *crosses* the body's own curls in tile space — unwrapped they are one lap apart and topology rightly ignores the contact. Colour strands by lap when debugging frames, or the body's source curl reads as a dead-end hook belonging to the continuation.

## Y-wrap continuation rework (2026-12-26)

- Excluding the own body from route occupancy was the unbounded-growth bug: with no other curve in the way the continuation wrapped lap after lap forever (58 -> 154 stations in 2000 steps on the default scene, still growing), each ghost lap re-eroding and recolouring the same cells. The own body's folded cells are a meeting target: one lap down, that copy is the channel the water re-enters. A reach cannot dock onto itself (`setDock`, `FLOWGRAPH.host` and `dockFollow` all reject self), so the meeting is recorded as a sediment hand-off point (`wrapHandX/Y`, nearest station by `wrapLanding` each step, tail excluded) instead of a dock.
- The stored route host must be the reach object, never its index: topology renumbers `river.reaches` while a route grows for thousands of steps, and the old `snapWrapTail` intersected the wrong reach (or the continuation's own body) after any insertion. Resolve the index at meeting time (`indexOf`), and scan the grown segments against every reach in the lap frame (`wrapScan`/`segCross`) as chunks append: the topology grid clamps lap >= 1 segments out of every bucket, so seam contacts are invisible to `resolveTopology` and the continuation has to check crossings itself. `segCross` must cover endpoint touches and collinear overlap; the old snap skipped `den == 0`, searched only the host's first-lap run, and rounded each host station's lap from the tail — all three miss real end-segment crossings.
- A settled share of zero multiplied by any wave factor is zero: `FLOWGRAPH.apply` drained every station of every routed reach in one pass when Source Q reached 0 (the whole river recoloured instantly; unrouted reaches were unaffected, which made it look wrap-specific). Preserve in-transit `qBase` when the settled share is zero; junction pins still take the carried share so the recession launches from the spring. Judge the recession tail by discharge values, not a wet-count threshold. The first celerity (particle speed q/(w·d) in the total width) decayed only algebraically once eroded excess width dominated, so a switched-off river kept a percent-level ghost for thousands of steps: wave celerity is dQ/dA, and excess width is a static offset whose derivative is zero, so the reference-width (normal-flow) velocity at the anchored slope is the finite floor as Q falls.
- Wrap state must follow the tail through topology: `cutPiece` copies it only to the piece that kept the original last station (identity check), `reverseReach` clears `wrapFed` (growth direction is gone), and `stripWrap` clears the hand-off. Without the cut carry, a lap-0 cut silently drops the hand-off and the tail's export leaves the map.
- A self-rejoined wrap tail pinned at the crossing drifts off the body as the body migrates (measured gap 0.19 -> 3.4 cells in 4000 steps on the default scene): re-project it onto the nearest pre-seam body segment in its lap frame every metrics pass (`reprojectWrapTail`, 4-cell threshold), or the river visibly ends in nowhere within hundreds of steps. Docked-to-other tails need no such pass — `dockFollow` already snaps them.
- Re-projecting a settled wrap tail onto the body every metrics pass hides a missing junction: the tail never truly crosses its own body copy (it runs about one cell beside it), so topology never splits it and its water leaves the map. Remove the re-projection, let the route keep wrapping to `WRAP_LAPS`, and settle the tail as a free end. The self-crossing split (a T-touch against the own body is not an X for `findTopoCross`) stays open until a dock onto the own body is designed. **Resolved:** the dock onto the own body is designed and built — `wrapSelfDock` keeps one reach spring→tail, truncates the tail at the contact, and docks the last mouth onto its own index; sediment returns to the contact station and the tail's water circulates one lap down instead of leaving the map.
- Growth must be a property of every free tail, not of the wrap seam: `openMouth` admits any undocked tail, `startGrow` traces in-frame unless the mouth sits on the bottom band with Y-wrap on (only then does it seam-enter a lap down). A meeting grown tail docks exactly like any other: anchor a bonded joint visit on the host at the contact (`insertVisit`), truncate, then `wrapMeet`/`setDock`. Two accounting rules keep the ledger honest: growth-dig mass credits the new stations unconditionally (an existence guard on the ledger silently drops it in harnesses that never start one), and the finish scan covers only the grown segments — scanning the whole body re-meets the junction the tail just docked at and truncates the host there.
- A stalled continuation (dig-to-lower off) must hold its water at the tip like a growing one; exporting it off the map makes a pit look like a drain. Verified on the 64x128 default scene: exported 17.8 with the export path, 0.0 with the hold, ledger closed in both.
- Growth extends the tail only, so only tail-cut ends stop it: `openMouth`/`bottomExit` must not exclude `cutFirst`. A downstream cut piece's head is the joint its water arrives through; excluding it froze every such piece's free tail forever (verified live: a cross-cut piece grows to the sink row carrying its full routed Q once admitted).

- A self-dock keyed on one visit station's identity is fragile: a plane weld/detach cut near the contact splices the visit out, `snapSelfStation` then releases the dock, and the tail leaks forever (default scene: dock lost at t=8904, exported 88.7 by t=20000, reaches fragmenting). Split at the contact instead, like any cross-reach cut: the upstream piece keeps the spring (`cutLast`), the loop piece docks its head onto it (a real graph junction node), and the loop piece's export returns to the junction station by identity (`loopBack`; the upstream piece's export passes forward into the loop head, `loopForward`). No per-station pin survives topology surgery; standard `dockFollow` snapping and re-dock search carry the junction.
- The topology grid now enters lap copies (±ny) on Y-wrapping maps so seam intersections resolve through the same weld/cross paths as plane ones, hit points converted back into each segment's own lap frame. Proximity welds stay plane-only (same copy offset): a lap-1 channel running along the lap-0 channel in the same dug cells is overlap, not a pinch — folded welds detach loops endlessly (256-reach explosion in 900 steps). Proper crossings still resolve; remaining folded crossings at sample time are docked mouths (joint head within TOUCH of the crossing), which the touch exemption rightly leaves.
- Kind-3 mouth points (±WELD on the through line) must be re-expressed in the split piece's lap frame (`frameShift = hit.by - hit.ay`): assigning through-frame points to lap-1 stations creates a tile-spanning segment that remesh subdivides into a fake return channel which then self-welds forever.
- Turning Y-wrap off strips by lap-zero baseline, not by a piece's head lap: a split piece born in lap one is entirely continuation and strips to empty, its load returning to its `loopBack` junction station.

- A closed wrap lap must return its arriving discharge or the graph drain deletes it: the loop piece's tail is the settled solve's outlet, so with the source adding Q every pass and the outlet removing Q every pass the loop discharge stays pinned at Q forever — the river visibly gains nothing after the rejoin and loses the lap's water at the outlet node. Gate on the lap-split tail (`loopBack`/`loopBackAt` in different laps, the only loopBack that is a wrap closure; plane junction tails keep plain dock behaviour) and feed last pass's arrivals at that outlet back to the springs, shared by discharge. The arrivals come from the sweep's in-transit numbers, so the settled share rises one source discharge per lap as the wave completes each circuit — never per step. The return is internal circulation state, not a spring: it exists only while external inflow is live. Feeding it back at source zero (shared by the last live discharge) manufactured a perpetual inflow — graph total stayed at the accumulated circulation forever and Source Q=0 could not drain the river. At zero inflow the return must stop, the lap drains at its outlet, and the in-transit discharge recedes.

## Free ends, pit springs and seam digs (2026-12-27)

- A reach-level `head > 0` gate on spring input zeroes a pooled reach's water within steps once deposition flattens its pooled waterline (pit fixture: headQ 0.02 -> 0 by step 20, discharge still set). Amount in, gradient decides movement: the spring writes only its head station, and the wave/recession advects from there. The same gate in `advectFlow` froze recessions on flat reaches; a uniform `qBase` has no wave diff to move, so the gate is redundant there too.
- A settled free tail is not a map exit. Settling (pit stall, laps spent) followed by ordinary export made settled tails drain sediment off an endless map (2.1 exported in 300 steps on a settled in-frame fixture). Hold at the tip unless the tail is docked/cut (returns to host) or sits at the sink row of a non-wrapping axis.
- Seam-straddling footprints carve per-cell laps: `storedWl` is lap-invariant only for cells in the station's own lap. A lap-0 station above the seam whose footprint folds to row 0 digs that stored row toward the lap-0 waterline — one `lapDrop` too deep (flat tilt tile: row-0 stored height 0 -> -0.25 in 600 steps). Erosion cost and carve must add `relLap * lapDrop` per cell, relLap from the cell row against the station's folded row.
- The Source Q slider looped every non-closed reach through `setReachQ`, so all springs always shared one discharge; per-source control needs the spring piece resolved by its head station object, since topology splits retire reach objects but preserve station objects.
- Re-arming a settled tail whose fresh trace is one cell (tail already at the sink row of a non-wrapping map) re-digs that cell and appends a station on the re-arm step, perturbing an otherwise settled wave balance measurably (cut-tributary lag 3.4e-3 vs the 1e-6 contract). A one-cell trace settles in place in `startGrow` — nothing to dig, nothing to append.
- Settle re-arm by discharge growth re-records the settle discharge on re-settle, so turning "dig to nearest lower" back on afterwards never re-arms the tail on its own. Record the dig setting at settle (`wrapSettleDig`) and re-arm when it changes, like movement/growth/wrap changes.
- UI source records keyed by reach object go stale after topology cuts: the object leaves `river.reaches` while its stations live on in successor pieces (the spring piece after a cut is a different object with the same head station). Key records by the head station object and resolve to the live spring holding it; draw markers from live springs, not from records, so the marker, the click-remove hit test and the slider target can never disagree.
- An in-frame growth trace steps onto the occupancy marks of the mouth's own incoming segment (sparse spans mark every half cell): those cells are where growth begins, not a meeting — joining there settled plain downhill growth at birth. Skip the own tail-segment marks only when the route lap equals the mouth lap; seam routes keep them, one lap down they are the rejoin.

## Lap frames in the flow graph (2026-12-27)

- A graph node's level is one scalar, but the reaches meeting at a wrap junction can sit in different Y-lap frames: the same node's bed reads ~one lapDrop apart across reaches (default scene: shared node z 0.017 in lap 0 vs -0.427 in lap 1). The level solver compared that scalar against another lap's bed in `walk`/the sill test, so the short path between two junctions read as uphill, carried exactly 0 forever, and its stations dried and collapsed in width while the long way around carried everything — a thick river visibly stopping at a thin next curve. Ledger closure and exported=0 stayed perfect throughout; only per-reach qB/width probes showed it. Fix: the graph works in one lap-0 frame — `addReach` folds each station's lap shift into the stored bed `z` and the seeded node level, `apply` writes station levels back out of that frame — and the solver needs no frame bookkeeping at all. Converted per-edge inside the solver (first attempt) was wrong-by-sign in `assemble`'s lap choice and fought `advance`'s step limiter, which compares `rhs` against `level` and must never see two frames; boundary conversion keeps every interior quantity in one frame. The abandoned loop that remains dry after the fix is a real sill (bed hump 0.197 vs upstream level 0.116 on the default scene), not starvation — verify with the solver's own `walk` before chasing a stranded branch.
- The wrap-return share still rises one source discharge per lap by design (see the lap-closure entry above): on the default scene the graph total reached 0.099 by t=3000 and 0.80 by t=20000 under the post-fix trajectory (HEAD's trajectory grew slower, 0.049 by t=3000). Widths follow the total, so long runs fatten the river well past the map width. Pre-existing documented behaviour, not introduced by the frame fix; bounding it is a separate design decision.

## Water amount vs discharge in central-line mode (2026-12-27)

`q` on a station is a prescribed discharge; `w` is a formula of it
(`q·n/(d^(5/3)·√S)`, ~50 cells at q=0.08, d=0.05, S=1e-4). There is no stored
volume, so a "wave of big water" is a wave of that formula: it has no size to
keep and no amount to conserve. Any request of the form "the pulse should keep
its water across the wrap" is a request for stored amount (`vol = w·d·ds`
carried by the wave), not for another return path at the seam.

Corollary for debugging: removing the seam's return makes `FLOWGRAPH.total`
equal the source exactly, which looks like a small numeric fix and changes
nothing visible. Check the drawn width and `Σ w·d·ds` before concluding that a
conservation fix worked: the visual verdict comes from amount, the numeric
verdict from the total.

## A ramp direction is state, not an accident of the tile (2026-12-27)

The seam machinery was written when downhill always meant `+Y`. Deriving the
direction from the tile's own mean grade looks principled and is a trap: erosion
reshapes a few cells, the mean flips, and the world turns over under a running
river. Take the direction from the world's inclination (`map.tilt`), let the
tile's relief only add to the drop, and read every seam/lap/elevation value
through one signed helper (`MAP.lapSign`, `lapOf`, `lapRow`, `seamRow`,
`entryRow`). Then a positive ramp keeps the historical behaviour exactly, and a
negative ramp is the same code mirrored — which is what makes the mirrored
fixture pass cheaply.

Three `+Y` assumptions survived the first pass and only showed up as *silent*
wrong behaviour, not exceptions: the walk's loop bound (`cy < ny - 1`), the pit
search's row scan (`for y = cy; y < ny`), and the "sink row" fallback
(`ny - 1`). Each is one line, each makes the negative case look like a physics
bug. Grep for the literal row extents when adding a direction.

`MAP.lapOf` must stay pure arithmetic. It is called while stripping a
continuation, i.e. after `map.wrapY` was switched off, so a `wrapY` guard hides
every lap and leaves stations beyond the tile behind. Guard the *callers* with
`wrapY`, never the lap reading.

Signed lap arithmetic produces `-0` (`-1 * Math.floor(0)`), and
`assert.equal(-0, 0)` fails in Node's strict mode. Normalise in the helper that
produced it (`lapOf`, `lapRow`, `mod`), not in every fixture.

Reaching the downhill edge of a tile is an exit, not a stall; only a pit with
nothing lower pools. Keeping those two apart is what lets one code path serve a
wrapped and a plain axis.

## A mesh is a graph, not a pile of docks (2026-12-27)

`experiments/mesh_scene.js` (flat tile, four curves, four crossings, two seam
crossings) is the honest harness for junctions. It separates the three things
that used to be argued about in one breath: the *solve* (edge shares), the
*writing* (`apply` onto stations) and the *topology* (cuts and docks).

Measured on the flat mesh at tilt `+0.2`: the solve is right — the trunk's share
rises `0.0314 → 0.1998` where the `0.16` arm joins, `gTot` 0.20000, ledger
residual 0 — while the branches after the node carry `0.0000` and their docks
point at a channel they never touch. Read a junction failure from these three
layers separately before touching any of them; a correct solve next to an
orphaned branch looks like a solver bug and is not one.

Two specific traps this scene exposed:

- `apply` writes only the stations inside an edge's `i0..i1`. A piece between
  two nodes is then half-written and a reading of `0` can mean "outside the
  range" rather than "no water".
- a dock chosen by nearest polyline jumps to whichever channel wanders closest,
  so a branch cut at a node ends up attached to a neighbour across the tile.
  A mouth created by a cut knows its host; only a purely geometric mouth should
  search.

## A shared node must be able to drain (2026-12-29)

Equalising an intensive state across the parties of a junction — volume per unit
channel length, which is what sets width — is only right while that node passes
water on. Three things the seam taught:

- A pool that includes a station holding its own water (a closed leftover, a
  settled tip) is a cup: every step adds, none leaves. The default scene reached
  width 929 and 3269 stranded units by t=8000 while every short fixture passed.
  Any pooling pass needs at least one long run asserting its bounds.
- Never average a seed or an anchor across a node. `slopeRef` and `qRef` record
  the channel a station was born into; sharing them moved the width anchor and
  started the growth. The carved bed and rest width are state and are shared —
  even at a confluence, where both parties were dug into the same hole.
- A control run that changes nothing is evidence of dead code, not of innocence.
  The seam gate asked a handover predicate with a reach in the mouth slot, so the
  answer was never a station, nothing pooled, and three successive "fixes" left
  every number identical. A fixture meant to notice filtered parties on
  `m.s.wet` — a field that does not exist — and reported no seam at all instead.
  Count the work a pass did (`RIVER.jointPooled`) and assert the count.

## An end of a reach has one meaning — give it one place (2026-12-29)

Five predicates answered "what is this end" (`isPeriodicLoop`, `seamExit`, `openMouth`,
`freeEndHolds`, `WATER.endTarget`), each with its own lap rules. The case they all missed: a
closed reach **is** a ring, so its tail must land on its head, but every predicate treated
`closed` as "hands over nowhere" and the tail pooled for good. Short fixtures stayed green
because they end before the pool matters; the amount ledger's `held` counter was the only
witness — 1099.8 units at t=8000 and 10666 at t=12000 on the default scene, while `exported`
stayed 0 and every ledger "closed". A closing ledger proves the books balance, not that water
went where physics would send it. Classify an end once (`ring | link | exit | missing | pool`)
and let every caller read that classification; report `missing` instead of guessing a target.

A related trap on the same seam: **coincidence after folding is not identity**. Two ends that
fold onto the same cell can be one lift apart, and a chain that has wound two laps folds onto
its own start while standing two `lapDrop` below it — handing its tail water to the head then
runs water *uphill* with the books balanced. A ring is exactly one lap down the hill; anything
further is duplicate geometry over the same stored cells, because the tile has one terrain.
Check the lift count, not just the folded distance.

The reusable geometry discipline from the reference project (`water-graph-nodes`): canonical
positions plus unwrapped displacement per edge, one fold helper (`nearXY`/`deltaWrap`) for
every cross-seam query, and the lift carried by the edge rather than duplicated in every
object. Its solver can do that because its elevation is a pure ramp; a periodic relief plus a
monotone waterline needs the lift on the station. Borrow the identity rules, not the solver.

## A wrapped world is a helix: do not put a ring's closure into a level solver

On a Y-wrapped tile the stored heights are not periodic — `MAP.flowGround` reads the same tile one
`lapDrop` lower per lap, so the world is a helix and a reach that lands on its own head is the same
tile one lap down, not a circle. A level solver with one absolute level per node cannot close that
loop: the levels are single-valued, so the per-edge head losses must sum to zero around the loop,
while the ramp hands the loop one `lapDrop` of free energy per lap. There is no level assignment
that satisfies both, and a solved loop *rate* is undefined too — what circulates is stored amount,
a stock, which the transport (`vol`) carries lap after lap.

The failed variants are worth recognising: unioning head and tail erases the lap and leaves the
ring with no edge at all (share inherited, nothing solved); the closure as one more resistive edge
has no fixed point; pinning it with a fixed head difference only moves the problem; re-injecting
the tail's solved *rate* at the head doubles the loop flux every step, which is arithmetic, not
solver error. What works: a **transport** edge — the tail leaves the lap (a recovery boundary:
drain the water, do not export it), the head re-enters through the amount transport's own end
target, and the graph's job at a ring is only to keep everything *else*'s share right and never to
invent a drain inside a component that owns a closure. A drain invented at a ring contact is what
silently turns a ring into a chain that empties at its own contact: `held` stays 0 and `exported`
stays 0, so every ledger closes while the water leaves the world through a node that nobody asked
for.

Two more rules from the same day:

- **A generated route is a record of the world it was walked in.** A continuation path stores the
  pit rule and the ramp it was traced under; either one moving makes the path stale. Reusing it
  digs and appends across ground that is now uphill, and the result looks like a flow bug.
- **A terrain rule cannot be toggled by redrawing.** The dug channel is terrain; a checkbox that
  only sets a flag and redraws looks dead because nothing on screen can change without a rebuild.
  Rebuild, and make the rule own every path it claims — a preset shape or a drawn stroke that
  ignores the rule makes the switch look always-on.

## A shared station is written by two reaches (2027-01-01)

A dock that makes the mouth's end *be* the host station is one cross-section, but it is still two
reaches' worth of per-step writes: `wl`, `level`, `slope`, `ds`, `nx/ny` are last-writer-wins, so a
pond at a junction has no single waterline and `back` can flip on one side only. Two rules follow.

- **One weld rule, or the dock drops.** `dockHold` keeps a dock only while the mouth's station is in
  the host (or its link is). Any path that establishes a dock by `snapStation` + `setDock` without
  the shared object (`freeMouths`, `reconnectRemnants`) loses it on the next
  `releaseStaleJoints`, re-docks within `DOCK_R`, and the topology churns ~50 cuts per step until
  the reach cap. Establish every dock with `RIVER.dockEnd` and nothing else.
- **Share only one raw place.** `MAP.lapOf` is too coarse: two stations can be the same cell on the
  torus a whole lap apart in raw coordinates. Pinning a split piece's end to a station a lap away
  stretches the piece, `remesh` subdivides the stretch into ~60 stations, and the next grid reads
  every one of them as a new neck. Test the folded-but-raw distance (`DOCK_R`) before sharing and
  fall back to `linkFirst`/`linkLast`.
- **Summing one reach's list counts a vertex twice.** `storedVolume`, `suspendedLoad`,
  `absorbReach` and `cleanCut` all had to learn `WATER.stamp()`/`RIVER.markShared` identity
  dedupe; a `+0.0177` phantom gain in `amountReconcile` is the signature of one.
- **A cut loose piece is channel, not a shaving.** `detachCut`'s ring folded straight back by
  `absorbDegenerate` rebuilds the neck it was cut from; a per-resolve `cutStamp` keeps the shaving
  rule from firing on the piece it just made.

## Initial dig brush width vs seeded centreline (2027-01-01)

- The initial dig stamped a disk of `RIVER.BAND = 6` around every path cell and gave each cell the bed of its nearest path cell. At turns and pits the disks read as circles. Narrowing to 1 cell is not free: `RIVER.SEED_AMPLITUDE = 2` moves the sampled centreline 2+ cells off the path, so stencil cells outside a 1-cell band stay natural ground and the sampled waterline stops descending (about half of the samples on six seeds).
- Band 3 fixes the waterline on all seeds, but four downstream fixtures (`ramp_direction`, `ring_flow`, `seam_fusion`, `water_amount`) lose their expected headroom and pass only with the old band 6 disk. The cause was not diagnosed; the wrap continuation walk and the ballooning discharge are the suspects.
- A min-over-covering-cells envelope at band 6 does not pass the fixture set either (initial_bed waterline and ring_flow still fail).

## Initial dig: the grade floor was below the terrain gradient, so the bed was the noisy ground (2027-01-02)

- The old `bedAlong` built the bed as a per-cell `MIN_GRADE` (1e-4) chain and anchored to the
  ground whenever `ground <= chain`. On a tilted tile the per-row tilt drop is ~1.6e-3 — far
  above the floor — so `ground <= chain` was true at every cell and the "monotone" bed was just
  the raw ground: a noisy descent rate with flat-shelf-then-drop stairs at every anchor. The floor
  was too small to ever engage. The envelope is now the ground **smoothed along the arc**, then a
  forward min (monotone, floor, clamped to the ground). Smoothing the descent is what removes the
  stairs; the floor only carries a genuinely flat reach.
- An unclamped smoothed ramp floats above sharp ground dips; the dug surface then jumps back to
  the raw ground at those cells and the descent breaks. Clamp the envelope to the raw ground in
  the forward min: the bed dips with real terrain (still monotone, since both descend), and the
  surface never floats.
- The pit vector must respect the tilt direction. Searching the whole tile for the nearest lower
  cell lets the jump point against the global inclination; restrict to the ramp's downhill
  half-plane (rows at/below the pit on a +Y ramp, at/above on a -Y one). A wrapped global-minimum
  pit still pools — there is no lower cell on the stored tile and no sink row under it.
- `BAND` 3 (radius 2.5) is the river bed plus one cell around and the minimum that keeps every
  seeded centreline sample (offset ~1.2 cells) on dug ground; band 1 leaves half the samples on
  natural ground and the waterline stops descending.

## Docked-ledger folds and junction settled shares (2027-01-01, suite 32/32)

- **Folding a reach's tail into a vertex counts one pool twice when the tail is shared.**
  `wrapTruncate`/`foldNub`/`wrapSelfDock` folded load/vol of stations another reach also holds
  (docked mouths, cut twins) — signature: `residual = +0.078` in wrap_test's docked ledger.
  `RIVER.foldWater(river, samples, from, to)` (+ `RIVER.folded` scratch, no hot-path allocation)
  skips `sharedTwin === markShared(river)` stamps; all fold sites go through it.
- **`dockEnd`'s pin must fold the mouth's water only when the mouth is not itself shared.**
  `pinStation(J, s)` copies `s`'s pool into `J`; a mouth station that is a shared cut vertex
  stays booked on the piece that keeps it, so the fold double-books (residual +0.0766 at the
  dock step). Guard the fold with the same `markShared` stamp; keep the section merge unconditional.
- **`apply`'s settled writes are max-across-writers over full spans, reset each route.** Plain
  last-write lets a mouth clobber the through channel's junction share (routing "water created");
  an end-exclusive max leaves the two ends of a docked loop reading different arms (flow_graph
  "one share along the loop"). Every edge writes i0..i1 inclusive, `if (calm > s.settled)`,
  and the route reset zeroes settled so the max is fresh. A shared junction vertex shows the
  dominant arriving cross-section; the diversion shows in the span's solved flow, not the vertex.
- **Case-5's two-spring junction needs the dug L to reach the host trench.** A mouth short of the
  channel stays outside `DOCK_R`, the graph keeps it a boundary outlet, and the trib's share
  never joins the junction. Same fixture class as topology 9a.
- **long_balance's bounds guard runaway, not transients.** A reabsorbing 12-station piece pooled
  one window of wide sections (w 29, q 0.41) around step 4020 and recovered; the ledger stayed
  clean and the settled regime stayed a trunk. The contract is the sustained bound over the run's
  last stretch, not an instant peak.
- **A torus ramp cannot descend everywhere in X**, so the X seam always rises and the growth dig
  (monotone, never climbs) cannot cross it; base's "X-crossing" came from the old SEED_AMPLITUDE=2
  meander pushing stations onto natural ground across the seam. wrap_test case 6 asserts the Y-lap
  crossing instead.
