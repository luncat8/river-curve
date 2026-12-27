# Water conservation worklog (2026-12-27)

- plan: `plan-water-conservation.md` (P1 done), investigation `plan-pulse-investigation.md`
- changed: `flow_graph.js` — removed the lap return (`planWrapReturn`, `noteWrapReturn`, `returnShares`, `returnNode`, `isWrapLoop`): a wrapped lap no longer injects arrivals at the springs; the graph total is the live springs only
- changed: `bed.js` — a pit jump on a wrapped axis has no sink row: `lowerTarget` returns `y = -1`, the walk stalls and the seam re-entry owns the lap instead of digging to the bottom row
- changed: `main.js` — the Source tool removes a registered source at any Q (a source dragged to zero stays clickable); an unregistered spring is raised and registered instead
- changed: `experiments/wrap_test.js` — lap-accumulation fixtures replaced by the conservation contract (seam at most the source discharge, total constant, loop drains at source zero)
- added: `experiments/pulse_probe.js` (per-phase numbers), `experiments/pulse_frames.js` (folded storyboard PNG)
- validation: `node --check` on every touched file; full suite 26/26 files pass; default 64x128 X-wrap+Y-wrap pulse: `gTot` 0.08 exactly at source 0.08, 0 after switch-off, no per-lap growth (was 0.16 → 0.555 → width 59)
- decisions: a wrapped lap is ordinary geometry, never a spring — water that the seam "returns" is the same water the source injected, so injecting it again doubles it; a wrapped pit has no sink, so the dig stalls and pools instead of trenching to the bottom row
- decisions: a reach with no junction stays unrouted by the graph — routing it flattens the seeded profile the wave scene depends on; the graph owns junctions, the source owns the head boundary
- pitfalls: the user-visible "nothing changes" is not the doubling alone; width is a formula of Q and there is no stored amount, so a pulse has no size and cannot circulate (P2 of the plan); full note in findings
- next step: P2 — stored water amount per station (`vol`), wave carries it, width follows it, water ledger closes; then P3 lakes
