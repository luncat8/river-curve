# Next session: lakes (P3) — hold nodes become basins

Branch: `arena/12619e8b-river-curve`. Shipped on it: P2 water amount, per
`plan-water-conservation.md` and the investigation in
`plan-pulse-investigation.md`. Full suite 29/29 (incl. new
`experiments/water_amount_test.js`); the acceptance pulse (default 64×128,
Q max then 0) circulates across the Y seam indefinitely with the amount
ledger at round-off (`amtRes≈1e-14`, `amtIn=4.800`, `amtOut=0`).

## What P2 changed (the architecture now)

- Discharge is derived, never prescribed: `s.vol` per station is the state;
  `RIVER.applyReachFlow` derives `q = c·vol/span`, wet width
  `(5/3)·vol/(d·span)`, `speed` from those (in `refresh`, before transport).
- `WATER.advectVolume` carries amount at kinematic celerity `LAW.celerity`
  (CFL substeps); boundary outflow goes through `deliverVolume`: dock host
  station (cross-lap allowed), pool at the end station, or `amount.exported`
  only at a genuine sink exit. `WATER.amount` is the water ledger; the Data
  tab shows in/out/stored/residual next to the sediment ledger.
- `FLOWGRAPH` publishes steady shares only: `settled` per station and
  `divertFrac` at mouths. Junctions split arriving amount (`divertVol`, rate
  `κ = F·frac/(1−frac+F·frac)` — plain `frac·F` double-counts the outflow);
  springs inject `Q·dt` at the head (`injectSources`). Sediment splits with
  the same κ form in `WATER.divert`.
- `tailQ` reads the station above the tail (a pooling tail's own reading is
  impounded volume, not arriving discharge).
- Two latent topology bugs fixed along the way: `releaseStaleJoints` bond
  pairs now measure tile distance (cross-lap pairs read as paired), and
  `findTopoCross`/`findAllCrossings` skip crossings within `JOINT_R` of a
  joint endpoint (coincident joint piles at worked-over junctions otherwise
  re-insert visits forever — the +128-stations/step explosion).
- `RIVER.sectionSpan` is floored at `WATER.MIN_SPAN` like transport.
- Deaths of the old model to remember: `WIDTH_SEED_BLEND` easing (constant
  remains in law.js, unused), prescribed `qBase` wave (`WATER.advectFlow`
  deleted), instant widening on Q change (width follows arriving amount).

## Junction seams (2026-12-29)

Per `plan-mesh-topology.md` defects 1–2, on `arena/70f384f7-river-curve`: a
docked mouth shares its host's cross-section. `RIVER.shareJoints` runs before
transport each step and pools amount, load and carved bed across the parties of
a vertex — split by the arc each owns, so width per unit channel matches either
side of the seam. Who may pool is water.js's answer (`WATER.endTarget`, injected
as `takes`): a station that holds its own water is never filled. `slopeRef` and
`qRef` stay each station's own; averaging them made a seam stop draining and
grow past the tile (`qMax` 8.17, width 929, 3269 units stranded by t=8000).
`render.js` offsets the banks along the bisector instead of the chord, with the
inner side pulled inside the turn radius. Full suite 29/29 including the new
`experiments/long_balance_test.js`, the only fixture long enough to see a seam
that will not drain (6000 steps of the default scene).

## Settled question (carried over)

Neither a mode nor a gate for free tails: behaviour is emergent from arriving
amount and the live tilt gradient.

## Next (P3)

Per `plan-lakes-central-line.md`: hold nodes become basins with
stage–volume fill; `amount.pooled` becomes lake volume. A pooling tail today
impounds volume in its end station (width inflates with `vol`); lakes give
that water a stage instead.

Also worth doing, in any order:

- Browser visual check of the acceptance scene (headless fixtures cannot
  prove the pulse reads correctly on screen): default scene, Source Q max
  for a few seconds, then 0 — pulse should run the channel, reappear at the
  top, keep circulating; behind it the width returns to birth width.
  `experiments/seam_view.js` rasterizes the ribbon headlessly in the meantime.
- Topology still leaves two stations at one junction vertex: the seam reads
  continuous because the pool rewrites both every step, not because the curve
  fused. Folding them is the joint `bed` ratchet's real fix (8.86 at the seam
  against ~1.55 upstream — `applyWidth` books `bed += dwL + dwR` per step).
- Near-dry width collapse: `vol > 0` with `w = 0` along reach 2 of the default
  scene (`bed` 1.6–1.9); `width_probe.js` prints the stations.
- Geometric turns of 40 degrees and more remain unfused.
- Remove the now-dead `WIDTH_SEED_BLEND`/`widthAfterReferenceChange` if
  nothing references them (check `grep` first; UI slider may still name it).

## Standing rules

- Wrap is never special: free ends and segments behave alike; amount crosses
  at the meeting point (the graph's same-lap rule frames steady levels only).
- Water is conserved: the graph total is the live springs, never more;
  `amountReconcile` residual stays at round-off.
- A ramp direction is state (`MAP.lapSign` from the tilt), never a mean of
  the tile's own noise; one signed helper for laps, seams and edges.
- AGENTS.md style/validation law; plans are standalone artifacts; worklog at end.
