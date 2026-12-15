# Erosion ledger worklog

## displacement solver and virtual-reserve ledger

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

## noise baseline and first cross-section step

- plan: plan-erosion with the plan-flow-gui first increments
- changed: map.js — seeded value-noise `generate` (lattice hash + smoothstep), live tilt via `ground()`; advanceCost/carve read ground
- changed: law.js — `erosionDrive`: non-negative curvature × speed × step budget
- changed: water.js — new owner: `erodeSection` chain drive → footprint cost → displacement → halve-and-retry → carve
- changed: index.html — load order adds water.js after law.js
- changed: experiments/section_step_test.js — noise determinism, tilt liveness, chain budget/ledger, retry factor, rejection
- validation: `node --check` ×4; erosion_ledger, hydraulics, section_step fixtures — pass
- decision: tilt is a read-time potential on the map object — `total()` never sees it, so live changes cannot perturb the ledger
- decision: per-cell demands derive from the accepted dn, so retry-factor scaling holds by construction; no validator means accept — geometry modes pass their own
- pitfall: node fixtures must set `global.MAP`/`global.LAW` before requiring water.js — CommonJS has no browser lexical scope (note in skills/river-validation)
- next: GUI rows for noise amplitude and live tilt (plan-flow-gui), then feed curvature/speed into erodeSection from the curve/water owners
