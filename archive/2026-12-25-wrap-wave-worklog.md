# Y-wrap wave continuation — worklog (2026-12-25)

## Problem

The previous Y-wrap appended continuation stations already wet: the moment the
route was built, the whole lap carried discharge and the water teleported across
the seam. The fixtures passed because they encoded that architecture. The user
asked for the opposite: water leaves the bottom, re-enters at the top, and flows
with finite speed along the heightmap — digging through local minima with the
existing bed features — until it meets another curve or wraps again.

## Design

- `startWrap` (river.js) only stores the route: `BED.trace` from the seam entry
  (mouth x extrapolated along its tangent to the seam row), occupancy over every
  reach's stations and segment midpoints, first occupied cell = join/host. No
  digging, no stations.
- `growWrap` runs once per step, only while the wet front is within
  `WRAP_LEAD` (4) stations of the tip: it digs and appends `WRAP_CHUNK` (4) path
  cells per extension, `digFrom` = the last `BAND` consumed cells so the monotone
  bed envelope continues across chunk boundaries. The first chunk lays the seam
  polyline mouth → (entryX, seamY); later chunks follow the unwrapped trace.
  Stations are born dry at the mouth's reference width (`q = qBase = 0`).
- Completion (`wrapAt >= wrapJoin`): dock into the reached reach
  (`setDock(reach, -1, host)`) or, when the trace closes on the own body one lap
  down, `wrapClosed` and `wrapIn` feeds the source station.
- The arriving water is the existing finite-speed machinery: `advectFlow` carries
  `qBase` downstream, and `FLOWGRAPH.waveAt` gates `apply()` so a station the
  solve never settled reads its own arrival (dry stays dry until the wave
  reaches it). A docked host therefore fills gradually from the landing.
- `recycleExports` (water.js): a docked tail's export is handed to the host, a
  closed lap returns it to the source, mid-growth it waits at the tip. Nothing
  exports off the map through a wrap mouth.

## Graph fixes found en route

- `addReach` marked a docked-last reach's shared node as a draining outlet, so
  the junction leaked its share out of the graph instead of into the host (host
  flow decayed to zero by t≈29 in the dock fixture). A docked mouth ends inside
  the reach it opens into: the shared node is a through-junction.
- `waveAt`'s own-arrival gate must pass at once for closed reaches, mouths
  docked at their head, and stations already holding water — those are carved
  channels carrying their solved share. Without that, loops and cut pieces
  deadlock at `qBase = 0` forever (`settled > 0`, ratio 0). `arriving()` balance
  is untouched: `carried[]` stays balanced, gating lives only in `apply()`.

## Robustness

- `growWrap` no-ops once the route is complete and the seam laid. Topology can
  release a dock after completion; re-growing then resampled a single point and
  appended a NaN station, collapsing the reach. `resample()` also guards the
  degenerate count=1 input it used to read past.

## Audited and kept (not instant-transport paths)

- `advectFlow`'s `wrapFlow` clause is a liveness gate so a lone wrap reach still
  transports at finite speed when the graph does not route it.
- `refresh`/`applyReachFlow` wrap clauses only accept the source boundary and
  permit width sync; downstream transport stays with `advectFlow`.
- `migrateReach` still skips the last station of a `wrapFed` reach (the tip is
  anchored by the growing route), and the pooled waterline keeps the lap
  monotone across the seam.

## Fixtures

`experiments/wrap_test.js` rewritten against properties, not bookkeeping:
x-wrap, bottom-exit wrap (band-only digging, born-dry tail, wave traversal,
source rise bounded by the tail share, source-zero persistence, unwrap
restores), long diagonal route, rim dug through in ground space, dock-into-host
(natural growth — no `buildWrap`; host dry during transit, then filled from the
landing; conservation asserted as ledger residual ≈ 0 because the host's own
free tail legitimately exports), zero-length join, source-station-zero,
unwrapped sink control, meandering source (explicit `curvePath(4, 27, 0.35)`),
strip-returns-load, random crossings (seeds 3, 8).

Fixture geometry notes: `BED.generate`'s trace is attracted by a pre-dug host
channel, so sources are explicit curves and the dock fixture pre-digs the top
channel for a deterministic trace. A mouth at y ≥ ny−0.5 rounds into tile row 0
and the trace self-joins at k=0 — probe mouth/entry/join before asserting.

## Validation

- L0: `node --check` on river.js, flow_graph.js, water.js, wrap_test.js.
- L2: full suite 25/25 `experiments/*_test.js` pass. (flow_graph_test and
  routing_test regressed on the waveAt gate and were fixed by the pass-through
  refinement above; both verified passing at HEAD before the change via stash.)
- Visual: `draft/wrap3_t0000/0025/0060/0120/0400.png` — dry stub at the seam,
  dig extended ahead of the front, wave entering the continuation, lap joined,
  recirculation settled.

## Follow-ups

- Watch the dock-into-host scene in the live UI (host fill rate follows the
  host's own wave speed once docked).
- `noteSprings`/`addReach` wrap-injection removal flagged in an earlier plan was
  audited: the remaining wrap clauses are boundary acceptance, kept deliberately.

## Live-scene end-segment fix (same day, after first visual pass)

The user inspected the live default scene (64×128, Y-wrap toggled on after
600 unwrapped steps) and reported the river "just ends in nothing" with a
wrong end-segment intersection. Tracing the water headlessly showed the sim
flow itself completes the lap (`wrapIn` → full discharge, head doubles), but
the arrived tail never actually *met* the reached channel:

- The trace joins by occupied **cell**; resampled stations along the trace
  stopped 2.13 cells short of the body polyline — or curled past the crossing
  and ended beside it. In the dock case a gap past `DOCK_R` also lets
  `dockFollow` release the dock, stranding the water at a dry tip for real.
- Fix: `snapWrapTail` at completion tests the last segments against the host
  segments (one lap over) and truncates the continuation at its **first
  crossing** of the host line, folding the removed stations' load into the
  crossing station; with no crossing it projects the tail onto the nearest
  host segment. Docked tails are anchored `joint` like cut mouths.
- `migrateReach` no longer pins the last station once the route is complete
  (it migrates with its neighbours), and the metrics pass of `ensureWrap`
  re-projects a self-closed tail onto the body every step, so the junction
  stays exact while the body migrates (measured gap 0.00 after +1100 steps).
- Sink-row closures (`wrapHost < 0`) keep the plain lap-end tail; the
  on-polyline asserts in `wrap_test.js` are conditional on closure type.
- Audited and left alone: front pace in the live scene (~60 steps/station)
  is hydraulic — mouth width 5.07 gives speed 0.079 — and dry continuation
  stations keep ~56% of born width through the sync, so the dug channel
  stays visible ahead of the wave. Frames `draft/live_t*.png` (continuation
  in purple/orange) show mouth → seam → trace → junction on the body line.

Validation: `wrap_test.js` extended with `lapPolyDist` tail-on-polyline
asserts (dock fixture at formation and after fill; bottom-exit fixture at
build and after migration; meandering fixture closure-aware); full suite
25/25.

## Keep-wrapping and the endless continuation (2026-12-26)

- changed: wrap fixtures (`experiments/wrap_test.js`): the wave-traversal assert now
  requires >= 50% of continuation stations at >= half the source discharge (was a
  `tail.qBase > 0` that passed with a drained tail); the source-zero fixture now
  asserts the source boundary releases (<= 1e-9) and that the wet region advances
  with no source. Constants WRAP_LEAD/CHUNK kept at 4/4 (a 2/2 probe never changed
  the drain, so the change was reverted).
- validation: `wrap_test.js` (20+ assertions), `dom_smoke.js`; `render_test.js`,
  `flow_graph_test.js`, `routing_test.js`, `topology_test.js`, `two_shores_test.js`.
- decisions: the continuation drains toward its tip by construction — growth is
  gated at WRAP_LEAD stations behind the wet front (default 4), so the tip is
  dry; this is the wave lag, not a leak. Adopting keep-wrapping semantics means no
  rejoin is a feature (the continuation passes lap after lap until it meets another
  curve or runs the whole tile tile-circle).
- pitfalls: a `tail.qBase > 0` assert cannot distinguish a flowing continuation
  from a drained one — assert mass and coverage instead.
- next: visual pass on the live Y-wrap scene (mouth -> seam -> lap -> junction).
