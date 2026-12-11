// L1 checks for projected bank width, flow scaling, and long-run Engine B geometry.
// edit for: two-shore cross-section regressions. Run: node experiments/bank-stability-test.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');
const ctx = vm.createContext({ console, Math, Float32Array, Float64Array, Uint32Array, Int32Array, JSON });
for (const file of ['terrain.js', 'spline.js', 'hydro.js', 'channel-center.js', 'channel-banks.js', 'graph.js']) {
	vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx, { filename: file });
}

const api = vm.runInContext('({ terrain, hydro, graph, createBankChannel })', ctx);
const { terrain, hydro, graph } = api;
const channel = api.createBankChannel();
const count = 32;
channel.nLeft = count;
channel.nRight = count;
for (let i = 0; i < count; i++) {
	const y = 20 + i * 1.5;
	channel.lx[i] = 63.6;
	channel.ly[i] = y + 0.4;
	channel.rx[i] = 64.4;
	channel.ry[i] = y - 0.4;
}
channel.syncBanks();
const projectedWidth = channel.view.w[Math.floor(channel.view.nSpine * 0.5)];
assert(Math.abs(projectedWidth - 0.8) < 0.03, `normal width=${projectedWidth}`);
assert(projectedWidth < 2.5, `width was artificially raised to ${projectedWidth}`);
assert(!Object.prototype.hasOwnProperty.call(hydro.params, 'wMin'), 'width floor remains in hydraulic parameters');
channel.spineState.n = channel.nSpine;
channel.spineState.Q = 1;
hydro.updateHydraulics(channel.spineState);
const narrowSpeed = channel.view.v[Math.floor(channel.view.nSpine * 0.5)];
for (let i = 0; i < count; i++) {
	channel.lx[i] = 63.2;
	channel.rx[i] = 64.8;
}
channel.syncBanks();
channel.spineState.n = channel.nSpine;
hydro.updateHydraulics(channel.spineState);
const wideSpeed = channel.view.v[Math.floor(channel.view.nSpine * 0.5)];
assert(Math.abs(narrowSpeed / wideSpeed - 2) < 0.05,
	`discharge/area scaling=${narrowSpeed}/${wideSpeed}`);
console.log('PASS normal projection measures shore separation across the channel, not Euclidean offset');
console.log('PASS narrow widths remain geometric values and current scales inversely with width');

terrain.reset(3);
graph.initReach('banks');
for (let batch = 0; batch < 6; batch++) {
	vm.runInContext('for (let i = 0; i < 500; i++) graph.step(1 / 60);', ctx);
	const stats = vm.runInContext(`(() => {
		const reach = graph.reaches[0];
		const view = reach.channel.view;
		let minWidth = Infinity;
		let maxWidth = 0;
		let valid = true;
		for (let i = 0; i < view.nSpine; i++) {
			minWidth = Math.min(minWidth, view.w[i]);
			maxWidth = Math.max(maxWidth, view.w[i]);
			valid = valid && Number.isFinite(view.x[i]) && Number.isFinite(view.y[i]) &&
				Number.isFinite(view.w[i]) && Number.isFinite(view.v[i]);
		}
		for (const side of ['l', 'r']) {
			const n = side === 'l' ? view.nLeft : view.nRight;
			for (let i = 1; i < n; i++) {
				const jump = Math.hypot(view[side + 'x'][i] - view[side + 'x'][i - 1],
					view[side + 'y'][i] - view[side + 'y'][i - 1]);
				valid = valid && Number.isFinite(jump) && jump < 6;
			}
		}
		return {
			valid,
			minWidth,
			maxWidth,
			drift: Math.abs(graph.systemMass() - graph.initialMass) / Math.abs(graph.initialMass),
		};
	})()`, ctx);
	assert(stats.valid, `non-finite or discontinuous bank at step ${(batch + 1) * 500}`);
	assert(stats.minWidth >= 0, `negative physical width at step ${(batch + 1) * 500}`);
	assert(stats.maxWidth > 0, `zero channel width at step ${(batch + 1) * 500}`);
	assert(stats.drift < 1e-4, `mass drift=${stats.drift}`);
}
console.log('PASS Engine B 3000 steps: finite shores, no width floor, no jumps >6 cells, conserved mass');

terrain.reset(23);
graph.initReach('banks');
const liveSource = graph.nodes.find((node) => node.kind === 'source');
const liveReach = graph.reaches[0];
for (let i = 0; i < 90; i++) graph.step(1 / 60);
const widthBeforeQ = liveReach.channel.view.w.reduce((sum, width) => sum + width, 0) /
	Math.max(1, liveReach.channel.view.nSpine);
graph.setSourceDischarge(liveSource, 0.1);
for (let i = 0; i < 120; i++) graph.step(1 / 60);
const widthAfterQ = liveReach.channel.view.w.reduce((sum, width) => sum + width, 0) /
	Math.max(1, liveReach.channel.view.nSpine);
assert(widthAfterQ < widthBeforeQ, `Engine B live discharge did not contract shores: ${widthBeforeQ} -> ${widthAfterQ}`);
graph.setSourceDischarge(liveSource, 0);
for (let i = 0; i < 120; i++) graph.step(1 / 60);
assert(liveSource.active && liveReach.active, 'Engine B removed a zero-discharge water curve');
console.log(`PASS Engine B live Q contracts shores without retiring curves (${widthBeforeQ.toFixed(2)}->${widthAfterQ.toFixed(2)})`);

terrain.reset(101);
graph.initReach('banks');
hydro.params.sourceFeed = 'loop';
graph.nodes.find((node) => node.kind === 'source').qSrc = 1;
assert(graph.spawnSource(84, 24, 1.5, 64, 100), 'Engine B confluence source did not spawn');
for (let i = 0; i < 4; i++) graph.step(1 / 60);
const confluenceLakes = graph.nodes.filter((node) => node.kind === 'lake');
assert(confluenceLakes.length === 1 && confluenceLakes[0].inCount === 2 &&
	confluenceLakes[0].outCount === 1 && graph.reachCount === 3,
	`Engine B created stacked confluence nodes: lakes=${confluenceLakes.length} reaches=${graph.reachCount}`);
assert(Math.abs(graph.lastSinkQ - 2.5) < 1e-6, `Engine B confluence flow=${graph.lastSinkQ}`);
console.log('PASS Engine B confluence joins both shores at one lake node, with Q=2.5 and no stacked intersections');
