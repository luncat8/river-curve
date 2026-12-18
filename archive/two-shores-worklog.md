## plan-two-shores — mode boundary scaffold (2026-12-18)

- changed: `mode.js`, `index.html`, `main.js` (feature) — added Central-line/Two shores selection and a thin step adapter; Central-line remains default, and the scaffold-only Two shores selection freezes the existing scene with an explicit status note.
- changed: `AGENTS.md` (map), `experiments/mode_selector_test.js`, `experiments/dom_smoke.js` (ownership and coverage).
- validation: L0 `node --check` passed; mode adapter and DOM smoke passed; L2 full `experiments/*_test.js` plus `dom_smoke.js` passed (22 scripts; topology, sediment ledgers, render and UI fixtures clean); `git diff --check` clean.
- decisions: kept the river/terrain state untouched across selection; exposed the future mode without presenting the Central-line solver as a Two-shore solver.
- pitfalls: Two shores is deliberately scaffold-only at this checkpoint; its geometry and water solver are not implemented.
- next: implement independently owned bank geometry and candidate validation, then wire shore rendering without changing Central-line math.
