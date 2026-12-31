# 2026-12-31 — dig is one live switch; pit rule back to nearest lower
plan: plan-initial-bed.md, plan-flow-ends.md
## changed
- bed.js: generate defaults to BED.digToLower; dig writes nothing off; trace stops at the first pit off.
- main.js: checkbox sets the switch and redraws, no buildWorld; Dig into sim reports "Dig rule off".
- river.js: growWrap settles the mouth when off instead of extending an un-dug channel.
- plans: no draining-set target (trapped the walk); on = nearest strictly lower cell + monotone bed.
- tests: initial_bed off cases; dom_smoke live-toggle asserts; wrap toggle re-trace.
## validation
- node --check; initial_bed, ramp_direction, wrap, ring_flow, dom_smoke, suite 31/31 + dom_smoke green.
- Off fixture: 1 cell, BED.dug 0, heights bit-identical; toggle keeps map/reach/path/sample count.
## next
Step 1 endFacts (plan-flow-ends.md): both ends from flow, inletAt for springs, no role predicates.
