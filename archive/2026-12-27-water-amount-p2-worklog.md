# P2 water amount — worklog (2026-12-27)

- Replaced prescribed discharge with stored amount: `s.vol` per station;
  `applyReachFlow` derives `q=c·vol/span`, wet width `(5/3)vol/(d·span)`.
- `WATER.advectVolume` (celerity wave, CFL substeps) + `deliverVolume`
  (dock delivery cross-lap, pooling ends, genuine sink exit only).
- `FLOWGRAPH` writes steady `settled` + mouth `divertFrac` only; springs
  inject `Q·dt`; junctions split via κ=F·frac/(1−frac+F·frac) (water+sediment).
- `WATER.amount` ledger; Data tab shows in/out/stored/residual.
- Pulse acceptance: circulates indefinitely, `amtRes≈1e-14`, no ballooning.
- Fixed latent +128-stations/step explosion: lap-blind bond test in
  `releaseStaleJoints`; `JOINT_R` guard in `findTopoCross`/`findAllCrossings`.
- `sectionSpan` floored at `WATER.MIN_SPAN`; `tailQ` reads upstream station.
- Tests: new `water_amount_test.js`; rewrote qBase-era asserts in routing,
  flow_graph, wrap, initial_bed, dom_smoke, main_view, mesh_flow, preset_scene,
  topology (10e), two_shores fixtures. Full suite 29/29.
