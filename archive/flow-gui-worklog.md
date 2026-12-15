# Shared flow and GUI worklog

- plan: shared hydraulics foundation
- changed: `law.js` — speed, Manning reference width and reference-delta wet width.
- changed: `experiments/hydraulics_test.js` — isolated Node and classic-script fixtures.
- changed: erosion, flow, geometry and validation plans — local sediment availability and virtual subsurface conservation.
- validation: `node --check law.js`, `node --check experiments/hydraulics_test.js`, `node experiments/hydraulics_test.js` — pass.
- decision: count virtual-depth material separately from visible terrain, preserving carved history and preventing double-counting; Q-only width changes do not erode it.
- next: choose and test a finite displacement solver on exhausted terrain, then implement the virtual-reserve terrain ledger before coupling erosion.
