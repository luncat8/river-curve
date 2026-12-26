# wrap continuation + routed source-zero wave

plan: plan-central-line-flow.md (Y-wrap continuation; source changes travel as waves to zero)
changed: river.js — own body joins route occupancy; self-rejoin tail re-projects onto the migrating body each metrics pass (pinned-tail gap measured 3.4 cells at 4000 steps, now 0.000); wrapHostReach object; segCross/wrapScan/wrapTruncate/wrapMeet/wrapFinish replace snapWrapTail/wrapComplete; wrapLanding hand-off; cutPiece/reverseReach/stripWrap carry wrap state
changed: flow_graph.js — settled share zero preserves in-transit qBase in apply (recession advects instead of instant drain)
changed: water.js — finished self-rejoined continuation returns tail export to the crossing station
changed: experiments/wrap_test.js — self-rejoin fixture replaces keep-wrapping; stale-index dummy in dock fixture; moved-host, finite traversal/recession-through-seam, and routed source-zero fixtures added
validation: node --check river/water/flow_graph/wrap_test; wrap_test, flow_graph, routing, topology, render, dom_smoke pass; full experiments/*_test.js suite (25 files) passes
validation: default 64x128 Y-wrap 12000 steps: stations 60 -> 108 bounded (laps 0-1 only), exported 0, residual -1.1e-13, pooled waterline monotone; Source Q 0 + 3000 steps: wet(>0.01) 107 -> 47, tail drained 0.02 -> 0.00026
decisions: the own channel one lap down is a meeting target, not a corridor to pass through: continuation stops at the first crossing with any reach and is cut exactly at the segment intersection; self-meet uses a sediment hand-off because dock machinery rejects self-docks; two unmet laps close at the seam (WRAP_LAPS) so ghost laps cannot accumulate
decisions: routed zero-discharge keeps in-transit water (pins still take the carried share); the recession tail decays asymptotically since celerity is proportional to local q — expected small residual colour, not a stall bug
pitfalls: topology grid clamps lap >= 1 segments out of all buckets — seam contacts are invisible to resolveTopology, hence wrapScan in the lap frame; host indices renumber under topology while a route grows — always resolve by object at meeting time
next: browser-check the wrapped default scene at speed, and a 30000-step wrapped run watching topology counts (reaches grew 1 -> 2 by 12000 steps in the validation run)
