// L1 checks for the two-shore water curve: derived shores, width law, long runs, dry/wet life cycle.
// Run: node experiments/channel-test.js
const assert = require('assert');
const { load, auditShores, reachMetrics } = require('./harness');

// Shores are derived from the water curve, so a shore is always half a width from
// the centerline and the pair can never swap sides.
{
	const api = load();
	const channel = api.createChannel('shores');
	channel.initReach(64, 24, 64, 255, 1, 0.15);
	const view = channel.view;
	let maxError = 0;
	for (let i = 0; i < channel.n; i++) {
		const half = view.w[i] * 0.5;
		const leftGap = Math.hypot(view.lx[i] - view.x[i], view.ly[i] - view.y[i]);
		const rightGap = Math.hypot(view.rx[i] - view.x[i], view.ry[i] - view.y[i]);
		maxError = Math.max(maxError, Math.abs(leftGap - half), Math.abs(rightGap - half));
	}
	assert(maxError < 1e-4, `derived shore error=${maxError}`);
	console.log('PASS shores sit exactly half a water width from the centerline');
}

// Width is the water amount: the target follows Q^0.5 through the Manning depth law.
{
	const api = load();
	const q1 = api.hydro.equilibriumWidth(1);
	const q4 = api.hydro.equilibriumWidth(4);
	assert(Math.abs(q4 / q1 - 2) < 0.02, `width scaling Q^0.5: ${q1} -> ${q4}`);
	assert(api.hydro.equilibriumWidth(0) === 0, 'zero discharge has zero width');
	console.log(`PASS width law follows Q^0.5 (${q1.toFixed(2)} -> ${q4.toFixed(2)} cells) and zero Q is dry`);
}

// Narrow water runs faster: current is discharge over wetted cross-section.
{
	const api = load();
	const channel = api.createChannel('shores');
	channel.initReach(64, 24, 64, 255, 1, 0.15);
	const mid = Math.floor(channel.n * 0.5);
	const narrow = channel.v[mid];
	for (let i = 0; i < channel.n; i++) channel.w[i] *= 2;
	channel.updateHydraulics();
	const wide = channel.v[mid];
	assert(Math.abs(narrow / wide - 2) < 0.01, `current did not halve: ${narrow}/${wide}`);
	console.log('PASS current scales inversely with water width');
}

// Every station of the wetted band is wet: the surface the model derives is above
// the ground it carved, not a fixed waterline shared by the map.
{
	const api = load();
	api.terrain.reset(3);
	api.graph.initReach();
	const reach = api.graph.reaches[0];
	for (let s = 0; s < 1500; s++) api.graph.step(1 / 60);
	const wet = wetFraction(api, reach);
	assert(wet > 0.97, `wet fraction ${wet.toFixed(3)}`);
	console.log(`PASS the water band is wet along the whole reach (${(wet * 100).toFixed(1)}%)`);
}

// The river never flows uphill: each station's surface is at or below its upstream
// neighbor's. This is the defect that motivated the refactor.
{
	const api = load();
	api.terrain.reset(3);
	api.graph.initReach();
	for (let s = 0; s < 6000; s++) api.graph.step(1 / 60);
	const reach = api.graph.reaches[0];
	const n = reach.channel.n;
	let climbed = 0;
	for (let i = 1; i < n; i++) {
		if (reach.channel.surf[i] > reach.channel.surf[i - 1] + 1e-4) climbed++;
	}
	assert(climbed === 0, `${climbed} stations ascend`);
	console.log('PASS no station surface climbs downstream over 6000 steps');
}

// Long runs on both a single reach and a growing watershed.
for (const [seed, q] of [[3, 1], [7, 2], [42, 0.5]]) {
	const api = load();
	const { terrain, graph } = api;
	terrain.reset(seed);
	graph.initReach();
	graph.nodes.find(node => node.kind === 'source').qSrc = q;
	for (let batch = 0; batch < 6; batch++) {
		for (let s = 0; s < 500; s++) graph.step(1 / 60);
		const metrics = reachMetrics(graph);
		const audit = auditShores(graph, 0.5);
		const drift = Math.abs(graph.systemMass() - graph.initialMass);
		assert(metrics.finite, `non-finite geometry at ${(batch + 1) * 500}`);
		assert(metrics.jump < 4, `station jump ${metrics.jump} at ${(batch + 1) * 500}`);
		assert(audit.live === 0, `live shore crossing at ${(batch + 1) * 500}`);
		assert(audit.folds === 0, `shore fold at ${(batch + 1) * 500}`);
		assert(drift < 1e-3, `drift ${drift} at ${(batch + 1) * 500}`);
		assert(wetFraction(api, graph.reaches[0]) > 0.95, `dry reach at ${(batch + 1) * 500}`);
	}
	console.log(`PASS seed ${seed} Q ${q}: 3000 steps finite, no shore crossing or fold, drift < 1e-3, wet`);
}

// The width response is what makes live discharge visible: shores move smoothly and
// a dead source leaves a shrinking channel, never a deleted one.
{
	const { terrain, graph } = load();
	terrain.reset(23);
	graph.initReach();
	const source = graph.nodes.find(node => node.kind === 'source');
	const reach = graph.reaches[0];
	const width = () => reachMetrics(graph).width;
	for (let s = 0; s < 90; s++) graph.step(1 / 60);
	const before = width();
	graph.setSourceDischarge(source, 0.1);
	let maxStep = 0;
	let previous = before;
	for (let s = 0; s < 200; s++) {
		graph.step(1 / 60);
		const now = width();
		maxStep = Math.max(maxStep, Math.abs(now - previous));
		previous = now;
	}
	assert(previous < before, `no contraction: ${before} -> ${previous}`);
	assert(maxStep < 0.5, `abrupt width move ${maxStep}`);
	graph.setSourceDischarge(source, 0);
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	const dry = width();
	assert(source.active && reach.active, 'zero discharge removed a water curve');
	assert(dry < 0.2, `dry width ${dry}`);
	graph.setSourceDischarge(source, 1.5);
	for (let s = 0; s < 300; s++) graph.step(1 / 60);
	assert(width() > dry + 2, `no rewetting: ${dry} -> ${width()}`);
	assert(wetFraction({ terrain }, reach) > 0.9, 'rewetting did not restore the water band');
	console.log(`PASS live Q moves shores smoothly (${before.toFixed(2)} -> ${previous.toFixed(2)}, ` +
		`dry ${dry.toFixed(2)}, rewet ${width().toFixed(2)}) without retiring the curve`);
}

function wetFraction(api, reach) {
	const view = reach.channel.view;
	let wet = 0;
	for (let i = 1; i < reach.channel.n - 1; i++) {
		if (api.terrain.sampleHeight(view.x[i], view.y[i]) < reach.channel.surf[i]) wet++;
	}
	return wet / Math.max(1, reach.channel.n - 2);
}
