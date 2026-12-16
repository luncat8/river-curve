// owns: central-line saturation balance and local terrain-footprint fixtures
// edit for: neutral sediment concentration and symmetric bank exchange

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const WATER = require('../water.js');
const RIVER = require('../river.js');

const close = (actual, expected, label) =>
	assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

close(LAW.saturation(0, 1), 0, 'clear water saturation');
close(LAW.saturation(0.05, 1), 0.5, 'half-capacity saturation');
close(LAW.saturation(0.1, 1), 1, 'full-capacity saturation');
close(LAW.balanceFactor(0), 1, 'clear water erodes at full balance rate');
close(LAW.balanceFactor(0.5), 0, 'neutral water has no straight-flow erosion');
close(LAW.depositionFactor(0.5), 0, 'neutral water has no straight-flow deposition');
close(LAW.depositionFactor(1), 1, 'full water capacity deposits at full balance rate');
assert.equal(RIVER.STRIP_DEPTH * 2, 1, 'two half-cell terrain strips form a one-cell centerline band');
{
	const s0 = RIVER.section(20, 20);
	assert.notEqual(s0.fpInL, s0.fpOutL, 'inner and outer strips are separate footprints per side');
	assert.notEqual(s0.fpInR, s0.fpOutR, 'inner and outer strips are separate on both banks');
}
const uniform = [];
for (let i = 0; i < 6; i++) {
	const sample = RIVER.section(20, i * 4);
	sample.ds = 4;
	uniform.push(sample);
}
for (let i = 0; i < uniform.length; i++) uniform[i].load = 0.5 * LAW.SEDIMENT_CAPACITY * WATER.sectionLength(uniform, i);
const uniformMass = RIVER.massOf(uniform);
const spacing = RIVER.SAMPLE_SPACING;
RIVER.SAMPLE_SPACING = 5.2;
RIVER.remap(uniform);
RIVER.SAMPLE_SPACING = spacing;
CURVE.measureSpacing(uniform);
close(RIVER.massOf(uniform), uniformMass, 'arc remap conserves uniform sediment');
for (let i = 0; i < uniform.length; i++) {
	close(LAW.saturation(uniform[i].load, WATER.sectionLength(uniform, i)), 0.5, `uniform concentration after remap at ${i}`);
}

const map = MAP.create(0.05);
const makeFootprint = cell => ({ cells: Int32Array.of(cell), cov: Float32Array.of(1), n: 1 });
const samples = [];
for (let i = 0; i < 3; i++) {
	const left = 10 + i * map.nx;
	const right = left + 2;
	map.heights[left] = 0.3;
	map.heights[right] = 0.3;
	samples.push({
		x: 20, y: 10 + i, q: 1, w: 2, d: 0.5, ds: 1, load: 0,
		wl: 0.1, slope: 0.01, speed: 0, kappa: 0,
		fpOutL: makeFootprint(left), fpOutR: makeFootprint(right),
	});
}
const reach = { samples };
const beforeLeft = map.heights[10 + map.nx];
const beforeRight = map.heights[12 + map.nx];
const erosion = WATER.erodeReach(map, reach, 0.05, 1);
assert.ok(erosion.eroded > 0, 'clear, straight water erodes terrain');
assert.ok(map.heights[10 + map.nx] < beforeLeft, 'clear water erodes left bank');
assert.ok(map.heights[12 + map.nx] < beforeRight, 'clear water erodes right bank');
for (const sample of samples) sample.load = 0.5 * LAW.SEDIMENT_CAPACITY * sample.ds;
const neutral = WATER.erodeReach(map, reach, 0.05, 1);
assert.equal(neutral.eroded, 0, 'half-capacity straight water has no net erosion');

for (const sample of samples) {
	sample.load = 0.1;
	sample.kappa = 0;
	sample.fpInL = makeFootprint(30 + samples.indexOf(sample) * map.nx);
	sample.fpInR = makeFootprint(32 + samples.indexOf(sample) * map.nx);
	map.heights[sample.fpInL.cells[0]] = 0;
	map.heights[sample.fpInR.cells[0]] = 0;
}
const fillLeft = samples[1].fpInL.cells[0];
const fillRight = samples[1].fpInR.cells[0];
const deposited = WATER.depositReach(map, reach, 0.05, 1, 1);
assert.ok(deposited.deposited > 0, 'full-capacity water deposits material');
assert.ok(map.heights[fillLeft] > 0, 'saturated straight water deposits on left bank');
assert.ok(map.heights[fillRight] > 0, 'saturated straight water deposits on right bank');
// a bent section deposits on the deposit strip opposite its eroded outer bank and books that side's edge
const bendMap = MAP.create(0.05);
const bent = { x: 20, y: 20, q: 1, w: 4, d: 0.5, ds: 4, load: 1, wl: 0.1, slope: 0.01, speed: 0.1, kappa: 0.02, dnL: 0, dnR: 0, dwL: 0, dwR: 0 };
bent.fpOutL = { cells: Int32Array.of(40), cov: Float32Array.of(1), n: 1 };
bent.fpInL = { cells: Int32Array.of(41), cov: Float32Array.of(1), n: 1 };
bent.fpOutR = { cells: Int32Array.of(42), cov: Float32Array.of(1), n: 1 };
bent.fpInR = { cells: Int32Array.of(43), cov: Float32Array.of(1), n: 1 };
const branch = [null, null];
assert.equal(WATER.innerFootprints(bent, branch)[0].cells[0], 41, 'positive bend deposits on the +n deposit strip opposite the eroded -n strip');
assert.equal(branch[1], null, 'bent section deposits on one side');
bent.kappa = -0.02;
assert.equal(WATER.innerFootprints(bent, branch)[0].cells[0], 43, 'negative bend deposits on the -n deposit strip');
bent.kappa = 0.02;
WATER.depositReach(bendMap, { samples: [bent] }, 0.05, 1, 1);
assert.ok(bent.dnL < 0, 'deposit on the +n side narrows the left edge');
assert.equal(bent.dnR, 0, 'opposite edge is untouched');
assert.ok(bent.dwL < 0, 'deposit also books the width volume on the left edge');
assert.equal(bent.dwR, 0, 'opposite width edge is untouched');
console.log('sediment_capacity_fixtures=pass');
