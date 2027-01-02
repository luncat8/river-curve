# 2027-01-02 — central-line dig rewritten: smooth envelope, downhill-half-plane vector, narrow band
plan: plan-initial-bed.md
## changed
- bed.js: `lowerTarget` searches the ramp's downhill half-plane (rows at/below the pit on a +Y
  ramp, at/above on a -Y one) instead of the whole tile, so the pit's 3D downhill vector never
  points against the global tilt. `bedAlong` is a smoothed-ground envelope run through a forward
  min (monotone, `MIN_GRADE` floor, clamped to the ground so the dug surface never floats) — it
  replaces the per-cell grade chain that manufactured flat-shelf stairs. `BAND` 6→3 (radius 2.5,
  river bed + one cell around) replaces the old thick brush.
- experiments/initial_bed_test.js: added a smoothness fixture (envelope roughness < raw-ground
  roughness); the dug-ground-descends and grade-floor checks still hold.
- experiments/dom_smoke.js: Q-slider inlet/outlet q,w comparisons use a 1e-9 tolerance (the
  refresh recomputes them from the stored amount; the smoother bed shifts the float by ~4e-18).
## validation
- node --check bed.js. Suite 33/33 + dom_smoke green (initial_bed, ramp_direction, ring_flow,
  seam_fusion, water_amount, wrap, long_balance all pass).
- Default scene 64×128 seed 7 tilt 0.2: walk reaches the seam (103 cells, 2 pit jumps), bed
  strictly monotone, centreline waterline strictly monotone, 52 path cells carved, envelope
  roughness below the raw ground's.
## decisions and why
- The bed is the smoothed ground, not a grade chain: the per-cell `MIN_GRADE` floor (1e-4) is far
  below the terrain's per-row tilt drop (~1.6e-3), so every cell anchored to the raw ground and
  the "monotone" bed was just the noisy ground — the stairs the user saw. Smoothing the descent
  and taking a forward min keeps it monotone and smooth while still descending on a flat.
- The envelope is clamped to the raw ground: an unclamped ramp floats above sharp dips, the dug
  surface jumps back to the raw ground there, and the descent breaks. The clamp dips with real
  terrain; those are not the hallucinated stairs.
- `BAND` 3 (not 1): the seeded centreline sits ~1.2 cells off the path, and a radius-2.5 disc is
  the minimum that keeps every centreline sample on dug ground; band 1 left half the samples on
  natural ground (findings 2027-01-01).
## pitfalls
- A wrapped global-minimum pit still pools (`BED.stalled`): there is no lower cell on the stored
  tile and no sink row under it — correct, not a dig defect.
## next
Seam topology stages 3-4 (`plan-seam-topology.md`): real split vertices for docks, then the
lap-frame meeting scanner goes.
