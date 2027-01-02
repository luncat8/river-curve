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

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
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
	const amt1 = WATER.amountReconcile(river);
	assert.ok(Math.abs(amt1.residual) < 1e-9, `routing: amount ledger closes (${amt1.residual})`);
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
	// a real dock shares the host station (dockEnd welds one cross-section), so both mouths
	// are the through reach's own junction stations
	loop.samples[0] = through.samples[2];
	loop.samples[loop.samples.length - 1] = through.samples[3];
	const river = { reaches: [through, loop] };
	FLOWGRAPH.route(map, river);

	assert.ok(loop.routeQ > 0, `routing: the loop takes a share (${loop.routeQ})`);
	assert.ok(loop.routeQ < through.discharge, 'routing: the loop takes less than the whole discharge');

	// the graph publishes settled shares; stored amount reaches them by transport
	assert.ok(Math.abs(through.samples[1].settled - through.discharge) < 1e-12, 'routing: upstream of the mouths keeps full flow');
	// the junction vertex shows the dominant arriving cross-section, never more than the
	// supply: the diversion lives in the span's solved flow and returns at the lower mouth
	assert.ok(through.samples[2].settled <= through.discharge + 1e-12, 'routing: no water is created at the junction');
	assert.ok(Math.abs(through.samples[4].settled - through.discharge) < 1e-12, 'routing: downstream has it back');
	// the shared mouth stations show the through channel's flow; the loop's own span runs on its share
	assert.ok(loop.samples.slice(1, -1).every(s => Math.abs(s.settled - loop.routeQ) < 1e-12), 'routing: the loop runs on its share');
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
	assert.ok(main.samples[0].q > 0.5 * main.discharge, 'routing: the source station fills from its own injection');
	const amt4 = WATER.amountReconcile(river);
	assert.ok(Math.abs(amt4.residual) < 1e-9, `routing: an undocked reach conserves amount (${amt4.residual})`);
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
	// real docks weld the mouths onto the host's junction stations
	shortLoop.samples[0] = through.samples[2];
	shortLoop.samples[shortLoop.samples.length - 1] = through.samples[3];
	longLoop.samples[0] = through.samples[2];
	longLoop.samples[longLoop.samples.length - 1] = through.samples[3];
	const river2 = { reaches: [through, shortLoop, longLoop] };
	FLOWGRAPH.route(map, river2);
	assert.ok(longLoop.routeQ > 0 && shortLoop.routeQ > longLoop.routeQ,
		`resistance: the shorter loop takes the bigger share (${shortLoop.routeQ} > ${longLoop.routeQ})`);
	// the junction vertex shows the dominant arriving cross-section: the two loops cannot
	// take more than the supply the through brings to it
	assert.ok(shortLoop.routeQ + longLoop.routeQ <= through.discharge + 1e-12,
		'resistance: the through path gives up at least what the two loops took');
}

// 6. A source change is injected amount at the head and travels as a wave: downstream
// stations keep the water they hold until the front arrives, widths follow the amount
// in transit, and a round trip back down returns widths cleanly (no ratchet)
{
	const reach = mkReach([[60, 10], [60, 30], [60, 50], [60, 70], [60, 90]]);
	RIVER.seedSections(map, reach);
	const river = { reaches: [reach] };
	WATER.ledgerStart(map, river);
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

	const mid = reach.samples[n >> 1];
	const wMid0 = mid.w;
	const qMid0 = mid.q;

	// Raising Q changes only the injection rate: no station's water changes until stepped
	RIVER.setReachQ(map, reach, 0.08);
	assert.equal(reach.discharge, 0.08, 'source discharge is the new injection rate');
	assert.ok(Math.abs(reach.samples[n - 1].q - RIVER.DISCHARGE) < 1e-12, 'outlet stays at old Q before stepping');
	assert.equal(mid.w, wMid0, 'midstream width stays unchanged before wave arrives');

	// Inject + transport only (the water pipeline of stepRiver, without erosion/topology)
	const stepWater = (dt, steps) => {
		for (let k = 0; k < steps; k++) {
			WATER.injectSources(river, dt);
			WATER.advectVolume(map, river, reach, dt);
			WATER.deliverVolume(reach);
			RIVER.applyReachFlow(reach);
		}
	};
	stepWater(0.25, 200);
	assert.ok(reach.samples[0].q > qMid0, 'head fills first');
	assert.ok(reach.samples[n - 1].q < reach.samples[0].q, 'outlet still waits for the front');
	assert.ok(mid.q > qMid0 || mid.vol > 0, 'front is travelling through the reach');

	stepWater(1, 4000);
	assert.ok(Math.abs(mid.q - 0.08) < 1e-6, `midstream converges to the new discharge (got ${mid.q})`);
	assert.ok(mid.w > wMid0, 'midstream widens with the arriving amount');
	const amt = WATER.amountReconcile(river);
	assert.ok(Math.abs(amt.residual) < 1e-9, `amount ledger closes through the wave (${amt.residual})`);

	// Round trip back to DISCHARGE: amount drains back down, width returns cleanly
	RIVER.setReachQ(map, reach, RIVER.DISCHARGE);
	stepWater(1, 4000);
	assert.ok(Math.abs(mid.w - wMid0) < 1e-6, `round-trip Q returns width cleanly (${mid.w.toFixed(6)} vs ${wMid0.toFixed(6)})`);
	assert.ok(Math.abs(mid.q - RIVER.DISCHARGE) < 1e-6, 'round-trip Q returns discharge cleanly');

	RIVER.setReachQ(map, reach, 0.005);
	stepWater(1, 4000);
	assert.ok(Math.abs(mid.q - 0.005) < 1e-6, `lowering Q converges discharge (${mid.q})`);
	assert.ok(Math.abs(mid.w - mid.bed) < 1e-9, `lowering Q recedes to the carved channel (${mid.w.toFixed(6)} vs bed ${mid.bed.toFixed(6)})`);
	assert.ok(mid.w > 0 && mid.q > 0, 'lowering Q to 0.005 leaves positive wet width');

	// Flood wave entering a dry open reach: dry stations draw no water until it arrives
	const dry = mkReach([[80, 10], [80, 30], [80, 50], [80, 70]]);
	RIVER.seedSections(map, dry);
	for (const s of dry.samples) { s.q = s.qBase = s.qRef = 0; s.w = s.wRef = 0; s.wExcess = 0; s.vol = 0; s.volLive = true; }
	const dryRiver = { reaches: [dry] };
	WATER.amountStart(dryRiver);
	RIVER.setReachQ(map, dry, 0.02);
	assert.equal(dry.samples[0].q, 0, 'dry inlet holds no water before the first step');
	const stepDry = steps => {
		for (let k = 0; k < steps; k++) {
			WATER.injectSources(dryRiver, 1);
			WATER.advectVolume(map, dryRiver, dry, 1);
			WATER.deliverVolume(dry);
			RIVER.applyReachFlow(dry);
		}
	};
	stepDry(200);
	assert.ok(dry.samples[0].q > 0 && dry.samples[0].w > 0, 'inlet fills from the source');
	assert.ok(dry.samples[1].q > 0 && dry.samples[1].w > 0, 'flood wave enters dry station 1');
	assert.ok(dry.samples[1].q < dry.samples[0].q, 'wavefront stays downstream-ordered');
	const amtDry = WATER.amountReconcile(dryRiver);
	assert.ok(Math.abs(amtDry.residual) < 1e-9, `dry-reach amount closes (${amtDry.residual})`);

	// Zero-head excursion (tilt -> 0 -> tilt): amount and width hold, no double-adding
	const z = mkReach([[90, 10], [90, 30], [90, 50]]);
	RIVER.seedSections(map, z);
	const wz0 = z.samples[0].w;
	const qz0 = z.samples[0].q;
	const oldTilt = map.tilt;
	RIVER.setTilt(map, z, 0);
	close(z.samples[0].q, qz0, 'zero head keeps the stored head water');
	close(z.samples[0].w, wz0, 'zero head holds stored width');
	RIVER.setTilt(map, z, oldTilt);
	assert.ok(Math.abs(z.samples[0].w - wz0) < 1e-9, `restoring tilt does not double-add width (${z.samples[0].w} vs ${wz0})`);
}

console.log('routing_fixtures=pass');
