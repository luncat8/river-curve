# split vertex (plan-flow-ends step 4) — commit A of 2: docks are station identity

- plan: real split vertices for docks; retire `divertFrac` / `handsOver` / `landingStation` / `land`.
- changed: `flow_graph.js` — dock node is station identity (`hostAt`/`joined`), `apply` writes
  `RIVER.setTake` + `backFirst`/`backLast`, no level written from an unreached node; `river.js` —
  `dockEnd` (same raw place → share the station, a lap away → `linkFirst/linkLast`), `pinStation`,
  `detachStation`, `dockHold`, `dockJoin`, `markShared` (one cross-section, one amount),
  `applyCrossReachCut` splits into two halves that end at the host's vertex, `fuseJoints` identity
  only; `water.js` — per-end direction + `take`, one export rule, shared-station ledger sums,
  `divertVolume`/`divertInlets`/`returnExports` gone.
- validation: L0 clean. Default scene 20000 steps (Q=0.08 for 240 then 0, dt 1/60): 3 reaches,
  `stored 6.900541`, `held=0`, `exported=0`, residual −6.7e-16, widest 5.886, maxQ 0.0387.
  `ring_flow`, `seam_fusion`, `end_facts`, `flow_graph`, `dom_smoke` pass; L2 28/33.
- red, commit B: `mesh_flow` (junction section 83 wide) and `long_balance` (bed scar 43) — the
  confluence now holds its real amount, so their bounds are re-baselined; `wrap_test` (sediment
  never leaves a docked continuation); `routing_test`/`topology_test` still assert two-station docks.
- pitfalls: a station two reaches hold is written twice a step (`wl`, `level`, `ds`), so a
  junction pond has no single road; `freeMouths`/`reconnectRemnants` must weld by identity or the
  dock drops every pass and the topology churns 50 cuts per step.
- next: decide the standing amount of a shared vertex (pool with its arm ends vs cap at section
  capacity) before touching the width gates, then the sediment hand-over at a docked tail.
