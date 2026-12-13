// owns: neck detection, splice feasibility, and cutoff topology regressions
// edit for: neck angle rule, coverage guard, oxbow fixture, splice feasibility bound
//
// run with: node experiments/shore_neck.js
//
// a cutoff shortens the reach by removing the loop between i and j, so the chosen pair
// must face opposite directions (an oxbow) or the same direction (a chute); a pinch
// across unrelated bends meets near right angles and would install a corner.

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
const RIVER = require('../prototypes/river.js');

const ds = 0.5;

// U-neck: left leg heading +y at x=0, semicircular head of radius g/2, right leg heading -y
// at x=g. The legs are anti-parallel and approach each other over their whole length,
// which is the geometry a meander cutoff removes.
function uNeck(gap, leg) {
	const nLeg = Math.round(leg / ds), nArc = Math.max(8, Math.round(Math.PI * gap / 2 / ds));
	const xs = [], ys = [];
	for (let k = nLeg; k >= 1; k--) { xs.push(0); ys.push(-k * ds); }
	xs.push(0); ys.push(0);
	for (let k = 1; k <= nArc; k++) {
		const a = Math.PI - Math.PI * k / nArc;
		xs.push(gap / 2 + gap / 2 * Math.cos(a));
		ys.push(gap / 2 * Math.sin(a));
	}
	for (let k = 1; k <= nLeg; k++) { xs.push(gap); ys.push(-k * ds); }
	const n = xs.length;
	const x = new Float64Array(n), y = new Float64Array(n), w = new Float64Array(n).fill(10);
	for (let k = 0; k < n; k++) { x[k] = xs[k]; y[k] = ys[k]; }
	return { x, y, w, n, nLeg, nArc };
}

// --- oxbow neck: anti-parallel limbs are a valid cutoff target
const gap = 20, leg = 50, width = 10;
const u = uNeck(gap, leg);
const reach = RIVER.create(u.n + 4000, 20), sh = reach.shore;
assert.ok(SHORE.fromCenterline(sh, u.x, u.y, u.w, u.n));
const i = u.nLeg - 20, j = u.nLeg + u.nArc + 21;
assert.ok(SHORE.neckAngle(sh.spine, i, j) > 0.99, 'anti-parallel limbs must read as a neck');
assert.ok(Math.abs(Math.hypot(sh.spine.x[j] - sh.spine.x[i], sh.spine.y[j] - sh.spine.y[i]) - gap) < 0.5);

// --- the scan must reject a pinch whose tangents are not aligned
const cross = { n: 5, x: [0, 1, 2, 2, 2], y: [0, 0, 0, 1, 2] };
const crossAngle = SHORE.neckAngle(cross, 1, 3);
assert.ok(crossAngle < 0.5, 'a right-angle pinch must not pass the neck test angle=' + crossAngle);

const sample = { spine: { n: 30, ds: 1, x: new Float64Array(30), y: new Float64Array(30), w: new Float64Array(30).fill(0.01) }, neck: {} };
for (let k = 0; k < 30; k++) sample.spine.x[k] = 100 * k;
sample.spine.x[1] = 1;
sample.spine.x[25] = -1; sample.spine.x[26] = 0; sample.spine.x[27] = 1;
sample.spine.y[25] = sample.spine.y[26] = sample.spine.y[27] = 0.5;
sample.spine.w[0] = sample.spine.w[26] = 1;
assert.equal(SHORE.neckScan(sample), false, 'both free ends are not a throat');
for (let k = 25; k <= 27; k++) { sample.spine.x[k] = 100 * k; sample.spine.y[k] = 0; }
sample.spine.w[26] = 0.01;
sample.spine.x[19] = -1; sample.spine.x[20] = 0; sample.spine.x[21] = 1;
sample.spine.y[19] = sample.spine.y[20] = sample.spine.y[21] = 0.5;
sample.spine.w[20] = 1;
assert.equal(SHORE.neckScan(sample), true);
assert.equal(sample.neck.i, 0); assert.equal(sample.neck.j, 20);

// --- a splice that bridges the loop must be refused: it cannot keep both banks
assert.equal(SHORE.cutoffCandidate(sh, i, j), false, 'bridging an oxbow must not be accepted');
assert.equal(sh.spine.n, u.n, 'a refused candidate must leave the spine intact');
const width0 = sh.stat.wMean;
assert.ok(Math.abs(width0 - width) < 0.5, 'rejected splice must not disturb width=' + width0);

// --- the constructed fixture with a 90-degree switchback must not be a candidate either
const turns = 1.25, innerRadius = 20, pitch = 10.5;
const n = Math.round(2 * Math.PI * turns * innerRadius / ds);
const sx = new Float64Array(n), sy = new Float64Array(n);
for (let k = 0; k < n; k++) {
	const t = k / (n - 1) * Math.PI * 2 * turns;
	const r = innerRadius + pitch * t / (2 * Math.PI);
	sx[k] = r * Math.cos(t); sy[k] = r * Math.sin(t);
}
const spiral = SHORE.create(n + 2000, 20);
assert.ok(SHORE.fromCenterline(spiral, sx, sy, width, n));
assert.ok(SHORE.neckScan(spiral));
assert.equal(SHORE.cutoffCandidate(spiral, spiral.neck.i, spiral.neck.j), false, 'source-end bridge must be refused');

// --- a forced mid-reach straight splice still passes and keeps the ledger closed
const flat = RIVER.create(1000, 20), fsh = flat.shore;
assert.ok(RIVER.initLine(flat, 0, 0, 100, 0, 2));
for (let k = 2; k < fsh.n; k++) flat.m[k] = 1;
flat.sumIn = fsh.n - 2;
const scan = SHORE.neckScan, validate = SHORE.validate;
SHORE.neckScan = s => { s.neck.i = 50; s.neck.j = 90; return true; };
SHORE.validate = () => 0;
const before = fsh.n;
assert.equal(RIVER.cutoff(flat), false);
assert.equal(fsh.n, before);
SHORE.validate = validate;
assert.equal(RIVER.cutoff(flat), true);
assert.ok(flat.sumRetired > 0, 'retired=' + flat.sumRetired);
assert.ok(Math.abs(flat.stat.suspended + flat.sumRetired - flat.sumIn) < 1e-9);
assert.ok(flat.stat.drift < 1e-9, 'drift=' + flat.stat.drift);
assert.ok(fsh.spine.valid);
assert.equal(RIVER.step(flat), true);
SHORE.neckScan = scan;

console.log('scenario=shore_neck oxbow=pass angle=pass refused=pass forced=pass' +
	' gap=' + gap.toFixed(1) + ' width=' + width.toFixed(1) +
	' retired=' + flat.sumRetired.toFixed(1) + ' drift=' + flat.stat.drift.toExponential(1));
