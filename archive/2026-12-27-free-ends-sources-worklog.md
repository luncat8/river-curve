# 2026-12-27 free ends + sources worklog (plan-free-ends-sources)

- Changed: springs always inject at the head station (no head/route gates), uniform free-tail growth by tail water, settle re-arm by movement/gain/dig-toggle, short-leftover growth refusal, nearest-touch finish, per-cell lap erosion, Source tool (click add/remove, slider = last added, markers). Files: river.js, water.js, main.js, render.js.
- Validation: `node --check` all touched files; wrap/routing/flow_graph/dom_smoke pass with new case fixtures 1-8; full suite 27/27 test files pass; default 64x128 wrapY 20000 steps exported=0, residual -4.5e-13, bounded network.
- Decisions: settled tails hold load (no sink-row exception on wrapping maps); one-cell traces settle without digging; source records keyed by head station, resolved to the live spring piece after cuts; slider falls back last-added -> newest remaining -> first spring.
- Pitfalls: dig-toggle re-arm needs the setting recorded at settle; in-frame traces must skip own incoming-segment occupancy; re-arm at sink row perturbed wave balance until one-cell settle.
- Next step: implement `plan-lakes-central-line.md` (basin fill instead of pit jumps).
