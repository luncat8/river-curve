// owns: two-shore shared Q and sediment contract fixtures
// edit for: seeding, steady flow, export/recycle ledgers, weld-then-step, junction faces

const assert = require('node:assert/strict');
// classic-script order arrives as globals; the shore step runs the shared water stack
global.MAP = require('../map.js');
global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
global.RIVER = require('../river.js');
global.WATER = require('../water.js');
global.SHOREFACES = require('../shore_faces.js');
const SHORE = require('../shores.js');

const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// a flat bed under the live tilt gives every corridor a guaranteed downhill head
const map = MAP.create(0.05, 32, 64);
map.heights.fill(0);
map.tilt = 0.2;
// the shared source-concentration slider drives both seeding and per-step input
LAW.SOURCE_SEDIMENT = 0.5;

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

function centralRiver() {
	return {
		reaches: [mkReach(1, [[8, 4], [8, 6], [8, 8], [8, 10], [8, 12], [8, 14], [8, 16]], 4, 0.02)]
	};
}

function suspended() {
	let total = 0;
	const list = SHORE.current ? SHORE.current.reaches : [];
	for (const reach of list) for (const s of reach.samples) total += s.load;
	return total;
}

// the mass invariant now carries the terrain exchange: eroded material enters the
// suspended load, deposited material leaves it
function assertConserved(label) {
	const L = SHORE.ledger;
	close(suspended() + L.exported + L.pending + L.deposited, L.load0 + L.input + L.eroded, label);
}

// seeding: paired sections carry the corridor width, discharge and shared source concentration
SHORE.seed(centralRiver(), 0.5);
const reach = SHORE.current.reaches[0];
assert.equal(reach.samples.length, reach.n, 'sections align with paired stations');
assert.equal(reach.closed, false, 'the corridor stays open to the sink');
assert.ok(SHORE.ledger.load0 > 0, 'the source concentration seeds suspended load');
for (const s of reach.samples) {
	close(s.q, 0.02, 'seeded discharge');
	close(s.w, 4, 'seeded wet width equals the bank distance');
}

// steady flow: the shared kinematic wave keeps source Q equal to sink Q along the corridor
const waterLedgerBefore = [WATER.ledger.input, WATER.ledger.exported];
for (let k = 0; k < 40; k++) SHORE.step(map, 1, { recycle: false });
for (const s of reach.samples) {
	close(s.q, 0.02, 'steady section discharge');
	close(s.w, 4, 'wet width holds at steady Q');
	close(s.speed, LAW.speed(s.q, s.w, s.d), 'shared speed law');
}
close(reach.samples[reach.samples.length - 1].q, reach.samples[0].q, 'steady sink Q equals source Q');
assert.ok(SHORE.ledger.exported > 0, 'the sink exports suspended load');
assert.ok(SHORE.ledger.input > 0, 'the open source feeds its concentration');
assert.deepEqual([WATER.ledger.input, WATER.ledger.exported], waterLedgerBefore,
	'shore flow never books into the central ledger');
assertConserved('open basin closes');

// recycle: the export returns to an active source and nothing is booked as sink loss
SHORE.seed(centralRiver(), 0.5);
const loopReach = SHORE.current.reaches[0];
for (let k = 0; k < 40; k++) SHORE.step(map, 1, { recycle: true });
assert.equal(SHORE.ledger.exported, 0, 'recycle mode never books a sink export');
assert.ok(SHORE.ledger.recycled > 0, 'the sink export returns to the source');
assertConserved('recycle basin closes');

// removing the source stops input; recession exports wait in pending instead of vanishing
loopReach.discharge = 0;
for (let k = 0; k < 40; k++) SHORE.step(map, 1, { recycle: true });
assert.ok(SHORE.ledger.pending > 0, 'export waits while the source is dry');
assertConserved('dry-source basin closes');

// Recover an already sealed isolated reach without spending or losing sediment.
SHORE.seed(centralRiver(), 0.5);
const pinched = SHORE.current.reaches[0];
pinched.leftX[3] = pinched.rightX[3];
pinched.leftY[3] = pinched.rightY[3];
pinched.idL[3] = pinched.idR[3];
const beforeRecovery = suspended();
const heights = map.heights.slice();
assert.equal(SHORE.reroutePinch(map, pinched), true);
const recovered = SHORE.current.reaches[0];
assert.equal(SHORE.pinched(recovered), false);
assert.equal(SHORE.crosses(recovered), false);
assert.deepEqual(map.heights, heights, 'rerouting does not dig the terrain');
close(suspended(), beforeRecovery, 'rerouting preserves suspended load');
for (let k = 0; k < 10; k++) SHORE.step(map, 1, { recycle: false });
assert.ok(recovered.samples.at(-1).q > 0, 'water reaches the outlet after rerouting');
assertConserved('recovered basin closes');

// every source curve expands: dry and residue-wet curves get the minimum corridor,
// zero-arc curves drop, and a crossing expansion joins its pinches before commit
const wetCurve = mkReach(11, [[8, 4], [8, 8], [8, 12]], 4, 0.02);
const dryCurve = mkReach(12, [[20, 4], [20, 10], [20, 16]], 0, 0);
const zeroCurve = mkReach(13, [[24, 8], [24, 8], [24, 8]], 4, 0);
const badCurve = mkReach(14, [[2, 2], [10, 10], [2, 10], [10, 2]], 3, 0);
const dustCurve = mkReach(15, [[28, 4], [28, 10], [28, 16]], 1e-12, 0);
SHORE.seed({ reaches: [wetCurve, dryCurve, zeroCurve, badCurve, dustCurve] }, 0);
assert.equal(SHORE.current.reaches.length, 4, 'wet, dry, residue and crossing curves expand; only zero-arc drops');
assert.equal(SHORE.crosses(SHORE.current.reaches.find(r => r.id === 14)), false, 'the crossing expansion commits joined');
const wetLoop = SHORE.current.reaches.find(r => r.id === 11);
const dryLoop = SHORE.current.reaches.find(r => r.id === 12);
const dustLoop = SHORE.current.reaches.find(r => r.id === 15);
assert.ok(wetLoop, 'the wet curve expands');
assert.ok(dryLoop, 'the dry curve stays as a corridor');
assert.ok(dustLoop, 'a residue-wet curve stays as a corridor');
const wetSpan = Math.hypot(wetLoop.leftX[1] - wetLoop.rightX[1], wetLoop.leftY[1] - wetLoop.rightY[1]);
close(wetSpan, 4, 'the wet curve keeps its source width');
const drySpan = Math.hypot(dryLoop.leftX[1] - dryLoop.rightX[1], dryLoop.leftY[1] - dryLoop.rightY[1]);
close(drySpan, SHORE.DRY_WIDTH, 'the dry curve expands to the minimum corridor');
assert.equal(dryLoop.samples[1].w, 0, 'the dry corridor keeps zero wet width');
const dustSpan = Math.hypot(dustLoop.leftX[1] - dustLoop.rightX[1], dustLoop.leftY[1] - dustLoop.rightY[1]);
close(dustSpan, SHORE.DRY_WIDTH, 'sub-1e-9 residue counts as dry for the corridor');
assert.equal(dustLoop.samples[1].w, 0, 'the residue corridor keeps zero wet width');
for (let k = 0; k < 5; k++) SHORE.step(map, 1, { recycle: false });
for (const r of SHORE.current.reaches) {
	assert.equal(r.samples.length, r.n, 'every expanded curve keeps aligned sections');
}
const drySpanAfter = Math.hypot(dryLoop.leftX[1] - dryLoop.rightX[1], dryLoop.leftY[1] - dryLoop.rightY[1]);
close(drySpanAfter, SHORE.DRY_WIDTH, 'the dry corridor never moves while stepping');
assertConserved('multi-curve basin closes');
// a fully rejected seed replaces state instead of keeping the old geometry
const before = SHORE.current;
SHORE.seed({ reaches: [zeroCurve] }, 0);
assert.notEqual(SHORE.current, before, 'a fully rejected seed replaces state, never stale');
assert.equal(SHORE.current.reaches.length, 0, 'only rejected curves yield an empty shore set');

// junction faces: a bank point resting mid-edge welds the corridors, and the wet face
// derived from the shared node routes Q and load by positive head difference and conductance
map.heights.fill(0);
map.reserve.fill(map.depth);
const jA = mkReach(21, [[8, 0], [8, 2], [8, 4], [8, 6], [8, 8]], 4, 0.02);
const jB = mkReach(22, [[4, 5], [6, 5], [8, 5], [10, 5]], 4, 0.02);
SHORE.seed({ reaches: [jA, jB] }, 0.25);
assert.equal(SHORE.current.reaches.length, 2, 'both junction curves seed');
// seed's own passes join the crossing corridors, so the contact is already shared
const jr = SHORE.current.reaches;
const idsB = new Set();
for (let i = 0; i < jr[1].n; i++) { idsB.add(jr[1].idL[i]); idsB.add(jr[1].idR[i]); }
let shared = 0;
for (let i = 0; i < jr[0].n; i++) {
	if (idsB.has(jr[0].idL[i])) shared++;
	if (idsB.has(jr[0].idR[i])) shared++;
}
assert.ok(shared >= 2, 'seed joins the cross-reach contacts');
assert.equal(SHORE.weldPass(SHORE.WELD), 0, 'welded contacts never re-fire');
const firstFlux = SHORE.step(map, 1, { recycle: false });
assert.ok(firstFlux.faces >= 1, 'shared node ids extract junction faces');
assert.ok(firstFlux.junctionQ > 0, 'a positive head difference drives junction Q');
// every mouth is found from the boundary id, and its chord measures a real cross-section
for (let f = 0; f < SHOREFACES.faceCount; f++) {
	let ports = 0;
	for (let p = 0; p < SHOREFACES.portCount; p++) {
		if (SHOREFACES.portFace[p] !== f) continue;
		ports++;
		const reach = SHORE.current.reaches[SHOREFACES.portReach[p]];
		const st = SHOREFACES.portStation[p];
		assert.ok(reach.idL[st] === SHOREFACES.faceIds[f] || reach.idR[st] === SHOREFACES.faceIds[f],
			'the mouth sits where the boundary carries the shared id');
		const chord = Math.hypot(SHOREFACES.portX2[p] - SHOREFACES.portX1[p],
			SHOREFACES.portY2[p] - SHOREFACES.portY1[p]);
		assert.ok(chord > 0, 'the mouth chord measures a real cross-section');
	}
	assert.ok(ports >= 2, 'a junction face has at least two mouths');
}
// the face rate is a flux, never a pool: donor and receiver dips cancel exactly and the
// effective Q of every station is qBase minus its covering dips, floored at zero
let dipSum = 0;
for (const r of SHORE.current.reaches) if (r.routeDips) for (const d of r.routeDips) dipSum += d.q;
close(dipSum, 0, 'junction dips are zero-sum across the reaches');
for (const r of SHORE.current.reaches) {
	for (let i = 0; i < r.samples.length; i++) {
		let dip = 0;
		if (r.routeDips) for (const d of r.routeDips) if (i >= d.from && i <= d.to) dip += d.q;
		const expected = r.samples[i].qBase - dip;
		assert.ok(expected >= -1e-12, 'no station dips below zero');
		close(r.samples[i].q, Math.max(0, expected), 'effective Q projects the junction dips');
	}
}
for (let k = 1; k < 40; k++) SHORE.step(map, 1, { recycle: false });
const receiver = SHORE.current.reaches[1];
assert.ok(receiver.lastExport > 0, 'load that crossed the face exits at the receiver sink');
// blocked contact: no positive head means no flux and no dips, so nothing is discarded
map.heights.fill(0);
map.reserve.fill(map.depth);
map.tilt = 0;
const blocked = SHORE.step(map, 1, { recycle: false });
close(blocked.junctionQ, 0, 'a zero-drop contact routes no Q');
let blockedDips = 0;
for (const r of SHORE.current.reaches) blockedDips += r.routeDips ? r.routeDips.length : 0;
assert.equal(blockedDips, 0, 'a blocked contact books no dips');
assertConserved('junction basin closes');
console.log('shore_flow_fixtures=pass');
