# Seam topology: one answer per end (2026-12-29)

plan: `plan-seam-topology.md` (stage 1 of 4)
changed: `river.js` — one end model: `RIVER.endKind` (`ring|link|exit|missing|pool`), `RIVER.isRing`,
  `isPeriodicLoop` is a structural fold test (one lap down, always downhill); `seamExit`,
  `openMouth`, `freeEndHolds` read `endKind`; `WRAP_LAPS: 2` -> `WRAP_SPAN: 1`
changed: `water.js` — `endTarget` resolves through `endKind` (a ring's tail lands on its head);
  `amount.held` counts only `missing` ends
changed: `river.js` — the dead `reach.ring` field in `fuseJoints` replaced by `RIVER.isRing`
changed: `flow_graph.js` — dormant `LANDING_MAX` staleness gate and its comment deleted;
  `landingStation` is `settleAt(landing())`
added: `experiments/ring_flow_test.js` — the wrapped river as closed topology, 8000 steps
validation: suite 31/31 (`node experiments/*_test.js`). Default scene, 64x128, seed 7, X+Y wrap,
  tilt 0.2, q 0.02: `amount.held` 1099.8 -> 0 at t=8000 (10666 -> 0 at t=12000), residual
  `1.2e-11`, exported 0, stored keeps the fed water; one ring reach, both ends resolve each other
decisions: an end has one meaning in one place — five predicates re-derived the seam rules and
  drifted apart, and the closed-ring case fell through all of them into "hold forever"
decisions: a ring close is a water path, so its tail must land on its head, not on nothing
decisions: one lap is the whole tile; a second lap is duplicate geometry over the same cells, so
  ring detection demands exactly one lap down and growth stops after one (`WRAP_SPAN`)
pitfalls: a closed ledger is not evidence of correct water — `held` was the only witness, and
  `exported 0` hid 10666 units of uphill-stranded volume (note in findings)
next: `plan-seam-topology.md` stage 2 — `reach.ringAt` (one reach per ring vertex), then the
  forced seam edge in `FLOWGRAPH`, then real split vertices to retire docks
