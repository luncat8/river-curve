plan: plan-lakes-central-line.md (growth uniformity prerequisite)
changed: river.js — openMouth/bottomExit no longer exclude cutFirst; a cut head is where water arrives, growth extends the tail
changed: experiments/wrap_test.js — lap-1 self-dock + exported=0 asserts in the finished-continuation fixture; downstream cut piece grows to sink row
changed: plan-lakes-central-line.md — pit-hold fallback rule; uniform dock-host decision replaces the stale free-end note
changed: findings-pitfalls.md — cutFirst growth-stop pitfall
validation: node --check river.js experiments/wrap_test.js ok; wrap/topology/routing/flow_graph/dom_smoke pass
validation: default 64x128 wrapY dig-on 3000 steps: selfDock=true exported=0 resid=-1.14e-13
decisions: short leftover pieces keep finish-time fold/dock (foldNub, wrapSelfDock, collapse) as the only guard; refusing growth up front would strand their water at a free outlet
decisions: growth gating stays on the wet front (any station, lead-limited); settled-share gating risks the wave-gating deadlock class in findings
pitfalls: a cut head is not a tail end — excluding cutFirst froze downstream cut pieces silently
next step suggestion: implement lakes per plan-lakes-central-line.md, starting with priority-flood basins + stage-volume table in bed.js/lake.js
