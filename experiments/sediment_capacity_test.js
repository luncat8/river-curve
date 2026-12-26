// owns: central-line saturation balance and bank deposition fixtures
// edit for: neutral sediment concentration, bank weights and straight-reach exchange

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
global.BED = require('../bed.js');
const WATER = require('../water.js');
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;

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
RIVER.SAMPLE_SPACING = 2.5;
RIVER.remesh(uniform);
RIVER.SAMPLE_SPACING = spacing;
CURVE.measureSpacing(uniform);
close(RIVER.massOf(uniform), uniformMass, 'remesh conserves uniform sediment');
for (let i = 0; i < uniform.length; i++) {
	close(LAW.saturation(uniform[i].load, WATER.sectionLength(uniform, i)), 0.5, `uniform concentration after remesh at ${i}`);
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
		nx: 1, ny: 0, wl: 0.1, slope: 0.01, speed: 0, kappa: 0, kappaEff: 0, dnL: 0, dnR: 0,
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
for (let i = 0; i < samples.length; i++) {
	samples[i].load = 0.5 * LAW.capacity(WATER.sectionLength(samples, i), samples[i].q);
}
const neutral = WATER.erodeReach(map, reach, 0.05, 1);
assert.equal(neutral.eroded, 0, 'half-capacity straight water has no net erosion');

for (let i = 0; i < samples.length; i++) {
	const sample = samples[i];
	sample.load = LAW.capacity(WATER.sectionLength(samples, i), sample.q);
	sample.kappa = 0;
	sample.fpInL = makeFootprint(30 + i * map.nx);
	sample.fpInR = makeFootprint(32 + i * map.nx);
	map.heights[sample.fpInL.cells[0]] = 0;
	map.heights[sample.fpInR.cells[0]] = 0;
}
const fillLeft = samples[1].fpInL.cells[0];
const fillRight = samples[1].fpInR.cells[0];
for (let i = 0; i < 3; i++) map.heights[31 + i * map.nx] = 0.2;
const straightLoad = samples.reduce((sum, sample) => sum + sample.load, 0);
const deposited = WATER.depositReach(map, reach, 0.05, 1, 1);
assert.ok(deposited.deposited > 0, 'sediment-rich straight flow deposits');
assert.ok(map.heights[fillLeft] > 0 && map.heights[fillRight] > 0, 'straight flow fills both banks');
close(samples.reduce((sum, sample) => sum + sample.load, 0), straightLoad - deposited.deposited, 'straight fill consumes suspended sediment');
assert.equal(samples[1].dnL, 0, 'straight fill cannot steer the centerline');
assert.equal(samples[1].dnR, 0, 'unequal straight fill cannot steer the centerline');
// a bent section deposits on the deposit strip opposite its eroded outer bank and books that side's edge
const bendMap = MAP.create(0.05);
bendMap.heights[42] = 0.2;
const bent = { x: 20, y: 20, nx: 1, ny: 0, q: 1, w: 4, d: 0.5, ds: 4, load: 1, wl: 0.1, slope: 0.01, speed: 0.1, kappa: 0.02, kappaEff: 0.02, dnL: 0, dnR: 0, dwL: 0, dwR: 0 };
bent.fpOutL = { cells: Int32Array.of(40), cov: Float32Array.of(1), n: 1 };
bent.fpInL = { cells: Int32Array.of(41), cov: Float32Array.of(1), n: 1 };
bent.fpOutR = { cells: Int32Array.of(42), cov: Float32Array.of(1), n: 1 };
bent.fpInR = { cells: Int32Array.of(43), cov: Float32Array.of(1), n: 1 };
const branch = [null, null];
const weights = WATER.branchWeights;
assert.equal(WATER.innerFootprints(bent, branch)[0].cells[0], 41, 'positive bend biases deposition to the +n strip opposite the eroded -n bank');
assert.ok(weights[0] > weights[1] && Math.abs(weights[0] + weights[1] - 1) < 1e-12, 'positive curvature shares a smooth majority with the inner bank');
bent.kappa = -0.02;
bent.kappaEff = -0.02;
WATER.innerFootprints(bent, branch);
assert.ok(weights[1] > weights[0], 'negative curvature reverses the inner-bank bias');
bent.kappa = 0.02;
bent.kappaEff = 0.02;
WATER.depositReach(bendMap, { samples: [bent] }, 0.05, 1, 1);
assert.ok(bent.dnL < bent.dnR, 'inner-bank deposition nudges the centerline away from the bar');
assert.ok(bent.dwL < 0 && bent.dwR < 0, 'both fills book their actual width volumes');

// Discharge-scaled capacity, saturation and matched settling rate (CapQ + DepQ).
{
	const qRef = LAW.REF_DISCHARGE;
	close(LAW.flowScale(undefined), 1, 'omitted discharge defaults to REF_DISCHARGE scale');
	close(LAW.flowScale(qRef), 1, 'reference discharge scales by 1');
	close(LAW.flowScale(qRef * 0.25), 0.25, 'quarter discharge scales by 0.25');
	close(LAW.flowScale(qRef * 4), 4, 'quadruple discharge scales by 4');
	close(LAW.flowScale(0), 0, 'zero discharge scales to 0');
	close(LAW.flowScale(-1), 0, 'negative discharge scales to 0');
	close(LAW.flowScale(NaN), 0, 'NaN discharge scales to 0');
	close(LAW.capacity(2, qRef), LAW.SEDIMENT_CAPACITY * 2, 'capacity at REF_DISCHARGE matches base rate');
	close(LAW.capacity(2, qRef * 0.1), LAW.SEDIMENT_CAPACITY * 0.2, 'capacity scales linearly with discharge');
	close(LAW.capacity(2, 0), 0, 'dry section has zero capacity');
	close(LAW.saturation(0, 2, 0), 0, 'clear dry section reads saturation 0');
	close(LAW.saturation(1e-4, 2, 0), 1, 'loaded zero-capacity section reads full saturation 1');
	// Junction flow split preserves saturation when load splits with q.
	const parentLoad = 0.7 * LAW.capacity(2, qRef);
	const share = 0.05;
	close(LAW.saturation(parentLoad * share, 2, qRef * share), 0.7, 'split branch inherits parent saturation');
	close(LAW.saturation(parentLoad * (1 - share), 2, qRef * (1 - share)), 0.7, 'main stem keeps parent saturation');

	// seedSediment scales initial load by each section's local discharge.
	const sA = RIVER.section(10, 0); sA.q = qRef; sA.ds = 2;
	const sB = RIVER.section(10, 2); sB.q = qRef * 0.2; sB.ds = 2;
	const sC = RIVER.section(10, 4); sC.q = 0; sC.ds = 2;
	WATER.seedSediment({ reaches: [{ samples: [sA, sB, sC] }] }, 0.5);
	close(sA.load, 0.5 * LAW.capacity(1, qRef), 'seeded endpoint scales with qRef');
	close(sB.load, 0.5 * LAW.capacity(2, qRef * 0.2), 'seeded thin interior scales with q');
	close(sC.load, 0, 'seeded dry endpoint holds zero load');

	// Ultra-thin stream saturates quickly, erodes far less than Q_ref, and never collapses w to 0 from settling.
	const BED = require('../bed.js');
	const runCurved = (q, steps) => {
		const m = MAP.create(0.05, 64, 128);
		m.tilt = 0.2;
		MAP.generate(m, 7, 0.1);
		const path = BED.curvePath(m, 8, 60, 0.2);
		BED.dig(m, path, RIVER.BAND);
		const rv = RIVER.create(m, path);
		rv.reaches[0].discharge = q;
		RIVER.seedSections(m, rv.reaches[0]);
		LAW.updateReach(rv.reaches[0]);
		WATER.seedSediment(rv, 0);
		WATER.ledgerStart(m, rv);
		for (let i = 0; i < steps; i++) WATER.stepRiver(m, rv, 0.25, WATER.DN_MAX, { recycle: false });
		const sm = rv.reaches[0].samples;
		const rec = WATER.ledgerReconcile(m, rv);
		const minW = Math.min(...sm.map(s => s.w));
		const maxRatio = q > 0 ? Math.max(...sm.map((s, i) => {
			const c = LAW.capacity(WATER.sectionLength(sm, i), s.q);
			return c > 0 ? s.load / c : 0;
		})) : 0;
		return { rec, minW, maxRatio };
	};
	const tiny = runCurved(1e-6, 400);
	assert.ok(tiny.rec.eroded < 0.005, `ultra-thin stream erosion stays tiny: ${tiny.rec.eroded}`);
	assert.ok(tiny.minW > 0, `matched Q-scaled settling avoids w=0 choke plugs: minW=${tiny.minW}`);
	assert.ok(tiny.maxRatio < 10, `no extreme supersaturated plug pile-up: maxRatio=${tiny.maxRatio}`);
	assert.ok(Math.abs(tiny.rec.drift) < 1e-12, `tiny stream ledger closes: ${tiny.rec.drift}`);

	const weak = runCurved(0.0005, 400);
	const ref = runCurved(0.02, 400);
	assert.ok(weak.rec.eroded < ref.rec.eroded * 0.1, `Q=0.0005 erodes <10% of Q=0.02 (${weak.rec.eroded} vs ${ref.rec.eroded})`);
	assert.ok(Math.abs(weak.rec.drift) < 1e-12 && Math.abs(ref.rec.drift) < 1e-12, 'ledger closes across Q');
}
console.log('sediment_capacity_fixtures=pass');
