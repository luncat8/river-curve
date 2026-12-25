# noise scale + map wrap

noise-scale (terrain)
changed: map.js — generate/noise take a scale; MAP.NOISE_SCALE 64 -> 16
changed: main.js — APP.noiseScale=16, Noise scale slider (4..128 c) after Noise amplitude, regenerates like amplitude
changed: report.js — world line carries noiseScale=, parser restores it
validation: node --check map/main/report; noise_test, dom_smoke, section_step_test, initial_bed_test, report_test pass
decisions: "4x smaller" applies to the scale (feature size), not amplitude — 64 cells was one hill across a 64-wide map; at 16 mean cell-to-cell delta is ~3x (2.3e-3 vs 7.8e-4 at amp 0.1, seed 7)
pitfalls: default-scale change alters every seeded field; fixtures asserting exact fields now pin scale 16 explicitly
next: X/Y wrap checkboxes

map-wrap (central-line)
changed: map.js — wrapX/wrapY on the map; coord/cellAt/minimum-image helpers; sampleGround and landAround fold across wrapped axes
changed: river.js/water.js — boundX/boundY replace border clamps (migration, elastic, seed meander, span splits); footprints take wrapped cells; samplePath unwraps seam-crossing paths
changed: bed.js — trace, pit jumps and dig band cross the seam on wrapped axes
changed: render.js — ribbons/centerlines/arrows/labels shift per segment and clip to the map; probe uses wrapped deltas
changed: main.js/report.js — X-wrap/Y-wrap checkboxes in Terrain (off by default); reports carry wrapX=/wrapY= and paste restores them
validation: node --check all touched; wrap_test, dom_smoke, render_test pass; full experiments/*_test.js suite passes
decisions: stations stay unwrapped (curve math never sees a jump; map access folds home, render ghosts/clips). Source/outlet stations stay pinned, so Y-wrap lets interior stations cross top/bottom but does not turn the reach into a through-flow loop. Two-shores keeps its edge mouths (toroidal shore loops are a separate design).
pitfalls: topology bucket grid and junction landing still work in unwrapped plane coordinates, so seam-crossing contacts between different reaches are missed rather than cut wrongly; see findings.
next: long wrapped run (30k steps, X-wrap on) watching topoStats and ledger drift

y-wrap-recirculation (follow-up)
changed: flow_graph.js — planWrap/noteWrapped: an open mouth's discharge (reach.wrapQ, refreshed after each solve) returns to the springs, shared by discharge (by last effective inflow when all sources are zero); spring inflow and total include it, steady solve still drains at the mouth, and the existing wave lag carries the increase down lap by lap
changed: river.js — an unrouted reach's boundary inflow is discharge + mouth qBase (wrapQ), with the same lag through advectFlow; circulation persists at zero head/source
changed: water.js — a Y-wrapped mouth feeds its sediment load back to the springs like loop mode (fresh source sediment still follows the slider, unlike loop mode); ledger exported stays zero
changed: main.js — Source Q slider minimum 0.005 -> 0 so the source can actually be set to zero
validation: node --check flow_graph/river/water/main/wrap_test; wrap_test gains unrouted + routed wrap fixtures (growth, zero-source persistence, settled balance, ledger closure); flow_graph/sediment/routing/source tests pass; full experiments/*_test.js suite passes (25 files)
decisions: no virtual seam edge in the level solve — the returned amount is state from the last pass, so q grows one source discharge per lap instead of jumping, and with source 0 the lap simply persists. This supersedes the map-wrap decision above that Y-wrap was not a through-flow loop.
pitfalls: routed fixtures must balance on G.steady, not G.carried — carried intentionally lags while a wave travels, so node nets there are in-transit water, not leakage.
next: long wrapped run (30k steps, X/Y wrap on) watching topoStats, ledger drift and unbounded Q growth with the source left on

y-wrap-reentry (replaces y-wrap-recirculation)
changed: flow_graph.js — removed planWrap/noteWrapped; a mouth no longer returns its discharge to the springs
changed: river.js — ensureWrap moves bottom-exit water to the top. A channel that already starts on the top band receives it at that station (wrapIn); otherwise a wrapConduit reach carries it from y=0 down into the channel, one lap lower. Conduits are skipped by the topology grid and by reports. refresh no longer adds mouth qBase to the spring inflow
changed: map.js — flowGround/reentryAt: a re-entered station (lap > 0, top row) reads the bottom row minus one continued step (heightmap last-row slope plus one row of tilt, or WRAP_DROP where that slope is flat or rising), so the seam stays downhill for both the heightmap and the tilt. Interior stations, including a source that starts at the top, keep the live ground and their head
changed: water.js — the mouth load is moved to the re-entry station with the water; wrapY no longer shares it back to the springs. A conduit is not a user source
changed: main.js — turning wrap on rebuilds the continuation; turning it off removes the conduit
changed: experiments/wrap_test.js — spring-return assertions replaced by seam-drop, top-band re-entry and conduit re-entry
validation: node --check map/river/water/flow_graph/main/report; wrap_test and the full experiments/*_test.js suite pass
decisions: the continuation is spatial, not a spring bonus and not a closed ring. Water on the map grows while the source is on and holds at source 0. The stored heightmap and tilt ramp are not rewritten; only the elevation a re-entered station reads is shifted, so a channel that starts at the top keeps its source head.
pitfalls: a conduit is an ordinary reach for the step loop, so refresh must not rebuild footprints on a station that has none (pasted rivers). Shore edge drain is unchanged.
