# Erosion ledger worklog

- plan: plan-erosion — finite shore movement and virtual-reserve ledger
- changed: plan-erosion.md — solver form and reserve representation specified (own docs commit)
- changed: map.js — heights + reserve ledger: advanceCost, top-down carve, fill, Kahan total
- changed: law.js — `displacement(dnMax, material, cost)` smooth-saturation solver
- changed: experiments/erosion_ledger_test.js — ledger, solver and index.html script-order fixtures
- changed: index.html — load order: map.js, law.js
- validation: `node --check` ×4, `node experiments/erosion_ledger_test.js`, `node experiments/hydraulics_test.js` — pass
- decision: smooth saturation over a hard clamp — bounded, monotone in the drive, never over-spends the budget, zero-cost safe without a special branch
- decision: reserve lives beside heights in stored-height units; carve takes demand top-down (visible first) and returns measured float deltas through a reused scratch object, so sim steps allocate nothing
- decision: fixtures seed cells through the invariant — a direct `heights[i] = x` silently adds ledger mass and breaks conservation checks
- next: deterministic noise baseline in map.js, then the first cross-section step: drive → footprint cost → displacement → carve with the halve-and-retry validation
