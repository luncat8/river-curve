// owns: regression checks for unbounded clear-water width growth and hydraulic Q response
// edit for: width scenarios and acceptance thresholds
//
// run with: node experiments/width_behavior.js

const assert = require('assert');
global.LAW = require('../prototypes/law.js');
const CURVE = require('../prototypes/curve.js');

LAW.p.supply = 0;
CURVE.opts.cutoffEvery = 0;

const kappa = 0.02;
const rateAtRef = LAW.section(LAW.speedNorm(20, 10), kappa, 0).eOut;
const rateAtDoubleWidth = LAW.section(LAW.speedNorm(20, 20), kappa, 0).eOut;
const rateAtWide = LAW.section(LAW.speedNorm(20, 1000000), kappa, 0).eOut;
assert(rateAtRef > 0);
assert(Math.abs(rateAtDoubleWidth / rateAtRef - 0.5) < 1e-12);
assert(rateAtWide > 0);
assert(rateAtWide < rateAtRef);
assert.strictEqual(LAW.section(1, kappa, 100).dIn, 0);
LAW.p.supply = 1;
const depositAtRef = LAW.section(LAW.speedNorm(20, 10), kappa, 100).dIn;
const depositAtDoubleWidth = LAW.section(LAW.speedNorm(20, 20), kappa, 100).dIn;
assert(Math.abs(depositAtDoubleWidth / depositAtRef - 2) < 1e-12);
LAW.p.supply = 0;

const ch = CURVE.channel(12000, 20);
CURVE.initLine(ch, 64, 8, 64, 248, 1.5, 2);
const widths = [ch.stat.wMean];
const speeds = [ch.stat.speedMean];
const rates = [];
let previousWidth = ch.stat.wMean;
let previousTime = ch.t;
for (let step = 1; step <= 10000; step++) {
	CURVE.step(ch);
	if (step % 2000) continue;
	const nextWidth = ch.stat.wMean;
	rates.push((nextWidth - previousWidth) / (ch.t - previousTime));
	widths.push(nextWidth);
	speeds.push(ch.stat.speedMean);
	previousWidth = nextWidth;
	previousTime = ch.t;
}
for (let i = 1; i < widths.length; i++) {
	assert(widths[i] > widths[i - 1]);
	assert(speeds[i] < speeds[i - 1]);
}
assert(rates[rates.length - 1] < rates[0] * 0.8);
assert(ch.stat.drift < 1e-9);

const widthBeforeQ = ch.stat.wMean;
const speedBeforeQ = ch.stat.speedMean;
const widthRatio = LAW.wEq(4, LAW.p.slope) / LAW.wEq(20, LAW.p.slope);
CURVE.setQ(ch, 4);
assert(Math.abs(ch.stat.wMean / widthBeforeQ - widthRatio) < 1e-12);
assert(ch.stat.wMean < widthBeforeQ);
assert(ch.stat.speedMean < speedBeforeQ);
const widthAfterQ = ch.stat.wMean;
CURVE.setQ(ch, 20);
assert(Math.abs(ch.stat.wMean - widthBeforeQ) < 1e-10);
CURVE.setQ(ch, 0.2);
assert(ch.stat.wMean > 0 && ch.stat.wMean < 2);

console.log('scenario=width clear_growth=' + (widths[widths.length - 1] - widths[0]).toFixed(3) +
	' rate_first=' + rates[0].toExponential(3) +
	' rate_last=' + rates[rates.length - 1].toExponential(3) +
	' erosion_wide=' + rateAtWide.toExponential(3) +
	' qdrop_ratio=' + (widthAfterQ / widthBeforeQ).toFixed(6) +
	' residual=' + ch.stat.residual.toExponential(1) +
	' drift=' + ch.stat.drift.toExponential(1));
