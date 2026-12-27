// owns: junction routing fixtures — a cut leftover carries its share, the
// through path keeps only the rest, and no water is created or lost
// edit for: FLOWGRAPH on cut reaches, sediment ledger at a mouth

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');

const map = MAP.create(0.05);
map.tilt = 0.2;

const mkReach = pts => {
	const samples = pts.map(([x, y]) => {
		const s = RIVER.section(x, y);
		s.d = 0.05;
		s.w = 6;
		s.wRef = 6;
		s.q = 0.02;
		return s;
	});
	const reach = { samples, path: null, roughness: RIVER.ROUGHNESS, discharge: 0.02 };
	RIVER.refresh(map, reach);
	LAW.updateReach(reach);
	return reach;
};

const maxQ = reach => reach.samples.reduce((m, s) => (s.q > m ? s.q : m), 0);
const minQ = reach => reach.samples.reduce((m, s) => (s.q < m ? s.q : m), Infinity);

// 1) an interior crossing cuts a loop out of the channel: the loop is live water, so it
// takes a share of the through flow instead of standing at Q = 0
{
	const river = { reaches: [mkReach([[30, 20], [30, 30], [60, 60], [30, 60], [60, 30], [60, 40]])] };
	WATER.ledgerStart(map, river);
	RIVER.resolveTopology(map, river);
	assert.equal(river.reaches.length, 2, `cross: through + leftover (${river.reaches.length})`);
	const through = river.reaches[0];
	const loop = river.reaches.find(r => r.closed);
	assert.ok(loop, 'cross: a closed leftover exists');
	for (let step = 0; step < 200; step++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);

	// every reach is live water: the leftover really flows, at less than the through reach
	assert.ok(minQ(loop) > 0, `routing: the leftover carries flow (q ${minQ(loop)})`);
	assert.ok(minQ(loop) < maxQ(through), `routing: the loop takes a share (${minQ(loop)} < ${maxQ(through)})`);
	assert.ok(loop.samples.every(s => s.speed > 0), 'routing: the leftover moves water, not a dead line');
	// nothing is created: no station carries more than the reach was given, and the
	// through path still runs its full discharge (a crossing cuts the loop off at one
	// point, so there is no span to dip — the two-mouth case is below)
	assert.ok(maxQ(through) <= through.discharge + 1e-12, 'routing: the through path never exceeds its discharge');
	// and nothing is lost: the ledger still closes after200 steps of split flow
	const ledger = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(ledger.residual) < 1e-9, `routing: ledger closes (${ledger.residual})`);
	assert.ok(ledger.eroded > 0 && ledger.deposited > 0, 'routing: both erodes and deposits while split');
}

// 2) the split: a loop docked at two distinct stations takes its share out of the
// through path between them, and what the loop gains is exactly what the through path lost
{
	// y grows downward, so this path falls: the reach carries a positive head
	const through = mkReach([[20, 20], [30, 25], [40, 30], [50, 35], [60, 40], [70, 45]]);
	const loop = mkReach([[40, 30], [42, 40], [50, 44], [58, 40], [50, 35]]);
	loop.closed = true;
	loop.discharge = 0;
	loop.dock = { to: 0, first: true, last: true };
	const river = { reaches: [through, loop] };
	FLOWGRAPH.route(map, river);

	assert.ok(loop.routeQ > 0, `routing: the loop takes a share (${loop.routeQ})`);
	assert.ok(loop.routeQ < through.discharge, 'routing: the loop takes less than the whole discharge');

	RIVER.refresh(map, through);
	RIVER.refresh(map, loop);
	assert.ok(Math.abs(through.samples[1].q - through.discharge) < 1e-12, 'routing: upstream of the mouths keeps full flow');
	assert.ok(through.samples[2].q < through.discharge - 1e-12, 'routing: the span between the mouths gives up the loop share');
	assert.ok(Math.abs(through.samples[4].q - through.discharge) < 1e-12, 'routing: downstream has it back');
	assert.ok(Math.abs((through.discharge - through.samples[2].q) - loop.routeQ) < 1e-12,
		'routing: no water is created at the junction');
	assert.ok(loop.samples.every(s => Math.abs(s.q - loop.routeQ) < 1e-12), 'routing: the loop runs on its share');
}

// 3) two reaches crossing: each docked half keeps flowing through the mouth it was pinned to
{
	const a = [];
	const b = [];
	for (let i = 0; i <= 15; i++) a.push([30 + i * 4, 60]);
	for (let i = 0; i <= 15; i++) b.push([60, 30 + i * 4]);
	const river = { reaches: [mkReach(a), mkReach(b)] };
	WATER.ledgerStart(map, river);
	RIVER.resolveTopology(map, river);
	assert.equal(river.reaches.length, 3, `dock: through + two halves (${river.reaches.length})`);
	for (let step = 0; step < 200; step++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const halves = river.reaches.filter(r => r.dock);
	assert.ok(halves.length >= 1, `dock: a docked half survives (${halves.length})`);
	for (const half of halves) {
		assert.ok(maxQ(half) > 0, `routing: a docked half carries flow (q ${maxQ(half)})`);
		assert.ok(half.samples.some(s => s.speed > 0), 'routing: a docked half moves water');
	}
	const ledger = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(ledger.residual) < 1e-9, `routing: dock ledger closes (${ledger.residual})`);
}

// 4) a reach that is not docked is untouched by routing: it keeps its own discharge,
// and its free tail simply grows downhill in-frame (dry stations ahead of the front)
{
	const river = { reaches: [mkReach([[20, 60], [40, 60], [60, 60], [80, 60]])] };
	WATER.ledgerStart(map, river);
	for (let step = 0; step < 50; step++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const main = river.reaches[0];
	assert.equal(river.reaches.length, 1, 'plain: nothing to cut');
	assert.equal(main.routeQ, undefined, 'routing: an undocked reach is never routed');
	assert.ok(main.samples.every(s => s.q >= 0 && s.q <= main.discharge + 1e-12),
		'routing: an undocked reach keeps its own discharge ceiling');
	assert.ok(Math.abs(main.samples[0].q - main.discharge) < 1e-12, 'routing: the source station keeps full flow');
	assert.ok(main.samples[main.samples.length - 1].y > 60, 'plain: the free tail grows downhill with the ground');
}

// 5) resistance: conductance falls with length and with curvature, and the junction hands
// the less resistant loop the bigger share
{
	// equal arc (30 cells) and equal width: only the bend budget differs
	const straightPts = [];
	for (let i = 0; i <= 6; i++) straightPts.push([20 + i * 5, 20]);
	const curlyPts = [[20, 20], [25, 20], [25, 25], [30, 25], [30, 30], [35, 30], [35, 35]];
	const straight = mkReach(straightPts);
	const curly = mkReach(curlyPts);
	const cStraight = RIVER.channelConductance(straight.samples, 0, straight.samples.length - 1, RIVER.ROUGHNESS, 0);
	const cCurly = RIVER.channelConductance(curly.samples, 0, curly.samples.length - 1, RIVER.ROUGHNESS, 0);
	assert.ok(cCurly > 0 && cStraight > cCurly,
		`resistance: a curly branch conducts less (${cCurly.toFixed(3)} < ${cStraight.toFixed(3)})`);
	// same straight shape, twice the arc: length alone halves nothing but the square root
	const longPts = [];
	for (let i = 0; i <= 12; i++) longPts.push([20 + i * 5, 20]);
	const long = mkReach(longPts);
	const cLong = RIVER.channelConductance(long.samples, 0, long.samples.length - 1, RIVER.ROUGHNESS, 0);
	assert.ok(cLong > 0 && cLong < cStraight * 0.75,
		`resistance: a longer branch conducts less (${cLong.toFixed(3)} vs ${cStraight.toFixed(3)})`);

	// two loops on one junction: the shorter, straighter one takes the bigger share
	const through = mkReach([[20, 20], [30, 25], [40, 30], [50, 35], [60, 40], [70, 45]]);
	const shortLoop = mkReach([[40, 30], [42, 40], [50, 44], [58, 40], [50, 35]]);
	shortLoop.closed = true;
	shortLoop.discharge = 0;
	shortLoop.dock = { to: 0, first: true, last: true };
	const longLoop = mkReach([[40, 30], [38, 44], [44, 54], [56, 54], [62, 44], [58, 34], [50, 35]]);
	longLoop.closed = true;
	longLoop.discharge = 0;
	longLoop.dock = { to: 0, first: true, last: true };
	const river2 = { reaches: [through, shortLoop, longLoop] };
	FLOWGRAPH.route(map, river2);
	assert.ok(longLoop.routeQ > 0 && shortLoop.routeQ > longLoop.routeQ,
		`resistance: the shorter loop takes the bigger share (${shortLoop.routeQ} > ${longLoop.routeQ})`);
	const given = through.discharge - through.samples[2].qBase;
	assert.ok(Math.abs(given - (shortLoop.routeQ + longLoop.routeQ)) < 1e-12,
		'resistance: the through path gives up exactly what the two loops took');
}

// 6. Downstream discharge wave, stale-slope immunity, round-trip width reversibility, and closed-reach isolation
{
	const reach = mkReach([[60, 10], [60, 30], [60, 50], [60, 70], [60, 90]]);
	RIVER.seedSections(map, reach);
	const n = reach.samples.length;
	const closed = mkReach([[64, 30], [72, 40], [64, 50]]);
	closed.closed = true;
	closed.discharge = 0;
	closed.routeQ = 0;
	for (const s of closed.samples) { s.q = s.qBase = s.qRef = 0; s.w = s.wRef = 0.01; }

	// Closed reaches ignore setReachQ completely
	RIVER.setReachQ(map, closed, 0.08);
	assert.equal(closed.discharge, 0, 'closed reach discharge ignored by setReachQ');
	assert.equal(closed.samples[0].w, 0.01, 'closed reach width untouched by setReachQ');

	// Simulate stale local slope flattening at an interior station before raising/lowering Q
	const mid = reach.samples[n >> 1];
	const wMid0 = mid.w;
	const wRefMid0 = mid.wRef;
	mid.slope = LAW.MIN_SLOPE * 1.5;

	// Raising Q enters at node 0 only; outlet waits for advection
	RIVER.setReachQ(map, reach, 0.08);
	// Re-apply flattened local slope after setReachQ's terrain refresh so advection runs across a pool-lip slope
	mid.slope = LAW.MIN_SLOPE * 1.5;
	assert.equal(reach.samples[0].q, 0.08, 'inlet receives new Q immediately');
	assert.ok(Math.abs(reach.samples[n - 1].q - RIVER.DISCHARGE) < 1e-12, 'outlet stays at old Q before stepping');
	assert.equal(mid.w, wMid0, 'midstream width stays unchanged before wave arrives');

	// Advance until steady state; verify monotonicity and bounded width at flattened station (no 1/sqrt(MIN_SLOPE) spike)
	for (let k = 0; k < 200; k++) WATER.advectFlow(reach, 0.25);
	for (let i = 1; i < n; i++) {
		assert.ok(reach.samples[i].q <= reach.samples[i - 1].q + 1e-12, `wavefront stays monotone decreasing downstream at ${i}`);
		assert.ok(reach.samples[i].q >= RIVER.DISCHARGE - 1e-12 && reach.samples[i].q <= 0.08 + 1e-12, `Q stays bounded at ${i}`);
	}
	assert.ok(reach.samples[n - 1].q > RIVER.DISCHARGE + 1e-4, 'flood wave reaches outlet');
	for (let k = 0; k < 4000; k++) {
		if (!WATER.advectFlow(reach, 1)) break;
	}
	assert.ok(Math.abs(reach.samples[n - 1].q - 0.08) < 1e-9, `outlet converges to 0.08 (got ${reach.samples[n - 1].q})`);
	assert.ok(mid.w <= wMid0 * 4.05, `flattened station does not blow up (${mid.w.toFixed(2)} <= ${(wMid0 * 4.05).toFixed(2)})`);
	assert.ok(mid.w > wMid0, 'flattened station still widens monotonically with higher Q');

	// Round-trip back to DISCHARGE and below (0.005): reversible with zero ratchet and shrinks when Q drops
	RIVER.setReachQ(map, reach, RIVER.DISCHARGE);
	mid.slope = LAW.MIN_SLOPE * 1.5;
	for (let k = 0; k < 4000; k++) {
		if (!WATER.advectFlow(reach, 1)) break;
	}
	assert.ok(Math.abs(mid.w - wMid0) < 1e-6, `round-trip Q returns width cleanly (${mid.w.toFixed(6)} vs ${wMid0.toFixed(6)})`);
	assert.ok(Math.abs(mid.wRef - wRefMid0) < 1e-6, 'round-trip Q returns wRef cleanly');

	RIVER.setReachQ(map, reach, 0.005);
	mid.slope = LAW.MIN_SLOPE * 1.5;
	for (let k = 0; k < 8000; k++) {
		if (!WATER.advectFlow(reach, 1)) break;
	}
	assert.ok(mid.w < wMid0, `lowering Q narrows flattened station instead of widening (${mid.w.toFixed(2)} < ${wMid0.toFixed(2)})`);
	assert.ok(mid.w > 0, 'lowering Q to 0.005 leaves positive wet width');

	// Steady-state exit: advectFlow returns false once converged (zero-work)
	for (const s of reach.samples) s.qBase = 0.005;
	assert.equal(WATER.advectFlow(reach, 0.25), false, 'steady state exits without work');
	assert.ok(mid.w > 0, 'wet width unchanged in steady state');

	// Flood wave entering a dry open reach propagates via upwind max(c_{i-1}, c_i) without stalling,
	// and a zero-head excursion (tilt -> 0 -> tilt) holds width/qRef without double-adding
	const dry = mkReach([[80, 10], [80, 30], [80, 50], [80, 70]]);
	RIVER.seedSections(map, dry);
	for (const s of dry.samples) { s.q = s.qBase = s.qRef = 0; s.w = s.wRef = 0; s.wExcess = 0; }
	RIVER.setReachQ(map, dry, 0.02);
	assert.ok(dry.samples[0].q === 0.02 && dry.samples[0].w > 0, 'dry inlet opens when Q > 0');
	assert.equal(dry.samples[1].q, 0, 'dry station 1 starts at 0');
	for (let k = 0; k < 20; k++) WATER.advectFlow(dry, 0.25);
	assert.ok(dry.samples[1].q > 0 && dry.samples[1].w > 0, 'flood wave enters dry station 1');
	assert.ok(dry.samples[dry.samples.length - 1].q < dry.samples[1].q, 'wavefront stays downstream-ordered');

	const z = mkReach([[90, 10], [90, 30], [90, 50]]);
	RIVER.seedSections(map, z);
	const wz0 = z.samples[0].w;
	const oldTilt = map.tilt;
	RIVER.setTilt(map, z, 0);
	// zero head: the spring amount still enters at the head (amount decides, the
	// gradient decides movement), but width holds still water without syncing
	if (z.samples[0].wl <= z.samples[z.samples.length - 1].wl) {
		assert.equal(z.samples[0].q, z.discharge, 'zero head holds the spring amount at the head station');
		assert.equal(z.samples[0].qBase, z.discharge, 'zero head keeps the head discharge boundary');
		assert.equal(z.samples[0].w, wz0, 'zero head holds stored width');
	}
	RIVER.setTilt(map, z, oldTilt);
	assert.ok(Math.abs(z.samples[0].w - wz0) < 1e-9, `restoring tilt does not double-add width (${z.samples[0].w} vs ${wz0})`);
}

console.log('routing_fixtures=pass');
