// owns: regression checks for shore-reach sediment feed, advection, ledger, and retirement
// edit for: straight-pipe, curved graded, retry, rejection, and retire scenarios
//
// run with: node experiments/river_ledger.js

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
global.RIVER = require('../prototypes/river.js');
const LAW = global.LAW, SHORE = global.SHORE, RIVER = global.RIVER;

// straight pipe: a blob accounted as already-fed load must exit whole, with no erosion
LAW.p.supply = 0;
const straight = RIVER.create(2000, 20);
assert.ok(RIVER.initLine(straight, 0, 0, 240, 0, 10));
let blob = 0;
for (let i = 100; i < 160; i++) { straight.m[i] = 2; blob += 2; }
straight.sumIn = blob;
RIVER.measure(straight);
assert.equal(straight.stat.suspended, blob);
for (let s = 1; s <= 800; s++) assert.equal(RIVER.step(straight), true);
assert.equal(straight.shore.rejected, 0);
assert.equal(straight.shore.sumEro, 0);
assert.equal(straight.shore.sumDep, 0);
assert.ok(Math.abs(straight.sumOut - blob) < 1e-6, 'blob out=' + straight.sumOut);
assert.ok(straight.stat.suspended < 1e-6, 'blob suspended=' + straight.stat.suspended);
assert.ok(straight.stat.drift < 1e-9);
assert.ok(Math.abs(straight.shore.stat.wMean - 10) < 1e-9);
assert.ok(straight.shore.stat.wStd < 1e-10);
console.log('scenario=river_straight steps=800 blob=' + blob.toFixed(3) +
	' out=' + straight.sumOut.toFixed(6) + ' suspended=' + straight.stat.suspended.toExponential(1) +
	' drift=' + straight.stat.drift.toExponential(1));

// curved graded reach: feed, deposition, erosion, and outflow all active, ledger closed
LAW.p.supply = 1;
const curved = RIVER.create(12000, 20);
assert.ok(RIVER.initLine(curved, 64, 8, 64, 248, undefined, 1.5, 2));
const width0 = curved.shore.stat.wMean;
for (let s = 1; s <= 2000; s++) assert.equal(RIVER.step(curved), true);
assert.equal(curved.shore.steps, 2000);
assert.equal(curved.shore.rejected, 0);
assert.ok(curved.shore.sumEro > 0 && curved.shore.sumDep > 0);
assert.ok(curved.sumIn > 0 && curved.sumOut > 0);
assert.ok(curved.shore.stat.wMean > 0 && Number.isFinite(curved.shore.stat.wMean));
assert.ok(curved.stat.drift < 1e-9, 'drift=' + curved.stat.drift);
console.log('scenario=river_curved steps=2000 width0=' + width0.toFixed(3) +
	' width=' + curved.shore.stat.wMean.toFixed(3) + ' ero=' + curved.shore.sumEro.toFixed(2) +
	' dep=' + curved.shore.sumDep.toFixed(2) + ' in=' + curved.sumIn.toFixed(2) +
	' out=' + curved.sumOut.toFixed(2) + ' suspended=' + curved.stat.suspended.toFixed(2) +
	' residual=' + curved.stat.residual.toExponential(1) + ' drift=' + curved.stat.drift.toExponential(1));

// a retry halves the committed amounts, ledger totals and per-section amounts together
const validate = SHORE.validate;
let calls = 0;
SHORE.validate = function(sh, ln, rn) { calls++; return calls === 1 ? 0 : validate(sh, ln, rn); };
const eroBefore = curved.shore.sumEro, depBefore = curved.shore.sumDep, nBefore = curved.shore.spine.n;
assert.equal(RIVER.step(curved), true);
SHORE.validate = validate;
assert.equal(calls, 2);
assert.equal(curved.shore.retries, 1);
let amtE = 0, amtD = 0;
for (let i = 0; i < nBefore; i++) { amtE += curved.shore.eroAmt[i]; amtD += curved.shore.depAmt[i]; }
assert.ok(Math.abs(amtE - (curved.shore.sumEro - eroBefore)) < 1e-9);
assert.ok(Math.abs(amtD - (curved.shore.sumDep - depBefore)) < 1e-9);
assert.ok(curved.stat.drift < 1e-9);

// a rejected step leaves sediment, ledger, and step count untouched
SHORE.validate = function() { return 0; };
const mBefore = Float64Array.from(curved.m);
const sumsBefore = [curved.shore.sumEro, curved.shore.sumDep, curved.sumIn, curved.sumOut, curved.sumRetired, curved.shore.steps, curved.shore.spine.n];
assert.equal(RIVER.step(curved), false);
SHORE.validate = validate;
assert.equal(curved.shore.rejected, 1);
assert.equal(curved.shore.sumEro, sumsBefore[0]);
assert.equal(curved.shore.sumDep, sumsBefore[1]);
assert.equal(curved.sumIn, sumsBefore[2]);
assert.equal(curved.sumOut, sumsBefore[3]);
assert.equal(curved.sumRetired, sumsBefore[4]);
assert.equal(curved.shore.steps, sumsBefore[5]);
assert.equal(curved.shore.spine.n, sumsBefore[6]);
for (let i = 0; i < curved.m.length; i++) assert.equal(curved.m[i], mBefore[i]);
assert.ok(curved.stat.drift < 1e-9);

// retirement moves a segment's sediment into the retired ledger term, nothing leaks
const tiny = RIVER.create(400, 20);
assert.ok(RIVER.initLine(tiny, 0, 0, 100, 0, 10));
for (let i = 10; i < 30; i++) tiny.m[i] = 3;
tiny.sumIn = 60;
RIVER.measure(tiny);
assert.equal(RIVER.retire(tiny, 10, 29), 60);
assert.equal(tiny.sumRetired, 60);
assert.equal(tiny.stat.suspended, 0);
assert.ok(Math.abs(tiny.stat.residual) < 1e-9);
assert.ok(tiny.stat.drift < 1e-9);
// the ghost cell is never retired into the ledger
tiny.m[1] = 5;
assert.equal(RIVER.retire(tiny, 0, 5), 0);
assert.equal(tiny.sumRetired, 60);

console.log('scenario=river_ledger straight=pass curved=pass retry=pass rejected=pass retire=pass');
