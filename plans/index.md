# river-curve plans

index of the design. every plan is standalone; this page is the shared model, the mode map, and the numbers that all modes use.

## what the river is

two curves and one law. nothing else is a first-class entity.

- `central line` mode: **one** curve plus a width per section. cheapest, proves the law. the only mode with circle nodes (draft's exception for crossings).
- every other mode: **two** curves (`L` left shore, `R` right shore) and the water between them. no water mesh, no volume field, no per-segment entities, no nodes on the terrain.

bed height is equal between banks (draft), so the water column is described by width and speed only. heightmap supplies bed height, local slope and how hard the ground is to erode.

## the map

128 wide x 256 tall cells, Float32Array, heights 0..1, drawn at 2 px/cell with the aspect kept.

	ground = 0.5 + noise + hills      noise amplitude 0..0.1 (slider, default 0.05); hills from the scenario

the global inclination is **not** baked into the heights: the tilt slider (0..4, default 1) is live and needs no rebuild (draft: "rotate map in 3d space to increase angle"). it sets the base water-surface slope, and the heightmap's own gradient adds locally along the flow:

	S_i = S_ref*tilt - dH/ds_i,   floored at 0.1*S_ref

a hill flank steepens the descent (faster water), a bump flattens it. `S_ref = 1/2560` is the slope of a 0.1 drop over the 256-row map, i.e. tilt 1.

the height scale: `1 elevation unit = 16 px`. heights carry that vertical exaggeration so relief is visible; every physics gradient (`dH/ds`, the steering below) uses the true gradient `nabla h / 16`. at the default noise this balances the tilt gradient: terrain deflects the flow at tilt 1, barely at tilt 4, and dominates at tilt 1/4 — the three `exp.1` tilt scenarios.

the flow direction is the descent of the water-surface potential `phi = h - S_ref*tilt*y`: `-nabla phi`, normalized. it is `+y` on a flat map and bends around hills; `S_i` above is the same potential measured along the channel. the growing tip steers by it, the body of the channel is carried by migration.

water surface 0.45 and a carved bed (`0.45 - d`) arrive with `0.4`; in `0.1`-`0.3` the bed is virtual and `d` only enters `v = Q/(w*d)`.

## the law (shared by every mode, defined here once)

three inputs from the water, one from the ground:

	v      speed          px/s: v = Q / (w * d), floored at v_floor
	k      curvature      1/px, signed, of the medial curve
	c      dissolved load per px of channel, clamped at 0 on read
	g      ground         heightmap height under a bank; ero(g) in (0, 1] scales rates on hard ground

two derived rates per cross-section, px/s:

	e = k_e * hard(v/v_eq - thr_e)                                erosion: width rate
	a = k_d * hard(thr_d - v/v_eq) * (0.5 + 0.5*max(c,0)/c_ref)   deposition: width rate
	m = k_m * v * k_eff * w * g_turn                              migration: shore-normal rate, signed + toward the outer bank

	hard(x) = max(0, x)
	k_eff = kt / (1 + (3*kt*w)^2),  with kt first clamped to |kt| <= k_max = 2/w

`m` reads the lagged curvature `kt`, never the raw `k`: `kt_i = kt_{i-1} + (k_i - kt_{i-1}) * ds_i/(2.5*w_i)`, one causal pass downstream. local `m ~ k` cannot translate a bend (it grows or flattens in place) and rings at the 2*ds grid scale; the lag puts the peak cut just downstream of the apex, which translates bends downstream and selects the bend band around `lambda ~ 10 w` with no wavelength parameter. bend amplitude saturates near `1.25 w` where `k_eff` peaks; the belt then coarsens toward map scale until the cutoff cycle (`0.2`) recycles it. `k` is signed so that `k > 0` puts the outer bank on the `+n` side (`L` in `0.2`), which is what makes `m`'s sign mean "toward the outer bank".

`e - a` is the width rate, `m` is the translation rate. the two are always applied separately, never summed into one offset (a sign bug hides in the sum):

	0.1, one curve:   w += (ero(g)*e - a)*dt;   curve += n * ero(g) * m * dt
	0.2, two shores:  rate_L = ero(g_L)*e/2 - a/2 + m*ero(g_out)
	                  rate_R = ero(g_R)*e/2 - a/2 - m*ero(g_out)

per shore this is one signed bank-normal rate, `rate_i = e_i - a_i/2 + m_i`: `m` is the draft's "erosion ~ curvature x speed" on the outer bank with the same motion reversed on the inner bank, so a bend migrates instead of widening and `w` is preserved by `m` exactly. `g_out` is the ground under the outer bank (`L` when `m > 0`); `g_L`, `g_R` are read under each bank's own normal, never under the medial curve — that is what makes one bank resist while the other gives.

what each input does, and why it is enough:

| input | effect | the feedback it closes |
|---|---|---|
| `v` | fast water erodes, slow water deposits | narrow -> `v` up -> more erosion -> widens; wide -> `v` down -> more deposition -> narrows. the draft's self-balancing loop, stated once |
| `k` | migration: outer bank cuts, inner bank deposits | a bend migrates instead of merely widening; tight bends saturate through `k_eff` so they cannot run away. this is the draft's `erosion ~ curvature x speed` — one mechanism, not a second erosion term |
| `c` | more load deposits up to 2x faster | the load factor only speeds deposition where there is material to drop; it is never the reason deposition happens. load-gated deposition would leave a wide, clear channel stuck wide (checked: a 24 px clear-water channel never closes), and the draft's rule is speed, not load |
| `g` | a hill is hard to erode, soft ground is easy | terrain deflects a bend with no erodibility hack and no special case |
| `v_eq` | the speed the channel is built for at the local slope | ties equilibrium width to `S` and `Q`: `v_eq ~ sqrt(S)`, `d ~ sqrt(Q)`, so `w_eq ~ sqrt(Q)/sqrt(S)` |

`k_eff` saturates curvature, so migration peaks at `k = 1/(3w)` and falls for tighter bends: a tight bend is slow to move, which is the draft's "tight angles cause low speed" without a differential speed across the width. the selector in the tight-angle section below decides what happens when a bend still closes.

two stability notes that keep the law from ringing:

- at `thr_e = thr_d = 1` each side is a one-sided exponential: `e` reads `k_e*(w_eq/w - 1)` from below, `a` reads `0.5*k_d*(1 - w_eq/w)` from above, both linear in the width error. `k_d = 2*k_e` makes the two sides relax at the same rate `tau = w_eq/k_e = 120 s` at reference (faster when the channel is narrow: `e` grows as `1/w`), and no seed can overshoot on the width alone. `v/v_eq = w_eq/w` holds exactly at the calibration constants (`Q_ref/d0 = w_ref`).
- `c` only scales `a` by `0.5..1.5x` (`c/c_ref` clamped to `[0, 2]`), and `c` is fed by erosion and decayed by advection, so it cannot drive the width on its own. the 2-state `(w, c)` system is where a lone 0.4 px overshoot on a 40 px seed lives; `k_d = 2*k_e` settles 3, 12, 24 and 40 px seeds with zero overshoot.

## why this is a single law and not a solver

every quantity in the law is local: a section reads `w`, `v`, `k`, `c`, `g` from itself and its two neighbours, writes one offset per shore, and the next step recomputes everything from the curves. there is no linear system, no iteration, no global state except `Q` and the load carried by the flow. no allocations per step.

## mass, load and sources

the load is carried, not invented: `c' = c + (eroded volume - deposited volume) / (w*ds)`, advected downstream at `v`, split at junctions by the same conductance as `Q`. `c` is clamped at 0 on read and on write. deposition beyond the available load is bank collapse: the volume comes from the bank's own ground (a real transfer in `0.4`, virtual in `0.1`-`0.3`), never from thin air and never from negative `c`.

one setting, `sourceFeed`, decides what a source injects (draft: "source loop with out of map sink to keep mass", "clear water source, lost out of map dissolved in water"):

- `loop` (default): sediment leaving at a map-edge sink returns to the sources weighted by `Q_src`. total map + in-transit mass is constant.
- `graded`: sources inject `c_ref` (the reference load), sinks export out of the map. the ledger reads `eroded + L_in = deposited + exported`.
- `clear`: sources inject 0, sinks export. the wide clear channel still narrows: speed decides deposition, load only scales it.

## calibration (map 128x256, water surface 0.45)

| constant | value | why |
|---|---|---|
| `Q_ref`, `w_ref` | 3, 6 px | reference channel: `Q = w*d*v` at `v = 1`, `d = 0.5` |
| `d0` | 0.5 at `Q_ref` | depth from `d = d0*sqrt(Q/Q_ref)`, uncapped so `w_eq ~ sqrt(Q)` holds at any `Q`; virtual until `0.4`, where `d` is capped at 0.40 so a carved bed stays in `[0, 0.45]` |
| `S_ref` | 1/2560 | slope at tilt 1: a 0.1 drop over 256 rows; `v_eq = sqrt(S/S_ref)`, so `v_eq = 1` at reference |
| `k_e` | 0.05 /s | 10% width error opens 0.005 px/s, 0.3 px/min: visible in a minute, calm in a frame |
| `k_d` | 0.1 /s | deposition is the faster half of the balance, so a wide seed closes before it looks stuck; `k_d = 2*k_e` settles 3, 12, 24 and 40 px seeds with zero overshoot |
| `c_ref` | 1 | load of one eroded channel volume at `Q_ref, w_ref` |
| `thr_e`, `thr_d` | 1 / 1 | erosion only above `v/v_eq = thr_e`, deposition only below `thr_d`. at 1/1 the law settles exactly at `w_eq`; `thr_e` down or `thr_d` up shifts the settled width wider or narrower; `thr_e` above `thr_d` opens a dead band between the thresholds and the width sticks where it is (hysteresis, on purpose) |
| `k_m` | 0.5 | migration `= k_m*v*k_eff*w`; at `k = 1/40`, `w = 6`, `v = 1` it is 0.062 px/s (3.7 px/min), peaking at 0.083 px/s (5 px/min) at `k = 1/(3w)` |
| `v_floor` | 0.05 | speed floor so `v/v_eq` and `m` stay finite in a lake |
| `k_max` | `2/w` | a bend cannot be tighter than its own inner bank; clamp, not a cutoff |

`w_eq` is 6.0 / 12.0 / 19.6 px at `Q` 3 / 12 / 32 on `S_ref`; at `Q = 3`, quadrupling `S` narrows to 3 px, quartering it widens to 12 px. width relaxation is `tau = w_eq/k_e = 120 s` at reference on both sides (`k_d = 2*k_e`), so `simSpeed` goes to 8 to watch a meander form.

## the modes, and what each one changes

| plan | mode in draft | curve state | water solver | why it exists |
|---|---|---|---|---|
| `0.1` | `central line` (E1) | one curve + `w` per section | 1-D: `v = Q/(w*d)`, `w_eq` from slope | simplest, proves the law, per-segment width is natural here |
| `0.2` | `2 shores` | `L`, `R` | 1-D between the shores | the main model: asymmetry, point bars, cutoffs, no nodes |
| `0.3` | `P1` new solver | `L`, `R` | compressible gas: pressure from area vs capacity, flows like a heightmap | gives width and speed a pressure origin so no distribution nodes are ever needed, even at crossings |
| `0.4` | `water body + extracted shores` | wet region, shores extracted | 1-D profile, monotone downstream | faithful to "the river eats the heightmap"; islands, merging, lakes with no node list |

the `spline flow path + contour-derived shores` compromise of the draft is a variant inside `0.4`: keep a spline for migration math but take the drawn shores from the wet region. it is not a separate mode, it is how `0.4` is tuned to look like `0.2`.

`sin` law versus elastic banks: `k_eff` saturation plus `k_max` is the natural replacement for `sin(phi)` the draft asks for: migration peaks at `k = 1/(3w)` and decays for tighter bends, which is the "tight angle is slow" intuition with no `sin` and no differential speed across the width. the three named rules stay as a selector below because the draft asks to compare them.

## curves never vanish

- nodes exist in exactly one place: the draft's central-line crossing, where a single curve has no second shore to carry the water. everywhere else the rules below hold without one.
- a shore collapses only when it has no water on one side; in every 2-curve mode that cannot happen, because the two curves bound the same water body.
- a curve is never deleted: a cutoff closes a loop into an oxbow (`0.2`) or the wet region simply stops being wet there (`0.4`); the array keeps a closed loop that carries no flow.
- merging two curves is a topology event of the water, not of the array: the curves are joined at the contact point and relaxed by the same law. `0.5` turns a mid-body contact into a shared pool that mixes the inflow and splits it by ground gradient.

## the tight-angle selector (draft: `Sin law | Elastic banks | Damp+cut`)

one setting, three brakes, all three kept because the draft asks to compare them. `theta` is the bend's total turn so far (curvature integrated since the last inflection); the selector sets `g_turn`, which scales `m`:

| setting | `g_turn` | how a tight bend is stopped |
|---|---|---|
| `damp+cut` (default) | `max(0.2, 1/(1+(theta/100deg)^2))` | the floor keeps a bend alive while the neck closes: cutoff turns it into an oxbow |
| `elastic banks` | `max(0, 1-(theta/100deg)^2)` | reaches 0 at the limit with no floor: bends stall before the cutoff and resist erosion there, no cut |
| `sin law` | `sin(min(1.5*\|theta\|, 180deg))` | migration peaks at 60 deg of turn and dies at 120 deg; comparison only, kept because the draft names it |

`k_max = 2/w` and `k_eff` saturation are not part of the selector: they are geometric bounds, on in every setting. `theta_max` is the slider behind the three formulas (60..150 deg, default 100).

## bed erosion settings

the draft asks for erosion of shores and of the bed to be separate settings. shores are the law above (`k_e`, `k_d`). `0.4` adds `k_e_bed`, `k_d_bed` to the settings table when the bed starts to carve; nothing is inert before that.

## build order

1. `0.1` central line: source on a sloped heightmap, curve grows downstream, meanders by the law. the first prototype, and it fixes all constants for the rest.
2. `gui.1` core in the same pass: the settings table and its sliders, the ones every later mode reuses. the rest of `gui.1` (click sources, showings, cursor readout) follows.
3. `0.2` two shores: the main model, cutoffs and oxbows.
4. `exp.1` grows alongside: `settle` and `meander` land with `0.1`, the rest with the modes they test.
5. `0.5` junctions on `0.2`'s network: mid-body curve contacts become mixing pools, flow splits by ground gradient.
6. `0.3` gas, then `0.4` wet region: both are alternative water solvers under the same curves and law.

each plan names its own acceptance in `exp.1` terms, so "done" is a number, not a look.

## file map (first cut, keep the map in AGENTS.md)

	index.html — load order: map.js, law.js, curve.js, water.js, river.js, render.js, ui.js, main.js
	map.js     — owns heightmap, tilt, noise, ground sampling, ero(g)
	law.js     — owns the law constants and the rates of one section; the only physics file
	curve.js   — owns one curve array: resample, grow, neighbours, curvature, cutoff
	water.js   — owns the step pipeline and the solver of the running mode (central / shores / gas / wet)
	river.js   — owns rivers[], sources, Q, load advection, sourceFeed, oxbows, circle nodes
	render.js  — owns canvas, camera, aspect-preserving draw, view modes
	ui.js      — owns the settings panel DOM: rows, sliders, bindings
	main.js    — owns boot and wiring only

`law.js` is shared by all four modes on purpose: if a second file starts computing rates, the modes have quietly become four models.

## open, and deliberately deferred

- `0.3` gas: how much of the pressure model is worth its cost. the mode exists in the draft; the plan says what is testable, not that it must ship before `0.2` looks right.
- `0.4`: whether the drawn shores come from the wet region or from the curves (the compromise). decide after `0.2` has a look to compare against.
- splits (`0.2`'s open question): no splits ever, or the draft's lake circle that splits `Q` and `load`.
- map is 128x256 at 2 px/cell; 1 px/cell is a one-line change if the loop is fast (measured in `exp.1`).
