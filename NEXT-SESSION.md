# Next session: lakes in central-line mode

Branch: `arena/9ba39550-river-curve`. Latest work: uniform free ends + map sources
(`plan-free-ends-sources.md`, implemented and pushed; see
`archive/2026-12-27-free-ends-sources-worklog.md`). Full suite green.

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
