// owns: water-amount (vol) contracts — pulse circulation, seam neutrality, dry-out, hold, split sums
// edit for: pulse timing, wrap combinations, stored-amount accounting
// usage: node experiments/water_amount_test.js
// the DOM source fixture (add/remove/slider) lives in dom_smoke.js; this file covers
// the headless amount ledger those controls drive.
const assert = require('node:assert/strict');
const MAP = global.MAP = require('../map.js');
const LAW = global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = global.RIVER = require('../river.js');
const FLOWGRAPH = global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

const run = (map, river, steps) => {
	for (let t = 0; t < steps; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	return river;
};
const springOf = river => river.reaches.find(r => FLOWGRAPH.isSpring(r));
const closeAmt = (river, label) => {
	const rec = WATER.amountReconcile(river);
	const scale = Math.max(1, Math.abs(rec.spring));
	assert.ok(Math.abs(rec.residual) < 1e-9 * scale, `${label}: amount residual ${rec.residual}`);
	return rec;
};

// the acceptance pulse: default scene, source max for a few seconds then zero; the
// stored amount must travel downhill, cross the Y seam, and keep circulating with
// the ledger exact — never vanish, never balloon
{
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	map.wrapX = true;
	map.wrapY = true;
	MAP.generate(map, 7, 0.1, 16);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	WATER.seedSediment(river);
	const spring = springOf(river);
	assert.ok(spring, 'boot reach is a spring');
	RIVER.setReachQ(map, spring, 0);
	WATER.ledgerStart(map, river);
	const stored0 = WATER.storedVolume(river);
	const Q = 0.08;
	RIVER.setReachQ(map, spring, Q);
	for (let t = 0; t < 300; t++) {
		WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		assert.equal(FLOWGRAPH.lost, 0, `pulse on step ${t}: graph loses nothing`);
	}
	closeAmt(river, 'pulse on');
	assert.ok(Math.abs(FLOWGRAPH.total - Q) < 1e-9, `graph total equals the live spring: ${FLOWGRAPH.total}`);
	assert.ok(Math.abs(WATER.amount.spring - Q * 0.25 * 300) < 1e-9, `injected amount is exact: ${WATER.amount.spring}`);
	assert.equal(WATER.amount.exported, 0, 'a wrapped map exports no water');
	const storedOn = WATER.storedVolume(river);
	assert.ok(storedOn > stored0 + 5, `stored amount rises while injecting: ${stored0} -> ${storedOn}`);
	// the self-meeting split may have retired the boot object: switch off the live piece
	RIVER.setReachQ(map, springOf(river), 0);
	// seam crossing is measured at the front, not the single wettest station: junction
	// pooling mixes a loop's profile, so the maximum wanders while the front laps on —
	// what must hold is water beyond the seam, sustained, while total moved keeps growing
	const seamVolNow = () => {
		let v = 0;
		for (const r of river.reaches) for (const s of r.samples) if (s.y >= map.ny) v += s.vol || 0;
		return v;
	};
	const seamOn = seamVolNow();
	assert.ok(seamOn > 1, `the pulse front crossed the Y seam while injecting: seam volume ${seamOn.toFixed(3)}`);
	const movedOn = WATER.amount.moved;
	let seamMin = Infinity;
	for (let t = 0; t < 3000; t++) {
		WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		if (t % 250 === 249) seamMin = Math.min(seamMin, seamVolNow());
	}
	closeAmt(river, 'pulse off');
	assert.equal(FLOWGRAPH.total, 0, 'the graph total falls to zero with the source');
	assert.ok(Math.abs(WATER.amount.spring - Q * 0.25 * 300) < 1e-9, 'no fresh amount after switch-off');
	assert.equal(WATER.amount.exported, 0, 'the pulse never leaves the wrapped map');
	const storedOff = WATER.storedVolume(river);
	assert.ok(Math.abs(storedOff - storedOn) < 1e-6, `stored amount conserved after switch-off: ${storedOn} -> ${storedOff}`);
	assert.ok(seamMin > 1, `water keeps circulating past the seam: least seam volume ${seamMin.toFixed(3)}`);
	assert.ok(WATER.amount.moved - movedOn > 3 * storedOn,
		`the pulse keeps moving around the loop: moved ${movedOn.toFixed(1)} -> ${WATER.amount.moved.toFixed(1)}`);
	let maxQ = 0;
	for (const r of river.reaches) for (const s of r.samples) maxQ = Math.max(maxQ, s.q);
	assert.ok(maxQ < 1.5 * Q, `no ballooning discharge: ${maxQ}`);
	const rec = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(rec.residual) < 1e-8, `sediment ledger closes: ${rec.residual}`);
	console.log('ok   pulse circulates across the seam with exact amount');
}

// wrap is never special: the same pulse on the four wrap combinations keeps its
// amount everywhere; only the axis that exists can be crossed or exited
for (const [wx, wy] of [[true, true], [true, false], [false, true], [false, false]]) {
	const map = MAP.create(0.05, 32, 64);
	map.tilt = 0.2;
	map.wrapX = wx;
	map.wrapY = wy;
	MAP.generate(map, 7, 0.1, 16);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	WATER.seedSediment(river);
	const spring = springOf(river);
	RIVER.setReachQ(map, spring, 0);
	WATER.ledgerStart(map, river);
	RIVER.setReachQ(map, spring, 0.08);
	run(map, river, 150);
	RIVER.setReachQ(map, spring, 0);
	run(map, river, 1500);
	const rec = closeAmt(river, `wrap ${wx}/${wy}`);
	assert.ok(rec.stored > 0, `wrap ${wx}/${wy}: water persists or exits by the ledger, stored ${rec.stored}`);
	if (wy) assert.equal(rec.exported, 0, `wrapY ${wx}: nothing exits a Y-wrapped map`);
	assert.ok(river.reaches.length < 12, `wrap ${wx}/${wy}: reach count bounded (${river.reaches.length})`);
	console.log(`ok   pulse amount closes on wrapX=${wx} wrapY=${wy}`);
}

// a single unjunctioned reach: injection is exact, and switching the source off
// dries it by transport within the wave time; a dry channel never grows again
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 4, RIVER.BAND));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const reach = river.reaches[0];
	run(map, river, 300);
	const wetStored = WATER.storedVolume(river);
	assert.ok(wetStored > 0, 'single reach holds its seeded water');
	RIVER.setReachQ(map, reach, 0);
	const in0 = WATER.amount.spring;
	run(map, river, 1);
	assert.equal(WATER.amount.spring, in0, 'single reach injects nothing once off');
	let dry = false;
	for (let t = 0; t < 6000 && !dry; t++) {
		run(map, river, 1);
		dry = WATER.storedVolume(river) < 1e-3 * wetStored;
	}
	assert.ok(dry, 'single reach dries by transport after source zero');
	closeAmt(river, 'single reach dry-out');
	const nDry = reach.samples.length;
	const reachCount = river.reaches.length;
	run(map, river, 300);
	assert.equal(reach.samples.length, nDry, 'a dry channel does not grow');
	assert.equal(river.reaches.length, reachCount, 'no new reaches from a dry channel');
	console.log('ok   single reach dries by transport and stays dry');
}

// hold, not drain: a settled tail on a wrapped map loses nothing over a long run;
// the graph total stays at the spring and the stored amount stays bounded
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 6, RIVER.BAND));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 2000);
	const storedMid = WATER.storedVolume(river);
	const springMid = WATER.amount.spring;
	for (let t = 0; t < 4000; t++) {
		run(map, river, 1);
		assert.ok(Math.abs(FLOWGRAPH.total - river.reaches[0].discharge) < 1e-9, `hold step ${t}: graph total grows`);
	}
	assert.equal(WATER.amount.exported, 0, 'a settled wrapped tail exports nothing');
	closeAmt(river, 'hold');
	const storedEnd = WATER.storedVolume(river);
	assert.ok(Math.abs((storedEnd - storedMid) - (WATER.amount.spring - springMid)) < 1e-9, `held growth is exactly the injection: ${storedMid} -> ${storedEnd}`);
	console.log('ok   settled tail holds its water indefinitely');
}

// a junction split sums to the outflow: the downstream cut piece carries its routed
// share at steady state (the divert must not double-count the landing outflow)
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.heights.fill(0);
	const hostCells = [];
	for (let x = 0; x < map.nx; x++) hostCells.push(x + 18 * map.nx);
	for (let y = 19; y < map.ny; y++) hostCells.push(15 + y * map.nx);
	const splitCells = [];
	for (let y = 4; y <= 26; y++) splitCells.push(8 + y * map.nx);
	BED.dig(map, Int32Array.from(hostCells.concat(splitCells)), RIVER.BAND);
	const river = RIVER.create(map, Int32Array.from(hostCells));
	river.reaches[0].discharge = 0;
	river.reaches.push(RIVER.create(map, Int32Array.from(splitCells)).reaches[0]);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	let piece = null;
	for (let t = 0; t < 12000; t++) {
		run(map, river, 1);
		const live = river.reaches.find(r => r.cutFirst && !r.cutLast && !r.closed);
		if (live) piece = live;
		if (piece && piece.samples[piece.samples.length - 1].qBase > 0.5 * piece.routeQ) break;
	}
	assert.ok(piece, 'the cut piece exists');
	const tailQ = piece.samples[piece.samples.length - 1].qBase;
	assert.ok(tailQ > 0.5 * piece.routeQ, `cut piece carries its routed water: ${tailQ} vs ${piece.routeQ}`);
	closeAmt(river, 'junction split');
	console.log('ok   junction split delivers the routed share');
}

// a short leftover beside a live stream never grows a stub to it, and holds its load
{
	const map = MAP.create(0.05, 32, 64);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const hp = BED.crossPaths(map)[1];
	BED.dig(map, hp, RIVER.BAND);
	const river = { reaches: [RIVER.create(map, hp).reaches[0]] };
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const tiny = { samples: [RIVER.section(20, 28), RIVER.section(20, 30)], roughness: RIVER.ROUGHNESS, discharge: 0, cutFirst: true };
	for (const s of tiny.samples) { s.q = s.qBase = s.qRef = 0.01; s.w = s.wRef = 2; }
	river.reaches.push(tiny);
	// the hand-seeded qBase converts to stored amount once; snapshot the ledger after it
	RIVER.applyReachFlow(tiny);
	WATER.amountStart(river);
	RIVER.ensureWrap(map, river);
	assert.ok(RIVER.growState(tiny, true).done && !RIVER.growState(tiny, true).fed, 'short leftover settles instead of growing a stub');
	const count0 = river.reaches.length;
	run(map, river, 400);
	assert.equal(tiny.samples.length, 2, 'short leftover never grew');
	assert.ok(river.reaches.length <= count0 + 1, 'reach count bounded beside the stream');
	closeAmt(river, 'leftover');
	console.log('ok   leftover holds still beside a live stream');
}

// pit on a wrapped map: with digging off the tail stalls and holds its water; with
// digging on it grows out of the pit (the lap reads are audited in ramp_direction_test)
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
	run(map, river, 400);
	assert.ok(RIVER.growState(reach, true).done && !RIVER.growState(reach, true).fed, 'pit tail settled with digging off');
	assert.equal(WATER.amount.exported, 0, 'pit tail holds its water on a wrapped map');
	closeAmt(river, 'pit hold');
	BED.digToLower = true;
	run(map, river, 600);
	assert.ok(reach.samples[reach.samples.length - 1].y > 9.5, 'digging on grows the tail out of the pit to the low band');
	closeAmt(river, 'pit dig-out');
	BED.digToLower = true;
	console.log('ok   pit tail holds, then digs out when allowed');
}

// two springs: switching one off stops exactly its injection while the other runs on
{
	const map = MAP.create(0.05, 32, 64);
	map.tilt = 0.2;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 16, 6, RIVER.BAND));
	const cells = [];
	for (let y = 10; y <= 26; y++) cells.push(24 + y * 32);
	for (let x = 23; x >= 20; x--) cells.push(x + 26 * 32);
	BED.dig(map, Int32Array.from(cells), RIVER.BAND);
	const trib = RIVER.create(map, Int32Array.from(cells)).reaches[0];
	trib.discharge = 0.03;
	const tribHead = trib.samples[0];
	river.reaches.push(trib);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 800);
	let live = null;
	for (const r of river.reaches) if (r.samples.indexOf(tribHead) >= 0 && FLOWGRAPH.isSpring(r)) live = r;
	assert.ok(live, 'tributary spring piece is live');
	const stem = springOf(river);
	RIVER.setReachQ(map, live, 0);
	const in0 = WATER.amount.spring;
	run(map, river, 200);
	const injected = WATER.amount.spring - in0;
	assert.ok(Math.abs(injected - stem.discharge * 0.25 * 200) < 1e-9, `only the stem spring injects after the tributary is zeroed: ${injected}`);
	closeAmt(river, 'two springs');
	console.log('ok   zeroing one spring stops exactly its injection');
}

console.log('water_amount_fixtures=pass');
