# river-curve plans

index of the design. every plan is standalone; this page is the shared model, the mode map, and the numbers that all modes use.

## what the river is

two curves and one law. nothing else is a first-class entity.

- `central line` mode: **one** curve plus a width per section. cheapest, proves the law. the only mode with circle nodes (draft's exception for crossings).
- every other mode: **two** curves (`L` left shore, `R` right shore) and the water between them. no water mesh, no volume field, no per-segment entities, no nodes on the terrain.

bed height is equal between banks (draft), so the water column is described by width and speed only. heightmap supplies bed height, local slope and how hard the ground is to erode.

## the law (shared by every mode, defined here once)

three inputs from the water, one from the ground:

	v      speed          px/s, from slope and width: v = Q / (w * d)
	k_i    curvature      signed, per shore (outer bank / inner bank)
	c      dissolved load kg-equivalent per px of channel
	g      ground         heightmap height and slope under the bank

one signed bank-normal rate per shore, px/s:

	outward (erosion)   e = k_e * hard(v/v_eq - thr_e) * (1 + k_c*k_i_eff) * ero(g)
	inward  (deposition) a = k_d * hard(thr_d - v/v_eq) * (0.5 + 0.5*c/c_ref)
	migration            m = k_m * v * k_i_eff          outer shore +, inner shore -

	rate_i = e - a + m_i     hard(x) = max(0, x)

and the load is carried, not invented:

	c' = c + (eroded volume - deposited volume) / (w*ds)   advected downstream, split at junctions

what each input does, and why it is enough:

| input | effect | the feedback it closes |
|---|---|---|
| `v` | fast water erodes, slow water deposits | narrow -> `v` up -> more erosion -> widens; wide -> `v` down -> more deposition -> narrows. the draft's self-balancing loop, stated once |
| `k` | shifts erosion to the outer bank and deposition to the inner bank | a bend migrates instead of merely widening; tight bends saturate through `k_eff` so they cannot run away |
| `c` | more load deposits up to 2x faster | the load factor only speeds deposition where there is material to drop; it is never the reason deposition happens. gating deposition on load alone would leave a wide, clear channel stuck wide (checked: `k_d` alone would never close a 24 px channel), and the draft's rule is speed, not load |
| `g` | a hill is hard to erode, soft ground is easy | terrain deflects a bend with no erodibility hack and no special case |
| `v_eq` | the speed the channel is built for at the local slope | ties equilibrium width to `S` and `Q`: `v_eq ~ sqrt(S)`, `d ~ sqrt(Q)`, so `w_eq ~ sqrt(Q)/sqrt(S)` |

`k_eff = k / (1 + (3*k*w)^2)` saturates curvature, so erosion peaks at `k = 1/(3w)` and falls for tighter bends: a tight bend is slow, which is the draft's "tight angles cause low speed" without a differential across the width. the selector in the tight-angle section below decides what happens when a bend still closes.

two stability notes that keep the law from ringing:

- `e` reads `v/v_eq = w_eq/w`, so `dw/dt ~ -k_e*(w - w_eq)/w_eq`: a pure exponential with time constant `w_eq/k_e = 6/0.05 = 120 s` at reference, faster when the channel is narrow. it cannot overshoot, because the reaction is linear in `w`.
- `a` is `k_d*(1 - w_eq/w)` for clear water, i.e. linear in the width error like `e`, so the two terms cannot oscillate against each other. `c` only scales `a` by `0.5..1.5x`, and `c` is fed by erosion and decayed by advection, so it cannot drive the width on its own. checked in node: from `w = 3 / 12 / 24 / 40`, `k_d = 0.1` reaches `6.000` with 0 overshoot; at `k_d = 0.05` an extreme `w = 40` seed overshoots 0.4 px first. `k_d >= k_e/2` is the working bound.

## why this is a single law and not a solver

every quantity in the law is local: a section reads `w`, `v`, `k`, `c`, `g` from itself and its two neighbours, writes one normal offset per shore, and the next step recomputes everything from the curves. there is no linear system, no iteration, no global state except `Q` and the load carried by the flow. no allocations per step.

## calibration (map 128x256, 1 elevation unit = 16 px, water surface 0.45)

| constant | value | why |
|---|---|---|
| `Q_ref`, `w_ref` | 3, 6 px | reference channel: `Q = w*d*v` at `v = 1`, `d = 0.5` |
| `d0` | 0.5 at `Q_ref` | depth from `d = d0*sqrt(Q/Q_ref)`, max `1.2` (bed 0..0.45 is only drawn, depth is band-limited) |
| `S_ref` | 1/2560 | one-screen tilt; `v_eq = sqrt(S/S_ref)`, so `v_eq = 1` at reference |
| `k_e` | 0.05 /s | 10% width error opens 0.005 px/s, 0.3 px/min: visible in a minute, calm in a frame |
| `k_d` | 0.1 /s | deposition is the faster half of the balance, so a wide seed closes before it looks stuck; `k_d = 2*k_e` settles from 3, 12, 24 and 40 px seeds with zero overshoot (checked in node) |
| `c_ref` | 1 | load of one eroded channel volume at `Q_ref, w_ref` |
| `k_c` | 0.5 | curvature adds at most 50% erosion at `k = 1/w` |
| `thr_e`, `thr_d` | 0 / 1 | the draft's two threshold sliders: erosion only above `v/v_eq = thr_e`, deposition only below `thr_d`; defaults are the plain law, moving them adds hysteresis on purpose |
| `k_m` | 0.5 | migration `= k_m*v*k_eff*w`; at `k = 1/40`, `w = 6` gives 0.37 px/min |
| `v_floor` | 0.05 | speed floor so `1/v` terms stay finite in a lake |
| `k_max` | `2/w` | a bend cannot be tighter than its own inner bank; clamp, not a cutoff |

checked in node: `w_eq` 6.0 / 12.0 / 19.6 px at `Q` 3 / 12 / 32 on `S_ref`; at `Q = 3`, quadrupling `S` narrows to 3 px, quartering it widens to 12 px. width relaxes 10% in about 2 s at these constants in the fast regime, 60 s at the slowest (deposition-limited) end, so simulation speed needs a 4x option to watch a meander form.

## the modes, and what each one changes

| plan | mode in draft | curve state | water solver | why it exists |
|---|---|---|---|---|
| `0.1` | `central line` (E1) | one curve + `w` per section | 1-D: `v = Q/(w*d)`, `w_eq` from slope | simplest, proves the law, per-segment width is natural here |
| `0.2` | `2 shores` | `L`, `R` | 1-D between the shores | the main model: asymmetry, point bars, cutoffs, no nodes |
| `0.3` | `P1` new solver | `L`, `R` | compressible gas: pressure from area vs capacity, flows like a heightmap | gives width and speed a pressure origin so no distribution nodes are ever needed, even at crossings |
| `0.4` | `water body + extracted shores` | wet region, shores extracted | 1-D profile, monotone downstream | faithful to "the river eats the heightmap"; islands, merging, lakes with no node list |

the `spline flow path + contour-derived shores` compromise of the draft is a variant inside `0.4`: keep a spline for migration math but take the drawn shores from the wet region. it is not a separate mode, it is how `0.4` is tuned to look like `0.2`.

`sin` law versus elastic banks: `k_eff` saturation plus `k_max` is the natural replacement for `sin(phi)` the draft asks for: erosion peaks at `k = 1/(3w)` and decays for tighter bends, which is the "tight angle is slow" intuition with no `sin` and no differential speed across the width.

## curves never vanish

- nodes exist in exactly one place: the draft's central-line crossing, where a single curve has no second shore to carry the water. everywhere else the rules below hold without one.
- a shore collapses only when it has no water on one side; in every 2-curve mode that cannot happen, because the two curves bound the same water body.
- a curve is never deleted: a cutoff closes a loop into an oxbow (`0.2`) or the wet region simply stops being wet there (`0.4`); the array keeps a closed loop that carries no flow.
- merging two curves is a topology event of the water, not of the array: the curves are joined at the contact point and relaxed by the same law.

## the tight-angle selector (draft: `Sin law | Elastic banks | Damp+cut`)

one setting, three brakes, all three kept as a selector because the draft asks to compare them:

| setting | how a tight bend is stopped |
|---|---|
| `damp+cut` (default) | `k_eff` saturation plus `g_turn` on the bend's total turn, plus the neck cutoff: a bend that closes becomes an oxbow |
| `elastic banks` | `g_turn` reaches 0 at the limit (`100 deg`) with no floor: bends stall before the cutoff and resist erosion there, no cut |
| `sin law` | curvature term replaced by `k_eff * sin(phi)` for comparison only; kept because the draft names it, not as the default |

`k_max = 2/w` is not part of the selector: it is a geometric bound, on in every setting.

## bed erosion settings

the draft asks for erosion of shores and of the bed to be separate settings. shores are the law above (`k_e`, `k_d`). bed erosion is a second pair, `k_e_bed`, `k_d_bed`, applied by `0.4` when it changes ground under a channel; in `0.1`-`0.3` the bed does not carve, so the pair is present in the settings table and inert until `0.4` runs.

## build order

1. `0.1` central line: source on a sloped heightmap, curve grows downstream, meanders by the law. this is the first prototype, and it fixes all constants for the rest.
2. `gui.1` in the same pass: the sliders of `0.1` are the ones every later mode reuses.
3. `0.2` two shores: the main model, cutoffs and oxbows.
4. `exp.1` once two modes exist, so the law can be compared across modes.
5. `0.3` gas, then `0.4` wet region: both are alternative water solvers under the same curves and law.

each plan names its own acceptance in `exp.1` terms, so "done" is a number, not a look.

## file map (first cut, keep the map in AGENTS.md)

	index.html — load order: map.js, law.js, curve.js, water.js, river.js, render.js, main.js
	map.js     — owns heightmap, tilt, noise, ground sampling, ero(g)
	law.js     — owns the law constants and rate_i for one section; the only physics file
	curve.js   — owns one curve array: resample, merge, neighbours, curvature
	water.js   — owns the solver of the running mode (central / shores / gas / wet)
	river.js   — owns rivers[], sources, Q, load advection, cutoff, circle nodes
	render.js  — owns canvas, camera, aspect-preserving draw, view modes
	main.js    — owns boot and wiring only

`law.js` is shared by all four modes on purpose: if a second file starts computing `rate_i`, the modes have quietly become four models.

## open, and deliberately deferred

- `0.3` gas: how much of the pressure model is worth its cost. the mode exists in the draft; the plan says what is testable, not that it must ship before `0.2` looks right.
- `0.4`: whether the drawn shores come from the wet region or from the curves (the compromise). decide after `0.2` has a look to compare against.
- map is 128x256 at 2 px/cell; 1 px/cell is a one-line change if the loop is fast (measured in `exp.1`).
