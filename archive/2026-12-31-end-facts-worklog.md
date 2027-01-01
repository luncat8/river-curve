# 2026-12-31 — step 1: endFacts, both ends from one query
plan: plan-flow-ends.md migration step 1
## changed
- river.js: endFacts+endFlux on a reused scratch; symmetric exit/seam/drop; six role predicates deleted; ensureWrap/startGrow/wrapSettle/reverseReach read facts.
- water.js: endTarget, held checks and the sediment hold read endFacts kind.
- tests: ring_flow/ramp_direction/wrap migrated; new end_facts_test (peer kinds, first-end exit, seam drop, pit dig gate).
## validation
- node --check on changed files; suite 33/33 + dom_smoke green (incl. wrap, ring_flow 8000 steps held=0).
- dig probe, default scene 600 steps: dig off -> 0 BED.dig calls; heights bit-identical at erosion 0, erosion-only delta otherwise.
## decisions and why
- flux is outward-only: last reads the seeded discharge before a solve, first reads zero; station.back decides after.
- plain exit follows MAP.seamRow at either end: a reversed ramp exits at its downhill row; the old bottom-band test never fired there.
## pitfalls
- Parallel same-file edits race and drop writes; apply same-file edits sequentially.
## next
Step 2: growFrom both ends; spring as reach.inletAt.
