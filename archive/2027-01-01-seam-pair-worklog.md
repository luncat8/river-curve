# 2027-01-01 seam pair in FLOWGRAPH (plan-flow-ends.md step 3 / plan-seam-topology.md stage 2)

- changed: `flow_graph.js` (feature) — `seamTail`/`seamHead`/`seamCount` registered by `seams()`;
  cross-lap periodic loops no longer union tail and head; seam tails become `outlet=1`, `drains=0`
  boundaries before `openBasins` and after `FLOWLEVELS.solve`; `experiments/flow_graph_test.js`,
  `experiments/ring_flow_test.js` (fixtures); `AGENTS.md` (ownership map).
- validation: L0 `node --check` on changed scripts; L2 33/33 (`experiments/*_test.js` + `dom_smoke`).
  Default scene 20000 steps (Q=0.08 for 240 then 0): `held=0`, `exported=0`, residual 2e-15,
  `stored` frozen at 6.84026269, widest 9.246, maxQ 0.0622 — bit-identical to the previous run,
  with `openBasins` inventing 0 drains (was ~1 per solve). `ring_flow` 8000 steps: `held=0`,
  `stored=46.520`; graph `nodes=3 edges=2 cyc=false seams=1 outlets=[2] drains=[]`.
- decisions: a seam pair is a ring end and its `WATER.endTarget` station one `lapOf` apart.
  It creates no union, no level edge and no level unknown; the tail is an outlet with no pinned
  drain so `openBasins` sees the component has a way out and invents none. Water leaves the lap
  at the tail and re-enters at the head by amount transport; FLOWLEVELS is untouched.
- pitfalls: `closed` reaches on a wrapped map can be flat same-lap bypasses — the `lapOf` gap of 1
  keeps them level-edge cycles instead of false seam tails, which otherwise split the solved flow.
- next step: step 4 — real split vertices for docks; retire `divertFrac`/`handsOver`/`landingStation`/`land`.
