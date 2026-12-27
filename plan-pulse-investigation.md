# Water on a wrapping map: investigation

Owner of the state under test: `flow_graph.js` (junction shares), `water.js` (wave transport), `river.js` (free-tail growth), `bed.js` (dig on the ramp), `main.js` (sources).
Instrument: `experiments/pulse_probe.js` (numbers per phase), `experiments/pulse_frames.js` (folded storyboard, one PNG).

This file is the case list and the measured baseline. It states what is wrong today as a diagnosis, not as a plan; the design that fixes it is `plan-water-conservation.md`.

## The acceptance scene

64×128 default scene, seed 7, noise 0.1, tilt 0.2, **X-wrap and Y-wrap on**, one source at the boot head.
Phases: `Q = 0` for 200 steps → `Q = 0.08` (slider max) for a few seconds of play → `Q = 0` again.

Expected, in the user's words: a wave of big water and of river width runs down the curves by the height gradient, crosses the seam at the bottom, re-enters at the top and keeps going; no source or sink is enabled, so the amount of water stays the same. Setting a source to zero dries its reach gradually as the water flows away.

Measured today (probe lines quoted, `st` = stations, `wt` = wet length, `stor = Σ w·d·ds`, `gTot` = summed graph springs, `ret` = artificial lap return):

	phase     reaches st  wt     stor    maxW   gTot    ret
	boot-Q0      1     58  112.1  18.76   12.12  0       0
	Q0 t=200     1     85  161.1  20.15   12.15  0       0
	Qmax t=440   2     97  200.6  86.96   18.90  0.16    0.08
	Q0 t=940     3     97  153.0  52.22   13.51  0       0
	Q0 t=2440    3     97   72.7  13.21    9.84  0       0
	Q0 t=3440    3     97    0.0  12.04    9.84  0       0

(With the lap return disabled the same scene reads `gTot = 0.08` during the pulse and never grows, `maxW` stays under 19 — that measurement is what the fix made permanent.)

The storyboard `pulse_frames.js` shows it as the user sees it: the river is a wide comb of perpendicular strokes whose width follows discharge; during the pulse everything turns to high discharge and 20–60 cell widths; after the source is switched off, the top dries first and the bottom keeps a wide, still-wet-looking channel.

## Case 1 — A pulse on a fully wrapped map

Instrument: `pulse_probe.js --wrapx=1 --wrapy=1`, `pulse_frames.js`.

What is measured: `gTot` (should equal the live source at every step), `stor` (amount of water in the channel), `maxW`, wet length, station span in laps.

Findings:

1. **Water is created at the seam.** The lap return (`FLOWGRAPH.planWrapReturn`/`noteWrapReturn`) injects the discharge arriving at a lap outlet back into the springs *in addition to* the source: `gTot` is already 2× the source after one wave arrival (0.16 at t=440) and climbs one source discharge per lap (0.555 at t=2440 with the source held on), and river width follows it to 59.8 cells on a 64-cell-wide map. This is the reported "water grows by itself".
2. **The pulse has no amount.** There is no stored volume anywhere: `q` is a prescribed rate, width is a formula of `q` (`wRef = q·n / (d^(5/3)·√S)` ≈ 50 cells at `q = 0.08`, `d = 0.05`, `S ≈ 1e-4`). So a "wave of big water" is a wave of a formula, and when the source is set to zero the water simply ceases to exist: `stor` falls 86.9 → 12.0 and wet length 200 → 0 over 3000 steps. Nothing can "keep its amount", because amount is never a state.
3. **The seam is a special case in the code, not a place.** `isWrapLoop` + `planWrapReturn` + `noteWrapReturn` + `returnShares` exist only for Y-wrap. The user's contract is that wrap is ordinary: water crosses the seam exactly as it crosses any cell.
4. The geometry side already treats the seam as ordinary (a continuation route keeps extending one lap down, folded for drawing). The flow side does not follow it: growth stops after `WRAP_LAPS`, and the water is not handed on at the fold, so the return hack was invented to fake it.

## Case 2 — A free end behaves the same everywhere

Instrument: probe with `--wrapy=0` vs `--wrapy=1`, same Q phases; inspect growth and hold at the tail; `wrap_test.js` fixtures.

Findings:

5. Growth is water-gated in the strict sense: forcing every station's `q`, `qBase`, `qRef` to zero stops growth entirely (58 stations over 2000 steps, `gTot` 0).
6. But the boot scene seeds every station with `RIVER.DISCHARGE = 0.02` at full width. With the slider at 0 the seeded water still runs and the tail still grows across the seam (58 → 85 stations in 200 steps at `Q = 0`), so "setting the source to zero" does not stop the river: what the user sees is unchanged.
7. A single reach with no junction is never solved: `FLOWGRAPH.build` returns `false` when no reach is docked, so `routeQ` stays undefined, the graph total stays 0 and the reach keeps whatever `qBase` it was seeded with. The flow graph is the only thing that knows about a source, so on an unrouted reach the source is only a head boundary written by `RIVER.refresh`.
8. Free-tail hold is decided by `freeEndHolds` (wrap-aware) but the graph's outlet/drain decision is not: a settled wrapped tail is still a graph outlet, so water leaves the graph there while growth is capped. The hold and the flow disagree about whether the tail is a world edge.

## Case 3 — Water at a free tail, and the growth of leftovers

Instrument: `--wrapy=1 --noreturn=1` probe; `wrap_test.js` short-leftover fixtures.

Findings:

9. With the return removed, the graph total is exactly the source discharge and the small-leftover guard (`COLLAPSE_MERGE`, refuse growth, fold/absorb) holds the reach count bounded (3 reaches over 3000 steps). No explosion is observed in the probe.
10. The remaining gap is the tail: after settling, arriving `q` has nowhere to go (no sink in the graph), which is the correct *goal* (hold) but only works if the hold is expressed in the flow solve as well.

## Case 4 — Dig to the nearest lower point on the endless ramp

Instrument: probe with `BED.digToLower` off/on, print dug ground in the seam band vs the lap-0 bed; `wrap_test.js` seam-dig fixture.

Findings:

11. The downhill walk (`BED.trace`) walks live ground (tilt included) but never leaves the stored tile: it stops at `y = ny - 1`.
12. The pit jump (`BED.lowerTarget`) searches only rows `cy … ny-1` of the stored tile and falls back to `out.y = ny - 1`. On a Y-wrapped map the rows below the tile are *one lap down*, i.e. `lapDrop` lower with the same relief: the fallback target is a fake sink, and the monotone bed envelope then digs a trench to the bottom row (which reads as "dig to zero after the wrap"). The target must be searched in the lap frame with `MAP.flowGround` and the shifted reading, and the dig must write the stored cell of that lap.
13. `BED.grade()` is a flat `MIN_GRADE = 1e-4`; the ramp's own per-row descent is `MAP.rowStep` (3.2e-3 at tilt 0.2). The envelope is therefore always dominated by natural ground on a tilted map (no artificial dig), but on a flat map it digs a 1e-4-per-step channel — that part is consistent with "respect the tilt".

## Case 5 — Junctions and thin angles

Instrument: `flow_graph_test.js`, `topology_test.js`, `wrap_test.js`.

Findings:

14. Junction sharing is a level solve on Manning resistance plus a bend-length surcharge (`RIVER.BEND_LOSS * turn`), and the sweep hands each node's inflow to its outgoing edges in the solved proportion. That is already emergent geometry, not an angle rule, and it is unchanged by this work.
15. The one place where angle is decided by hand is a wrap continuation meeting a channel: the route is truncated exactly at the crossing (`wrapTruncate`) and docked, so the joint has no artificial angle. The remaining risk is a seating distance: `DOCK_R`/`HOLD` decide a "touch", and a touch can seat a mouth on a nearly parallel host (a thin-angle junction). This needs a fixture, not a new rule, until the flow model is conservative.

## Case 6 — Sources on the map

Instrument: new UI fixture (`experiments/source_ui_test.js`) driving the Source tool through the DOM boot used by `dom_smoke.js`.

Findings (code read, not yet driven):

16. `toggleSourceAt` removes a source when the click is within `NODE_GRAB_PX` of a live spring head with `Q > 0`, else adds at the click by tracing and digging a new channel. A click within 2.5 cells of an existing reach head raises that reach instead of digging a parallel channel.
17. `sliderTarget()` = last added source → newest remaining → first spring; `RIVER.setReachQ` writes only a spring (`FLOWGRAPH.isSpring`). A removed source's reach keeps its water and dries by recession, which is the requested behaviour.
18. A source with `Q = 0` is not selectable for removal (`!(reach.discharge > 0)` gate): once the slider is dragged to zero, the marker stays and cannot be clicked away. That is a defect against "click again to remove".
19. Everything else about sources (add, remove, slider routing) still needs driving in the DOM harness: the numbers above do not prove the pointer path.

## Case 6b — The change does not travel: the graph floods the curve

Instrument: pulse probe, per-phase `flux` and `maxQ`; `pulse_frames.js` frames 2–3.

Findings:

21a. One solver step after `Q` is raised, the whole routed channel already carries
the new discharge: `flux` (Σ q·ds) is 16.05 over 200 cells of channel 240 steps
after the slider moved, i.e. mean q = 0.08, and `maxQ` is already 0.08. The
advection celerity alone needs ~1500 steps for that distance, so the change did
not travel — `FLOWGRAPH.apply` writes the solved share to *every* station
(`s.qBase = calm · waveAt(...)`) and `waveAt` passes at once for any station that
already holds water (`s.qBase > 0`) or belongs to a docked/closed reach. A source
change is therefore a step change everywhere downstream, and the storyboard shows
a whole yellow river instead of a wave of big water.

21b. Making `apply` write only the junction stations (letting `WATER.advectFlow`
carry the rest) is the obvious repair, and it does produce a travelling front —
but it breaks the junction-balance fixtures (`flow_graph_test` "node 2 balance",
`routing_test` "the loop runs on its share"), which read the solved share from
station `q`. The two need one accounting: a station's flux is the solved share at
a node, and a stored amount carried by the wave everywhere else. That is P2 of
`plan-water-conservation.md`, not a one-line change.

## Case 7 — Drying a source to zero

Instrument: probe (plain and wrapped), `wrap_test.js` source-zero fixture.

Findings:

20. The recession travels at the dQ/dA celerity, which is the normal-flow velocity at the anchored slope, and takes ~1500–2000 steps for a 128-row scene (25–35 s of wall time at 60 steps/s, speed 1×). The river therefore still looks alive for many seconds after the slider reaches 0; combined with the seeded 0.02 and the width floor (`wExcess` is sediment-driven and never recedes), the visual verdict is "nothing changes".
21. Width does follow `q` down on a plain reach (mean 5.3 → 1.6, tail 2.6), but never to zero: `w = wRef + wExcess` and `wExcess` only moves with the bank sweep.

## After the first fix (lap return removed)

Same probe, source held on for 240 steps and then off:

	phase     gTot    maxW   note
	Qmax      0.0800  18.90  exactly the live source, no doubling
	Q0 t=940  0       13.51  no water enters after the switch-off
	Q0 t=3440 0        9.84  wet length 0 — the channel has drained through the tail

The seam no longer creates water and the graph total equals the source at every
measured step. Two of the user-visible complaints remain by construction:

- the river does not keep its amount: there is no stored volume, so a pulse
  cannot circulate (root cause B), and
- the drawn channel does not read as dry: width keeps its bank excess
  (root cause G).

`wrap_test.js` now asserts the new contract (no lap accumulation; the seam
carries at most the source discharge; the loop drains at source zero).

## Summary of root causes

- **A. The seam creates water** (lap return added to the springs) — `flow_graph.js`.
- **B. There is no water amount** — discharge is prescribed, width is a formula, nothing stores volume, so a pulse cannot circulate or be conserved — `water.js` + `river.js`.
- **C. A reach without a junction is never routed** — `flow_graph.js` `build` gate.
- **D. The graph's world edge (`outlet`/`drains`) and the drawn/sculpted world edge (`freeEndHolds`, `bottomExit`) disagree** — a settled wrapped tail both holds and drains.
- **E. The pit jump of the dig ignores the lap frame** — `bed.js`.
- **F. A source at Q = 0 cannot be removed** — `main.js`.
- **G. The recession is slow and the width floor keeps a dry reach visible** — `water.js`/`river.js`.
- **H. A change never travels: the graph writes the solved share to every station**, so a source change is a step change along the whole curve — `flow_graph.js` `apply`.

## What has to be measured next (per case, before any fix is accepted)

- `gTot == Σ live source Q` at every step of the pulse, on X-wrap / Y-wrap / both / neither.
- Water amount: `Σ (w·d·ds)` changes only at sources and genuine exits; residual of the new water ledger < 1e-9 relative.
- The pulse's peak position (station index of max `w`) moves downstream monotonically and reappears at the top of the folded tile within one lap; a step of 30 samples at most. The whole channel must never reach the new discharge in fewer steps than the wave needs to cross it.
- Growth: station count and reach count bounded over 20000 steps at `Q` max, and exactly zero growth steps after all `q = 0`.
- Dig: no stored cell in the seam band below its lap-0 bed by more than one `lapDrop`; a pit jump on a tilted wrapping map never targets the bottom row.
- Source UI: add → marker and `Q > 0`; slider → that source only; click → removed; `Q = 0` source still removable.
