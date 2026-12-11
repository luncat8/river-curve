// L1 headless checks for the persistent water curves and the routing graph.
// Run: node experiments/graph-test.js
const { load, auditShores, reachMetrics } = require('./harness');

const failures = [];
function check(name, ok, detail) {
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`);
	if (!ok) failures.push(name);
}

// ------------------------------------------------------------ meander growth
{
	const { terrain, graph } = load();
	terrain.reset(3);
	graph.initReach();
	const reach = graph.reaches[0];
	for (let s = 0; s < 3000; s++) graph.step(1 / 60);
	const metrics = reachMetrics(graph);
	const chord = Math.max(1e-6, Math.hypot(
		reach.channel.x[reach.channel.n - 1] - reach.channel.x[0],
		reach.channel.y[reach.channel.n - 1] - reach.channel.y[0]));
	const sinuosity = metrics.length / chord;
	check('meander: curve grows bends over 3000 steps', sinuosity > 1.02,
		`sinuosity=${sinuosity.toFixed(3)}`);
	check('meander: width stays at the water target', Math.abs(metrics.width - 4.08) < 0.4,
		`w=${metrics.width.toFixed(2)}`);
	check('meander: stations stay on a usable arc spacing', metrics.stations > 150 &&
		metrics.stations < 260, `stations=${metrics.stations}`);
	check('meander: geometry stays finite and continuous', metrics.finite && metrics.jump < 4,
		`jump=${metrics.jump.toFixed(2)}`);
}

// ------------------------------------------------------------ shore crossing
{
	for (const [seed, q] of [[3, 1], [7, 1], [42, 1], [101, 1], [3, 4]]) {
		const { terrain, graph } = load();
		terrain.reset(seed);
		graph.initReach();
		graph.nodes.find(node => node.kind === 'source').qSrc = q;
		let live = 0;
		for (let s = 0; s < 3000; s++) {
			graph.step(1 / 60);
			if (s % 20) continue;
			live = Math.max(live, auditShores(graph, 0.5).live);
		}
		check(`shores: seed ${seed} Q ${q} never puts live water on both sides of a shore`,
			live === 0, `liveCross=${live} reaches=${graph.reachCount}`);
	}
}

// ------------------------------------------------------------ discharge
{
	const { terrain, graph } = load();
	terrain.reset(11);
	graph.initReach();
	const source = graph.nodes.find(node => node.kind === 'source');
	const reach = graph.reaches[0];
	const width = () => reachMetrics(graph).width;
	for (let s = 0; s < 60; s++) graph.step(1 / 60);
	const widthAtOne = width();
	check('discharge: source control updates graph state', graph.setSourceDischarge(source, 0.25));
	graph.step(1 / 60);
	check('discharge: flow reaches the channel immediately', Math.abs(reach.Q - 0.25) < 1e-6,
		`Q=${reach.Q}`);
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	const widthAtQuarter = width();
	check('discharge: lower Q contracts the water curve', widthAtQuarter < widthAtOne,
		`w=${widthAtOne.toFixed(2)}->${widthAtQuarter.toFixed(2)}`);
	const reachesBefore = graph.reachCount;
	graph.setSourceDischarge(source, 0);
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	check('discharge: zero water collapses the shores without retiring the curve',
		source.active && reach.active && graph.reachCount === reachesBefore && width() < 0.2,
		`w=${width().toFixed(2)} reaches=${graph.reachCount}`);
	graph.setSourceDischarge(source, 0.8);
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	check('discharge: the same curve widens when water returns', width() > widthAtQuarter * 0.8,
		`w=${width().toFixed(2)}`);
}

// ------------------------------------------------------------ confluence
{
	const { terrain, graph } = load();
	terrain.reset(101);
	graph.initReach();
	const second = graph.spawnSource(84, 24, 1.5, 64, 100);
	check('confluence: second source spawned', !!second, `nodes=${graph.nodeCount}`);
	let merged = false;
	let drift = 0;
	for (let s = 0; s < 1200; s++) {
		graph.step(1 / 60);
		if (s % 100 !== 99) continue;
		for (const node of graph.nodes) if (node.kind === 'lake' && node.inCount >= 2) merged = true;
		drift = Math.max(drift, Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass));
	}
	let sinkQ = 0;
	for (const reach of graph.reaches) {
		const to = graph.nodeAt(reach.nodeOut);
		if (to && to.outCount === 0) sinkQ += reach.Q;
	}
	const lakes = graph.nodes.filter(node => node.kind === 'lake');
	check('confluence: one shared lake with two inflows', merged && lakes.length === 1 &&
		lakes[0].inCount === 2 && lakes[0].outCount === 1,
		`lakes=${lakes.length} reaches=${graph.reachCount}`);
	check('confluence: downstream Q = 2.5 +- 1e-6', Math.abs(sinkQ - 2.5) < 1e-6, `sinkQ=${sinkQ}`);
	check('confluence: mass drift < 1e-4', drift < 1e-4, `drift=${drift.toExponential(2)}`);
}

// ------------------------------------------------------------ mass balance
{
	const { terrain, graph } = load();
	terrain.reset(7);
	graph.initReach();
	graph.spawnSource(40, 30, 0.8, 30, 120);
	graph.spawnSource(100, 40, 1.2, 110, 150);
	let maxErr = 0;
	let drift = 0;
	for (let s = 0; s < 900; s++) {
		graph.step(1 / 60);
		drift = Math.max(drift, Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass));
		for (const node of graph.nodes) {
			if (node.outCount < 2) continue;
			let qOut = 0;
			for (const reach of graph.reaches) if (reach.nodeIn === node.index) qOut += reach.Q;
			maxErr = Math.max(maxErr, Math.abs(qOut - node.qTotal) / Math.max(1e-6, node.qTotal));
		}
	}
	check('multi-source: per-node sum Q_out == Q_in + Q_src', maxErr < 1e-6, `maxRelErr=${maxErr.toExponential(2)}`);
	check('multi-source: mass drift < 1e-4', drift < 1e-4, `drift=${drift.toExponential(2)}`);
}

// --------------------------------------------------- bend budget vs neck cutoff
{
	// A bend may not close on itself at the default angle budget.
	const { terrain, graph } = load();
	terrain.reset(3);
	graph.initReach();
	graph.nodes.find(node => node.kind === 'source').qSrc = 2;
	let lakes = 0;
	let sinuosity = 0;
	for (let s = 0; s < 6000; s++) {
		graph.step(1 / 60);
		if (s % 10) continue;
		lakes = Math.max(lakes, graph.nodes.filter(node => node.kind === 'lake').length);
	}
	const metrics = reachMetrics(graph);
	const reach = graph.reaches[0];
	sinuosity = metrics.length / Math.max(1e-6, Math.hypot(
		reach.channel.x[reach.channel.n - 1] - reach.channel.x[0],
		reach.channel.y[reach.channel.n - 1] - reach.channel.y[0]));
	check('bend budget: the default angle stops bends before they close up',
		lakes === 0 && sinuosity > 1.05, `sinuosity=${sinuosity.toFixed(2)} lakes=${lakes}`);
}

// ------------------------------------------------------------ neck cutoff
{
	// A tighter allowance lets a bend pinch; the neck then becomes a lake and the
	// loop survives as a zero-through-flow water curve instead of being deleted.
	const { terrain, graph } = load({ bendRunWidths: 5 });
	terrain.reset(3);
	graph.initReach();
	graph.nodes.find(node => node.kind === 'source').qSrc = 2;
	let lakes = 0;
	let maxReaches = 0;
	let drift = 0;
	for (let s = 0; s < 5000; s++) {
		graph.step(1 / 60);
		if (s % 5) continue;
		lakes = Math.max(lakes, graph.nodes.filter(node => node.kind === 'lake').length);
		maxReaches = Math.max(maxReaches, graph.reachCount);
		drift = Math.max(drift, Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass));
	}
	const loops = graph.reaches.filter(reach => reach.nodeIn === reach.nodeOut);
	const dryLoops = loops.filter(reach => reach.Q === 0).length;
	check('neck cutoff: a pinched bend becomes a lake, not a deleted curve',
		lakes >= 1 && maxReaches >= 3, `lakes=${lakes} reaches=${maxReaches}`);
	check('neck cutoff: the detached loop stays as a zero-through-flow water curve',
		loops.length >= 1 && dryLoops === loops.length, `loops=${loops.length} dry=${dryLoops}`);
	check('neck cutoff: mass drift < 1e-2', drift < 1e-2, `drift=${drift.toExponential(2)}`);
}

// ------------------------------------------------------------ terrain regeneration
{
	const { terrain, graph } = load();
	terrain.reset(3);
	graph.initReach();
	const source = graph.nodes.find(node => node.kind === 'source');
	const reach = graph.reaches[0];
	for (let s = 0; s < 600; s++) graph.step(1 / 60);
	graph.setSourceDischarge(source, 0.4);
	for (let s = 0; s < 600; s++) graph.step(1 / 60);
	const view = reach.channel.view;
	const wetBefore = channelWetFraction(terrain, reach);
	terrain.noiseAmplitude = 1.1;
	graph.regenerate(123);
	const wetAfter = channelWetFraction(terrain, reach);
	const drift = Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass);
	check('regenerate: the live river is carved into the new terrain', wetBefore > 0.95 && wetAfter > 0.95,
		`wet=${wetBefore.toFixed(2)}->${wetAfter.toFixed(2)}`);
	check('regenerate: node and reach structure is preserved', graph.reachCount === 1 && source.active);
	check('regenerate: mass re-baselines without drift', drift < 1e-6, `drift=${drift.toExponential(2)}`);
	const fresh = load();
	fresh.terrain.noiseAmplitude = 1.1;
	fresh.terrain.reset(123);
	let untouched = true;
	for (let k = 0; k < terrain.SIZE; k++) {
		const x = k % terrain.W;
		const y = (k - x) / terrain.W;
		if (nearCurve(view, reach.channel.n, x, y, 6)) continue;
		if (terrain.heights[k] !== fresh.terrain.heights[k]) untouched = false;
	}
	check('regenerate: only the river bed is cut, the rest is the plain generated map', untouched);
}

function channelWetFraction(terrain, reach) {
	const view = reach.channel.view;
	let wet = 0;
	for (let i = 1; i < reach.channel.n - 1; i++) {
		if (terrain.sampleHeight(view.x[i], view.y[i]) < terrain.hWater) wet++;
	}
	return wet / Math.max(1, reach.channel.n - 2);
}

function nearCurve(view, n, x, y, radius) {
	for (let i = 0; i < n; i++) {
		const dx = view.x[i] - x;
		const dy = view.y[i] - y;
		if (dx * dx + dy * dy < radius * radius) return true;
	}
	return false;
}

// ------------------------------------------------------------ downhill only
{
	const { terrain, graph } = load();
	terrain.reset(5);
	graph.initReach();
	const up = graph.spawnSource(30, 120, 1.0, 30, 60);
	check('downhill: uphill pioneer spawned', !!up, `reaches=${graph.reachCount}`);
	for (let s = 0; s < 60; s++) graph.step(1 / 60);
	const alive = graph.reaches.some(reach => graph.nodeAt(reach.nodeIn) === up && reach.Q > 0);
	check('downhill: uphill reach never carries flow', !alive, `reaches=${graph.reachCount}`);
}

console.log(failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
