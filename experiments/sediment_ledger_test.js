// owns: erosion → suspended load → deposition and the closed sediment mass ledger fixtures
// edit for: deposition cap, recycle/pending, closure math, bank footprints

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
global.BED = BED;
const WATER = require('../water.js');

const close = (actual, expected, label, tol = 1e-6) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// deposition helpers: 1/v budget is capped by load and a zero fill cost stops the advance
assert.equal(LAW.fillAdvance(0.1, 1, 0), 0, 'zero fill cost stops deposition');
assert.ok(LAW.fillAdvance(0.1, 1, 0.5) > 0, 'positive cost advances');
assert.ok(LAW.fillAdvance(0.1, 1, 0.5) <= 0.1, 'fill advance bounded by dnMax');
close(LAW.depositionBudget(0, 1, 1, 0.1, 0.05), 0, 'clear water has no deposition budget');
close(LAW.depositionBudget(0.5, 2, 1, 0.1, 0.05), 0.05, '1/v potential at speed 2');
close(LAW.depositionBudget(0.01, 2, 1, 0.1, 0.05), 0.01, 'budget capped by local load');
close(LAW.depositionBudget(5, 0, 1, 0.1, 0.05), 0.1 / 0.05, 'zero speed floored');
close(LAW.depositionBudget(5, NaN, 1, 0.1, 0.05), 0, 'NaN speed keeps zero budget');

// fill helpers: target above stored, never below, next float at full coverage, reserve untouched
const fm = MAP.create(0.05);
fm.heights[0] = 0;
fm.heights[1] = 0.2;
close(MAP.fillCost(fm, 0, 0.05, 1), 0.05, 'fill cost');
close(MAP.fillCost(fm, 1, 0.05, 1), 0, 'cell above target costs nothing');
let r = MAP.fillCapped(fm, 0, 0.05, 1, 1);
assert.ok(fm.heights[0] <= 0.05, 'float rounding never stores above the target');
close(fm.reserve[0], 0.05, 'fill never consumes reserve');
close(r.visible, fm.heights[0], 'fill books the stored delta');
const beforeH = fm.heights[1];
r = MAP.fillCapped(fm, 1, 0.05, 1, 1);
assert.equal(fm.heights[1], beforeH, 'fill cannot lower a cell');
assert.equal(r.visible, 0, 'no fill above target');
const halfRise = MAP.fillCapped(fm, 2, 0.06, 1, 0.5).visible;
assert.ok(halfRise > 0 && fm.heights[2] <= 0.06, 'fractional rise stays below target');
const partialRise = MAP.fillCapped(fm, 3, 0.05, 0.25, 1).visible;
assert.ok(partialRise > 0 && partialRise <= 0.25 * 0.05, 'full partial-strip fill spends only its covered share');
close(MAP.fillCost(fm, 3, 0.05, 0.25), 0.25 * (0.05 - fm.heights[3]), 'partial fill matches covered headroom cost');

// live reach step: closed ledger, erosion feeds load, deposition spends only that load
const map = MAP.create(0.05);
MAP.generate(map, 7, 0.1);
map.tilt = 0.05;
const path = BED.generate(map, map.nx >> 1, 0, RIVER.BAND);
const river = RIVER.create(map, path);
const reach = river.reaches[0];
WATER.ledgerStart(map);
const dt = 4;
let maxDeposit = 0;
let straightChecked = false;
for (let step = 0; step < 30; step++) {
	const loadBefore = reach.samples.reduce((s, a) => s + a.load, 0);
	const res = WATER.stepReach(map, reach, dt, WATER.DN_MAX);
	const loadAfter = reach.samples.reduce((s, a) => s + a.load, 0);
	assert.ok(Number.isFinite(res.eroded) && Number.isFinite(res.deposited), 'step stays finite');
	assert.ok(res.deposited <= loadBefore + res.eroded + 1e-12, 'D never exceeds locally available load');
	if (res.deposited > 0) maxDeposit = Math.max(maxDeposit, res.deposited);
	// any section with load below zero is a ledger break
	for (const a of reach.samples) assert.ok(a.load >= -1e-12, 'section load stays non-negative');
	if (!straightChecked) {
		for (const sample of reach.samples) {
			const bend = Math.abs(sample.kappaEff) * sample.w;
			if (bend >= LAW.BEND_DEPOSITION_SCALE * 0.25 || !sample.fpInL || !sample.fpInR) continue;
			const branches = WATER.innerFootprints(sample, WATER.branch);
			assert.ok(branches[0] && branches[1], 'near-straight sections retain both deposit strips');
			assert.ok(WATER.branchWeights[0] > 0 && WATER.branchWeights[1] > 0, 'near-straight deposition shares smoothly across both banks');
			assert.ok(Math.abs(WATER.branchWeights[0] - 0.5) <= 0.1 + 1e-12, 'near-straight bank weights stay close to equal');
			straightChecked = true;
			break;
		}
	}
	const led = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(led.residual) < 1e-9, `mass closes at step ${step}: residual ${led.residual}`);
	close(led.eroded, WATER.ledger.eroded, 'eroded ledger tracks reach steps');
	close(led.deposited, WATER.ledger.deposited, 'deposited ledger tracks reach steps');
}
assert.ok(maxDeposit > 0, 'suspended sediment deposited somewhere downstream');
assert.ok(straightChecked, 'live reach has near-straight sections that deposit on both banks');

// disjoint bank strips: a section's eroded cells and deposit cells never overlap
{
	const dm = MAP.create(0.05);
	MAP.generate(dm, 7, 0.1);
	dm.tilt = 0.05;
	const dr = RIVER.create(dm, BED.generate(dm, dm.nx >> 1, 0, RIVER.BAND));
	const dsamples = dr.reaches[0].samples;
	for (const s of dsamples) {
		const outer = new Set();
		for (const fp of [s.fpOutL, s.fpOutR]) for (let k = 0; k < fp.n; k++) outer.add(fp.cells[k]);
		for (const fp of [s.fpInL, s.fpInR]) for (let k = 0; k < fp.n; k++) assert.ok(!outer.has(fp.cells[k]), 'deposit strip avoids outer cells');
	}
}

// clearance: no deposition from clear water, and a clear source stays clear
const cm = MAP.create(0.05);
MAP.generate(cm, 7, 0.1);
cm.tilt = 0.05;
const cpath = BED.generate(cm, cm.nx >> 1, 0, RIVER.BAND);
const cr = RIVER.create(cm, cpath);
const creach = cr.reaches[0];
// flatten the far reach's curve so only straight deposition can happen: zero curvature everywhere
const savedKappa = creach.samples.map(s => s.kappa);
const savedLoad = creach.samples.map(s => s.load);
for (const s of creach.samples) {
	s.load = 0;
	s.kappa = 0;
}
const dclear = WATER.depositReach(cm, creach, WATER.DN_MAX, dt, 0);
assert.equal(dclear.deposited, 0, 'sediment-free water cannot deposit');
for (let i = 0; i < creach.samples.length; i++) {
	creach.samples[i].kappa = savedKappa[i];
	creach.samples[i].load = savedLoad[i];
}

// recycle vs clear: exported mass returns to the source and closure still holds
const rm = MAP.create(0.05);
MAP.generate(rm, 7, 0.1);
rm.tilt = 0.05;
const rpath = BED.generate(rm, rm.nx >> 1, 0, RIVER.BAND);
const rr = RIVER.create(rm, rpath);
const rreach = rr.reaches[0];
rreach.samples[rreach.samples.length - 1].load = 1;
WATER.ledgerStart(rm);
WATER.ledger.load0 = 1;
let recycled = 0;
for (let step = 0; step < 60; step++) {
	const res = WATER.stepReach(rm, rreach, dt, WATER.DN_MAX, { recycle: true });
	recycled += res.recycled;
	const led = WATER.ledgerReconcile(rm, rr);
	assert.ok(Math.abs(led.residual) < 1e-9, `recycle mass closes at step ${step}: ${led.residual}`);
}
assert.ok(recycled > 0, 'recycle returned sink export to the active source');
{
	// recycle is a closed basin: the source gets no fresh sediment, only the sink export back
	const frozen = LAW.SOURCE_SEDIMENT;
	LAW.SOURCE_SEDIMENT = 0.5;
	const lm = MAP.create(0.05);
	MAP.generate(lm, 7, 0.1);
	lm.tilt = 0.05;
	const lr = RIVER.create(lm, BED.generate(lm, lm.nx >> 1, 0, RIVER.BAND));
	const lreach = lr.reaches[0];
	WATER.seedSediment(lr, 0);
	WATER.ledgerStart(lm, lr);
	const res = WATER.stepRiver(lm, lr, dt, WATER.DN_MAX, { recycle: true });
	close(WATER.ledger.input, 0, 'loop mode adds no external source input');
	close(res.recycled, res.exported, 'loop returns only this step sink export');
	LAW.SOURCE_SEDIMENT = frozen;
}
assert.ok(rreach.samples[0].load > 0, 'source picked up the recycled export');
assert.equal(WATER.ledger.pending, 0, 'active source leaves nothing pending');

// pending: with no active source (Q=0) recycle parks export until the source returns
const pm = MAP.create(0.05);
MAP.generate(pm, 7, 0.1);
pm.tilt = 0.05;
const ppath = BED.generate(pm, pm.nx >> 1, 0, RIVER.BAND);
const pr = RIVER.create(pm, ppath);
const preach = pr.reaches[0];
preach.samples[0].load = 1;
preach.samples[0].q = 0;
for (const s of preach.samples) s.q = 0;
WATER.ledgerStart(pm);
// give the last sample some load to export even at Q=0? clearing q zeroes speed, so seed a dry export directly
WATER.ledger.load0 = 0;
const dryOut = WATER.feedSources(preach, 0.25, WATER.stepResult);
assert.equal(preach.samples[0].load, 1, 'no feed while source is dry');
close(WATER.ledger.pending, 0.25, 'export parks in pending while dry');
WATER.stepResult.recycled = 0;
preach.samples[0].q = 0.02;
for (const s of preach.samples) s.q = 0.02;
WATER.feedSources(preach, 0.1, WATER.stepResult);
close(preach.samples[0].load, 1.35, 'source receives pending plus this export');
close(WATER.ledger.pending, 0, 'pending cleared once delivered');
close(WATER.stepResult.recycled, 0.1, 'only this export is counted as recycled');

console.log('sediment_ledger_fixtures=pass');
