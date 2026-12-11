// L1 headless checks for graph.js (0.4.0 plan §Validation). Run: node experiments/graph-test.js
const path = require('path');
const ROOT = path.join(__dirname, '..');

function loadApp(engine) {
	const vm = require('vm');
	const fs = require('fs');
	const ctx = { console, Math, Float32Array, Float64Array, Uint32Array, Int32Array, JSON };
	vm.createContext(ctx);
	ctx.globalThis = ctx;
	for (const file of ['terrain.js', 'spline.js', 'hydro.js', 'channel-center.js', 'channel-banks.js', 'graph.js']) {
		vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
	}
	ctx.__eval = (code) => vm.runInContext(code, ctx);
	const api = {
		terrain: ctx.__eval('terrain'),
		spline: ctx.__eval('spline'),
		hydro: ctx.__eval('hydro'),
		graph: ctx.__eval('graph'),
	};
	return api;
}

function reachOf(graph, nodeOut, nodeIn) {
	for (const reach of graph.reaches) {
		if (reach.nodeOut === nodeOut && reach.nodeIn === nodeIn) return reach;
	}
	return null;
}

function sumQIn(graph, node) {
	let q = 0;
	for (const reach of graph.reaches) if (reach.nodeOut === node.index) q += reach.Q;
	return q;
}

const failures = [];
function check(name, ok, detail) {
	const line = `${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`;
	console.log(line);
	if (!ok) failures.push(name);
}

// ---------------------------------------------------------------- coexistence
{
	const api = loadApp('centerline');
	const { graph, terrain, hydro } = api;
	terrain.reset(42);
	graph.initReach('centerline');
	hydro.params.sourceFeed = 'loop';
	for (let s = 0; s < 600; s++) graph.step(1 / 60);
	const sources = graph.nodes.filter((n) => n.kind === 'source');
	const sinks = graph.nodes.filter((n) => n.kind === 'sink');
	check('graph 600 steps keeps one source and one sink', sources.length === 1 && sinks.length === 1,
		`nodes=${graph.nodeCount} reaches=${graph.reachCount}`);
	const drift = Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass);
	check('single reach mass drift < 1e-4 over 600 steps', drift < 1e-4, `drift=${drift.toExponential(2)}`);
}

// ---------------------------------------------------------------- confluence
{
	const api = loadApp('centerline');
	const { graph, terrain, hydro } = api;
	terrain.reset(101);
	graph.initReach('centerline');
	hydro.params.sourceFeed = 'loop';
	const srcA = graph.nodes.find((n) => n.kind === 'source');
	srcA.qSrc = 1.0;
	const second = graph.spawnSource(84, 24, 1.5, 64, 100);
	check('confluence: second source spawned', !!second, `nodes=${graph.nodeCount}`);
	let merged = false;
	let sinkQ = 0;
	let drift = 0;
	for (let s = 0; s < 2000; s++) {
		graph.step(1 / 60);
		if (s % 100 === 99) {
			for (const node of graph.nodes) {
				if (node.kind === 'lake' && node.inCount >= 2) merged = true;
			}
			const driftNow = Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass);
			drift = Math.max(drift, driftNow);
		}
	}
	for (const reach of graph.reaches) {
		const to = graph.nodeAt(reach.nodeOut);
		if (to && to.outCount === 0) sinkQ += reach.Q;
	}
	const lakes = graph.nodes.filter((node) => node.kind === 'lake');
	const cleanJoin = lakes.length === 1 && lakes[0].inCount === 2 && lakes[0].outCount === 1;
	check('confluence: one shared lake with two inflows (no stacked node bag)', merged && cleanJoin,
		`lakes=${lakes.length} nodes=${graph.nodeCount} reaches=${graph.reachCount}`);
	check('confluence: downstream Q = 2.5 +- 1e-6', Math.abs(sinkQ - 2.5) < 1e-6, `sinkQ=${sinkQ}`);
	check('confluence: mass drift < 1e-4', drift < 1e-4, `drift=${drift.toExponential(2)}`);
}

// ---------------------------------------------------------------- mass balance
{
	const api = loadApp('centerline');
	const { graph, terrain, hydro } = api;
	terrain.reset(7);
	graph.initReach('centerline');
	hydro.params.sourceFeed = 'loop';
	graph.spawnSource(40, 30, 0.8, 30, 120);
	graph.spawnSource(100, 40, 1.2, 110, 150);
	let maxErr = 0;
	let drift = 0;
	for (let s = 0; s < 900; s++) {
		graph.step(1 / 60);
		const driftNow = Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass);
		drift = Math.max(drift, driftNow);
		for (const node of graph.nodes) {
			if (node.outCount < 2) continue;
			let qOut = 0;
			for (const reach of graph.reaches) if (reach.nodeIn === node.index) qOut += reach.Q;
			const err = Math.abs(qOut - node.qTotal) / Math.max(1e-6, node.qTotal);
			maxErr = Math.max(maxErr, err);
		}
	}
	check('multi-source: per-node sum Q_out == Q_in + Q_src', maxErr < 1e-6, `maxRelErr=${maxErr.toExponential(2)}`);
	check('multi-source: mass drift < 1e-4', drift < 1e-4, `drift=${drift.toExponential(2)}`);
}

// ---------------------------------------------------------------- oxbow
{
	const api = loadApp('centerline');
	const { graph, terrain, hydro } = api;
	terrain.reset(3);
	graph.initReach('centerline');
	hydro.params.sourceFeed = 'loop';
	graph.nodes.find((n) => n.kind === 'source').qSrc = 1.2;
	const seeded = graph.seedOmega(graph.reaches[0], 2.2);
	check('oxbow: omega seed built', seeded);
	graph.initialMass = graph.systemMass();
	let oxbowPeak = 0;
	let maxReaches = 0;
	let drift = 0;
	for (let s = 0; s < 400; s++) {
		graph.step(1 / 60);
		oxbowPeak = Math.max(oxbowPeak, graph.oxbowCount);
		maxReaches = Math.max(maxReaches, graph.reachCount);
		drift = Math.max(drift, Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass));
	}
	let selfEdges = 0;
	let drySelfEdges = 0;
	for (const reach of graph.reaches) {
		if (reach.nodeIn !== reach.nodeOut) continue;
		selfEdges++;
		if (reach.Q === 0) drySelfEdges++;
	}
	const lakes = graph.nodes.filter((n) => n.kind === 'lake');
	check('oxbow: loop remains as a lake curve', oxbowPeak >= 1 && selfEdges === 1,
		`oxbows=${oxbowPeak} selfEdges=${selfEdges}`);
	check('oxbow: retained loop carries no through-flow', drySelfEdges === 1, `dryLoops=${drySelfEdges}`);
	check('oxbow: bridged by exactly one lake node', lakes.length === 1, `lakes=${lakes.length} reaches=${maxReaches}`);
	check('oxbow: closed-loop mass drift < 1e-4', drift < 1e-4, `drift=${drift.toExponential(2)}`);
}

// ----------------------------------------------------------- live discharge
{
	const api = loadApp('centerline');
	const { graph, terrain, hydro } = api;
	terrain.reset(11);
	graph.initReach('centerline');
	hydro.params.sourceFeed = 'loop';
	const source = graph.nodes.find((node) => node.kind === 'source');
	const reach = graph.reaches[0];
	const widthAtOne = reach.channel.view.w.reduce((sum, width, i) => sum + width, 0) /
		Math.max(1, reach.channel.view.n);
	check('discharge: source control updates graph state', graph.setSourceDischarge(source, 0.25));
	graph.step(1 / 60);
	check('discharge: flow reaches the channel immediately', Math.abs(reach.Q - 0.25) < 1e-6,
		`Q=${reach.Q}`);
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	const widthAtQuarter = reach.channel.view.w.reduce((sum, width) => sum + width, 0) /
		Math.max(1, reach.channel.view.n);
	check('discharge: lower Q contracts the water curve', widthAtQuarter < widthAtOne,
		`width=${widthAtOne.toFixed(2)}->${widthAtQuarter.toFixed(2)}`);
	const reachesBefore = graph.reachCount;
	check('discharge: zero water keeps the source and curve', graph.setSourceDischarge(source, 0));
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	const widthDry = reach.channel.view.w.reduce((sum, width) => sum + width, 0) /
		Math.max(1, reach.channel.view.n);
	check('discharge: dry curve collapses without retirement', source.active && reach.active &&
		graph.reachCount === reachesBefore && widthDry < widthAtQuarter,
		`width=${widthAtQuarter.toFixed(2)}->${widthDry.toFixed(2)} reaches=${graph.reachCount}`);
	graph.setSourceDischarge(source, 0.8);
	for (let s = 0; s < 180; s++) graph.step(1 / 60);
	const widthRestarted = reach.channel.view.w.reduce((sum, width) => sum + width, 0) /
		Math.max(1, reach.channel.view.n);
	check('discharge: same persistent curve widens when water returns', reach.active && widthRestarted > widthDry,
		`width=${widthDry.toFixed(2)}->${widthRestarted.toFixed(2)}`);
}

// ---------------------------------------------------------------- downhill only
{
	const api = loadApp('centerline');
	const { graph, terrain, hydro } = api;
	terrain.reset(5);
	graph.initReach('centerline');
	hydro.params.sourceFeed = 'loop';
	// Pioneer aimed at a sink above the source: potential drop is negative, so the
	// edge must get zero conductance and be reaped instead of flowing upward.
	const up = graph.spawnSource(30, 120, 1.0, 30, 60);
	check('downhill: uphill pioneer spawned', !!up, `reaches=${graph.reachCount}`);
	for (let s = 0; s < 60; s++) graph.step(1 / 60);
	const alive = graph.reaches.some((r) => graph.nodeAt(r.nodeIn) === up && r.Q > 0);
	check('downhill: uphill reach never carries flow', !alive, `reaches=${graph.reachCount}`);
}

console.log(failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
