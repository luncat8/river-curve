// owns: centerline-to-shore engine handoff and hydraulic width continuity check
// edit for: switch checkpoint, expected width response, and post-switch rejection limit

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.CURVE = require('../prototypes/curve.js');
global.SHORE = require('../prototypes/shore.js');
const CURVE = global.CURVE;
const SHORE = global.SHORE;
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
