// owns: long-run regression for the two-shores default-scene blockage
// edit for: reproduction settings and through-flow assertions
const assert = require('node:assert/strict');
global.MAP = require('../map.js');
global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
global.RIVER = require('../river.js');
global.WATER = require('../water.js');
global.SHOREFACES = require('../shore_faces.js');
const SHORE = require('../shores.js');

const map = MAP.create(0.05, 64, 128);
map.tilt = 0.2;
MAP.generate(map, 7, 0.1);
const path = BED.generate(map, 32, 25, RIVER.BAND);
BED.dig(map, path, RIVER.BAND);
SHORE.seed(RIVER.create(map, path), 0);
let erodedAt8000;
for (let i = 1; i <= 8640; i++) {
	SHORE.step(map, 0.25, { recycle: false });
	if (i === 8000) erodedAt8000 = SHORE.ledger.eroded;
}
const reach = SHORE.current.reaches[0];
assert.ok(SHORE.ledger.eroded > erodedAt8000, 'bank exchange continues through the last window');
assert.equal(SHORE.pinched(reach), false, 'the downstream corridor remains open');
assert.ok(reach.samples.at(-1).q > 0, 'the outlet receives discharge');
const suspended = reach.samples.reduce((sum, s) => sum + s.load, 0);
const L = SHORE.ledger;
assert.ok(Math.abs(L.load0 + L.input + L.eroded - L.deposited - L.exported - suspended) < 1e-7);
console.log('shore_pinch_regression=pass final_window_eroded=' + (L.eroded - erodedAt8000).toFixed(4));
