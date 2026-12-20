// owns: closed shore-loop, transactional validation and contact-weld fixtures
// edit for: bank orientation, endpoint joins, crossing guards and weld identity

const assert = require('node:assert/strict');
// classic-script order arrives as globals; welds section the loop through RIVER
global.MAP = require('../map.js');
global.LAW = require('../law.js');
global.WATER = require('../water.js');
global.CURVE = require('../curve.js');
global.RIVER = require('../river.js');
const SHORE = require('../shores.js');

function bank(leftX, leftY, rightX, rightY) {
	return { leftX: Float64Array.from(leftX), leftY: Float64Array.from(leftY), rightX: Float64Array.from(rightX), rightY: Float64Array.from(rightY), n: leftX.length };
}

// a committed reach with stable node ids and one section per paired station
function identifiedReach(leftX, leftY, rightX, rightY) {
	const reach = bank(leftX, leftY, rightX, rightY);
	reach.id = 7;
	reach.idL = new Int32Array(reach.n);
	reach.idR = new Int32Array(reach.n);
	reach.samples = new Array(reach.n);
	for (let i = 0; i < reach.n; i++) {
		reach.idL[i] = SHORE.nextId++;
		reach.idR[i] = SHORE.nextId++;
		const section = RIVER.section(
			(reach.leftX[i] + reach.rightX[i]) * 0.5,
			(reach.leftY[i] + reach.rightY[i]) * 0.5);
		section.w = Math.hypot(reach.leftX[i] - reach.rightX[i], reach.leftY[i] - reach.rightY[i]);
		reach.samples[i] = section;
	}
	return reach;
}

function installReach(reach) {
	assert.equal(SHORE.commit({ reaches: [reach] }), true, 'fixture reach is crossing-free');
	return reach;
}

const sourceLeftX = Float64Array.from([0, 0, 0]);
const sourceLeftY = Float64Array.from([0, 4, 9]);
const sourceRightX = Float64Array.from([4, 4, 4]);
const sourceRightY = Float64Array.from([0, 4, 9]);
const paired = SHORE.resamplePair(sourceLeftX, sourceLeftY, sourceRightX, sourceRightY, 2);
assert.equal(paired.n, 6, 'shared medial arc resamples to a uniform station grid');
assert.equal(paired.leftY[0], 0, 'resampling keeps the source cross-section');
assert.equal(paired.leftY[paired.n - 1], 9, 'resampling keeps the sink cross-section');
for (let i = 1; i < paired.n; i++) assert.ok(Math.abs((paired.leftY[i] - paired.leftY[i - 1]) - 1.8) < 1e-10);

const contact = { t: 0, x: 0, y: 0, endpoint: false };
assert.equal(SHORE.projectContact(0.2, 0.4, 0, 0, 10, 0, 0.5, contact), true);
assert.equal(contact.t, 0, 'endpoint hits inside tolerance snap to the exact endpoint');
assert.equal(contact.x, 0);
assert.equal(contact.y, 0);
assert.equal(contact.endpoint, true);
assert.equal(SHORE.projectContact(5, 0.4, 0, 0, 10, 0, 0.5, contact), true);
assert.equal(contact.t, 0.5, 'interior contacts retain their exact segment parameter');
assert.equal(contact.y, 0, 'contact projection does not shift by a weld offset');
assert.equal(SHORE.projectContact(5, 1, 0, 0, 10, 0, 0.5, contact), false, 'out-of-tolerance points do not weld');

// the weld broadphase returns the same nearest segment and true distance as a direct scan
{
	const reach = bank([1, 4, 8, 12], [1, 0, 4, 2], [0, 0, 0, 0], [0, 0, 0, 0]);
	const px = 5;
	const py = 1;
	const expected = { distSq: Infinity, j: -1, trueDistSq: Infinity };
	for (let j = 0; j < reach.n - 1; j++) {
		if (!SHORE.projectContact(px, py, reach.leftX[j], reach.leftY[j], reach.leftX[j + 1], reach.leftY[j + 1], 10, contact)) {
			if (contact.distSq < expected.trueDistSq) expected.trueDistSq = contact.distSq;
			continue;
		}
		if (contact.distSq < expected.trueDistSq) expected.trueDistSq = contact.distSq;
		const dx = px - contact.x;
		const dy = py - contact.y;
		const distSq = dx * dx + dy * dy;
		if (distSq < expected.distSq) {
			expected.distSq = distSq;
			expected.j = j;
		}
	}
	const actual = { distSq: Infinity, trueDistSq: Infinity, r: -1, j: -1 };
	SHORE.scanEdges(reach, 3, 0, -1, -1, px, py, 10, actual);
	assert.equal(actual.j, expected.j, 'AABB pruning keeps the exact nearest edge');
	assert.equal(actual.distSq, expected.distSq, 'squared candidate ranking matches direct projection');
	assert.equal(actual.trueDistSq, expected.trueDistSq, 'farness distance matches direct projection');
}

// the indexed broadphase answers exactly like the direct scan on a committed reach
{
	const indexed = installReach(identifiedReach(
		[1, 4, 8, 12, 15], [1, 0, 4, 2, 5],
		[1, 4, 8, 12, 15], [-1, -2, 1, -1, 2]));
	assert.equal(SHORE.edgeGrid.dirty, true, 'a scene install invalidates the edge grid');
	const scan = (px, py, tol, side, skipA, skipB) => {
		const out = { distSq: Infinity, trueDistSq: Infinity, r: -1, side: -1, j: -1, t: 0, x: 0, y: 0, endpoint: false };
		SHORE.scanEdges(indexed, 0, side, skipA, skipB, px, py, tol, out);
		return out;
	};
	const both = (px, py, tol, side, skipA, skipB) => {
		SHORE.useEdgeIndex = false;
		const lin = scan(px, py, tol, side, skipA, skipB);
		SHORE.useEdgeIndex = true;
		return { lin, idx: scan(px, py, tol, side, skipA, skipB) };
	};
	const q2 = (0.5 + SHORE.weldSlack) ** 2;
	const sameContact = (res, what) => {
		assert.equal(res.idx.j, res.lin.j, what + ': nearest edge matches the direct scan');
		assert.equal(res.idx.distSq, res.lin.distSq, what + ': ranking distance matches');
		assert.equal(res.idx.t, res.lin.t, what + ': segment parameter matches');
		assert.equal(res.idx.x, res.lin.x, what + ': contact x matches');
		assert.equal(res.idx.y, res.lin.y, what + ': contact y matches');
		assert.equal(res.idx.endpoint, res.lin.endpoint, what + ': endpoint flag matches');
		assert.equal(res.idx.trueDistSq > q2, res.lin.trueDistSq > q2, what + ': far flag matches');
		if (res.lin.trueDistSq <= q2) {
			assert.equal(res.idx.trueDistSq, res.lin.trueDistSq, what + ': exact farness inside the radius');
		}
	};
	sameContact(both(5, 0.5, 0.5, 0, -1, -1), 'interior contact');
	const tie = both(8.15, 3.9, 0.5, 0, -1, -1);
	assert.equal(tie.lin.j, 1, 'the direct scan takes the earlier edge of an endpoint tie');
	sameContact(tie, 'endpoint tie');
	sameContact(both(5, 0.5, 0.5, 0, 1, 1), 'skipped incident edge');
	sameContact(both(10, -1.5, 0.5, 1, -1, -1), 'opposite bank');
	const far = both(5, 40, 0.5, 0, -1, -1);
	assert.equal(far.lin.distSq, Infinity, 'no contact beyond the weld tolerance');
	assert.equal(far.idx.distSq, Infinity, 'the indexed scan agrees there is no contact');
	assert.equal(far.idx.trueDistSq, Infinity, 'outside the query radius the index reports the far sentinel');
	sameContact(far, 'far probe');
	SHORE.useEdgeIndex = true;
}

const valid = { reaches: [bank([0, 0], [0, 10], [4, 4], [0, 10])] };
assert.equal(SHORE.commit(valid), true, 'parallel banks joined at their endpoint cross-sections form a simple closed loop');
assert.equal(SHORE.crosses(valid.reaches[0]), false);

const rejected = { reaches: [bank([0, 1], [0, 1], [1, 0], [0, 1])] };
assert.equal(SHORE.commit(rejected), false, 'a crossing closed loop is rejected');
assert.equal(SHORE.current, valid, 'failed geometry validation preserves the previous committed loop');

const touching = { reaches: [bank([0, 1], [0, 1], [1, 0], [0, 1])] };
touching.reaches[0].rightX[0] = 0;
touching.reaches[0].rightY[0] = 0;
assert.equal(SHORE.crosses(touching.reaches[0]), false, 'endpoint contact is not classified as a strict crossing');

// interior weld: a left node resting mid-edge splits the foreign bank and shares one junction id
const corridor = installReach(identifiedReach(
	[0, 0, 0, 0, 0, 0], [0, 2, 4, 6, 8, 10],
	[4, 4, 4, 4, 4, 4], [0, 2, 4, 6, 8, 10]));
corridor.leftX[2] = 3.9;
corridor.leftY[2] = 3;
corridor.samples[1].q = 0;
corridor.samples[2].q = 0.04;
assert.equal(SHORE.crosses(corridor), false, 'the displaced node keeps the loop crossing-free');
const sourceIds = [corridor.idL[0], corridor.idR[0]];
const sinkIds = [corridor.idL[corridor.n - 1], corridor.idR[corridor.n - 1]];
const moverId = corridor.idL[2];
const split = SHORE.weld(0, 0, 2, 0.5);
assert.equal(split.applied, true, 'an in-tolerance contact welds');
assert.equal(split.split, true);
assert.equal(split.snapped, false);
assert.equal(corridor.n, 7, 'the split adds one paired station');
assert.equal(corridor.samples.length, 7, 'sections stay aligned with stations');
assert.equal(corridor.rightX[2], 4, 'the foreign bank splits at the exact projection');
assert.equal(corridor.rightY[2], 3);
assert.equal(corridor.leftX[3], 4, 'the mover snaps onto the projection');
assert.equal(corridor.leftY[3], 3);
assert.equal(corridor.idL[3], corridor.idR[2], 'both incidences share the junction id');
assert.notEqual(corridor.idL[3], moverId, 'the consumed mover id is retired');
assert.deepEqual([corridor.idL[0], corridor.idR[0], corridor.idL[6], corridor.idR[6]],
	[sourceIds[0], sourceIds[1], sinkIds[0], sinkIds[1]], 'cross-section corner ids survive the weld');
assert.equal(corridor.leftX[0], 0, 'source cross-section position unchanged');
assert.equal(corridor.leftY[6], 10, 'map-exit cross-section position unchanged');
assert.equal(corridor.leftX[2], 1.95, 'the sibling bank gains the opposite station at t');
assert.equal(corridor.leftY[2], 2.5);
assert.equal(corridor.samples[2].load, 0, 'the welded-in section starts without load');
assert.equal(corridor.samples[2].q, 0.02, 'the welded-in section interpolates corridor hydraulics');
assert.equal(corridor.samples[3].x, 4, 'the moved section follows its station pair');
assert.equal(SHORE.crosses(corridor), false, 'the welded loop has no strict crossings');

// endpoint snap: the vertex keeps its id, no station is inserted
const snap = installReach(identifiedReach(
	[0, 0, 0, 0, 0, 0], [0, 2, 4, 6, 8, 10],
	[4, 4, 4, 4, 4, 4], [0, 2, 4, 6, 8, 10]));
snap.leftX[2] = 3.9;
snap.leftY[2] = 4.1;
const vertexId = snap.idR[2];
const snappedMoverId = snap.idL[2];
const snapped = SHORE.weld(0, 0, 2, 0.5);
assert.equal(snapped.applied, true, 'a near-endpoint contact welds');
assert.equal(snapped.snapped, true);
assert.equal(snapped.split, false);
assert.equal(snap.n, 6, 'endpoint snaps do not split');
assert.equal(snap.leftX[2], 4, 'the mover lands exactly on the endpoint');
assert.equal(snap.leftY[2], 4);
assert.equal(snap.idL[2], vertexId, 'the endpoint id survives the merge');
assert.notEqual(snap.idL[2], snappedMoverId, 'the absorbed mover id is retired');
assert.equal(snap.samples.length, 6, 'no section is inserted');
assert.equal(snap.samples[2].x, 4, 'the moved section follows the snap');
assert.equal(snap.samples[2].y, 4);
assert.equal(SHORE.weld(0, 0, 2, 0.5).reason, 'pinned', 'a welded incidence is immovable');

// pinned and out-of-tolerance scans change nothing
const far = installReach(identifiedReach(
	[0, 0, 0, 0, 0, 0], [0, 2, 4, 6, 8, 10],
	[4, 4, 4, 4, 4, 4], [0, 2, 4, 6, 8, 10]));
far.leftX[2] = 3;
far.leftY[2] = 4;
const farArrays = [far.leftX, far.idL, far.samples];
const miss = SHORE.weld(0, 0, 2, 0.5);
assert.equal(miss.applied, false);
assert.equal(miss.reason, 'no-contact');
assert.equal(far.leftX, farArrays[0], 'an out-of-tolerance scan leaves the arrays untouched');
assert.equal(far.idL, farArrays[1]);
assert.equal(far.samples, farArrays[2]);
assert.equal(SHORE.weld(0, 0, 0, 0.5).reason, 'pinned', 'corner stations never move');

// rollback: the mover's new edges cross the bank's inward spike, so the candidate is refused
const pocket = installReach(identifiedReach(
	[0, 0, 3.9, 0, 0, 0], [0, 2, 3, 6, 8, 10],
	[4, 4, 4, 2, 4, 4], [0, 2, 4, 4.48, 6, 10]));
const pocketRefs = [pocket.leftX, pocket.rightX, pocket.idL, pocket.idR, pocket.samples, pocket.n];
const idsBefore = SHORE.nextId;
const refused = SHORE.weld(0, 0, 2, 0.5);
assert.equal(refused.applied, false, 'a candidate with a strict crossing is refused');
assert.equal(refused.reason, 'rejected-crossing');
assert.equal(pocket.leftX, pocketRefs[0], 'rollback keeps the original arrays by identity');
assert.equal(pocket.rightX, pocketRefs[1]);
assert.equal(pocket.idL, pocketRefs[2]);
assert.equal(pocket.idR, pocketRefs[3]);
assert.equal(pocket.samples, pocketRefs[4]);
assert.equal(pocket.n, pocketRefs[5]);
assert.equal(SHORE.nextId, idsBefore, 'a refused weld spends no node ids');
assert.equal(SHORE.crosses(pocket), false, 'the committed loop stayed crossing-free');

// the pass welds every contact it finds and then reports a quiet loop
const pass = installReach(identifiedReach(
	[0, 0, 0, 0, 0, 0], [0, 2, 4, 6, 8, 10],
	[4, 4, 4, 4, 4, 4], [0, 2, 4, 6, 8, 10]));
pass.leftX[2] = 3.9;
pass.leftY[2] = 3;
assert.equal(SHORE.weldPass(0.5), 1, 'the pass welds the only contact');
assert.equal(SHORE.weldPass(0.5), 0, 'a welded loop has no contact left');

// cross-reach weld: a node resting on another loop's bank splits it and shares one junction id
const reachA = identifiedReach(
	[0, 0, 0, 0, 0, 0], [0, 2, 4, 6, 8, 10],
	[4, 4, 4, 4, 4, 4], [0, 2, 4, 6, 8, 10]);
const reachB = identifiedReach(
	[8, 8, 8, 8, 8, 8], [0, 2, 4, 6, 8, 10],
	[12, 12, 12, 12, 12, 12], [0, 2, 4, 6, 8, 10]);
assert.equal(SHORE.commit({ reaches: [reachA, reachB] }), true, 'two parallel loops commit together');
reachA.rightX[2] = 7.9;
reachA.rightY[2] = 3;
const cornersA = [reachA.idL[0], reachA.idR[0], reachA.idL[reachA.n - 1], reachA.idR[reachA.n - 1]];
const cornersB = [reachB.idL[0], reachB.idR[0], reachB.idL[reachB.n - 1], reachB.idR[reachB.n - 1]];
const cross = SHORE.weld(0, 1, 2, 0.5);
assert.equal(cross.applied, true, 'a node resting on a foreign loop welds');
assert.equal(cross.split, true);
assert.equal(reachA.n, 6, 'the mover loop keeps its station count');
assert.equal(reachB.n, 7, 'the foreign loop gains the split station');
assert.equal(reachA.rightX[2], 8, 'the mover lands on the foreign bank');
assert.equal(reachA.rightY[2], 3);
assert.equal(reachB.leftX[2], 8, 'the foreign bank splits at the projection');
assert.equal(reachB.leftY[2], 3);
assert.equal(reachA.idR[2], reachB.idL[2], 'both loops share one junction id');
assert.equal(reachA.samples.length, 6, 'the mover loop only repositions its section');
assert.equal(reachB.samples.length, 7, 'the foreign loop gains a section');
assert.equal(reachB.samples[2].load, 0, 'the foreign split section starts without load');
assert.deepEqual([reachA.idL[0], reachA.idR[0], reachA.idL[reachA.n - 1], reachA.idR[reachA.n - 1]],
	cornersA, 'mover cross-section corner ids survive');
assert.deepEqual([reachB.idL[0], reachB.idR[0], reachB.idL[reachB.n - 1], reachB.idR[reachB.n - 1]],
	cornersB, 'foreign cross-section corner ids survive');
assert.equal(SHORE.crosses(reachA), false, 'mover loop stays crossing-free');
assert.equal(SHORE.crosses(reachB), false, 'foreign loop stays crossing-free');

// a cross-reach snap adopts the foreign vertex id and leaves that loop untouched
const snapA = identifiedReach(
	[0, 0, 0, 0, 0, 0], [0, 2, 4, 6, 8, 10],
	[4, 4, 4, 4, 4, 4], [0, 2, 4, 6, 8, 10]);
const snapB = identifiedReach(
	[8, 8, 8, 8, 8, 8], [0, 2, 4, 6, 8, 10],
	[12, 12, 12, 12, 12, 12], [0, 2, 4, 6, 8, 10]);
assert.equal(SHORE.commit({ reaches: [snapA, snapB] }), true, 'the snap fixture commits together');
snapA.rightX[2] = 7.9;
snapA.rightY[2] = 4;
const bVertex = snapB.idL[2];
const crossSnap = SHORE.weld(0, 1, 2, 0.5);
assert.equal(crossSnap.applied, true, 'a near-vertex contact across loops welds');
assert.equal(crossSnap.snapped, true);
assert.equal(crossSnap.split, false);
assert.equal(snapA.n, 6, 'the mover loop keeps its stations');
assert.equal(snapB.n, 6, 'a snap does not split the foreign loop');
assert.equal(snapA.rightX[2], 8, 'the mover lands exactly on the foreign vertex');
assert.equal(snapA.rightY[2], 4);
assert.equal(snapA.idR[2], bVertex, 'the foreign vertex id survives the merge');
assert.equal(snapA.samples.length, 6, 'no mover section is inserted');
assert.equal(snapB.samples.length, 6, 'no foreign section is inserted');
assert.equal(SHORE.crosses(snapA), false, 'snapped mover loop stays crossing-free');
assert.equal(SHORE.crosses(snapB), false, 'foreign loop stays crossing-free');

// length adaptation: a span outside [min, max] splits once per pass at a bounded midpoint,
// a short span folds away with its load — pinned cross-sections and shared nodes never move
{
	// both long straight spans split once; the halves this pass created wait for the next
	const split = installReach(
		identifiedReach([0, 0, 0], [0, 8, 16], [4, 4, 4], [0, 8, 16]));
	assert.equal(SHORE.spacingPass(), 2, 'each original long span splits exactly once');
	assert.equal(split.n, 5, 'one station per split, none re-split within the pass');
	// the chain-tail tangent fallback shifts the last midpoint off centre — same as splitSpan
	assert.deepEqual([...split.leftY], [0, 4, 8, 11.75, 16], 'bounded midpoints land on the corridor');
	assert.equal(split.leftY[0], 0, 'the source cross-section stays pinned');
	assert.equal(split.leftY[split.n - 1], 16, 'the map-exit cross-section stays pinned');
	assert.equal(SHORE.spacingPass(), 4, 'the next pass splits the still-long halves');
	assert.equal(SHORE.spacingPass(), 0, 'spans inside [min, max] need no work');

	// a short span folds away; the consumed load splits across the survivors by arc ratio
	const fold = installReach(
		identifiedReach([0, 0, 0, 0], [0, 0.4, 2, 4], [4, 4, 4, 4], [0, 0.4, 2, 4]));
	fold.samples[1].load = 7;
	assert.equal(SHORE.spacingPass(), 1, 'the short edge folds once');
	assert.deepEqual([...fold.leftY], [0, 2, 4], 'the interior station is gone');
	assert.equal(fold.leftY[0], 0, 'the source cross-section stays pinned');
	assert.equal(fold.leftY[fold.n - 1], 4, 'the map-exit cross-section stays pinned');
	assert.ok(Math.abs(fold.samples[0].load - 5.6) < 1e-9, 'the nearer survivor keeps the larger arc share');
	assert.ok(Math.abs(fold.samples[1].load - 1.4) < 1e-9, 'the farther survivor keeps the rest');
	assert.equal(SHORE.spacingPass(), 0, 'the folded corridor is stable');

	// a short span at the exit folds only the interior station
	const end = installReach(
		identifiedReach([0, 0, 0, 0], [0, 2, 4, 4.4], [4, 4, 4, 4], [0, 2, 4, 4.4]));
	assert.equal(SHORE.spacingPass(), 1, 'the interior fold fires at the exit end');
	assert.deepEqual([...end.leftY], [0, 2, 4.4], 'the pinned exit never moves');

	// a station whose node id appears elsewhere is a junction node: the length pass skips it
	const junction = installReach(
		identifiedReach([0, 0, 0, 0, 0], [0, 2, 2.4, 4, 6], [4, 4, 4, 4, 4], [0, 2, 2.4, 4, 6]));
	junction.idL[1] = junction.idR[0];
	junction.idR[2] = junction.idL[3];
	assert.equal(SHORE.spacingPass(), 0, 'both fold candidates carry shared node ids');
	assert.equal(junction.n, 5, 'no junction station is consumed');

	// a fold whose survivors already share a node id fuses the pair instead: the survivor
	// keeps the shared node's side labels and position, and the pooled load transfers once
	const fuse = installReach(
		identifiedReach([0, 0, 0, 0, 0], [0, 1, 1.4, 1, 3], [4, 4, 4, 4, 4], [0, 1, 1.4, 1, 3]));
	const shared = fuse.idL[3];
	fuse.idL[1] = shared;
	fuse.samples[2].load = 6;
	fuse.samples[3].load = 2;
	assert.equal(SHORE.spacingPass(), 1, 'the spike folds and fuses in one op');
	assert.deepEqual([...fuse.leftY], [0, 1, 3], 'the shared node survives with its position');
	assert.equal(fuse.idL[1], shared, 'the surviving side labels carry the node');
	assert.ok(Math.abs(fuse.samples[1].load - 8) < 1e-9, 'both consumed loads pool at the survivor');
	assert.equal(SHORE.spacingPass(), 0, 'the fused corridor is stable');

	// a fuse that would consume the pinned exit is refused outright
	const stuck = installReach(
		identifiedReach([0, 0, 0, 0], [0, 1, 1.4, 1], [4, 4, 4, 4], [0, 1, 1.4, 1]));
	stuck.idL[1] = stuck.idL[3];
	assert.equal(SHORE.spacingPass(), 0, 'no fold may eat the pinned end');
	assert.equal(stuck.n, 4, 'topology untouched');
}

// crossing sweep: proper segment crossings split at the intersection and merge into shared
// junction nodes; endpoint hits stay with the weld and wall-to-wall contact is never split
{
	// a corridor pair crossing mid-edge (no node within weld range) becomes junctions; the
	// paired split leaves the opposite bank's crossing as node-on-edge contact for the weld
	const x1 = identifiedReach([6, 6, 6, 6, 6], [0, 2, 4, 6, 8], [10, 10, 10, 10, 10], [0, 2, 4, 6, 8]);
	const x2 = identifiedReach([3, 7, 9, 13], [3, 3, 3, 3], [3, 7, 9, 13], [7, 7, 7, 7]);
	assert.equal(SHORE.commit({ reaches: [x1, x2] }), true, 'the crossing pair installs');
	assert.equal(SHORE.sweepPass(), 2, 'mid-edge crossings split and merge into junctions');
	assert.equal(SHORE.weldPass(SHORE.WELD), 2, 'the paired sibling nodes merge through the weld');
	assert.equal(SHORE.sweepPass(), 0, 'nothing strict survives weld and sweep');
	assert.equal(x1.n, 7, 'the vertical corridor gains one station per swept crossing');
	assert.equal(x2.n, 6, 'the horizontal corridor gains one paired station per swept crossing');
	assert.equal(SHORE.crosses(x1), false, 'the split corridor stays crossing-free');
	assert.equal(SHORE.crosses(x2), false, 'the split corridor stays crossing-free');
	let shared = 0;
	for (let i = 0; i < x1.n; i++) {
		for (let k = 0; k < x2.n; k++) {
			if (x1.idL[i] === x2.idL[k] || x1.idL[i] === x2.idR[k]) shared++;
			if (x1.idR[i] === x2.idL[k] || x1.idR[i] === x2.idR[k]) shared++;
		}
	}
	assert.equal(shared, 4, 'four junction ids, each carried by both corridors');

	// endpoint hits stay with the node-on-edge weld: the sweep splits only proper crossings
	const e1 = identifiedReach([6, 6, 6, 6], [0, 2, 4, 6], [10, 10, 10, 10], [0, 2, 4, 6]);
	const e2 = identifiedReach([4, 6, 10, 14], [3, 3, 3, 3], [4, 6, 10, 14], [7, 7, 7, 7]);
	assert.equal(SHORE.commit({ reaches: [e1, e2] }), true, 'the endpoint fixture installs');
	assert.equal(SHORE.sweepPass(), 0, 'node-on-edge contacts are the weld pass, not the sweep');
	assert.equal(e1.n, 4, 'no station inserted on the vertical corridor');
	assert.equal(e2.n, 4, 'no station inserted on the horizontal corridor');

	// wall-to-wall contact (coincident parallel banks) is never split
	const w1 = identifiedReach([0, 0, 0, 0], [0, 2, 4, 6], [4, 4, 4, 4], [0, 2, 4, 6]);
	const w2 = identifiedReach([4, 4, 4, 4], [0, 2, 4, 6], [8, 8, 8, 8], [0, 2, 4, 6]);
	assert.equal(SHORE.commit({ reaches: [w1, w2] }), true, 'the parallel fixture installs');
	assert.equal(SHORE.sweepPass(), 0, 'parallel overlap is wall-to-wall contact');
	assert.equal(w1.n, 4, 'the touching corridor keeps its stations');
	assert.equal(w2.n, 4, 'the touching corridor keeps its stations');

	// a self-crossing left behind by a bad move splits at the intersection and joins into
	// one shared node on the loop itself
	const loop = installReach(
		identifiedReach([0, 0, 0, 0, 0], [0, 2, 4, 6, 8], [4, 4, 4, 4, 4], [0, 2, 4, 6, 8]));
	loop.leftX[1] = 2;
	loop.leftY[1] = 1;
	loop.leftX[2] = 4;
	loop.leftY[2] = 3;
	loop.leftX[3] = 5;
	loop.leftY[3] = 0;
	assert.equal(SHORE.crosses(loop), true, 'the mutated loop really self-crosses');
	assert.equal(SHORE.sweepPass(), 2, 'both self-crossings resolve in one pass');
	assert.equal(SHORE.crosses(loop), false, 'no strict self-crossing survives');
	assert.equal(SHORE.sweepPass(), 0, 'the joined loop is stable');
	assert.equal(loop.n, 9, 'each crossing adds one station to the loop');
	let joined = false;
	for (let i = 0; i < loop.n && !joined; i++) {
		const id = loop.idL[i];
		let seen = 0;
		for (let k = 0; k < loop.n; k++) {
			if (loop.idL[k] === id) seen++;
			if (loop.idR[k] === id) seen++;
		}
		if (seen > 1) joined = true;
	}
	assert.ok(joined, 'the crossing becomes a shared node on the loop');
}

// a hairpin wider than its bend radius expands into a self-crossing corridor:
// seed keeps it and joins the pinches instead of dropping the whole river
function seedWideHairpin() {
	const samples = [];
	for (let x = -10; x <= 0; x += 2) samples.push({ x, y: 0, w: 5 });
	for (let a = -60; a <= 90; a += 30) {
		const rad = a * Math.PI / 180;
		samples.push({ x: 1.5 * Math.cos(rad), y: 1.5 + 1.5 * Math.sin(rad), w: 5 });
	}
	for (let x = -2; x >= -10; x -= 2) samples.push({ x, y: 3, w: 5 });
	CURVE.updateNormals(samples);
	const seeded = SHORE.seed({ reaches: [{ id: 3, discharge: 0.02, roughness: 0.04, samples }] }, 0);
	assert.ok(seeded, 'the wide hairpin seeds');
	assert.equal(seeded.reaches.length, 1, 'a self-crossing expansion is not dropped');
	assert.equal(SHORE.crosses(seeded.reaches[0]), false, 'seed joins the pinches before commit');
	assert.equal(SHORE.findCrossing(seeded.reaches), null, 'no proper crossing survives seed');
}
seedWideHairpin();
// Cached distance must never survive a tolerance change, enough cumulative motion, or
// topology changes. Count actual scans rather than assuming an idle pass ran cheaply.
{
	const reach = installReach(identifiedReach([0, 0, 0], [0, 4, 8], [8, 8, 8], [0, 4, 8]));
	const originalWeld = SHORE.weld;
	let scans = 0;
	SHORE.weld = function (...args) { scans++; return originalWeld.apply(this, args); };
	try {
		SHORE.weldPass(0.5);
		assert.equal(scans, 2, 'initial pass measures both sides');
		scans = 0;
		SHORE.weldPass(0.5);
		assert.equal(scans, 0, 'far sides are skipped');
		SHORE.weldPass(0.6);
		assert.equal(scans, 2, 'changing tolerance invalidates far measurements');
		scans = 0;
		SHORE.weldStepMax = 0.13;
		SHORE.weldPass(0.6);
		assert.equal(scans, 0, 'one small movement does not consume slack');
		SHORE.weldStepMax = 0.13;
		SHORE.weldPass(0.6);
		assert.equal(scans, 2, 'cumulative movement forces a scan');
		scans = 0;
		assert.ok(SHORE.commit({ reaches: [reach] }));
		SHORE.weldPass(0.6);
		assert.equal(scans, 2, 'committing a scene invalidates measurements');
		scans = 0;
		SHORE.weld(0, 0, 1, 0.1);
		SHORE.weldPass(0.6);
		assert.equal(scans, 3, 'direct weld with another tolerance invalidates measurements');
	} finally {
		SHORE.weld = originalWeld;
	}
}
console.log('shore_geometry_fixtures=pass');
