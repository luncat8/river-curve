// owns: transactional shore bank evolution fixtures
// edit for: gain-scaled carve and bank motion, refused-step atomicity, dry-corridor stability

const assert = require('node:assert/strict');
// classic-script order arrives as globals; the shore step runs the shared water stack
global.MAP = require('../map.js');
global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.RIVER = require('../river.js');
global.WATER = require('../water.js');
global.SHOREFACES = require('../shore_faces.js');
const SHORE = require('../shores.js');

const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// a flat bed under the live tilt gives every corridor a guaranteed downhill head, and a
// half-clear source keeps saturation below the erosion-neutral 0.5 balance point
const map = MAP.create(0.05, 32, 64);
map.heights.fill(0);
map.tilt = 0.2;
LAW.SOURCE_SEDIMENT = 0.25;

function mkReach(id, pts, w, discharge) {
	const samples = [];
	for (const [x, y] of pts) {
		const s = RIVER.section(x, y);
		s.w = w;
		samples.push(s);
	}
	CURVE.updateNormals(samples);
	return { id, samples, roughness: RIVER.ROUGHNESS, discharge };
}

function wetCurve() {
	return mkReach(31, [[8, 4], [8, 8], [8, 12], [8, 16]], 4, 0.02);
}

function dryCurve() {
	return mkReach(32, [[20, 4], [20, 10], [20, 16]], 0, 0);
}

function freshScene() {
	map.heights.fill(0);
	map.reserve.fill(map.depth);
	SHORE.seed({ reaches: [wetCurve(), dryCurve()] }, 0.25);
	const wet = SHORE.current.reaches.find(r => r.id === 31);
	const dry = SHORE.current.reaches.find(r => r.id === 32);
	return { wet, dry };
}

function suspended() {
	let total = 0;
	const list = SHORE.current ? SHORE.current.reaches : [];
	for (const reach of list) for (const s of reach.samples) total += s.load;
	return total;
}

function assertConserved(label) {
	const L = SHORE.ledger;
	close(suspended() + L.exported + L.pending + L.deposited, L.load0 + L.input + L.eroded, label);
}

function bankSep(reach, i) {
	return Math.hypot(reach.leftX[i] - reach.rightX[i], reach.leftY[i] - reach.rightY[i]);
}

// evolution: the shared carve changes terrain, moves the wet banks with the width pair
// and leaves the dry corridor exactly where it was
const scene = freshScene();
const heights0 = Float32Array.from(map.heights);
const reserve0 = Float32Array.from(map.reserve);
const wetLeft0 = scene.wet.leftX[1];
const drySep0 = bankSep(scene.dry, 1);
for (let k = 0; k < 30; k++) SHORE.step(map, 1, { recycle: false });
assert.ok(SHORE.ledger.eroded > 0, 'the shared carve books eroded material');
assert.ok(SHORE.stepResult.rejected === 0, 'the open corridor never refuses its gain');
let terrainChanged = false;
for (let i = 0; i < heights0.length; i++) {
	if (map.heights[i] !== heights0[i] || map.reserve[i] !== reserve0[i]) {
		terrainChanged = true;
		break;
	}
}
assert.ok(terrainChanged, 'the carve changes terrain');
assert.notEqual(scene.wet.leftX[1], wetLeft0, 'the wet banks move with the cut');
for (let i = 1; i < scene.wet.n - 1; i++) {
	close(bankSep(scene.wet, i), scene.wet.samples[i].w, `bank separation tracks wet width at ${i}`);
}
close(bankSep(scene.dry, 1), drySep0, 'the dry corridor never moves');
assert.equal(scene.dry.samples[1].w, 0, 'the dry corridor keeps zero wet width');
assert.equal(SHORE.crosses(scene.wet), false, 'evolution keeps the loop crossing-free');
assertConserved('evolving basin closes');

// refusal: a candidate that never validates leaves terrain, load, ledger, width and
// banks untouched and counts the rejected step
const refuse = freshScene();
const refuseHeights = Float32Array.from(map.heights);
const refuseReserve = Float32Array.from(map.reserve);
const refuseBanks = Float64Array.from(refuse.wet.leftX);
const refuseW = refuse.wet.samples.map(s => s.w);
const realValidate = SHORE.validateCand;
SHORE.validateCand = () => 'crossing';
SHORE.step(map, 1, { recycle: false });
SHORE.validateCand = realValidate;
assert.equal(SHORE.stepResult.rejected, 1, 'the refused candidate counts a rejected step');
assert.equal(SHORE.stepResult.eroded, 0, 'a refused step books no erosion');
assert.equal(SHORE.stepResult.deposited, 0, 'a refused step books no deposition');
assert.equal(SHORE.ledger.eroded, 0, 'the ledger stays clean on refusal');
assert.deepEqual(Float32Array.from(map.heights), refuseHeights, 'the real terrain is untouched');
assert.deepEqual(Float32Array.from(map.reserve), refuseReserve, 'the reserve is untouched');
assert.deepEqual(Float64Array.from(refuse.wet.leftX), refuseBanks, 'the banks are untouched');
assert.deepEqual(refuse.wet.samples.map(s => s.w), refuseW, 'a refused step never touches hydraulic width');
for (let i = 0; i < refuse.wet.samples.length; i++) {
	assert.equal(refuse.wet.samples[i].dnL, 0, 'a refused step clears its displacement fields');
	assert.equal(refuse.wet.samples[i].dwL, 0, 'a refused step clears its width fields');
}
assertConserved('refused basin still closes');

// half gain: rejecting only the full-gain candidate commits the same step at half the
// displacement, scaling the per-section carve and the bank motion with the factor
const full = freshScene();
const fullSep0 = bankSep(full.wet, 3);
SHORE.step(map, 1, { recycle: false });
const fullEroded = SHORE.stepResult.eroded;
const fullSepDelta = bankSep(full.wet, 3) - fullSep0;
assert.ok(fullEroded > 0, 'the reference step erodes');
const half = freshScene();
const halfSep0 = bankSep(half.wet, 3);
let validateCalls = 0;
SHORE.validateCand = function (original, cand, split) {
	validateCalls++;
	if (validateCalls === 1) return 'crossing';
	return realValidate.call(this, original, cand, split);
};
SHORE.step(map, 1, { recycle: false });
SHORE.validateCand = realValidate;
assert.ok(validateCalls >= 2, 'the full-gain candidate was rejected before the retry');
assert.equal(SHORE.stepResult.rejected, 0, 'the half gain is accepted, not refused');
const halfEroded = SHORE.stepResult.eroded;
const halfSepDelta = bankSep(half.wet, 3) - halfSep0;
// the demand is scaled exactly by the factor; the measured output stays within 1% because
// adjacent strips share carve cells, so later sections read the earlier, gain-scaled cuts
close(halfEroded, fullEroded * 0.5, 'the accepted factor scales the per-section carve', fullEroded * 0.01);
close(halfSepDelta, fullSepDelta * 0.5, 'the accepted factor scales the bank motion', Math.abs(fullSepDelta) * 0.01);
assertConserved('half-gain basin closes');

// meander: a curved corridor evolves per bank, not as mirror offsets — the outer bank
// retreats faster than the inner one and the sections migrate laterally toward it
map.heights.fill(0);
map.reserve.fill(map.depth);
const bentPts = [];
for (let y = 4; y <= 16; y += 2) bentPts.push([8 + 0.05 * (y - 10) * (y - 10), y]);
SHORE.seed({ reaches: [mkReach(34, bentPts, 4, 0.02)] }, 0.25);
const bend = SHORE.current.reaches[0];
const mid0 = bend.samples[3].x;
const bankL0 = bend.leftX[3];
const bankR0 = bend.rightX[3];
for (let k = 0; k < 40; k++) SHORE.step(map, 1, { recycle: false });
const movedL = Math.abs(bend.leftX[3] - bankL0);
const movedR = Math.abs(bend.rightX[3] - bankR0);
assert.ok(Math.abs(bend.samples[3].x - mid0) > 1e-6, 'the bend migrates its sections laterally');
assert.ok(Math.abs(movedL - movedR) > 1e-9, 'the banks evolve asymmetrically, not as mirror offsets');
assert.equal(SHORE.crosses(bend), false, 'the meandering loop stays crossing-free');
assertConserved('meandering basin closes');
console.log('shore_erosion_fixtures=pass');
