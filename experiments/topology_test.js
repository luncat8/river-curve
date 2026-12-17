// owns: topology resolution fixtures — neck weld, crossing junction, cross-reach dock, run invariants
// edit for: cut/dock/absorb behaviour changes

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
const BED = require('../bed.js');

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

const mass = reaches => reaches.reduce((sum, r) => sum + RIVER.massOf(r.samples), 0);

// stations held by preserved remnant copies (geometry kept out of the live reaches)
const remnantStations = river => (river.remnants || []).reduce((sum, r) => sum + r.samples.length, 0);

// the fixpoint every resolve pass must reach: nothing left to weld, junction or dock
const assertSettled = (river, label) => {
	assert.equal(RIVER.findTopoWeld(river), null, `${label}: weldable pair remains`);
	assert.equal(RIVER.findTopoCross(river, false), null, `${label}: within-reach crossing remains`);
	assert.equal(RIVER.findTopoCross(river, true), null, `${label}: cross-reach crossing remains`);
};

// 1) a hairpin neck: the legs run parallel inside WELD, the loop detaches as a leftover
{
	const pts = [];
	for (let i = 0; i <= 10; i++) pts.push([60, 40 + i * 4]);          // outbound, x=60
	for (let i = 9; i >= 5; i--) pts.push([60.5, 40 + i * 4]);          // return, 0.5 away
	for (let i = 4; i >= 0; i--) pts.push([60.5 + (5 - i) * 1.2, 40 + i * 4]); // diverging tail
	const river = { reaches: [mkReach(pts)] };
	const before = mass(river.reaches);
	const detaches0 = RIVER.topoStats.detach;
	const rem0 = remnantStations(river);
	RIVER.resolveTopology(map, river);
	const after = mass(river.reaches);
	assert.ok(Math.abs(after - before) < 1e-9, `neck: mass ${before} -> ${after}`);
	assert.ok(RIVER.topoStats.detach > detaches0, 'neck: the waist was cut loose');
	const ring = river.reaches.find(r => r.closed);
	const rem = remnantStations(river) - rem0;
	if (ring) assert.equal(ring.discharge, 0, 'neck: leftover carries no discharge');
	assert.ok(ring || rem > 0, `neck: the loop survives as a leftover or a remnant (rem ${rem})`);
	assert.ok(river.reaches[0].samples.length >= 3, 'neck: main keeps its polyline');
	assertSettled(river, 'neck');
}

// 2) an interior mid-segment crossing: the legs straddle, both visits land on the
// intersection and the arms between them cut loose as a leftover (not a mouth pair —
// the source/mouth exclusion belongs to the real channel's ends)
{
	const river = { reaches: [mkReach([[30, 20], [30, 30], [60, 60], [30, 60], [60, 30], [60, 40]])] };
	const before = mass(river.reaches);
	RIVER.resolveTopology(map, river);
	const after = mass(river.reaches);
	assert.ok(Math.abs(after - before) < 1e-9, `cross: mass ${before} -> ${after}`);
	assert.equal(river.reaches.length, 2, `cross: through path + cut loop (${river.reaches.length})`);
	assert.ok(river.reaches[1].closed, 'cross: the arms between the visits form a closed leftover');
	assertSettled(river, 'cross');
	// the through path passes through the intersection: a station sits on both original lines
	const xs = river.reaches[0].samples;
	const onDiag = xs.some(s => Math.abs(s.x - s.y) < 1e-6 && s.x > 30 && s.x < 60);
	const onAnti = xs.some(s => Math.abs(s.x + s.y - 90) < 1e-6 && s.x > 30 && s.x < 60);
	assert.ok(onDiag && onAnti, 'cross: a station lies on both legs');
}

// 3) two reaches crossing: the split side docks onto the through line as two leftovers
{
	const a = [];
	for (let i = 0; i <= 15; i++) a.push([30 + i * 4, 60]);
	const b = [];
	for (let i = 0; i <= 15; i++) b.push([60, 30 + i * 4]);
	const river = { reaches: [mkReach(a), mkReach(b)] };
	const before = mass(river.reaches);
	RIVER.resolveTopology(map, river);
	const after = mass(river.reaches);
	assert.ok(Math.abs(after - before) < 1e-9, `dock: mass ${before} -> ${after}`);
	assert.equal(river.reaches.length, 3, `dock: split into three (${river.reaches.length})`);
	assert.ok(river.reaches[1].closed && river.reaches[2].closed, 'dock: both parts closed');
	assertSettled(river, 'dock');
}

// Retiring a small cut or absorbed reach preserves an independent visible path.
{
	const reach = mkReach([[20, 20], [24, 24], [28, 20], [32, 20]]);
	const river = { reaches: [reach] };
	const old = reach.samples.slice(0, 3).map(s => [s.x, s.y]);
	RIVER.cleanCut(river, reach, 0, 2);
	assert.deepEqual(river.remnants[0].samples.map(s => [s.x, s.y]), old);
	reach.samples[0].x += 1;
	assert.deepEqual(river.remnants[0].samples.map(s => [s.x, s.y]), old);
	const piece = mkReach([[40, 40], [44, 44], [48, 40]]);
	piece.samples[1].load = 3;
	river.reaches.push(piece);
	const before = mass(river.reaches);
	RIVER.absorbReach(river, 1, 0);
	assert.equal(mass(river.reaches), before);
	assert.deepEqual(river.remnants[1].samples.map(s => [s.x, s.y]), [[40, 40], [44, 44], [48, 40]]);
}
// 4) a long run keeps the invariants: no crossings anywhere, mass ledger closed, spacing sane
{
	const big = MAP.create(0.05);
	big.tilt = 0.2;
	MAP.generate(big, 7, 0.1);
	const river = RIVER.create(big, BED.generate(big, big.nx >> 1, Math.round((big.ny - 1) * 0.2), RIVER.BAND));
	WATER.seedSediment(river);
	WATER.ledgerStart(big, river);
	const start = WATER.ledger.eroded - WATER.ledger.deposited;
	for (let i = 0; i < 2500; i++) WATER.stepRiver(big, river, 0.25, WATER.DN_MAX);
	const rec = WATER.ledgerReconcile(big, river);
	assert.ok(Math.abs(rec.drift) < 1e-9, `run: ledger drift ${rec.drift}`);
	for (const r of river.reaches) {
		assert.ok(r.samples.every(s => Number.isFinite(s.x) && Number.isFinite(s.y)), 'run: finite geometry');
		const n = r.samples.length;
		for (let i = 0; i + 1 < n; i++) {
			const d = Math.hypot(r.samples[i + 1].x - r.samples[i].x, r.samples[i + 1].y - r.samples[i].y);
			assert.ok(d <= RIVER.SAMPLE_SPACING * 1.5 + 1e-6, `run: station gap ${d}`);
		}
	}
	assertSettled({ reaches: river.reaches }, 'run');
	void start;
}

// 6) a small closed circuit is detected, shrinks toward its own centre with a bounded
// force (mouths fixed, a long leftover untouched), then lingers and merges back into the
// channel with its geometry preserved and mass conserved
{
	const arc = samples => {
		let len = 0;
		for (let i = 1; i < samples.length; i++) {
			len += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
		}
		return len;
	};
	const ringPts = radius => {
		const pts = [];
		for (let i = 0; i < 15; i++) {
			const a = (i / 15) * Math.PI * 2;
			pts.push([50 + radius * Math.cos(a), 60 + radius * 0.85 * Math.sin(a)]);
		}
		return pts;
	};
	const tickTo = (river, n) => {
		for (let i = 0; i < n; i++) {
			river.collapseTick = RIVER.COLLAPSE_PERIOD - 1; // fire on this call
			RIVER.collapseSmall(river);
		}
	};
	const small = mkReach(ringPts(6));   // arc ~35: under COLLAPSE_LEN
	const big = mkReach(ringPts(40));    // arc ~230: over COLLAPSE_LEN
	assert.ok(arc(small.samples) < RIVER.COLLAPSE_LEN, `collapse: fixture arc ${arc(small.samples)} under COLLAPSE_LEN`);
	assert.ok(arc(big.samples) > RIVER.COLLAPSE_LEN, `collapse: long fixture arc ${arc(big.samples)} over COLLAPSE_LEN`);
	small.closed = true;
	small.discharge = 0;
	small.dock = { to: 0, first: true, last: true };
	small.samples.forEach((s, i) => { s.load = i + 1; });
	const river = { reaches: [mkReach([[20, 60], [80, 60]]), small, big] };
	const mass0 = mass(river.reaches);
	const rem0 = (river.remnants || []).length;

	// the shrink: interior stations glide inward, bounded, mouths fixed, long untouched
	const pos0 = small.samples.map(s => [s.x, s.y]);
	const c0 = [pos0.reduce((a, p) => a + p[0], 0) / pos0.length, pos0.reduce((a, p) => a + p[1], 0) / pos0.length];
	const big0 = big.samples.map(s => [s.x, s.y]);
	const arc0 = arc(small.samples);
	RIVER.shrinkSmall(map, river);
	const pos1 = small.samples.map(s => [s.x, s.y]);
	assert.deepEqual(pos1[0], pos0[0], 'shrink: first mouth never moves');
	assert.deepEqual(pos1[pos1.length - 1], pos0[pos0.length - 1], 'shrink: last mouth never moves');
	let inward = 0;
	for (let i = 1; i < pos0.length - 1; i++) {
		const d0 = Math.hypot(pos0[i][0] - c0[0], pos0[i][1] - c0[1]);
		const d1 = Math.hypot(pos1[i][0] - c0[0], pos1[i][1] - c0[1]);
		const mv = Math.hypot(pos1[i][0] - pos0[i][0], pos1[i][1] - pos0[i][1]);
		assert.ok(mv <= RIVER.SHRINK_MAX + 1e-9, `shrink: step ${mv} within SHRINK_MAX`);
		if (d1 < d0) inward++;
	}
	assert.equal(inward, pos0.length - 2, 'shrink: every interior station moved inward');
	assert.ok(arc(small.samples) < arc0, `shrink: arc ${arc0} -> ${arc(small.samples)}`);
	assert.deepEqual(big.samples.map(s => [s.x, s.y]), big0, 'shrink: a long leftover is untouched');

	// it lingers: nothing is merged before COLLAPSE_LINGER ticks, nothing moves either
	const smallPos = small.samples.map(s => [s.x, s.y]);
	tickTo(river, RIVER.COLLAPSE_LINGER - 1);
	assert.equal(river.reaches.length, 3, `collapse: still lingering after ${RIVER.COLLAPSE_LINGER - 1} ticks`);
	assert.deepEqual(small.samples.map(s => [s.x, s.y]), smallPos, 'collapse: a lingering leftover never moves');

	// the next tick merges it: geometry preserved as a remnant, mass conserved
	tickTo(river, 1);
	assert.equal(river.reaches.length, 2, 'collapse: the small leftover was merged away');
	assert.equal((river.remnants || []).length, rem0 + 1, 'collapse: its geometry was preserved');
	const kept = river.remnants[river.remnants.length - 1].samples;
	assert.deepEqual(kept.map(s => [s.x, s.y]), smallPos, 'collapse: the remnant sits exactly where the leftover was');
	assert.ok(Math.abs(mass(river.reaches) - mass0) < 1e-9, `collapse: mass ${mass0} -> ${mass(river.reaches)}`);

	// the long leftover is never touched, however long it lingers
	tickTo(river, RIVER.COLLAPSE_LINGER * 4);
	assert.ok(river.reaches.includes(big), 'collapse: a long leftover survives');
	assert.deepEqual(big.samples.map(s => [s.x, s.y]), big0, 'collapse: a long leftover never moves');
}

// 7) the live shrink + periodic merge pipeline reaches absorb size without a forced timeout
{
	const pts = [];
	for (let i = 0; i < 15; i++) {
		const a = (i / 15) * Math.PI * 2;
		pts.push([50 + 6 * Math.cos(a), 60 + 5.1 * Math.sin(a)]);
	}
	const target = mkReach([[20, 60], [80, 60]]);
	const ring = mkReach(pts);
	ring.closed = true;
	ring.discharge = 0;
	ring.dock = { to: 0, first: true, last: true };
	const river = { reaches: [target, ring] };
	const length = samples => {
		let total = 0;
		for (let i = 1; i < samples.length; i++) total += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
		return total;
	};
	const initialLength = length(ring.samples);
	for (let step = 0; step < RIVER.COLLAPSE_PERIOD * RIVER.COLLAPSE_LINGER && river.reaches.includes(ring); step++) {
		RIVER.shrinkSmall(map, river);
		RIVER.collapseSmall(river);
	}
	assert.ok(!river.reaches.includes(ring), 'live pipeline absorbs the small closed circuit');
	assert.equal(river.remnants.length, 1, 'absorbed circuit remains visible as a remnant');
	const finalLength = length(river.remnants[0].samples);
	assert.ok(finalLength < initialLength, 'remnant geometry records the inward shrink before merge');
	assert.ok(finalLength <= RIVER.COLLAPSE_MERGE || river.remnants[0].samples.length <= RIVER.ABSORB_MAX,
		`live shrink reaches absorb size before timeout: length=${finalLength}, samples=${river.remnants[0].samples.length}`);
}

console.log('topology_fixtures=pass');
