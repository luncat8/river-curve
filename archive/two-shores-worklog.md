## plan-two-shores — mode boundary scaffold (2026-12-18)

- changed: `mode.js`, `index.html`, `main.js` (feature) — added Central-line/Two shores selection and a thin step adapter; Central-line remains default, and the scaffold-only Two shores selection freezes the existing scene with an explicit status note.
- changed: `AGENTS.md` (map), `experiments/mode_selector_test.js`, `experiments/dom_smoke.js` (ownership and coverage).
- validation: L0 `node --check` passed; mode adapter and DOM smoke passed; L2 full `experiments/*_test.js` plus `dom_smoke.js` passed (22 scripts; topology, sediment ledgers, render and UI fixtures clean); `git diff --check` clean.
- decisions: kept the river/terrain state untouched across selection; exposed the future mode without presenting the Central-line solver as a Two-shore solver.
- pitfalls: Two shores is deliberately scaffold-only at this checkpoint; its geometry and water solver are not implemented.
- next: add independently owned bank geometry, candidate validation, and shore rendering without changing Central-line math.

## plan-two-shores — explicit initial bank geometry (2026-12-18)

- changed: `shores.js` (feature) — seeded per-reach left/right coordinate arrays from sample normals and half-width; `mode.js`, `main.js`, `render.js`, `index.html` (feature) — refresh seed on world rebuild and render explicit banks without rendering the central-line path in Two shores.
- changed: `AGENTS.md`, `experiments/dom_smoke.js`, `experiments/mode_selector_test.js` (ownership and fixtures).
- validation: L0/L1 plus full L2 suite passed; explicit bank offset equals `w/2`; Central-line still uses its existing step/render path; `git diff --check` clean.
- decisions: keep bank geometry as independent typed-array polylines; Two shores currently has seeded, static banks only, with flow/topology evolution deliberately not claimed.
- pitfalls: seed projection is a starting correspondence only; contact welding, crossings, stable identities, and conserved flow/sediment remain open.
- next: implement constant-arc sampling and transactional crossing-free bank updates, then route shared Q/load onto those sections.

## plan-two-shores — closed source/sink boundary (2026-12-18)

- changed: `plan-two-shores.md` (design) — specified a closed water boundary with endpoint connectors outside terrain; `shores.js`, `mode.js`, `main.js`, `render.js` (feature) — tangent-extended both banks beyond the expanded map bounds and drew the joined polygon.
- changed: `experiments/dom_smoke.js` — asserted closure beyond both map edges at both supported map sizes.
- validation: L0/L1 and full L2 suite passed (21 test scripts + DOM smoke); `git diff --check` clean.
- decisions: off-map connectors close geometry only; they add no terrain cells, water volume, or source/sink ledger terms.
- pitfalls: the seed only closes a single reach; multi-reach face loops and crossings still need graph topology.
- next: constant-arc remeshing and transactional contact/crossing resolution over the complete closed boundary.
