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
for (const field of ['series saturation=', 'series kappaLag=', 'series migration=', 'terrain depositedInnerStripAboveBankReferenceMax=']) {
	assert.ok(text.includes(field), `missing ${field}`);
}
assert.ok(!text.includes('NaN'), 'report contains finite measurements');
console.log('report_fixtures=pass');
