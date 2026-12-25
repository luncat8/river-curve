# plan-central-line-flow worklog

changed:
- flow_graph.js, flow_levels.js: new. Junction graph, node levels, sweep. Replaces `routeFlow`.
- river.js: cut pieces keep their spring or outlet; old curves dock each end to the reach it touches and open at carved width; `isLink`.
- water.js: sediment splits by water share; `holdBed`; spring input only at springs.
- experiments/flow_graph_test.js: contracts; other tests load the new files.

validation (64 wide, open, 30000 steps):
	scene=cross unconverged=0 flips=1 residual=1.1e-12
	scene=curved unconverged=0 flips=9 residual=3.4e-13
	scene=default unconverged=0 flips=5 residual=1.1e-13
	scene=rings unconverged=0 flips=0 residual=0
	random networks=8000 unconverged=8, all balance
	full suite passes

decisions:
- share follows the carved width, not the wet one: breaks the loop width -> share -> width.
- only spring changes travel as a wave; a new share holds along a curve at once.

pitfalls: findings-pitfalls.md, "Central-line flow graph".

next: fewer pieces where live side curves weave (clear water: about 100 pieces, 15-20 ms/step at 30000+ steps; before 17 pieces, about 8 ms/step), and the one contact there that used up the topology passes for about 80 steps after step 37500.
