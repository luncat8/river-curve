# gui.1 worklog

- changed: `index.html`, `style.css`, `main.js` — feature. Browser shell, responsive settings/map layout, boot and events.
- changed: `prototypes/map.js`, `render.js`, `ui.js`, `world.js` — feature. Seeded terrain, graph GUI, row table, diagnostics, placement control.
- changed: `AGENTS.md`, `README.md`, `prototypes/README.md` — ownership and run instructions.
- validation: `node --check` changed scripts; all 13 experiment scripts pass, including `node_global` 5000 (`rel=4.91e-7`, `maxDrift=3.23e-14`).
- validation: mocked browser boot/draw/reset/source add-remove pass; graph source lifecycle adds/removes 20 sources with stable node/edge counts; graded feed and graph step pass.
- decision: `MAP.sample` adds tilt at read time; terrain noise samples stay seeded and unchanged while tilt is adjusted.
- decision: graph reaches are shore-based in the current engine; the engine action switches centerline/shores geometry display without replacing or losing graph state.
- pitfall: no browser binary is installed in the workspace, so browser verification used a DOM/canvas mock; run the manual interaction checklist in `gui.1-plan.md` in a browser.
- next: add the deferred lake-retention comparison controls and per-lake accounting from `gui.1-plan.md`.

## lake storage correctness review

- review: `NODE.walk` reported load with no conducting outlet but did not preserve it at a lake; only detached-ring sediment entered `settled`.
- changed: `prototypes/node.js` — fix. A routed lake step stores incoming sent load when no conducting flow path exists; algebraic `NODE.route` remains read-only.
- changed: `experiments/node_graph.js` — regression for dead-end lake storage and later fractional release. `prototypes/README.md`, `AGENTS.md` — storage semantics and next step.
- validation: `node --check`; `node_graph` dead-end=pass; `node_reach` and `node_cross` pass; `node_global 5000` pass (`rel=4.91e-7`, `maxDrift=3.23e-14`, 14 edges/14 nodes).
- decision: only lake nodes accumulate blocked incoming load; terminal sinks remain external outlets, and source load with no route remains at its source.
- next: implement configurable retention and per-lake diagnostics; specify total-inlet mode before coding it.
