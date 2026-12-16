// owns: local adjacent-bank deposition fixtures
// edit for: height-driven fill and sediment accounting
const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const WATER = require('../water.js');

const map = MAP.create(0.05);
map.tilt = 0.2;
const x = 50;
const y = 100;
const cell = x + y * map.nx;
const bank = cell + 3;
const fp = { cells: Int32Array.of(cell), cov: Float32Array.of(1), n: 1 };
const sample = { nx: 1, ny: 0, wl: 1, fpInL: fp };
map.heights[cell] = 0;
map.heights[bank] = 0.02;
const out = { spent: 0, cells: 0 };
let previousRise = Infinity;
for (let step = 0; step < 1000; step++) {
	out.spent = 0;
	out.cells = 0;
	WATER.depositFootprint(map, sample, fp, 1, 0.05, out);
	assert.ok(map.heights[cell] <= map.heights[bank], 'deposit stays below adjacent bank');
	assert.ok(out.spent <= previousRise + 1e-7, 'rise tends to zero with the height difference');
	previousRise = out.spent;
}
assert.ok(map.heights[cell] > 0.019, 'fill approaches the bank');
map.heights[cell] = 0.04;
out.spent = 0;
WATER.depositFootprint(map, sample, fp, 1, 0.05, out);
assert.equal(out.spent, 0, 'no deposition above the bank, even under a high waterline');
map.heights[cell] = 0;
out.spent = 0;
WATER.depositFootprint(map, sample, fp, 0.00001, 0.05, out);
assert.ok(out.spent <= 0.00001, 'fill does not overspend the available sediment');
console.log('bank_deposition_fixtures=pass');
