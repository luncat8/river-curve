// owns: centerline-to-shore engine handoff and hydraulic width continuity check
// edit for: switch checkpoint, expected width response, and post-switch rejection limit

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.CURVE = require('../prototypes/curve.js');
global.SHORE = require('../prototypes/shore.js');
global.RIVER = require('../prototypes/river.js');
const CURVE = global.CURVE;
const SHORE = global.SHORE;
const RIVER = global.RIVER;
const WATER = require('../prototypes/water.js');

LAW.p.supply = 0;
CURVE.opts.cutoffEvery = 0;
const ch = CURVE.channel(12000, 20);
CURVE.initLine(ch, 64, 8, 64, 248, 1.5, 2);
for (let i = 0; i < 5000; i++) assert.equal(WATER.step('centerline', ch), true);
assert.equal(ch.steps, 5000);
assert.ok(ch.stat.drift < 1e-9);

const widthBeforeQ = ch.stat.wMean;
const ratio = LAW.wEq(4, LAW.p.slope) / LAW.wEq(20, LAW.p.slope);
CURVE.setQ(ch, 4);
const expectedWidth = widthBeforeQ * ratio;
assert.ok(Math.abs(ch.stat.wMean - expectedWidth) < 1e-10);

const sh = SHORE.create(12000, 4);
assert.equal(WATER.toShores(ch, sh), true);
const convertedWidth = sh.stat.wMean;
const conversionError = Math.abs(convertedWidth - expectedWidth) / expectedWidth;
assert.ok(conversionError < 0.01, 'conversion width error=' + conversionError);
assert.equal(sh.steps, 5000);
assert.equal(sh.rejected, 0);
for (let i = 0; i < 5000; i++) assert.equal(WATER.step('shores', sh), true);
assert.equal(sh.steps, 10000);
assert.equal(sh.rejected, 0);
assert.ok(sh.stat.wMean > expectedWidth);

console.log('scenario=engine_switch step=5000 q_ratio=' + ratio.toFixed(6) +
	' width_expected=' + expectedWidth.toFixed(3) + ' width_converted=' + convertedWidth.toFixed(3) +
	' conversion_error=' + conversionError.toExponential(2) + ' rejected=' + sh.rejected +
	' centerline_drift=' + ch.stat.drift.toExponential(2));

// graded switch: the full sediment ledger crosses over and keeps closing on the shores engine
LAW.p.supply = 1;
const chL = CURVE.channel(12000, 20);
CURVE.initLine(chL, 64, 8, 64, 248, 1.5, 2);
for (let i = 0; i < 5000; i++) assert.equal(WATER.step('centerline', chL), true);
assert.equal(chL.steps, 5000);
assert.ok(chL.stat.drift < 1e-9);
let suspendedBefore = 0;
for (let i = 0; i < chL.n; i++) if (i !== 1) suspendedBefore += chL.m[i];
const expectedWidthL = chL.stat.wMean * ratio;
CURVE.setQ(chL, 4);

const reach = RIVER.create(12000, 4);
assert.equal(WATER.toRiver(chL, reach), true);
assert.equal(reach.shore.steps, 5000);
assert.equal(reach.shore.sumEro, chL.sumEro);
assert.equal(reach.shore.sumDep, chL.sumDep);
assert.equal(reach.sumIn, chL.sumIn);
assert.equal(reach.sumOut, chL.sumOut);
assert.equal(reach.sumRetired, chL.sumRetired);
const suspendedError = Math.abs(reach.stat.suspended - suspendedBefore) / suspendedBefore;
assert.ok(suspendedError < 1e-9, 'suspended conversion error=' + suspendedError);
assert.ok(reach.stat.drift < 1e-9, 'adopted drift=' + reach.stat.drift);
const conversionErrorL = Math.abs(reach.shore.stat.wMean - expectedWidthL) / expectedWidthL;
assert.ok(conversionErrorL < 0.01, 'conversion width error=' + conversionErrorL);
assert.equal(reach.shore.rejected, 0);
const atSwitch = { ero: reach.shore.sumEro, dep: reach.shore.sumDep, inSum: reach.sumIn, outSum: reach.sumOut };
for (let i = 0; i < 5000; i++) assert.equal(WATER.step('shores', reach), true);
assert.equal(reach.shore.steps, 10000);
assert.equal(reach.shore.rejected, 0);
assert.ok(reach.shore.stat.wMean > 0 && Number.isFinite(reach.shore.stat.wMean));
assert.ok(reach.shore.sumEro > atSwitch.ero && reach.shore.sumDep > atSwitch.dep);
assert.ok(reach.sumIn > atSwitch.inSum && reach.sumOut > atSwitch.outSum);
assert.ok(reach.stat.drift < 1e-9, 'post-switch drift=' + reach.stat.drift);

console.log('scenario=engine_switch_ledger step=5000 q_ratio=' + ratio.toFixed(6) +
	' width_final=' + reach.shore.stat.wMean.toFixed(3) +
	' conversion_error=' + conversionErrorL.toExponential(2) + ' rejected=' + reach.shore.rejected +
	' suspended_error=' + suspendedError.toExponential(2) +
	' residual=' + reach.stat.residual.toExponential(2) + ' drift=' + reach.stat.drift.toExponential(2));
