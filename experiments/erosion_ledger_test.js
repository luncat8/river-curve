// owns: displacement-solver and virtual-reserve ledger fixtures
// edit for: carve/fill/cost cases, solver edges, index.html script order

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const law = require('../law.js');
const MAP = require('../map.js');

const close = (actual, expected, label) =>
	assert.ok(Math.abs(actual - expected) < 1e-6, `${label || ''}: ${actual} != ${expected}`);

// index.html defines the classic-script load order; run it exactly as the browser would
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.ok(sources.includes('map.js') && sources.includes('law.js'), 'index.html must load map.js and law.js');
const scope = vm.createContext({});
for (const src of sources) {
	vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), scope, { filename: src });
}
assert.equal(vm.runInContext('typeof MAP', scope), 'object');
assert.equal(vm.runInContext('typeof LAW', scope), 'object');
close(vm.runInContext('MAP.create(0.05).reserve[0]', scope), 0.05, 'vm reserve seed');
close(vm.runInContext('LAW.displacement(0.1, 1, 0)', scope), 0.1, 'vm solver');

const d = 0.05;
const map = MAP.create(d);
close(MAP.total(map), map.nx * map.ny * Math.fround(d), 'initial total');
let expect = MAP.total(map);
// fixtures seed cells directly; the ledger must see that mass too
const seed = (i, h) => {
	expect += h - map.heights[i];
	map.heights[i] = h;
};

// flat untouched terrain: virtual-only cut, visible heightmap unchanged
seed(0, 0);
let r = MAP.carve(map, 0, 0, 1, 1);
close(r.visible, 0, 'flat visible');
close(r.virtual, d, 'flat virtual');
close(map.heights[0], 0, 'flat height kept');
close(map.reserve[0], 0, 'flat reserve spent');
expect -= r.visible + r.virtual;
close(MAP.total(map), expect, 'flat invariant');

// raised bank: visible headroom first, then the full virtual depth
seed(1, 0.3);
r = MAP.carve(map, 1, 0.1, 1, 1);
close(r.visible, 0.2, 'bank visible');
close(r.virtual, d, 'bank virtual');
close(map.heights[1], 0.1, 'bank cut to waterline');
close(map.reserve[1], 0, 'bank reserve spent');
expect -= r.visible + r.virtual;
close(MAP.total(map), expect, 'bank invariant');

// demand-limited carve is top-down: visible part before reserve
seed(2, 0.3);
r = MAP.carve(map, 2, 0.1, 0.05, 1);
close(r.visible, 0.05, 'top-down visible');
close(r.virtual, 0, 'top-down no virtual yet');
expect -= r.visible + r.virtual;
close(MAP.total(map), expect, 'top-down invariant');

// revisiting carved terrain yields nothing a second time
r = MAP.carve(map, 0, 0, 1, 1);
close(r.visible + r.virtual, 0, 'revisit yields nothing');
close(MAP.total(map), expect, 'revisit invariant');

// partial coverage: cost and carve both scale by coverage, in stored units
seed(3, 0.3);
close(MAP.advanceCost(map, 3, 0.1, 0.5), 0.125, 'coverage cost');
r = MAP.carve(map, 3, 0.1, 1, 0.5);
close(r.visible, 0.1, 'coverage visible');
close(r.virtual, 0.025, 'coverage virtual');
close(map.reserve[3], 0.025, 'coverage reserve left');
expect -= r.visible + r.virtual;
close(MAP.total(map), expect, 'coverage invariant');
close(MAP.advanceCost(map, 3, 0.1, 0.5), 0.5 * (0.1 + 0.025), 'cost after carve');

// invalid demand or coverage commits nothing
for (const [demand, coverage] of [[NaN, 1], [-1, 1], [0, 1], [1, 0], [1, 1.5]]) {
	r = MAP.carve(map, 5, 0, demand, coverage);
	close(r.visible + r.virtual, 0, `refused ${demand}/${coverage}`);
}
close(MAP.total(map), expect, 'refusal invariant');

// fill raises visible height only and never touches the reserve
seed(4, 0);
r = MAP.fill(map, 4, 0.02);
close(r.visible, 0.02, 'fill measured');
close(r.virtual, 0, 'fill no virtual');
close(map.reserve[4], d, 'fill keeps reserve');
expect += r.visible;
close(MAP.total(map), expect, 'fill invariant');
close(MAP.fill(map, 4, -1).visible, 0, 'fill refusal');

// solver edges: zero drive, zero cost, invalid inputs, budget regime
const dnMax = 0.1;
close(law.displacement(dnMax, 0, 5), 0, 'M=0');
close(law.displacement(dnMax, 0, 0), 0, 'M=0 c=0');
close(law.displacement(dnMax, 1, 0), dnMax, 'exhausted gives cap');
close(law.displacement(dnMax, NaN, 1), 0, 'NaN material');
close(law.displacement(dnMax, 1, NaN), 0, 'NaN cost');
close(law.displacement(dnMax, 1, -1), 0, 'negative cost');
close(law.displacement(0, 1, 1), 0, 'nonpositive cap');
close(law.displacement(dnMax, 1e-6, 100), 1e-6 / 100, 'budget regime M/c');

// monotone in the drive, within the cap, never over-spends the budget
let prev = 0;
for (const material of [1e-4, 1e-2, 1, 100]) {
	const dn = law.displacement(dnMax, material, 0.25);
	assert.ok(dn >= prev, 'monotone in material');
	assert.ok(dn <= dnMax, 'within cap');
	assert.ok(0.25 * dn <= material + 1e-12, 'never over-spends');
	prev = dn;
}

// full chain: ledger cost feeds the solver, the carved amount stays within the drive budget
seed(6, 0.3);
const cost = MAP.advanceCost(map, 6, 0.1, 1);
close(cost, 0.25, 'chain cost');
const material = 0.01;
const dn = law.displacement(dnMax, material, cost);
assert.ok(dn > 0 && dn <= dnMax, 'chain dn in range');
r = MAP.carve(map, 6, 0.1, dn * cost, 1);
close(r.visible + r.virtual, dn * cost, 'chain carve matches dn*cost');
assert.ok(r.visible + r.virtual <= material + 1e-12, 'chain within budget');
expect -= r.visible + r.virtual;
close(MAP.total(map), expect, 'chain invariant');

console.log('erosion_ledger_fixtures=pass');
