// owns: endFacts/endFlux peer-end facts — kind, outward flux, drop beyond, seam band
// edit for: end kind rules, flux candidates, beyond probe
// usage: node experiments/end_facts_test.js
const assert = require('node:assert/strict');
const MAP = global.MAP = require('../map.js');
const LAW = global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = global.RIVER = require('../river.js');
const FLOWGRAPH = global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.WATER = require('../water.js');
const WATER = global.WATER, BED = global.BED;

const run = (map, river, steps) => {
	for (let t = 0; t < steps; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	return river;
};
const facts = (map, reach, last) => Object.assign({}, RIVER.endFacts(map, reach, last));
const column = (x, y0, y1) => {
	const cells = [];
	for (let y = y0; y <= y1; y++) cells.push(x + y * 16);
	return Int32Array.from(cells);
};

// plain map, forward seeded reach: the last end discharges toward lower ground,
// the first end answers the same query with its own outward (uphill) facts
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.2;
	map.heights.fill(0);
	const cells = [];
	for (let y = 4; y <= 20; y++) cells.push(8 + y * 16);
	const river = RIVER.create(map, Int32Array.from(cells));
	const reach = river.reaches[0];
	const n = reach.samples.length;
	const first = facts(map, reach, false);
	const last = facts(map, reach, true);
	assert.equal(first.at, 0, 'first end is station zero');
	assert.equal(first.station, reach.samples[0], 'first end station identity');
	assert.equal(first.kind, 'pool', 'first end is a free pool end, not a role');
	assert.equal(first.flux, 0, 'before a solve the seeded order carries no outward flux at the first end');
	assert.ok(first.wet, 'seeded water stands at the first end');
	assert.ok(first.drop < 0, 'past the first end the ground rises uphill');
	assert.equal(last.at, n - 1, 'last end is the final station');
	assert.equal(last.station, reach.samples[n - 1], 'last end station identity');
	assert.equal(last.kind, 'pool', 'mid-map plain last end is a pool end');
	assert.ok(last.flux > 0, 'the seeded discharge leaves at the last end');
	assert.ok(last.wet, 'the last end is wet');
	assert.ok(last.drop > 0, 'past the last end the tilted ground falls away');
	assert.equal(last.seam, false, 'no seam on a plain map');
	console.log('ok   plain reach: both ends answer one query, flux leaves at the seeded tail only');
}

// plain map exits are symmetric: either end on the downhill edge row is the one genuine loss
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.2;
	map.heights.fill(0);
	const cells = [];
	for (let y = 4; y <= 31; y++) cells.push(8 + y * 16);
	const reach = RIVER.create(map, Int32Array.from(cells)).reaches[0];
	assert.equal(facts(map, reach, true).kind, 'exit', 'last end on the bottom sink row exits');
	assert.equal(facts(map, reach, false).kind, 'pool', 'first end mid-map does not');
	const up = MAP.create(0.05, 16, 32);
	up.tilt = -0.2;
	up.heights.fill(0);
	const cellsUp = [];
	for (let y = 0; y <= 20; y++) cellsUp.push(8 + y * 16);
	const reachUp = RIVER.create(up, Int32Array.from(cellsUp)).reaches[0];
	const firstUp = facts(up, reachUp, false);
	assert.equal(firstUp.kind, 'exit', 'first end on the top sink row exits on a reversed ramp');
	assert.equal(firstUp.flux, 0, 'an unseeded reversed reach carries nothing yet');
	assert.equal(firstUp.wet, false, 'a dry end is not wet');
	assert.equal(facts(up, reachUp, true).kind, 'pool', 'last end mid-map pools on the reversed ramp');
	console.log('ok   plain exits follow the ramp at either end');
}

// wrapped map: the seam band is an end fact at either end, and a ring answers ring at both
{
	const prevAmp = RIVER.SEED_AMPLITUDE;
	RIVER.SEED_AMPLITUDE = 0;
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0.5);
	const reach = RIVER.create(map, column(8, 2, 31)).reaches[0];
	const last = facts(map, reach, true);
	assert.equal(last.kind, 'pool', 'a wrapped free end pools');
	assert.ok(last.seam, 'the last end sits on the downhill band of its lap');
	assert.ok(last.drop > 0, 'past the seam the ground reads one lap lower');
	assert.equal(facts(map, reach, false).seam, false, 'the first end is not on the band');
	const ring = RIVER.create(map, column(8, 2, 34)).reaches[0];
	assert.equal(facts(map, ring, false).kind, 'ring', 'a periodic loop answers ring at the first end');
	assert.equal(facts(map, ring, true).kind, 'ring', 'and at the last end');
	RIVER.SEED_AMPLITUDE = prevAmp;
	console.log('ok   seam and ring are facts of either end');
}

// a pit end reports negative drop and pools; with digging off and erosion zeroed the
// run writes no height at all, and switching the dig on is what grows it out
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0;
	map.wrapY = true;
	map.heights.fill(0.5);
	for (let y = 0; y <= 5; y++) map.heights[8 + y * 16] = 0.5 - 0.02 * y;
	for (let x = 0; x < 16; x++) map.heights[x + 10 * 16] = 0.1;
	BED.digToLower = false;
	const river = RIVER.create(map, BED.trace(map, 8, 0, false));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const pit = facts(map, reach, true);
	assert.equal(pit.kind, 'pool', 'the pit tail is a free pool end');
	assert.ok(pit.wet, 'water stands at the pit tail');
	assert.ok(pit.drop < 0, 'nothing lower lies past the pit: the end pools');
	const snap = Float32Array.from(map.heights);
	const n0 = reach.samples.length;
	const erode = LAW.ERODE_RATE, deposit = LAW.DEPOSIT_RATE;
	LAW.ERODE_RATE = 0;
	LAW.DEPOSIT_RATE = 0;
	run(map, river, 400);
	assert.deepEqual(Array.from(map.heights), Array.from(snap), 'dig off and erosion off: heights bit-identical through the run');
	assert.equal(reach.samples.length, n0, 'dig off grows no stations out of the pit');
	assert.ok(RIVER.growState(reach, true).done && !RIVER.growState(reach, true).fed, 'pit tail settled with digging off');
	assert.equal(WATER.amount.exported, 0, 'pit tail holds its water on a wrapped map');
	BED.digToLower = true;
	run(map, river, 600);
	assert.ok(reach.samples[reach.samples.length - 1].y > 9.5, 'digging on grows the tail out of the pit to the low band');
	let changed = 0;
	for (let i = 0; i < snap.length; i++) if (map.heights[i] !== snap[i]) changed++;
	assert.ok(changed > 0, 'the dig-out is the hand that moved the heights');
	LAW.ERODE_RATE = erode;
	LAW.DEPOSIT_RATE = deposit;
	BED.digToLower = true;
	console.log(`ok   pit pools with dig off (heights untouched), digs out when allowed (changed=${changed})`);
}

console.log('end_facts ok');
