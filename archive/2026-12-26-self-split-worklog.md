plan: plan-lakes-central-line.md (growth uniformity prerequisite, follow-up)
changed: river.js — wrapSelfDock splits at the contact (upstream piece + loop piece docked onto it, loopBack/loopForward junction returns); topology grid carries lap copies on Y-wrap maps (welds plane-only, crossings folded); kind-3 mouth points frame-shifted into split lap frame; lap-aware bond/joint keeping; stripWrap lap-zero baseline
changed: water.js — stepReach holds junction-tail exports; returnExports returns loopBack/loopForward exports by station identity
changed: experiments/wrap_test.js — split-contract asserts (loop piece, live spring piece, live mass), long-run bounded/no-export fixture
changed: plan-lakes-central-line.md, findings-pitfalls.md — seam intersection + split + folded-weld notes
validation: node --check river.js water.js wrap_test.js ok; wrap/topology/routing/flow_graph/dom_smoke pass
validation: default 64x128 wrapY dig-on 20000 steps: exported=0 resid~1e-13, reaches bounded 4-7 (was exported 88.7, fragmenting); remaining folded crossings are docked mouths
decisions: split+loopBack replaces the self-dock identity pin — a weld cut splicing the visit station released the old dock at t=8904 on the default scene
decisions: proximity welds plane-only under folded copies; lap channel overlap in shared dug cells is not a pinch (256-reach explosion otherwise)
pitfalls: kind-3 ±WELD points assigned in the wrong lap frame create a tile-spanning segment remesh turns into a fake return channel
next step suggestion: implement lakes per plan-lakes-central-line.md (priority-flood basins + stage-volume in bed.js/lake.js); visual check of wrapped default scene first
