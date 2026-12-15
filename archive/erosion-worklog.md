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

## visible bank migration: rate, elastic reference, reach seed

- plan: plan-erosion, plan-central-line, plan-tight-angle
- changed: law.js — `ERODE_RATE` (bank erodibility) scales `erosionDrive`
- changed: curve.js — elastic turn reference 100° → 200°
- changed: river.js — `STRIP_DEPTH` 1 → 6, `seedMeander` long-wave normal seed in `samplePath`
- changed: main.js — inlet at 20% map height, speed slider max 4 → 32, `maxStepsPerFrame` 16 → 32
- changed: experiments/erosion_visibility.js — new measurement; section_step, initial_bed, dom_smoke, curve_flow fixtures follow the new constants
- validation: `node --check` ×4 and all 11 experiments pass; `node experiments/erosion_visibility.js 12000`:
  noise=0.01 max_travel_cells 3.97→15.06, kappa_max 0.054→0.250, width 8.57→8.67 (was 8.56→8.89);
  noise=0 was 0 travel and 0 eroded, now 4.40 and 40.6; ms_per_step 0.52→1.33
- decision: the reach was frozen by three stacked limiters, not one. With noise 0 the path is exactly straight so curvature, drive and erosion are identically zero. With small noise the bends are 90-118° of total turn, which the 100° elastic reference mapped to gain ≈ 0.01 on exactly the eroding sections. And even at gain 1 the drive `|κ|·v·step` sits ~20x below the footprint cost, so retreat stayed at a few thousandths of a cell per step.
- decision: the drive is dimensionless while the cost is material per unit of retreat, so the law needs an explicit erodibility scale; the elastic reference belongs at a horseshoe (200°), not a quadrant
- decision: a unit of retreat cuts `depth` of reserve but the bar stores only `barHeight`, so a one-cell strip let the cut outrun deposition and the reach widened (8.6→17.3) instead of migrating; a six-cell strip returns the volume and holds the width
- pitfall: seeding after the final resample broke the 4-cell arc spacing (2.1 cells); seed the polyline and resample again (finding)
- next: central-line mode has no physical shore curves; the follow-up section below supersedes the old bank-offset interpretation and replaces curvature-only erosion with capacity/saturation exchange

## central-line terrain locality and sediment capacity

- plan: plan-flow-gui, plan-erosion
- changed: river.js/render.js — one-cell centerline terrain band; remove width halo (no physical banks in this mode)
- changed: law.js/water.js — source sediment fraction, carrying capacity, saturation-gated symmetric exchange, curvature migration, explicit external-input ledger
- changed: main.js — live erosion-rate, source-sediment and sediment-capacity sliders
- changed: experiments/sediment_capacity_test.js — clear/neutral/full straight-flow and two-side footprint fixtures
- validation: `node --check` on changed scripts and all experiments pass; `erosion_visibility.js 12000` closes mass to <1e-14 relative drift; 0.35–0.54 ms/step
- decision: `sample.w` is hydraulic state, never rendered as physical shores or used to place centerline terrain edits
- decision: source fraction 0/0.5/1 sets clear/neutral/full-capacity feed; straight exchange is symmetric, curvature selects the migration asymmetry; excess sediment is deposited before it can be carried farther
- pitfall: prior work treated width as physical bank spacing and used a six-cell edit strip; that diagnosis is superseded by the mode contract
- next: browser-check the narrow visible edit and tune neutral-source long-run migration/width state; only add repose relaxation if its measured frame cost is acceptable

## width view and blocked-flow diagnosis

- plan: plan-flow-gui, plan-erosion
- changed: render.js/main.js — normalized width-as-color river view; `experiments/render_test.js` and `dom_smoke.js` cover palette and UI selection
- changed: river.js — keep uniform sample positions separate from midpoint mass boundaries; `sediment_capacity_test.js` verifies concentration through remap
- changed: water.js/main.js — initialize the full reach at selected source saturation and ledger the initial suspended mass
- validation: all 12 experiments pass; width/sediment diagnostic at 12k finds 30–39 of 61 sections at Q=0, 3.1 cells travel at noise .01 / 1.6 at .1, ledger drift <1e-10
- finding: remap midpoint targets compressed the source spacing and concentrated load at the endpoint; corrected positions to `s·spacing`
- decision: meandering is currently gated by flow: 50%+ of sections pool at Q=0, and the observed bend drive is much smaller than symmetric width exchange
- next: inspect why terrain pools strand load; separate retained pooled sediment from mobile suspension before retuning meander rates
