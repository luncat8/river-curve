# Next session: lakes in central-line mode

Branch: `arena/9ba39550-river-curve`. Latest work: lap-frame flow-graph fix
(uniform free ends + map sources shipped before it; see
`archive/2026-12-27-lap-frame-flow-graph-worklog.md` and
`archive/2026-12-27-free-ends-sources-worklog.md`). Full suite green.

Open observation from the lap-frame fix: wrap-return total still rises one
discharge per lap by design (0.099 @3000 steps, 0.80 @20000 on the default
scene; widths follow). Pre-existing; bounding it is a separate decision and
may interact with lake stage/outlet handling.

## Goal

Implement `plan-lakes-central-line.md`: priority-flood basins, stage-volume
fill of local minima until the river spills and continues naturally — no
artificial digging. Replaces the "dig to nearest lower point" pit jumps when
lakes land (checkbox stays as the pre-lakes behaviour).

## Standing rules (unchanged)

- Wrap is never special: free ends and segments behave alike; pits pool and
  hold water (new lake stage reads that pooled state).
- Water is conserved across X/Y wrap; ledger residual stays ~1e-13.
- AGENTS.md style/validation law; plans are standalone artifacts; worklog at end.
