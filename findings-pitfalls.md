# findings and pitfalls for LLM agents

notes from building the law prototype (`prototypes/law.js`, `prototypes/curve.js`, `experiments/law_probe.js`).
each entry: what went wrong or what worked, and the rule that follows.

## a centerline that shifts by its own local curvature is anti-diffusion

`x += (v * kappa) * n` with `kappa` from a three-point stencil is unstable at every resolved wavelength. the discrete Laplacian has eigenvalue `(2cos(q ds) - 2)/ds^2`, so subtracting it with a positive coefficient amplifies every mode; short waves grow fastest.

measured: a `2%` sine perturbation of a straight line grows in every mode, worst at the grid scale. this is the single most expensive mistake to make late — the whole bend loop is built on it.

three things are needed together, not one:
1. **non-local bend measurement** — a centered moving average over `winW` widths. without it, the sawtooth wins.
2. **an explicit stabilizer** — one diffusion sweep, `k <= 0.25` for stability, and `k >= migK * w^2 / ds^2` to beat the anti-diffusion. the window is narrow; check both ends.
3. **constant `ds` resampling** — a grid that follows `L` lets `ds` creep; every rate then creeps with it. meanders must not inflate the step.

with all three, the previous section law measured monotone growth in wavelength and **modes
below `lambda/w ~ 1.5` were damped** (0.46 at `lambda/w = 1.0`, 21.7 at `lambda/w = 24`). Those
numbers are historical, not acceptance bands for the current speed-scaled law. The current
migration response is linear in curvature magnitude and actual speed; it has no curvature
saturation and does not impose a preferred wavelength or width. Rerun the mode sweep before
changing the filter constants. The lag shifts the signal; the centered window is the stabilizer.

## turn damping must reach zero, not a floor

`gain = max(floor, 1/(1+(theta/thetaMax)^2))` keeps a hard bend migrating at `floor` forever. sinuosity then grows without bound because nothing stops the bend from winding. The old-law measurement was sinuosity 268 after 15k steps, 27 cutoffs, grid saturated.

vanishing gain (`(1-u)^2`, elastic mode) bounds it: sinuosity 20, **zero** cutoffs, drift 1.3e-9. the bend stalls and the reach relaxes around it. recommended default.

## width has no equilibrium target; speed controls erosion

the first width law had a `wEq` feedback band and curvature saturation. it pulled channels toward a target width and made the clear-water result depend on an extra controller. those rules are not part of the current design.

current section rates are `E = migK * (v/vRef) * abs(kappa*wRef)` and `D = min(supply * migK * abs(kappa*wRef) / (v/vRef), m/(d*dt))`. Clear source (`supply = 0`) has no depositional budget: all eroded load is carried to the sink. At constant Q, width can only grow from bank erosion; because `v = Q/(w*d)`, the positive erosion rate falls continuously as width expands. There is no `wMin`, `wMax`, width-relaxation term, dead band, or curvature saturation. The elastic turn gain remains an independent bend-resistance rule.

measured with a seeded clear-water reach and cutoff disabled: `w` 10 -> 15.338 over 10k steps, the mean growth rate fell from `1.255e-3` to `8.511e-4` cells per simulated time, and density-sum ledger drift was `2.4e-15`. At finite width `1e6`, the law still returns positive erosion (`2.0e-7` at the probe curvature). A Q change `20 -> 4` scales width by `0.447214` through the Manning reference width.

## mass ledger: density vs volume nearly cost a day

four distinct leaks, all from mixing units:
- `sumEro += (eOut+eIn) * d * ds` while `m[i]` was a **density** updated without `ds`. one side volume, one side density.
- `sumIn += flux[1] * ds` while the receiving segment got `flux[1]` as density.
- resample interpolates a density onto a new grid; the integral is not preserved, so renormalize to the measured total **after** interpolating, and guard `newTotal > 1e-12` (a `0/0` there silently injects mass every step).
- `ch.sumEro += sumE` / `ch.sumDep += sumD` were **dropped entirely** in a rewrite. mass appeared from nowhere for hours of debugging. `grep` the ledger keys after any rewrite of the step loop.
- the source ghost cell (segment 1) is refilled on each advection substep. Do not erode it: that load is overwritten before it can enter the reach, leaking mass at the inlet.

rule: pick one unit for the ledger (density sum), use it in resample, ledger, and advection. cutoffs retire sediment: `sumRetired` must be a ledger term or every cutoff looks like a leak.

## shore sediment lives on the spine sections, and retries scale amounts

The shore engine rebuilds its spine — and its section count — on every committed step, so a sediment array indexed by section belongs to the old spine. Working order (in `river.js`): snapshot widths, arc positions, and load; let `SHORE.step` commit geometry; apply `eroAmt - depAmt` and advect on the old grid; remap by arc length onto the new spine and renormalize the `i>=2` sum, exactly as `CURVE.resample` does. Advecting after the remap would need the same remap earlier and breaks the proven centerline step order.

Retry halving multiplies the displacement factor in `SHORE.step`; the per-section `eroAmt`/`depAmt` must be scaled by the same factor on commit. Scaling only the totals leaves geometry and every geometry test green while the ledger silently drifts by the retry fraction. A rejected step must scale nothing: amounts zeroed, sediment and ledger untouched, which `river_ledger.js` asserts byte-for-byte on the sediment array.

## measure the ledger as an absolute residual, not a ratio

`drift = residual / income` divides by zero when there is no erosion and no feed, and prints `4e11` for a channel that is perfectly conservative. print the absolute residual in the ledger's density-sum units and the ratio separately, and treat income below a threshold as "ratio undefined".

## verification order that would have been faster

1. unit-test the section law alone: erosion scales with actual speed and curvature; clear supply has no deposition; supplied deposition is inverse-speed and load-capped.
2. unit-test Q changes alone: `setQ()` scales width by the Manning reference-width ratio and updates actual speed without changing sediment.
3. unit-test advection alone: put a blob in a straight pipe, run, check `blob = out`. caught a 2x outflow bug immediately.
4. only then run the coupled loop. every coupled diagnostic was ambiguous until the halves were proven.

## a splice compared against its own output cannot detect deletion

`SHORE.validate` pairs the candidate and then checks that the paired domain reaches both ends of the *candidate* shore. A splice that bridges a neck shortens both banks first, so the deleted source-end sections are no longer there to be missed: the check compares the shortened shore against the shortened spine and passes. The first neck fixture passed with 143 of 295 bank points unpaired (49%) and a 65-point hole at position 0.

rule: a candidate is judged against the coverage the reach already had. `SHORE.preserves` compares `trial.leftPos[0]`/`rightPos[0]` to the committed `spine.leftPos[0]`/`rightPos[0]`, not to the candidate's own length. Any candidate that moves either end inward is refused.

## a neck's two limbs must be aligned, and a single spine cannot carry the swap

A cutoff removes the loop between two limbs of one bend, so the limbs run either with the current (chute, parallel tangents) or against it (oxbow, anti-parallel). A pinch between unrelated bends meets near right angles; bridging it installs a 90-degree corner in the channel and pairs badly (`crossed`, `inverted`). Measured: a wide evolved reach produced its closest approach at 92 degrees, and a 1.25-turn spiral fixture produced a 0-degree switchback with 90-degree corners. Neither is a cutoff.

Even for a true neck, one spine cannot represent the result: the bank that approaches from the head continues into the opposite bank of the tail, so the reconnect requires a bank-side swap at the throat. Attempting it in one spine inverts the cross-sections (`inv=161` on a U-neck at gap 2w). The correct model is two reaches joined at a node, which is the 0.4.0 graph; the single-reach splice can only express a chute where the banks already match.

## arc-grid fallback permanently doubles ds

`SPINE.output` used to sample at the raw merged count whenever `maxGap > window + 1`. A merge gap is a skipped pair, and the guard treated it as a reason to stop resampling. Result: `ds` jumped 0.5 -> 1.05 mid-run and the spine fell from 799 to 389 points, losing half its resolution permanently (`rawN` stays near the merged count on every later step). The reach then had 66-71% of bank points unpaired and could never form the neck that would have relieved it.

rule: keep the grid tied to arc length, not to how many pairs the merge happened to produce. Interpolating across a merge gap is exactly what the resampler already does; `capacity` is the only legitimate clamp.

## routed discharge is applied with setQ, so the split keeps moving

Conductance uses the current width, then `setQ` scales that width to the discharge just assigned. A branch that starts wider therefore takes a larger share on the next step as well. From widths 4 and 8 at total Q 18 the first split is 6/12; after 20 steps it is about 0.56/17.44. The sum stays 18 and neither reach is rejected. Do not freeze the first split, and do not treat that drift as a leak.

## algebraic node load plus reach injection creates sediment

`NODE.route` splits `edge.load` as a steady flux. If that same number is also injected into the downstream reach while the upstream reach still holds the in-transit load, the node has created a second copy. The coupled walk must feed `edge.sent` — the upstream reach's export this step — and book it once as downstream `sumIn`. A bound reach ignores `LAW.p.supply` for the same reason: source feed belongs on the source node, not in both places.

## pair() writes into its output spine, including rawW

`SPINE.pair(..., spine, ...)` resets and fills `spine.rawW`, `rawL`, `rawR`, `rawS` as scratch. Staging candidate widths in `trial.rawW` and then pairing into `trial` destroys the staged values. `cutoffCandidate` survives only because it calls `fromCenterline` (which reads `rawW`) before `validate` (which pairs into `trial`). Record any reordering of those two calls in the worklog, or the widths silently become the previous spine's.

## two fixes can hide each other

The neck detach failed three times in a row for three unrelated reasons, and each fix uncovered the next one: a doubled sample in `RIVER.lay` (folding `dst[0]` into section 2 after the renormalization had already placed the total there), then a doubled node load (`RIVER.place` had already booked the span as `sumIn`, and `addReach` read that accumulated total into the edge), then a tail slice refused because `SHORE.slice(j, n-1)` read `s.leftPos[n-1]`, past the end of a spine that had come out shorter than its banks.

rule: when a transaction refuses, check each of its three outputs independently before suspecting the transaction. Conserving the sum is not enough — the first failure reported a total of 274.65 against an expected 273 because the parts were right and the parent was not.

## a self-edge breaks indegree, and a dead ring cannot spend its load

`compile` counted a self-edge once as incoming and once as outgoing. Kahn then decremented the ring's node for the same edge that had raised its indegree, and the node never reached zero: every graph with a ring was uncompilable. Skip `edge.to === edge.from`.

A ring at `Q = 0` holds load it can never export. Booking it as the ring's `sumSent` closes the ring's ledger; park that export at the node as `settled` and release it gradually. Do not also include the self-edge's `sent` in the next node inlet: that duplicates the entire settled amount even though every individual reach ledger still closes. On the oxbow fixture this duplicated 155.70 units; the node-to-reach transfer must equal the upstream export plus the released fraction.

## `pull` reads the reach, so it cannot run before the edges that read it

`NODE.pull` overwrites each edge's geometry from its bound reach. In a detach the halves have just been built and the parent is about to be removed: running `pull` before `addReach` reads whatever the parent still holds into the halves' edges, and running it after removal returns `null` and aborts the detach. `addReach` reads the reach itself; `pull` belongs to later steps.

## a spine can be shorter than its banks, and `leftPos[n-1]` is then not the end

After a shore step the left bank can be longer than the paired spine (`ln=306` against `n=272`). `SHORE.slice` read `s.leftPos[i1]` for the tail span, got `undefined`, and every comparison against it was false, so the slice was refused with no diagnostic. Resolve `i1 === n-1` against `src.ln - 1` / `src.rn - 1` instead. The same guard is why a refused tail no longer yields a zero-length reach that `RIVER.geometry` and `addReach` reject.

## a removed reach takes its history with it, unless the graph keeps it

The global ledger is `Σ sourceLoad·steps + Σ sumEro + graph.eroPast = Σ sumDep + graph.depPast + shed + suspended + settled`. `sumEro`/`sumDep` live on the reach's shore, so a split or join that drops a parent silently deletes its erosion and deposition history from every later total: the identity opens by exactly the parent's lifetime totals. Archive both into `graph.eroPast`/`depPast` at commit time, next to the `RIVER.take`. `sumIn`/`sumOut`/`sumSent` need no archive — they cancel out of the identity.

## section pruning loses the pruned section's suspended load

`SHORE.resampleCandidate` can shorten the spine (the node_global hairpin went 275 → 272 sections in three steps), and the `m` remap that follows interpolates rather than integrates: mass sitting on a vanished section drops out. In `node_global` this booked once as a constant 6.38e-3 residual over the first two steps and then stayed flat (rel 4.9e-7 at 5000 steps). It is bounded in practice, but a run that prunes a loaded section will show the same step; do not chase it as a routing leak.

## assert.equal on graph objects OOMs instead of reporting

A failing `assert.equal(rg.edges[0], re1)` never printed: formatting the two edge objects (reach → shore → spines → banks) blew the heap and the process died with SIGKILL 137, which looks like an infinite loop. Compare identities with `assert.ok(a === b, 'short message')` in any test that touches reaches or graphs.

## a tight hairpin dies to its own setQ

The oxbow fixture (gap 10.7, width 10) declares a width that clears the opposite bank by 0.7. When the routed discharge differs from `shore.q`, `setQ` scales the width toward `wEq(q)`; the first scale that lands inside the gap makes every later `SHORE.step` fail validate, `sh.steps` freezes, and the detach cadence never fires (58 rejects in 60 steps). After `NODE.route`, assign `reach.shore.q = edge.q` so the declared widths stand and `setQ` no-ops; while `shore.q` still exceeds the routed value, upward scales that would pinch fail safely.

## a face walk that keeps the right side out finds one face, not many

Sorting half-edges by angle around each vertex is not enough; the `next` pointer decides what a face is.
If `next(h)` is the ring **successor** of `h`'s twin, the walk keeps the body on its right and trips over
the figure's own crossbar: two axis-aligned rectangles gave one face with shoelace `-1680` where two
bodies of `480` each were expected. The ring **predecessor** of the twin keeps the left side inside the
face — the two rectangles then give `2` faces of `480`, and two crossed squares give `3` (`175` total):
the lens plus each square's remainder. Sign is the other half: the same walls walked from the outside wind
negative, so `area > 0` separates bodies from land and every half-edge belongs to exactly one of the two.

## wall voting has to claim the walls back, or it votes against ghosts

The second re-derivation reads the labels the first one wrote. Writing new bodies into the walls only in
the first build left the second voting against body ids that no longer existed, and a two-body merge
reported `sum(Q) = 0` while the internal maths was correct. Claim after every build or transfer, never
only once.

## a body's ends are not its farthest ring positions

A periodic double sweep from an arbitrary ring vertex measures the ring's shape, not the channel's. On a
"bow-tie" body — a junction blob with two long straight top walls and a pointed bottom — it picked a
top corner and the tip, and the pool at the real junction got no outlets. The far sweep has to start at
the boundary point farthest from the centroid: that point is the end of a channel, so its farthest
partner is the other end.

## rate per face, storage per pool

Faces carry a rate (`Q`) and sediment, and the routing pass is one-step: `face.qin` leaves at the lower
end in the same pass and `face.q` is what arrives. Carrying `face.q` into the next pass as well doubles
the flow once pools hold (`in=1 out=2` in the first cycle test); not carrying anything drops the water a
face holds before it reaches a pool. A step's own accounting is `poolExitQ + poolRetainedQ == inflow`,
which is the invariant to assert — `sum(face.q)` is the same number one layer up and double counts if it
is added to the pool side.

## paired shore indices (`leftPos`/`rightPos`) vs raw bank indices at mesh junctions

Embedding raw bank indices (`0..sh.ln-1` and `0..sh.rn-1`) into the curve mesh fails in two ways at
junctions: curved banks have unequal sample counts (`ln !== rn`), so the two bank points adjacent to a
pool vertex do not form a cross-section and `FACES.chord` measures a diagonal instead of the channel
width; and adjacent branches meeting at a junction have banks within `touchDist` (3.8) / `snapDist` (4.5)
near the vertex, so `TOPO.merge` snaps the two branches' banks together and pinches one mouth. Sampling
paired positions `s.leftPos[si]` and `s.rightPos[si]` starting at `mJoint = round(max(8, 0.9 * wMean) / ds)`
at multi-reach junctions guarantees that the two neighbours of the pool vertex are a true paired
cross-section (`chord == w[i0]`) and keeps branch walls outside the snap zone.


## fable merge layer: parallel-edge fusion and cubic midpoint subdivision

The merge layer was ported from `claude-fable-5.2-xhigh/src/sim/Sim.ts` (commit `517c248`):
`contact` welds a node to a foreign segment (near endpoint within `snapDist`, else split and
average), `mergeNodes` rewires the lower node into the higher one and **fuses parallel edges that
appear**, choosing which pair of the four sides survives by the cross sign of `(p->o, p->q)` so the
cell squeezed between them vanishes and the two outer bodies stay; `splitMid` subdivides with a
4-point (cubic) midpoint (each neighbour delta / 16, clamped to 0.2 * len) so curves stay smooth;
`crossings` is the safety net that splits both straddling segments and merges the two new nodes.

Before this port the repo only snapped/split touching vertices and never fused parallel edges or
resampled with a curved midpoint. Measured on the facing-reaches fixture (two 114 px reaches crossing
at 20 px width): the old merge left a degree-8 junction with four zero-q sliver faces (12.6, 10.5,
2, 8 px²) and `q = 24 / 16 / 20 / 20` from the wall vote; the fable port yields a degree-6 junction
with three degree-3 junctions and **no sliver faces** — four clean faces with `q = 20 / 20 / 21.4 /
18.6` (the wall-length vote splitting the crossing's water by the fused walls). Same test still
shows the visible "bowtie" pinch because the two reaches cross at their centre with a full-width
mouth; that is geometry, not a merge defect.

pitfall: `mergeNodes(p, q)` must never absorb a `kind` node (source/sink/junction). The fixture
list expects a keyed junction to survive any later `adapt`/`merge`; the swap only happens when
exactly one side is keyed. Also a `dSq` scoping slip in `adapt`'s tip-drop branch (`dSq` was
declared only on the split loop) threw a `ReferenceError` that `node --check` did not catch — run the
experiment, not just the syntax check.

## merge must run before faces, but a second merge after relax is not the fix

`FACES.sync` runs `merge` then `adapt` then `popLoops` then `relax` then `build`. The fable frame
runs `resolveCrossings()` last, after the physics settle, right before `rebuildFaces()`. Tried adding
a second `TOPO.merge(mesh)` after `relax`: on the facing-reaches crossing it made things worse
(6 faces including two zero-q lens triangles of 10.8 and 4.1 px² and a degree-7 junction, crossing
reappearing every other step), because the second merge operates on the already-adapted walls near
the mouth-cut vertex and keeps splitting snippets. Keep the single merge in place; do not re-merge
after relax.

What *does* visibly merge: two sources placed close together (default at x=55 and a second at
x=78). After 100 frames the mesh fuses the facing banks into one body silhouette (3 faces, 2 reaches,
no crossing, degree-3 junctions at the confluence) — the browser case to test by hand.
