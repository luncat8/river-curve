// owns: bank-full deposition fixtures
// edit for: local reference height, asymptotic fill and sediment accounting
const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');

const map = MAP.create(0.05);
map.tilt = 0.2;
const x = 50;
const y = 100;
const cell = x + y * map.nx;
const plain = h => {
	for (let v = -1; v <= 1; v++) for (let u = -1; u <= 2; u++) if (u || v) map.heights[cell + u + v * map.nx] = h;
};
plain(0.02);
const fp = { cells: Int32Array.of(cell), cov: Float32Array.of(1), n: 1 };
const sample = { nx: 1, ny: 0, wl: 1, fpInL: fp };
const bankGround = MAP.ground(map, cell + 1);
const target = bankGround - MAP.tiltAt(map, cell);
const out = { spent: 0, cells: 0 };
let previousRise = Infinity;
for (let step = 0; step < 1000; step++) {
	out.spent = 0;
	out.cells = 0;
	WATER.depositFootprint(map, sample, fp, 1, 0.05, out);
	assert.ok(MAP.ground(map, cell) <= bankGround + 1e-8, 'bar approaches but never exceeds the adjacent bank');
	assert.ok(out.spent <= previousRise + 1e-7, 'fill rate falls with the remaining height difference');
	previousRise = out.spent;
}
assert.ok(map.heights[cell] > target - 1e-4, 'fill asymptotically approaches its local bank target');

// Live adjacent terrain, not its historical height or a more distant high cell, is the target.
map.heights[cell + 1] = 0.01;
map.heights[cell + 2] = 0.8;
map.heights[cell] = 0.04;
out.spent = 0;
WATER.depositFootprint(map, sample, fp, 1, 0.05, out);
assert.equal(out.spent, 0, 'no deposition above the immediate live neighbor');
map.heights[cell] = 0;
out.spent = 0;
// One high neighbour on a low plain is not a bank to fill up to: new land levels off with the plain.
plain(0);
map.heights[cell + 1] = 0.8;
for (let step = 0; step < 1000; step++) WATER.depositFootprint(map, sample, fp, 1, 0.05, out);
assert.ok(map.heights[cell] <= 0.8 / 8 + WATER.LIP * map.depth + 1e-8, 'new land stays with the land around it');
plain(0.02);
map.heights[cell] = 0;
out.spent = 0;
WATER.depositFootprint(map, sample, fp, 0.00001, 0.05, out);
assert.ok(out.spent <= 0.00001, 'fill does not overspend available sediment');

// Unequal bank heights remain local and include live tilt in ground coordinates.
const uneven = MAP.create(0.05);
uneven.tilt = -0.12;
const low = 20 + 90 * uneven.nx;
const high = 30 + 90 * uneven.nx;
uneven.heights[low] = 0;
uneven.heights[high] = 0;
for (let v = -1; v <= 1; v++) {
	uneven.heights[low + 1 + v * uneven.nx] = uneven.heights[low + 2 + v * uneven.nx] = 0.01;
	uneven.heights[high + 1 + v * uneven.nx] = uneven.heights[high + 2 + v * uneven.nx] = 0.04;
}
const two = { cells: Int32Array.of(low, high), cov: Float32Array.of(1, 1), n: 2 };
const twoSample = { nx: 1, ny: 0, wl: 0, fpInL: two };
let prior = Infinity;
for (let step = 0; step < 1000; step++) {
	out.spent = 0;
	out.cells = 0;
	WATER.depositFootprint(uneven, twoSample, two, 1, 0.05, out);
	assert.ok(MAP.ground(uneven, low) <= MAP.ground(uneven, low + 1) + 1e-8, 'low bar stays below its local tilted bank');
	assert.ok(MAP.ground(uneven, high) <= MAP.ground(uneven, high + 1) + 1e-8, 'high bar stays below its local tilted bank');
	assert.ok(out.spent <= prior + 1e-7, 'unequal targets still approach asymptotically');
	prior = out.spent;
}
assert.ok(uneven.heights[high] > uneven.heights[low], 'different bank elevations produce different bar targets');
// Opposite normals and a live tilt select the adjacent cell on the correct side in ground coordinates.
const tilted = MAP.create(0.05);
tilted.tilt = 0.2;
const center = 40 + 100 * tilted.nx;
tilted.heights[center] = 0;
for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) if (u || v) tilted.heights[center + u + v * tilted.nx] = 0.03;
tilted.heights[center + tilted.nx] = 0.01;
const left = { cells: Int32Array.of(center), cov: Float32Array.of(1), n: 1 };
const right = { cells: Int32Array.of(center), cov: Float32Array.of(1), n: 1 };
const vertical = { nx: 0, ny: 1, fpInL: left, fpInR: right };
const byNeighbor = cell => Math.min(MAP.landAround(tilted, center) + WATER.LIP * tilted.depth, MAP.ground(tilted, cell) - MAP.tiltAt(tilted, center));
assert.equal(WATER.depositTarget(tilted, vertical, left, center), byNeighbor(center + tilted.nx));
assert.equal(WATER.depositTarget(tilted, vertical, right, center), byNeighbor(center - tilted.nx));
// An old bed beside the cell holds no material, so it does not pull the target down.
tilted.heights[center + 1] = -0.5;
tilted.reserve[center + 1] = 0;
assert.ok(Math.abs(MAP.landAround(tilted, center) - (6 * 0.03 + 0.01) / 7) < 1e-8, 'an old bed is not land');
tilted.heights[center + 1] = 0.03;
tilted.reserve[center + 1] = tilted.depth;
const oldTarget = WATER.depositTarget(tilted, vertical, left, center);
tilted.tilt = -0.2;
assert.notEqual(WATER.depositTarget(tilted, vertical, left, center), oldTarget, 'tilt updates the live target');
console.log('bank_deposition_fixtures=pass');
