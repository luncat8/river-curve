// owns: regression checks for shore geometry, hydraulic scaling, and centerline conversion
// edit for: straight, seeded, Q, retry, and conversion scenarios

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
const SHORE = require('../prototypes/shore.js');

function near(a, b, eps = 1e-10) { assert.ok(Math.abs(a - b) < eps, a + ' != ' + b); }

LAW.p.supply = 0;
const straight = SHORE.create(400, 20);
assert.equal(SHORE.initLine(straight, 0, 0, 100, 0, 0), 0);
assert.ok(SHORE.initLine(straight, 0, 0, 100, 0, 10));
assert.equal(straight.ln, 201);
assert.equal(straight.rn, 201);
near(straight.stat.wMean, 10);
near(straight.stat.wStd, 0);
assert.equal(SHORE.neckScan(straight), false);
for (let i = 0; i < 100; i++) assert.equal(SHORE.step(straight), true);
assert.equal(straight.steps, 100);
assert.equal(straight.rejected, 0);
near(straight.stat.wMean, 10);
near(straight.stat.wStd, 0);
near(straight.sumEro, 0);

const width = straight.stat.wMean, centerX = straight.spine.x[100], centerY = straight.spine.y[100];
const ratio = LAW.wEq(4, LAW.p.slope) / LAW.wEq(20, LAW.p.slope);
assert.equal(SHORE.setQ(straight, 4), true);
near(straight.stat.wMean / width, ratio);
near(straight.spine.x[100], centerX);
near(straight.spine.y[100], centerY);
assert.equal(SHORE.setQ(straight, 20), true);
near(straight.stat.wMean, width);
assert.equal(SHORE.setQ(straight, 0), false);
assert.equal(straight.q, 20);
assert.equal(straight.rejectedQ, 1);
assert.equal(SHORE.setQ(straight, 0.2), true);
assert.ok(straight.stat.wMean > 0 && straight.stat.wMean < 2);
assert.equal(SHORE.setQ(straight, 20), true);

const n = 41, x = new Float64Array(n), y = new Float64Array(n), w = new Float64Array(n);
for (let i = 0; i < n; i++) { x[i] = i * 0.5; y[i] = 0; w[i] = 4; }
const lx = new Float64Array(n), ly = new Float64Array(n), rx = new Float64Array(n), ry = new Float64Array(n);
assert.equal(SPINE.fromCenterline(x, y, w, n, lx, ly, rx, ry, n), n);
const converted = SPINE.create(n);
assert.equal(SPINE.toCenterline(lx, ly, n, rx, ry, n, converted, 3, 0.5), n);
for (let i = 0; i < n; i++) { near(converted.x[i], x[i]); near(converted.y[i], y[i]); near(converted.w[i], w[i]); }
const invalidW = new Float64Array(n); invalidW[0] = 4; invalidW[1] = 0;
const before = lx[0];
assert.equal(SPINE.fromCenterline(x, y, invalidW, n, lx, ly, rx, ry, n), 0);
near(lx[0], before);

const seeded = SHORE.create(1000, 20);
assert.ok(SHORE.initLine(seeded, 64, 8, 64, 248, 10, 1.5, 2));
const widths = [seeded.stat.wMean];
for (let i = 1; i <= 500; i++) {
	assert.equal(SHORE.step(seeded), true);
	if (i % 100 === 0) widths.push(seeded.stat.wMean);
}
for (let i = 1; i < widths.length; i++) assert.ok(widths[i] > widths[i - 1]);
assert.ok(seeded.sumEro > 0);
assert.equal(seeded.rejected, 0);
assert.equal(seeded.spine.intersections, 0);
const seededWidth = seeded.stat.wMean;
assert.equal(SHORE.setQ(seeded, 4), true);
near(seeded.stat.wMean / seededWidth, ratio, 0.0001);
assert.equal(SHORE.setQ(seeded, 20), true);
near(seeded.stat.wMean, seededWidth, 0.001);

const retry = SHORE.create(100, 20);
assert.ok(SHORE.initLine(retry, 0, 0, 20, 0, 4));
const validate = SHORE.validate;
let calls = 0;
SHORE.validate = function(sh, ln, rn) { calls++; return calls === 1 ? 0 : validate(sh, ln, rn); };
assert.equal(SHORE.step(retry), true);
SHORE.validate = validate;
assert.equal(calls, 2);
assert.equal(retry.retries, 1);
assert.equal(retry.rejected, 0);

const rejected = SHORE.create(100, 20);
assert.ok(SHORE.initLine(rejected, 0, 0, 20, 0, 4));
const oldX = rejected.lx[10], oldY = rejected.ly[10], oldN = rejected.n;
SHORE.validate = function() { return 0; };
assert.equal(SHORE.step(rejected), false);
SHORE.validate = validate;
assert.equal(rejected.rejected, 1);
assert.equal(rejected.steps, 0);
assert.equal(rejected.n, oldN);
near(rejected.lx[10], oldX);
near(rejected.ly[10], oldY);

const neck = SHORE.create(100, 20);
neck.spine.n = 60; neck.spine.ds = 0.5; neck.spine.valid = true;
for (let i = 0; i < 60; i++) { neck.spine.x[i] = i < 30 ? i : 60 - i; neck.spine.y[i] = i < 30 ? 0 : 1; neck.spine.w[i] = 2; }
assert.equal(SHORE.neckScan(neck), true);
assert.ok(neck.neck.j - neck.neck.i >= 16);
assert.ok(neck.neck.gap < 2.2);

console.log('scenario=shore straight=pass q_ratio=' + ratio.toFixed(6) + ' conversion=pass clear_growth=' + (widths[widths.length - 1] - widths[0]).toFixed(3) + ' retry=pass rejected=pass neck=pass');
