// owns: real open-reach neck reconnection and its sediment ledger regression
// edit for: approaching-bank fixture, splice geometry, and retirement checks
//
// run with: node experiments/shore_neck.js

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
const RIVER = require('../prototypes/river.js');

const turns = 1.25, innerRadius = 20, pitch = 10.5, width = 10, ds = 0.5;
const n = Math.round(2 * Math.PI * turns * innerRadius / ds);
const x = new Float64Array(n), y = new Float64Array(n);
for (let i = 0; i < n; i++) {
	const theta = i / (n - 1) * Math.PI * 2 * turns;
	const radius = innerRadius + pitch * theta / (2 * Math.PI);
	x[i] = radius * Math.cos(theta);
	y[i] = radius * Math.sin(theta);
}

const reach = RIVER.create(n + 200, 20), sh = reach.shore;
assert.ok(SHORE.fromCenterline(sh, x, y, width, n));
assert.equal(SHORE.neckScan(sh), true);
const i = sh.neck.i, j = sh.neck.j, gap = sh.neck.gap, oldN = sh.spine.n;
assert.ok(gap > width && gap < 1.1 * width, 'gap=' + gap);
assert.ok(SHORE.cutoffCandidate(sh, i, j));
let candidateMin = Infinity, candidateMax = 0;
for (let k = 0; k < sh.trial.n; k++) {
	candidateMin = Math.min(candidateMin, sh.trial.w[k]);
	candidateMax = Math.max(candidateMax, sh.trial.w[k]);
}
assert.ok(candidateMin > 9.5 && candidateMax < 10.5, candidateMin + '..' + candidateMax);
assert.equal(sh.spine.n, oldN);

let incoming = 0;
for (let k = 2; k < oldN; k++) {
	reach.m[k] = 1 + (k % 7) * 0.1;
	incoming += reach.m[k];
}
reach.sumIn = incoming;
RIVER.measure(reach);
assert.ok(RIVER.cutoff(reach));
assert.ok(sh.spine.valid);
assert.equal(sh.spine.intersections, 0);
assert.ok(sh.spine.n < oldN / 2);
assert.ok(reach.sumRetired > incoming * 0.7);
assert.ok(Math.abs(reach.stat.suspended + reach.sumRetired - incoming) < 1e-9);
assert.ok(reach.stat.drift < 1e-9, 'drift=' + reach.stat.drift);
let minWidth = Infinity, maxWidth = 0;
for (let k = 0; k < sh.spine.n; k++) {
	minWidth = Math.min(minWidth, sh.spine.w[k]);
	maxWidth = Math.max(maxWidth, sh.spine.w[k]);
}
assert.ok(minWidth > 9.5 && maxWidth < 10.5, minWidth + '..' + maxWidth);
assert.equal(RIVER.step(reach), true);
assert.equal(sh.rejected, 0);
assert.ok(reach.stat.drift < 1e-9, 'post-splice drift=' + reach.stat.drift);

console.log('scenario=shore_neck gap=' + gap.toFixed(3) + ' width=' + width.toFixed(1) +
	' sections=' + oldN + '->' + sh.spine.n + ' retired=' + reach.sumRetired.toFixed(1) +
	' minWidth=' + minWidth.toFixed(3) + ' drift=' + reach.stat.drift.toExponential(1));
