// owns: 10k clear and low-discharge shore stability checks
// edit for: long-run geometry scenarios and rejection thresholds

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
const SHORE = require('../prototypes/shore.js');

const cases = [
	{ name: 'clear', q: 20, supply: 0 },
	{ name: 'lowq', q: 4, supply: 1 }
];

for (const scenario of cases) {
	LAW.p.supply = scenario.supply;
	const sh = SHORE.create(12000, scenario.q);
	assert.ok(SHORE.initLine(sh, 64, 8, 64, 248, undefined, 1.5, 2));
	const initial = sh.stat.wMean;
	const checkpoints = [initial];
	for (let step = 1; step <= 10000; step++) {
		assert.equal(SHORE.step(sh), true, scenario.name + ' rejected at ' + step);
		if (step % 2500) continue;
		checkpoints.push(sh.stat.wMean);
		assert.equal(sh.rejected, 0);
		assert.ok(Number.isFinite(sh.stat.wMean) && sh.stat.wMean > 0);
	}
	for (let i = 1; i < checkpoints.length; i++) assert.ok(checkpoints[i] > checkpoints[i - 1]);
	assert.equal(sh.steps, 10000);
	assert.equal(sh.rejected, 0);
	assert.equal(sh.spine.intersections, 0);
	console.log('scenario=' + scenario.name + ' steps=' + sh.steps + ' rejected=' + sh.rejected +
		' width0=' + initial.toFixed(3) + ' width10k=' + sh.stat.wMean.toFixed(3) +
		' unmatched=' + sh.spine.unmatched + ' gap=' + sh.spine.maxGap.toFixed(1));
}
