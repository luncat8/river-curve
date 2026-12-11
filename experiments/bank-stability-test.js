// owns: regressions for sine response, displacement filtering and bank-end interpolation.
// edit for: numerical stability and seed-3 stress checks. Run: node experiments/bank-stability-test.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');
const ctx = vm.createContext({ console });
for (const file of ['terrain.js', 'spline.js', 'hydro.js', 'channel-center.js', 'channel-banks.js', 'graph.js']) {
	let source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
	if (file === 'channel-banks.js') source = source.replace('const channelBanks =', `
	globalThis.bankTest = { smoothSpineDisplacements, applyPushToSegment, spineDnLeft, spineDnRight };
	const channelBanks =`);
	vm.runInContext(source, ctx, { filename: file });
}
vm.runInContext(`
	hydro.params.tightMode = 'sinLaw';
	globalThis.gains = [0, 30, 60, 90, 120, 180, -60].map(deg => hydro.bendGain(deg * Math.PI / 180));
`, ctx);
const gains = Array.from(ctx.gains);
assert(gains[0] === 0 && gains[1] < gains[2] && gains[3] < gains[2]);
assert(gains[4] < 1e-12 && gains[5] < 1e-12 && gains[6] === gains[2]);
console.log('PASS sine response symmetric and decreases on both sides of 60 degrees');
const b = ctx.bankTest;
b.spineDnLeft.fill(0);
b.spineDnRight.fill(0);
b.spineDnLeft[4] = -0.3;
b.spineDnRight[4] = 0.3;
b.smoothSpineDisplacements({ nSpine: 9 });
for (let i = 0; i < 9; i++) {
	assert(b.spineDnLeft[i] <= 0 && b.spineDnLeft[i] >= -0.3);
	assert(b.spineDnRight[i] >= 0 && b.spineDnRight[i] <= 0.3);
}
console.log('PASS deposition/erosion impulses never reverse sign or grow in smoothing');
const x = new Float32Array([10, 10, 10, 10]);
const y = new Float32Array([10, 11, 12, 13]);
b.applyPushToSegment(x, y, new Float32Array([0, 1, 2, 3]), 4, 2, 1000, 0.5, 0);
assert(x[2] === 10 && x[3] === 10);
console.log('PASS stale endpoint correspondence cannot extrapolate a width correction');
vm.runInContext(`
	terrain.reset(3);
	graph.initReach('banks');
`, ctx);
let maxDrift = 0;
for (let batch = 0; batch < 12; batch++) {
	vm.runInContext('for (let i = 0; i < 500; i++) graph.step(1 / 60);', ctx);
	const stats = vm.runInContext(`({
		drift: Math.abs(graph.systemMass() - graph.initialMass) / graph.initialMass,
		valid: graph.reaches.every(r => {
			const v = r.channel.view;
			for (const side of ['l', 'r']) {
				const n = side === 'l' ? v.nLeft : v.nRight;
				for (let i = 0; i < n; i++) {
					if (!Number.isFinite(v[side + 'x'][i]) || !Number.isFinite(v[side + 'y'][i])) return false;
					if (i && Math.hypot(v[side + 'x'][i] - v[side + 'x'][i - 1], v[side + 'y'][i] - v[side + 'y'][i - 1]) > 6) return false;
				}
			}
			return true;
		})
	})`, ctx);
	maxDrift = Math.max(maxDrift, stats.drift);
	assert(stats.valid, 'bank spike at step ' + (batch + 1) * 500);
}
console.log('PASS seed 3 defaults: 6000 steps, finite banks, no >6-cell bank jumps');
console.log('DIAGNOSTIC graph-relative mass drift (topology changes included)=' + maxDrift);
