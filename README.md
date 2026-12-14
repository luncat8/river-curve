# river-curve

Current work is the headless simulation prototype; `index.html` is only a scaffold.

Run `node experiments/law_probe.js` for scenario metrics and `node experiments/width_behavior.js` for width-regression checks.
Run `node experiments/spine_pairing.js` for correspondence and `node experiments/shore_geometry.js` for shore geometry checks.
Run `node experiments/river_ledger.js` for shore-reach sediment feed, advection, and ledger checks.
Run `node experiments/node_reach.js` for reach splits, sediment transfer, and graph-coupled steps.
Run `node experiments/node_graph.js` for confluence, split, retention, cycle, and storage checks.
Run `node experiments/node_cross.js` for inter-reach contact joins, refusals, and rollback.
Run `node experiments/node_global.js [steps]` for the multi-lake global ledger (default 5000; the plan's bar is 50000).
