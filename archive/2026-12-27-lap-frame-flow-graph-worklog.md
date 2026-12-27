# Lap-frame flow graph fix (2026-12-27)

User visual check of `c5566de` rejected the junction behaviour: a thick river
stopped at a thin next curve where a grown/free segment met the river. Probes
28-32 on the default scene (64x128, tilt 0.2, wrapY, seed 7) showed reach0's
qB dropping 0.044 -> 0 at station 11, widths collapsing 5.55 -> 1.32 and
wRef -> 0, load pooling at the tip, with the parallel grown loop carrying all
discharge. Width-sync-to-zero was a symptom, not the cause.

## Root cause

In FLOWGRAPH a junction node's water level is one scalar, but reaches meeting
at the node can sit in different Y-lap frames. `addReach` stored each reach's
bed in its own lap frame (`z = ground - d - cut` with no lap shift), and the
first station to set a node's level defined its frame. `FLOWLEVELS.walk` and
the assemble sill test then compared that level against beds one lapDrop
(~0.44 at tilt 0.2) away, so the short path between two junctions read as
blocked and carried exactly 0 forever. Ledger/exported probes stayed green;
only per-reach qB/width dumps showed the dead branch.

## Fix (flow_graph.js only, +14/-6)

The graph works in one lap-0 frame, converting at the boundaries:

- `addReach`: stored bed `z` gains the station's lap shift; the seeded node
  level gains the same shift (the shift `map.js` already adds to `wl`).
- `apply`: node levels are written back to stations minus their lap shift, so
  samples keep storing their own station-frame level.

`flow_levels.js` is untouched (HEAD): with beds and levels in one frame the
solver needs no frame bookkeeping. An earlier attempt converting per-edge
inside the solver (nodeLap/lapA/lapB arrays, x-frame unknowns) was abandoned:
the lap choice for upstream/downstream frames was wrong-by-sign in
`assemble`, and `advance`'s step limiter compares `rhs` to `level`, so any
mixed-frame interior quantity corrupts pinned drains one step per iteration.
Boundary conversion avoids the whole class.

A width-freeze experiment (hold w/wRef on q=0 in `applyReachFlow`) was also
reverted: with flow restored, the returning wave rebuilds width through the
sync delta, and newborn dry continuation stations (qRef preset to the route
discharge) need the q=0 sync to stay at zero width (`wrap_test` case).

## Evidence after the fix

- Default scene t=500/1000/3000: graph lost=0, solver converged in 3-4
  iterations; reach0 qB flows 0.099 -> 0.080 through the former dead segment,
  widths continuous 6.5-18.5 into the outlet piece (~9); no thick->thin step
  on the carrying stem.
- The remaining dry loop (reach1) is a genuine sill: bed hump 0.197 at idx39
  vs upstream node level 0.116 (`FLOWLEVELS.walk` both directions) — an
  abandoned cutoff, correctly carrying nothing.
- 20000 steps: exported 0, ledger residual -1.1e-13. Graph total grows
  ~one discharge per lap (0.099 @3000, 0.80 @20000) — the documented
  wrap-return accumulation, pre-existing at HEAD under a slower trajectory;
  widths follow the total. Bounding it is a separate design decision.
- Full suite: all 27 experiment files pass (batch1: advection,
  bank_deposition, curve_flow, data_view, dom_smoke, erosion_ledger,
  erosion_visibility, flow_graph, hydraulics, initial_bed, main_view,
  migration, mode_selector, noise, preset_scene; batch2:
  remap_stability, render, report, routing, section_step,
  sediment_capacity, sediment_ledger, shore_curve, source_deposition,
  topology, two_shores, wrap). Note: batch runs during this fix used the
  since-reverted width freeze for non-wrap files; river.js is byte-identical
  to HEAD in the final state and the sensitive set (advection, curve_flow,
  flow_graph, routing, section_step, topology, wrap) was re-run green on the
  final code.
