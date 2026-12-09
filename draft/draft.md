
# my idea (keep changes minimal, and short)

Goal: game river simulation, self-balancing, smooth behavior

River = two bank curves: left and right (no segments, no central curve). Optional mode: centerline + per-segment width (is segments good?).
River bed height is assumed equal between banks.
Water-surface slope along the flow direction drives speed.
River start from source in center of top half of map with Water amount Q

the river eats the heightmap sideways, along the normal of the outer curve: bigger
curvature (water wrapping toward the shore) → faster erosion.

- erosion ~ curvature  (outer bank) × water speed.
- deposition ~ 1/water speed: big curvature (shore bulging toward water = inner bank)
  deposits heightmap material and shrinks river width → natural balance: shrink →
  faster water → less deposition, so the river should settle at a stable width.
- water speed ~ heightmap difference along river flow direction
- water speed ~ 1/river width (distance between curves)

### this should not create tight angle.

- sin law with max near 60 degree sounds ok but i prefer more natural calculation, maybe tight angles cause low speed, but i did not find good solution how to solve this without complicated differential speed across river width. same also for deposition speed.
- curves elastic, bending resistance grows as a bend's total turn angle approaches a soft limit ~100°, damping the runaway; resist to influence that cause bend shores -> slower erosion and sedimentation.


- curve point count: resample by arc length;
- selector Tight-angle rule  Sin law| Elastic banks | Damp+cut
- intersections of rivers. i recommend do not spend time on render intersections properly but create just circle node and calculate currents split.

How do we stop runaway bends and tight angles (your unsolved question)?



erosion modes:
- fixed river bed (in this case set heightmap default to 0 and make just some virtual global map inclination instead of heightmap numbers)
- dynamic heightmap : river dig bed . i am not sure about complexity and is it worth to early prototypes. maybe deferred plan.

- amount of water -> river width : use Q + hydraulic geometry

- **Conserve mass.** Eroded volume = deposited volume + flow out from the map


## implementation sketch

### heightmap

- heightmap 128×256, typed array (Float32Array), values 0...1
default is 0.5 (using dynamic river bed) OR 0 when using global map inclination
+small noise like -0.05...0.05
+linear inclination 0...0.1  toward screen bottom OR 0 when using global map inclination

render scale to screen, keep aspect

### GUI

- erosion threshold
- deposition threshold
- simulation speed
- click to spawn/remove water source. slider near it to set Q
- map inclination slope angle

  (plan extends with: Q, slope S, roughness n, capacity exponent k, migration rate,
  elastic limit, debug views, reset)

- both models share code when possible

=======================

# review & refined architecture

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
