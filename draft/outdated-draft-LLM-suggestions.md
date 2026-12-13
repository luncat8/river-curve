

# review & refined architecture

> **status: superseded in part.** the prototype (`prototypes/`, `experiments/law_probe.js`)
> measured the claims below. what held up, what did not, and what replaced it is recorded at the
> end under "measured corrections". plans `0.1.0` .. `0.4.0` are the current design.

## verdict — is this good for a game?

yes. the rule set is a self-balancing reduced meander + network model (Ikeda–Howard–Knutson migration + threshold/capacity bank balance + universal lake-node graph): cheap, zero hot-path allocations, and the emergent content — meanders, point bars, hill deflection, confluences, braids, cutoffs, oxbows — comes from one set of conservation laws without scripted special cases.

## key improvements over initial review

1. **unified cross-section physics shared 100% by both engines (`centerline` | `banks`).**
   instead of maintaining two separate physics implementations (or fighting between forced `w -> w_eq` snapping and sediment capacity `C`), one hydro step computes outward bank displacements `(dnLeft, dnRight)` and updated `load` per cross-section:
   - **Engine A (`centerline`):** implicit arc-length segments storing `(x, y, w, d, load)` per resampled point; applies `center += n * 0.5 * (dnLeft - dnRight)` and `w += dnLeft + dnRight`.
   - **Engine B (`banks`):** two independent resampled bank splines `left[]` and `right[]`; reconstructs a medial/normal correspondence spine each step to evaluate `w` and shared curvature `κ` (avoiding both concentric-bank curvature bias and outer/inner arc-length index drift), then displaces `left` by `+dnLeft * n` and `right` by `-dnRight * n` with a min-width anti-crossing guard.
   - **live GUI switch:** converts channel state in place between Engine A and Engine B.

2. **thresholds + capacity self-balance (no forced `w_eq` override) + closed `sink -> source` loop.**
   - hydraulic geometry `d = d0 * Q^0.3` (`d0 = 0.10`) makes Manning equilibrium `w_eq = Q * n / (d^(5/3) * √S)` scale as `Q^0.5` (Leopold–Maddock) with real-world `n ≈ 0.025`, `S ≈ 0.02`, giving `w_eq ≈ 5..12` cells on `128×256` and `h_bed = h_water - d` safely inside `[0, 1]`.
   - `w_eq` only seeds newly spawned reaches; live width evolves naturally from bank erosion (`v > v_erode` and `load < C`) minus bar deposition (`v < v_deposit` or `load > C`), where `C = k * max(0, v - v_erode)^n_cap` and `v = Q / (w * d)`.
   - **source sediment boundary (`sourceFeed` setting):**
     - `'loop'` (default): sediment exiting out-of-map sinks loops back into active sources weighted by `Q_src / ΣQ_src` — total map + in-transit mass is strictly constant (`drift ~ 0`).
     - `'graded'` (optional): sources inject equilibrium `C(v_eq)`, sinks export out of map.
     - `'clear'` (optional): sources inject `0` sediment; `v_erode` bounds source widening.

3. **mandatory causal downstream `κ_lag` filter (not optional).**
   unfiltered local `migration ∝ v * κ(s)` acts like backward diffusion at grid scale (`2·ds` sawtooth) and cannot translate bends downstream. a 1-pass exponential lag filter downstream along arc length (`L_lag ≈ 2.5 * w`, 4 flops/point) eliminates grid sawtooth, selects natural wavelength `λ ≈ 10..12 w`, places peak bank cut slightly downstream of the apex, and produces realistic gooseneck cutoffs.

4. **floodplain heightmap (`0.5 ± 0.05`) + fractional cell cut/fill = exact mass truth.**
   in fixed-bed + virtual-slope `S` mode, terrain sits at `0.5 ± 0.05`, water surface at `0.45`, carved bed at `0.45 - d`. eroded sediment entering `load` and point-bar sediment leaving `load` (capped at `h_water = 0.45`) are measured directly from heightmap cell `Δh` within `~1.5 * w` of the channel:
   - hills (`+0.05`) naturally require more volume to carve, deflecting bends with no separate erodibility hack.
   - point bars visibly sit at `0.45` behind migrating inner banks; abandoned loops stay carved at `h_bed < 0.45` as oxbow lakes.

5. **universal lake-node network (no special cases for confluence, split, or cutoff).**
   every reach connects `node_in -> node_out` in a directed graph of circle/lake nodes (`source`, `lake`, `sink`):
   - **any intersection** (two rivers meeting, two rivers crossing, or one river pinching its own meander neck) inserts/merges a circle `lake` node at the contact point and splits attached reaches into incoming (uphill) and outgoing (downhill) edges.
   - each node sums `Q_total = ΣQ_in + Q_src` and `Load_total = ΣLoad_in + Load_src`, splitting outflow across outgoing reaches by conductance `G_e = w_e * d_e * √S_e / max(L_e, w_e)`.
   - confluences (`2 in, 1 out`), crossings (`2 in, 2 out`), bifurcations (`1 in, 2 out`), and meander cutoffs (`self-loop has ΔH = 0 ⇒ G = 0 ⇒ Q = 0`, detaching into a heightmap oxbow) all come from this one solver.

## stopping runaway bends and tight angles

three natural brakes, plus debug selector (`Damp+cut` default | `Elastic banks` | `Sin law`):
1. **local `κ`-saturation:** `κ_eff = κ_lag / (1 + (2 * κ_lag * w)^2)` peaks at `r = 2w` and decays for tighter bends.
2. **per-bend turn damping:** gain `g = max(0.2, 1 / (1 + (θ / θ_max)^2))` with `θ_max ≈ 100°`, applied to lateral bank migration. (`Elastic banks` mode drops the `0.2` floor to stall near `θ_max` without cutting; `Sin law` uses `sin` turn scaling for comparison.)
3. **neck intersection -> lake node -> oxbow:** when neck distance drops below channel width, the universal intersection detector merges the neck at a lake node; the zero-drop loop loses flow (`G = 0`) and retires onto the heightmap as an oxbow lake.

## plan roadmap

standalone plans in root:
- `0.1.0-plan.md` — scaffold, `128×256` floodplain heightmap, mass accounting, aspect-preserving renderer.
- `0.2.0-plan.md` — spline geometry, shared hydro/sediment solver, Engine A (`centerline`), closed `sink -> source` loop.
- `0.3.0-plan.md` — Engine B (`banks`: two independent shore splines + spine pairing) and live engine conversion.
- `0.4.0-plan.md` — unified lake-node river graph (multi-source pioneer growth, universal intersections, conductance split, oxbow retirement).
- `gui.1-plan.md` — interactive controls, engine/mode switches, clickable water sources with floating `Q` slider, debug overlays.
- `exp.1-plan.md` — headless Node scenario suite and Engine A vs Engine B comparison harness.

## acceptance criteria

- no blow-up, smooth curves, width settles near equilibrium without oscillation.
- closed `sink -> source` loop conserves total map + in-transit mass (`|drift| < 0.01%`); open modes conserve `eroded + L_in = deposited + exported` within `< 0.1%`.
- seeded straight channel + tiny noise develops `λ ~ 10w` meanders that translate downstream and either damp or cut off into oxbow lakes.
- any bend exceeding `~150°` resolves via damping or neck cutoff — never grows unbounded or freezes as a jagged kink.
- intersections (confluences, crossings, cutoffs) satisfy `ΣQ_out = ΣQ_in + Q_src` and `ΣLoad_out = ΣLoad_in + Load_src` at every node.
- reproducible headless scenario suite runs identically on Engine A and Engine B.

---

# measured corrections

the prototype ran the law end to end. these are the places the review above was wrong or incomplete.

**1. a curvature lag filter is not sufficient, and a centered window is not optional.**
`migration ∝ v · κ` with stencil curvature is anti-diffusion at every resolved wavelength; the
discrete Laplacian eigenvalue is `(2cos(q·ds) − 2)/ds²`, so a positive coefficient amplifies all
modes with no preferred scale. a causal lag alone leaves that intact. the measured fix is a
**centered box average over `winW` widths** on top of the lag, plus one explicit diffusion sweep,
plus constant-`ds` resampling. with all three the law is stable but it does **not** select a preferred wavelength: measured
growth is monotone in wavelength with a damping threshold at `λ/w ≈ 1.5` and no upper cutoff.
also: a fixed-`n` grid lets `ds` creep 1.12 → 1.65 as meanders lengthen, and every rate expressed
per step creeps with it. judge the model by bounded sinuosity, not by a wavelength peak.

**2. the turn-damping floor is the bug, not the safety net.**
`g = max(0.2, 1/(1+u²))` keeps every hard bend migrating at 20% forever. measured over 15k steps:
sinuosity **268**, 27 cutoffs, grid saturated. dropping the floor so the gain reaches zero
(`(1−u)²`) gives sinuosity **20**, **zero** cutoffs, drift `1.3e-9`. elastic is the default;
damp+cut is a comparison mode, not the safe one.

**3. `'graded'` must be the default feed, and clear water must be documented as widening.**
with clear feed the channel never settles: `w` 10 → 15.2, `wStd` 5.8, speed 0.66, still drifting
at 30k steps. graded feed pins `w = 10.01`, `wStd = 0.02`, speed 0.998, drift `1.6e-4`. the review
called clear water "optional"; it is a mode with a known consequence, not an equal default.

**4. the mass ledger is the hardest part and the review understates it.**
four unit errors produced phantom mass: erosion summed in volume while `m` was a density; income
summed `flux·ds` while the receiver took `flux`; resample's `0/0` renormalization injected mass;
and `sumEro += sumE` / `sumDep += sumD` were dropped in a rewrite. rule: one unit (density sum)
for resample, advection and ledger; renormalize after interpolating, not before; cutoffs need a
`sumRetired` term. straight channel reaches drift `2e-17`; with graded feed and cutoffs `6e-5`.

**5. `d0 = 0.10` in the review is wrong for a 10-cell reference channel.** the rating curve is
`dRef · (Q/qRef)^0.3` with `dRef` solved from `wEq(qRef) = wRef`. solving gives `dRef ≈ 0.598` at
`wRef = 10, n = 0.03, S = 0.02`, which keeps `Q`–width scaling exact from `Q = 4` (`w = 4.48`) to
`Q = 120` (`w = 24.60`) with no per-scenario tuning.

**6. centreline first was the right call, and the reason is the law, not the geometry.**
the whole first milestone is 500 lines because the geometry is a debug vehicle: the width balance,
the bend wavelength selection and the ledger are all provable on one line. two shores inherits the
law unchanged (`0.2.0`). the review's "both engines from day one" would have doubled the code
before any of those three numbers existed.

**7. keep the roadmap, reorder the milestones.**
`0.1.0` is now the law and the centerline engine (not scaffolding). the heightmap moves to
`0.3.0` because `resist(x, y)` is already the seam in the law and needs no new physics. the lake
node graph stays last, where it belongs.

---

# current width rule

The measured corrections above describe the earlier width-relaxation law; they are historical,
not the current acceptance target. The current section law has no width target, dead band, width
floor, or curvature saturation. At constant Q and with no incoming sediment, erosion is
proportional to actual speed and curvature, deposition has no available source budget, and the
clear-water reach widens at a continuously decreasing positive rate. A Q decrease contracts
wet width by the Manning reference-width ratio. See `0.1.0-plan.md` and
`findings-pitfalls.md` for the current formulas and measurements.
