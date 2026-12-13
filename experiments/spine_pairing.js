// owns: regression checks for two-shore correspondence and spine sampling
// edit for: projection, endpoint, crossing, and resampling scenarios

const assert = require('node:assert/strict');
const SPINE = require('../prototypes/spine.js');

function line(n, x0, x1, y) {
	const x = new Float64Array(n), yy = new Float64Array(n);
	for (let i = 0; i < n; i++) { x[i] = x0 + (x1 - x0) * i / (n - 1); yy[i] = y; }
	return [x, yy];
}

function near(a, b, eps = 1e-10) { assert.ok(Math.abs(a - b) < eps, a + ' != ' + b); }

function straight(spine, n) {
	for (let i = 0; i < n; i++) {
		near(spine.x[i], i * 20 / (n - 1));
		near(spine.y[i], 0);
		near(spine.w[i], 4);
	}
	near(spine.L, 20);
	assert.equal(spine.unmatched, 0);
	assert.equal(spine.intersections, 0);
assert.ok(spine.maxGap <= 1);
}

const n = 41;
const [lx, ly] = line(n, 0, 20, 2), [rx, ry] = line(n, 0, 20, -2);
const spine = SPINE.create(n);
assert.equal(SPINE.pair(lx, ly, n, rx, ry, n, spine, 3), n);
straight(spine, n);
near(spine.minSeparation, 4);

const [denseX, denseY] = line(81, 0, 20, -2);
assert.equal(SPINE.pair(lx, ly, n, denseX, denseY, 81, spine, 4), n);
straight(spine, n);
assert.equal(spine.rawN, 81);
const [denseLeftX, denseLeftY] = line(81, 0, 20, 2);
assert.equal(SPINE.pair(denseLeftX, denseLeftY, 81, rx, ry, n, spine, 4), n);
straight(spine, n);
assert.equal(spine.rawN, 81);

assert.equal(SPINE.resample(spine, 1), 21);
straight(spine, 21);
assert.equal(SPINE.pair(lx, ly, n, rx, ry, n, spine, 3, 1), 21);
straight(spine, 21);
const fine = SPINE.create(81);
assert.equal(SPINE.pair(lx, ly, n, rx, ry, n, fine, 3, 0.25), 81);
straight(fine, 81);

const [shiftX, shiftY] = line(n, 1, 21, -2);
const shifted = SPINE.create(n);
// A shifted outlet shortens the merged pairs, but the grid keeps its arc resolution:
// sampling at the merged length is what stops ds from creeping on every long run.
const shiftedN = SPINE.pair(lx, ly, n, shiftX, shiftY, n, shifted, 3);
assert.equal(shiftedN, n);
assert.ok(shifted.unmatched > 0);
assert.ok(shifted.ds > 0.45 && shifted.ds < 0.49, 'ds=' + shifted.ds);
for (let i = 0; i < shifted.n; i++) { near(shifted.x[i], 1 + i * shifted.L / (shifted.n - 1)); near(shifted.w[i], 4); }

const arcN = 81, arcLeftX = new Float64Array(arcN), arcLeftY = new Float64Array(arcN);
const arcRightX = new Float64Array(arcN), arcRightY = new Float64Array(arcN);
for (let i = 0; i < arcN; i++) {
	const a = i / (arcN - 1) * Math.PI * 0.5;
	arcLeftX[i] = 18 * Math.cos(a); arcLeftY[i] = 18 * Math.sin(a);
	arcRightX[i] = 22 * Math.cos(a); arcRightY[i] = 22 * Math.sin(a);
}
const arc = SPINE.create(arcN);
assert.ok(SPINE.pair(arcLeftX, arcLeftY, arcN, arcRightX, arcRightY, arcN, arc, 3) >= arcN - 2);
for (let i = 1; i < arc.n - 1; i++) {
	near(Math.hypot(arc.x[i], arc.y[i]), 20, 0.001);
	near(arc.w[i], 4, 0.001);
}

const [crossX, crossY] = line(5, 0, 20, -2);
crossY[2] = 3;
const [crossLeftX, crossLeftY] = line(5, 0, 20, 2);
const priorN = spine.n, priorX = spine.x[0], priorW = spine.w[0];
assert.equal(SPINE.pair(crossLeftX, crossLeftY, 5, crossX, crossY, 5, spine, 3), 0);
assert.equal(spine.valid, false);
assert.equal(spine.intersections, 1);
assert.equal(spine.n, priorN);
near(spine.x[0], priorX);
near(spine.w[0], priorW);

const contact = SPINE.create(n);
assert.equal(SPINE.pair(lx, ly, n, lx, ly, n, contact, 3), 0);
assert.equal(contact.minSeparation, 0);
assert.equal(contact.intersections, 1);
const inverted = SPINE.create(n);
assert.equal(SPINE.pair(rx, ry, n, lx, ly, n, inverted, 3), 0);
assert.equal(inverted.intersections, 0);
assert.ok(inverted.inverted > 0);

const invalid = SPINE.create(n);
assert.equal(SPINE.pair(lx, ly, 1, rx, ry, n, invalid, 3), 0);
assert.equal(invalid.invalid, 1);
console.log('scenario=spine straight=pass unequal_sampling=pass shifted=pass arc=pass crossing=pass contact=pass inversion=pass resample=pass');
