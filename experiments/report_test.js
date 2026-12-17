// owns: diagnostic report fixtures
// edit for: copied river data and terrain comparison

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const REPORT = require('../report.js');

const map = MAP.create(0.05);
map.tilt = 0.2;
const river = RIVER.create(map);
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
const text = REPORT.river(map, river);
for (const field of ['series saturation=', 'series kappaLag=', 'series migration=', 'terrain innerAboveOutwardNeighborMax=']) {
	assert.ok(text.includes(field), `missing ${field}`);
}
assert.ok(!text.includes('NaN'), 'report contains finite measurements');

// every path must survive the copy, not just reaches[0]: one block per reach, with
// station coordinates the data view can draw without integrating curvature
{
	const main = river.reaches[0];
	const extra = {
		samples: main.samples.slice(0, 12).map(s => RIVER.cloneStation(s)),
		closed: true,
		dock: { to: 0, first: true, last: true },
		roughness: main.roughness,
		discharge: 0,
	};
	river.reaches.push(extra);
	const all = REPORT.river(map, river);
	assert.ok(all.includes('river reaches=2'), 'report: reach count line');
	assert.ok(all.includes('reach r=0 open'), 'report: reach 0 block');
	assert.ok(all.includes('reach r=1 closed'), 'report: closed reach block');
	assert.ok(all.includes('series x='), 'report: reach 0 station x');
	assert.ok(all.includes('series y='), 'report: reach 0 station y');
	assert.ok(all.includes('series#1 x='), 'report: reach 1 station x');
	assert.ok(all.includes('series#1 y='), 'report: reach 1 station y');
	assert.ok(all.includes('series#1 w='), 'report: reach 1 width');
	assert.ok(!all.includes('NaN'), 'report: no NaN in the extra block');
	river.reaches.pop();
}

console.log('report_fixtures=pass');
