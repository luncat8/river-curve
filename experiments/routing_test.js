// owns: junction routing fixtures — a cut leftover carries its conductance share, the
// through path keeps only the rest, and no water is created or lost
// edit for: routeFlow, the junction dip, sediment split at a mouth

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

// 2) the junction dip: a loop docked at two distinct stations takes its share out of the
// through path between them, and what the loop gains is exactly what the through path lost
{
	// y grows downward, so this path falls: the reach carries a positive head
	const through = mkReach([[20, 20], [30, 25], [40, 30], [50, 35], [60, 40], [70, 45]]);
	const loop = mkReach([[40, 30], [42, 40], [50, 44], [58, 40], [50, 35]]);
	loop.closed = true;
	loop.discharge = 0;
	loop.dock = { to: 0, first: true, last: true };
	const river = { reaches: [through, loop] };
	RIVER.routeFlow(river);

	assert.ok(loop.routeDone && loop.routeQ > 0, `routing: the loop takes a share (${loop.routeQ})`);
	assert.ok(loop.routeQ < through.discharge, 'routing: the loop takes less than the whole discharge');
	const dips = through.routeDips;
	assert.ok(dips && dips.length === 1, `routing: the through path is dipped once (${dips && dips.length})`);
	assert.equal(dips[0].from, 2, 'routing: the dip starts at the upstream mouth');
	assert.equal(dips[0].to, 2, 'routing: the dip ends before the downstream mouth');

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
	const halves = river.reaches.filter(r => r.closed);
	assert.ok(halves.length >= 1, `dock: a docked half survives (${halves.length})`);
	for (const half of halves) {
		assert.ok(maxQ(half) > 0, `routing: a docked half carries flow (q ${maxQ(half)})`);
		assert.ok(half.samples.some(s => s.speed > 0), 'routing: a docked half moves water');
	}
	const ledger = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(ledger.residual) < 1e-9, `routing: dock ledger closes (${ledger.residual})`);
}

// 4) a reach that is not docked is untouched by routing: it keeps its own discharge
{
	const river = { reaches: [mkReach([[20, 60], [40, 60], [60, 60], [80, 60]])] };
	WATER.ledgerStart(map, river);
	for (let step = 0; step < 50; step++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const main = river.reaches[0];
	assert.equal(river.reaches.length, 1, 'plain: nothing to cut');
	assert.ok(main.samples.every(s => Math.abs(s.q - main.discharge) < 1e-12),
		'routing: an undocked reach keeps its own discharge');
	assert.equal(main.routeQ, undefined, 'routing: an undocked reach is never routed');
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
	RIVER.routeFlow(river2);
	assert.ok(shortLoop.routeMouth && longLoop.routeMouth, 'resistance: both loops dock at the junction');
	assert.ok(shortLoop.routeMouth.share > longLoop.routeMouth.share,
		`resistance: the shorter loop takes the bigger share (${shortLoop.routeMouth.share.toFixed(3)} > ${longLoop.routeMouth.share.toFixed(3)})`);
	const dipped = (through.routeDips || []).reduce((sum, dip) => sum + dip.q, 0);
	assert.ok(Math.abs(dipped - (shortLoop.routeQ + longLoop.routeQ)) < 1e-12,
		'resistance: the through path gives up exactly what the two loops took');
}

console.log('routing_fixtures=pass');
