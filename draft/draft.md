i mark (version C1 an P1) as deferred, just note that system will be extended to support it.

# my idea (keep changes minimal, and short)

Goal: game river simulation, self-balancing, smooth behavior

River = two bank curves: left and right (no segments, no central curve). Optional mode (version C1): centerline + per-segment width (is segments good?).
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
- curves elastic (version C1), bending resistance grows as a bend's total turn angle approaches a soft limit ~100°, damping the runaway; resist to influence that cause bend shores -> slower erosion and sedimentation.


- curve point count: resample by arc length;
- selector Tight-angle rule  Sin law| Elastic banks | Damp+cut

### intersections of rivers

i recommend do not spend time on render intersections properly but create just circle node and calculate currents split. this is not special case: any intersection create such node (you may think about it as a lake) until we found better way to draw and represent it) then calculate in-out as current flow. rivers old leftovers and lakes possible. 
in case of central curve it is simple.
in case of only 2 river shores...
visually it is not difficult to connect intersected curves,
but without distribution nodes it looks like flow will break because we cant calculate river width properly in intersections. but if you can suggest something simple and good solve such cases without addition entities but with only 2 river shores curves - this will be good.  


How do we stop runaway bends and tight angles (your unsolved question)?



erosion modes:
- fixed river bed (in this case set heightmap default to 0 and make just some virtual global map inclination instead of heightmap numbers)
- dynamic heightmap (version C1): river dig bed . i am not sure about complexity and is it worth to early prototypes. maybe deferred plan.

- amount of water -> river width : use Q + hydraulic geometry

- **Conserve mass.** Eroded volume = deposited volume + flow out from the map
make source loop with out of map sink to keep mass.

## implementation sketch

- both models share code when possible

### heightmap

- heightmap 128×256, typed array (Float32Array), values 0...1
default is 0.5 (using dynamic river bed (version C1)) OR 0 when using global map inclination
+small noise like 0.1 amplitude
+linear inclination 0...0.1 toward screen bottom (version C1) OR 0 when using global map inclination

render scale to screen, keep aspect

### GUI

- erosion threshold
- deposition threshold
- simulation speed
- click to spawn/remove water source. slider near it to set Q
- map inclination slope angle (in version C1 it regenerate map), with global map inclination is live change
- generation noise hightmap amplitude
- debug, view modes speed/dissolved material/ other useful
  (plan extends with: Q, slope S, roughness n, capacity exponent k, migration rate,
  elastic limit, , reset)


=======================

# review (thoughts by LLM3, feel free to improve)

## verdict — is this good for a game?

yes. with the four fixes folded in, the rule set is the standard reduced meander model
(Ikeda-style migration + sediment capacity switch): self-balancing by construction,
cheap, and the emergent content — meanders, point bars, cutoffs, oxbows — comes for
free. the physics-level risks are settled; what remains is numerical, not physical:
explicit curve advection oscillates without per-step clamps + arc-length resampling
(both in the plan), and width↔speed must stay one law (fix 1, decided). build A first
is right; model B is a visual-features experiment, not a stability experiment.

## answer: how do we stop runaway bends and tight angles (the unsolved question)

no sin law, no differential speed across the channel. three natural brakes, each
acting at a different scale — together they cap bend growth with no special-case
angle rule:

1. **κ-saturation in the migration law (local).** migrate with effective curvature
   κ_eff = κ / (1 + (2κw)²), or simply clamp κ_eff ≤ 1/(2w). migration then peaks at
   r ≈ 2w — where natural meanders live (r/w ≈ 2...5) — and decays for sharper bends:
   tight bends erode slower, which is exactly the "tight angles cause low speed"
   intuition, but as one smooth term instead of a special case. cheap stand-in for the
   higher-order Ikeda–Parker / Howard–Knutson bend saturation. bonus: the saturation
   scale grows with w, so wider rivers bend gentler — matches the real λ ~ 10w
   meander scaling for free.
2. **per-bend damping (the elastic idea, kept, as a multiplier).** every point of a
   bend gets a gain 1 / (1 + (θ/θ_max)²), θ = the bend's total turn, θ_max ≈ 100°
   (your soft limit), applied to both erosion and deposition. a bend that keeps
   turning slows its own banks — the runaway is damped before it sharpens. no spring
   forces, just a gain. floor the gain at ~0.2 so a stalled bend still crawls toward
   cutoff instead of freezing as a permanent hairpin.
3. **cutoff (global, hard stop).** neck distance < ~2w → shortcut the loop, stamp the
   oxbow on the heightmap, Q continues down the short path (initialize the new
   channel at w_eq; if S ever becomes drop/path-length instead of a constant, the
   shortened path steepens it for free). whatever still runs away becomes a lake —
   game content, not a bug. a tight angle is then a transient state on the way to an
   oxbow, never an equilibrium the sim sits in.

tuning: bends sharpening past ~150° → lower θ_max or clamp to 1/(3w); meanders dying
young → raise them. the tight-angle selector stays as a debug toggle only: default =
damp + cut, sin law dropped.

## answer: "is segments good?" (centerline mode)

yes, but implicitly: store w, d, Q, load per point on the arc-length-resampled
centerline and interpolate between points. uniform "segments" come free from
resampling; dense points in bends come free from split/merge-by-curvature. a separate
segment struct is bookkeeping with no payoff.

## core rules

- flow continuity: Q = w·d·v ⇒ v = Q/(w·d). one speed law, not two (fix 1).
- Manning sets the equilibrium: v_eq = (1/n)·d^(2/3)·√S, w_eq = Q·n/(d^(5/3)·√S);
  erosion/deposition push w toward w_eq. (v3) numerical form: w += (w_eq − w)·min(1,
  rate·dt) with a small rate — monotone, no snap when Q changes or at junctions.
- sediment capacity C ≈ k·v^n, n ≈ 2..3. load < C → erode; load > C → deposit. one
  switch replaces "erosion ~ speed" and "deposition ~ 1/speed" (fix 2).
- migration: rate and direction ∝ v·κ_eff (Ikeda-style), κ_eff saturated per the
  answer above; κ from the centerline spline (in model B: the midpoint curve), sign
  applied per bank (fix 4). never κ from per-bank point angles.
- initial w, d from hydraulic geometry: w ≈ a·Q^0.5, d ≈ b·Q^0.4 (Leopold–Maddock).
- (v3) load advection: move the sediment load downstream ~1 segment per step — it
  travels with the water at ~v. puts point bars just downstream of the cut bank,
  where they belong, for free.
- mass budget (fix 3): cut-bank volume → load; point-bar fill ← load (never above
  waterline); the rest exits at the map edge. eroded = deposited + exported.
- junction: circle node; split Q by conductance ~ w·d·√S/length; ΣQ_out = Q_in.
  no mesh (decided, deferred).
- (v3) perf: touch heightmap cells only within ~1.5·w of the channel — cost ∝ river
  length, not map area.
- (v3, optional) per-cell erodibility 1/(1 + c·noise) — bends stall on hard banks,
  breaks visual uniformity for free.
- (v3, optional) downstream-weighted κ smoothing (Howard–Knutson convective term) —
  meanders then translate downstream like real ones; one convolution.

- cutoff: when a loop neck pinches below channel width, shortcut the loop and stamp an
  oxbow lake on the heightmap. meanders grow until cutoff — what real rivers do, and
  oxbows are free game content.

## four fixes needed

1. one speed law, not two. v = Q/(w·d) (continuity) gives v ∝ 1/width exactly;
   Manning equilibrium v_eq = (1/n)·d^(2/3)·√S gives the target width
   w_eq = Q/(d·v_eq). erosion/deposition then push w toward w_eq — the balance
   becomes explicit, monotone and tunable. **[decided]**
2. curvature says where, capacity says how much. split "erosion ~ curvature·speed"
   into: migration direction/rate ∝ v·κ (Ikeda-style), and magnitude from transport
   capacity C ∝ v^k, k = 2...3 — erode when load < C, deposit when load > C. one
   switching rule replaces "erosion ~ speed" and "deposition ~ 1/speed". **[decided]**
3. mass budget. track sediment load per segment: cut-bank volume enters the load,
   point-bar fill leaves it (never above waterline), the rest exits at the map edge.
   without this the heightmap drifts — land slowly vanishes or appears. **[decided]**
4. concentric-bank curvature asymmetry (found in review). the inner and outer
   bank of one bend are concentric arcs: κ_inner = 1/r_inner > κ_outer = 1/r_outer,
   so per-bank curvature makes deposition systematically outpace erosion → chronic
   narrowing. fix: compute κ from the centerline (in model B: the midpoint curve) and
   apply the sign per bank.

plus stability guards: per-step clamps (point move ≤ 0.25·spacing, width ±5%,
heightmap cell Δ ≤ 0.02) and light curve smoothing — explicit updates oscillate
without them.

## open questions → decisions

- amount of water → width: **[decided]** constant Q along the river (v1);
  w_eq = Q·n/(d^(5/3)·√S). if width should grow like real rivers, swap in
  w_eq = a·Q^0.5 (Leopold–Maddock) — one line, everything else unchanged.
- points on curves / dynamic precision: **[decided]** fixed arc-length spacing
  ~1...2 cells, split/merge by spacing and curvature, normals recomputed after
  resample, κ from the spline (Catmull-Rom), not from raw point angles.
- intersections: **[decided, deferred]** junction node rendered as a circle; split Q
  by branch conductance ~ w·d·√S/length, ΣQ_out = Q_in. do not mesh intersections.
- fixed bed vs dynamic heightmap: **[decided]** fixed bed + virtual slope: heightmap
  base 0 + noise ±0.05; slope S = 0...0.1 is a scalar parameter, not baked into the
  heightmap; the river only moves banks laterally. keep a localSlope() hook so a later
  "river digs its bed" phase can swap in without rewrite. dynamic bed = deferred
  backlog, not worth early prototypes.
- centerline segments: **[decided]** yes implicitly — per-point width (interpolated)
  on the resampled centerline; no segment struct (see answer above).

## conclusions for the development plan (task 2)

- both models share one core: heightmap + stamping, hydro (Q, d, S, capacity, load
  budget), render, GUI, scenario tests. only the channel representation differs —
  behind one Channel interface.
- model A (primary): centerline + width[]; migration ∝ v·κ; width from capacity
  feedback toward w_eq; cutoff on centerline self-proximity.
- model B (branch): this draft's two bank curves moving independently; shared normals
  from the midpoint curve; min-width anti-crossing constraint; asymmetric bank motion
  comes free.
- decision gate: after model B reaches parity, run both on the same scenario suite,
  keep the winner for the game.

## development plans

### Development Plan A — Centerline-first (recommended)

**Goal:** stable river with centerline, width, Q, sediment budget, and bank migration.

1. **Scaffold**
   - 128x256 heightmap typed array, noise + inclination.
   - Render with aspect preservation.
   - GUI: erosion/deposition thresholds, simulation speed.
2. **Flow-only centerline**
   - Centerline spline, arc-length resampling.
   - Per-segment Q, width, depth, slope.
   - Manning + continuity; visualize speed.
   - No erosion yet.
3. **Sediment + bank movement**
   - Sediment capacity C ≈ k v^n.
   - Erode/deposit with paired cross-section changes.
   - Move banks by curvature * v, clamped per step.
   - Track sediment budget; assert total drift is small.
4. **Stability + junctions**
   - Timestep scaled by local speed; clamp per-cell changes.
   - Optional simple junction node: split Q by conductance.
   - Tune thresholds until width settles instead of blowing up.

**Acceptance:** no blow-up, smooth curves, width stabilizes, sediment mass drift < ~1% over test runs.

### Development Plan B — Two-shore-curves-first (branch)

**Goal:** test your original two-bank representation directly.

1. **Scaffold** same as Plan A.
2. **Two bank splines**
   - Left/right bank curves, shared bed height.
   - Arc-length resampling; curvature from spline.
3. **Flow approximation**
   - Compute local width and centerline proxy.
   - Use continuity + Manning proxy for speed.
4. **Erosion/deposition**
   - Outer bank erosion ∝ curvature * v.
   - Inner bank deposition when capacity drops.
   - Paired changes + sediment budget + per-step clamp.
5. **Optional elastic-bank branch**
   - Soft limit near 100° as separate toggle/test.
6. **Acceptance** same as Plan A, but expect more tuning and higher instability risk.

**Recommendation:** build Plan A first. Use Plan B as a comparison prototype once Plan A is stable.

## acceptance criteria

- no blow-up, smooth curves, width settles at w_eq ± 10%, sediment mass drift < ~1%
  per run.
- seeded straight channel + small lateral noise → meanders emerge, grow, then
  saturate or cut off.
- any bend with total turn > ~150° resolves within N steps — damped to a stall, or
  cut off; never grows without bound, never persists as a hairpin.
- junctions: ΣQ_out = Q_in exactly; widths relax smoothly, no visual pop.
- scenario suite seeded, reproducible, identical for models A and B (decision gate).
