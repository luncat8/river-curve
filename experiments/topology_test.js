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
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
const BED = require('../bed.js');
global.BED = BED;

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

// one cross-section, one amount: a station two reaches both hold is counted once
const mass = reaches => {
	const seen = new Set();
	let sum = 0;
	for (const r of reaches) for (const s of r.samples) {
		if (seen.has(s)) continue;
		seen.add(s);
		sum += RIVER.massOf([s]);
	}
	return sum;
};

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
	const [, upper, lower] = river.reaches;
	assert.ok(upper.cutLast && !upper.cutFirst && upper.discharge > 0, 'dock: the upper part keeps its spring');
	assert.ok(lower.cutFirst && !lower.cutLast && lower.discharge === 0, 'dock: the lower part keeps its outlet');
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
	const river = RIVER.create(big, BED.generate(big, big.nx >> 1, Math.round((big.ny - 1) * 0.2)));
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
	const ringPts = (radius, count = 15) => {
		const pts = [];
		for (let i = 0; i < count; i++) {
			const a = (i / count) * Math.PI * 2;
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
	const small = mkReach(ringPts(2.5, 10)); // arc ~13.1, maxR ~2.5: under tightened COLLAPSE_LEN & COLLAPSE_RADIUS
	const big = mkReach(ringPts(6, 15));     // arc ~35, maxR ~6: medium loop must now stay untouched
	big.closed = true;
	assert.ok(arc(small.samples) < RIVER.COLLAPSE_LEN, `collapse: fixture arc ${arc(small.samples)} under COLLAPSE_LEN`);
	assert.ok(arc(small.samples) > RIVER.COLLAPSE_MERGE, `collapse: fixture arc ${arc(small.samples)} above COLLAPSE_MERGE`);
	assert.ok(arc(big.samples) > RIVER.COLLAPSE_LEN, `collapse: medium fixture arc ${arc(big.samples)} over COLLAPSE_LEN`);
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
	for (let i = 0; i < 10; i++) {
		const a = (i / 10) * Math.PI * 2;
		pts.push([50 + 2.5 * Math.cos(a), 60 + 2.125 * Math.sin(a)]);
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

// 8) stale joint & orphaned bond release, same-cell weld/crossing, and short-span guard
{
	// 8a) docked mouth keeps target joint alive; absorbing the ring clears it and folds stubs
	const main = mkReach([[20, 40], [24, 40], [24.6, 40], [28, 40], [32, 40]]);
	main.samples[1].joint = true;
	main.samples[2].joint = true;
	main.samples[1].load = 1.25;
	main.samples[2].load = 0.75;
	const ring = mkReach([[24, 40], [24, 52], [28, 52], [28, 44], [24.6, 40]]);
	ring.closed = true;
	ring.discharge = 0;
	ring.samples[0].joint = true;
	ring.samples[4].joint = true;
	ring.dock = { to: 0, first: true, last: true };
	const river = { reaches: [main, ring] };
	// a dock is one cross-section: both mouths become the main reach's own stations
	RIVER.dockJoin(map, river);
	RIVER.releaseStaleJoints(river);
	assert.equal(main.samples[1].joint, true, 'docked target joint stays anchored');
	assert.equal(main.samples[2].joint, true, 'docked target joint 2 stays anchored');
	const m0 = mass(river.reaches);
	RIVER.absorbReach(river, 1, 0);
	RIVER.releaseStaleJoints(river);
	assert.ok(main.samples.every(s => !s.joint), 'orphaned joints clear after dock target is absorbed');
	assert.ok(Math.abs(mass(river.reaches) - m0) < 1e-9, 'releasing joints and folding preserves mass');
	for (let i = 0; i + 1 < main.samples.length; i++) {
		const ds = Math.hypot(main.samples[i + 1].x - main.samples[i].x, main.samples[i + 1].y - main.samples[i].y);
		assert.ok(ds >= RIVER.SAMPLE_SPACING * 0.5 - 1e-9, `trapped short span folded after joint release (ds=${ds})`);
	}

	// 8b) lone and drifted bonds clear; live pair within BOND_R survives
	const br = mkReach([[10, 10], [14, 10], [18, 10], [22, 10], [26, 10], [30, 10]]);
	br.samples[1].joint = true; br.samples[1].bond = 701; // lone
	br.samples[2].joint = true; br.samples[2].bond = 702; // drifted pair (4 > BOND_R)
	br.samples[3].joint = true; br.samples[3].bond = 702;
	br.samples[4].joint = true; br.samples[4].bond = 703; // live pair
	br.samples[5].x = 26.5; br.samples[5].joint = true; br.samples[5].bond = 703;
	RIVER.releaseStaleJoints({ reaches: [br] });
	assert.equal(br.samples[1].joint, false); assert.equal(br.samples[1].bond, undefined);
	assert.equal(br.samples[2].joint, false); assert.equal(br.samples[2].bond, undefined);
	assert.equal(br.samples[3].joint, false); assert.equal(br.samples[3].bond, undefined);
	assert.equal(br.samples.some(s => s.bond === 703 && s.joint), true, 'paired bond within BOND_R stays');

	// 8c) stale joint on a crossing hairpin no longer blocks weld/cross resolution (step 23000 shape)
	const pinch = mkReach([[60, 40], [60, 43], [57, 44.2], [56, 44.7], [58.2, 44.5], [59.95, 42.95], [61, 45]]);
	pinch.samples[2].joint = true;
	pinch.samples[3].joint = true;
	pinch.samples[5].joint = true;
	pinch.samples.forEach((s, i) => { s.load = i * 0.1; });
	const rv = { reaches: [pinch] };
	const pm0 = mass(rv.reaches);
	RIVER.resolveTopology(map, rv);
	assert.ok(Math.abs(mass(rv.reaches) - pm0) < 1e-9, 'stale-joint crossing conserves mass');
	assert.ok(rv.reaches[0].samples.every(s => !s.joint), 'resolved crossing leaves no stale joints when undocked');
	assertSettled(rv, 'stale-joint crossing');

	// 8d) non-adjacent legs 1.25 cells apart (inside one heightmap-cell diagonal) weld cleanly
	const diag = [];
	for (let i = 0; i <= 8; i++) diag.push([50, 40 + i * 3]);
	for (let i = 7; i >= 0; i--) diag.push([51.25, 40 + i * 3]);
	const drv = { reaches: [mkReach(diag)] };
	const w0 = RIVER.topoStats.weld;
	RIVER.resolveTopology(map, drv);
	assert.ok(RIVER.topoStats.weld > w0, 'legs within sqrt(2) cell diagonal trigger weld');
	assertSettled(drv, 'diag-cell weld');

	// 8e) gentle short middle span (iB = iA + 2, dot > 0) is NOT treated as a neck weld
	const gentle = mkReach([[20, 20], [23, 20], [23.9, 20.1], [26.9, 20.2]]);
	RIVER.buildTopoGrid(map, { reaches: [gentle] });
	assert.equal(RIVER.findTopoWeld({ reaches: [gentle] }), null, 'non-reversing short edge skips findTopoWeld');
	const reversing = mkReach([[0, 0], [2, 0], [2.1, 1], [1.1, 1.1]]);
	reversing.samples.forEach((s, i) => { s.load = (i + 1) * 0.1; });
	const reversingRiver = { reaches: [reversing], remnants: [] };
	const reversingMass = mass(reversingRiver.reaches);
	RIVER.buildTopoGrid(map, reversingRiver);
	const reversingHit = RIVER.findTopoWeld(reversingRiver);
	assert.ok(reversingHit && reversingHit.iA === 0 && reversingHit.iB === 2,
		'reversing short middle span is a real neck, not a remesh-only connector');
	RIVER.resolveTopology(map, reversingRiver);
	assert.ok(Math.abs(mass(reversingRiver.reaches) - reversingMass) < 1e-9,
		'reversing neck resolution conserves suspended load');
	assertSettled(reversingRiver, 'reversing short-span neck');

	// 8f) preserveChannel drops coincident duplicates and sub-cell 2-point stubs
	const pr = { reaches: [] };
	RIVER.preserveChannel(pr, [
		{ x: 10, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 10, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 10.8, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 10.8, y: 10, w: 2, speed: 0, kappa: 0 },
	], 0, 3);
	assert.equal((pr.remnants || []).length, 0, 'degenerate sub-cell 2-point duplicate crumb is skipped');

	// 8g) straddling weld reports distinct tB = g1 / (g1 - g2)
	const asym = mkReach([[20, 20], [30, 20], [28, 30], [28, 18]]);
	RIVER.buildTopoGrid(map, { reaches: [asym] });
	const hit = RIVER.findTopoWeld({ reaches: [asym] });
	assert.ok(hit && hit.straddle, 'asymmetric crossing detected');
	assert.ok(Math.abs(hit.tA - 0.8) < 1e-6, `tA=${hit.tA}`);
	assert.ok(Math.abs(hit.tB - (10 / 12)) < 1e-6, `tB=${hit.tB}`);
}

// 9) remnant reconnection, undocked leftover re-docking, cross-reach weld, and cap absorb
{
	// 9a) undocked closed leftover re-docks when a mouth comes within DOCK_R and receives flow
	// (docking shares a host station, so both mouths sit inside DOCK_R of one)
	const main = mkReach([[10, 20], [30, 30], [50, 40], [70, 50], [90, 60]]);
	const loose = mkReach([[50, 40.8], [52, 54], [62, 58], [72, 54], [69, 49.6]]);
	loose.closed = true;
	loose.discharge = 0;
	loose.dock = null;
	const rv = { reaches: [main, loose] };
	RIVER.resolveTopology(map, rv);
	const docked = rv.reaches[1];
	assert.ok(docked && docked.dock && docked.dock.to === 0 && docked.dock.first && docked.dock.last,
		`loose closed reach re-docks both mouths within DOCK_R (${JSON.stringify(docked && docked.dock)})`);
	FLOWGRAPH.route(map, rv);
	assert.ok(docked.routeQ > 0, `re-docked reach carries routed flow (${docked.routeQ})`);

	// 9b) cross-reach proximity weld connects a grazing leftover (not crossing) into docked arms
	const through = mkReach([[10, 40], [25, 45], [40, 50], [55, 55], [70, 60], [85, 65]]);
	const graze = mkReach([[40, 25], [42, 33], [44, 41], [46, 48], [48, 51.3], [52, 41], [54, 33], [56, 25]]);
	graze.closed = true;
	graze.discharge = 0;
	const grv = { reaches: [through, graze] };
	RIVER.resolveTopology(map, grv);
	assert.ok(grv.reaches.length >= 3, `grazing leftover splits and docks (${grv.reaches.length})`);
	assert.ok(grv.reaches.slice(1).every(r => r.dock && r.dock.to === 0), 'both split arms dock to through');

	// 9c) undocked closed loop whose own mouths sit <= WELD apart does not churn TOPO_PASS_CAP
	const ring = mkReach([[60, 60], [57, 63], [56, 67], [58, 70], [62, 70], [64, 67], [63, 63], [60.8, 60]]);
	ring.closed = true;
	ring.discharge = 0;
	const cap0 = RIVER.topoStats.cap;
	const cRv = { reaches: [mkReach([[10, 10], [20, 10], [30, 10]]), ring] };
	RIVER.resolveTopology(map, cRv);
	assert.equal(RIVER.topoStats.cap, cap0, 'closed loop mouth pair does not hit TOPO_PASS_CAP');

	// 9d) absorbReach repoints child docks to the surviving target instead of dropping them
	const p0 = mkReach([[10, 20], [30, 20], [50, 20]]);
	const p1 = mkReach([[30, 20], [30, 22], [32, 22], [32, 20]]);
	p1.closed = true; p1.dock = { to: 0, first: true, last: true };
	const p2 = mkReach([[30, 22], [28, 30], [34, 30], [32, 22]]);
	p2.closed = true; p2.dock = { to: 1, first: true, last: true };
	const chain = { reaches: [p0, p1, p2] };
	RIVER.absorbReach(chain, 1, 0);
	assert.equal(chain.reaches.length, 2);
	assert.ok(p2.dock && p2.dock.to === 0, 'child dock repointed to surviving parent 0');

	// 9e) preserveChannel drops 4-point collinear sub-cell crumb (len <= WELD) and starts ready=false
	const pr = { reaches: [] };
	RIVER.preserveChannel(pr, [
		{ x: 10, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 10.05, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 11.35, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 11.4, y: 10, w: 2, speed: 0, kappa: 0 },
	], 0, 3);
	assert.equal((pr.remnants || []).length, 0, '4-point collinear crumb <= WELD is skipped');
	RIVER.preserveChannel(pr, [
		{ x: 10, y: 10, w: 2, speed: 0, kappa: 0 },
		{ x: 15, y: 15, w: 2, speed: 0, kappa: 0 },
		{ x: 20, y: 10, w: 2, speed: 0, kappa: 0 },
	], 0, 2);
	assert.equal(pr.remnants[0].ready, false, 'fresh remnant starts unarmed until separated');

	// 9f) separation latch prevents instant revive, then reconnects on return (endpoint, interior, tiny stub)
	const active = mkReach([[20, 40], [35, 45], [50, 50], [65, 55], [80, 60]]);
	active.samples.forEach(s => { s.load = 0.5; });
	const m0 = mass([active]);
	const remPts = [[50, 50.5], [52, 60], [60, 62], [65, 56], [62, 54.4]].map(([x, y]) => ({ x, y, w: 3, speed: 0, load: 0, kappa: 0 }));
	const rem = { samples: remPts, ready: false };
	const rRv = { reaches: [active], remnants: [rem] };
	RIVER.resolveTopology(map, rRv);
	assert.equal(rRv.reaches.length, 1, 'unarmed remnant does not immediately revive');
	assert.equal(rRv.remnants.length, 1);
	// move active reach away so remnant separates > DOCK_R and becomes armed
	for (const s of active.samples) s.y -= 10;
	RIVER.resolveTopology(map, rRv);
	assert.equal(rem.ready, true, 'separated remnant arms once active reach clears DOCK_R');
	assert.equal(rRv.reaches.length, 1);
	// move active reach back into contact -> remnant revives, docks, flows, and preserves mass
	for (const s of active.samples) s.y += 10;
	RIVER.resolveTopology(map, rRv);
	assert.equal(rRv.remnants.length, 0, 'revived remnant leaves remnants list');
	assert.ok(rRv.reaches.length >= 2, 'revived remnant joins active reaches');
	assert.equal(rRv.reaches[1].recaptured, true);
	assert.ok(rRv.reaches[1].dock && rRv.reaches[1].dock.to === 0, 'revived remnant docks to active reach');
	FLOWGRAPH.route(map, rRv);
	assert.ok(rRv.reaches[1].routeQ > 0, 'revived remnant carries live routed flow');
	assert.ok(Math.abs(mass(rRv.reaches) - m0) < 1e-9, 'remnant revival conserves mass');

	// tiny armed stub is consumed on contact; long armed remnant crossed in interior splits & docks
	const midActive = mkReach([[10, 80], [30, 80], [50, 80], [70, 80], [90, 80]]);
	const stubRem = { samples: [{ x: 30, y: 80.2, w: 2 }, { x: 31, y: 80.2, w: 2 }, { x: 32, y: 80.2, w: 2 }], ready: true };
	const longRem = { samples: [[50, 65], [50, 70], [50, 75], [50, 80], [50, 85], [50, 90], [50, 95]].map(([x, y]) => ({ x, y, w: 3, speed: 0, load: 0, kappa: 0 })), ready: true };
	const mRv = { reaches: [midActive], remnants: [stubRem, longRem] };
	RIVER.resolveTopology(map, mRv);
	assert.equal(mRv.remnants.length, 0, 'both stub and crossed long remnant leave remnants list');
	assert.ok(mRv.reaches.length >= 3, `crossed long remnant revives and splits into docked arms (${mRv.reaches.length})`);
}

// 10) loop shrink guards (dry-only, radius, dt), circle kink guard, and birth-width ease
{
	const mkEll = (rx, ry, n) => {
		const pts = [];
		for (let i = 0; i < n; i++) {
			const a = (i / n) * Math.PI * 2;
			pts.push([50 + rx * Math.cos(a), 60 + ry * Math.sin(a)]);
		}
		const r = mkReach(pts);
		r.closed = true;
		r.discharge = 0;
		return r;
	};
	const host = mkReach([[20, 60], [80, 60]]);
	// 10a) dry-only leaves a flowing loop alone
	const wet = mkEll(2.4, 2.0, 10);
	wet.routeQ = 0.005;
	const wetPos0 = wet.samples.map(s => [s.x, s.y]);
	RIVER.shrinkSmall(map, { reaches: [host, wet] }, 1);
	assert.deepEqual(wet.samples.map(s => [s.x, s.y]), wetPos0, 'SHRINK_DRY_ONLY skips flowing closed loop');

	// 10b) radius ceiling skips an elongated loop even when arc < COLLAPSE_LEN
	const tall = mkReach([[50, 52], [50.4, 54], [50.5, 56], [50.5, 58], [50.4, 60], [50, 62]]); // arc ~10, maxR ~5
	tall.closed = true; tall.discharge = 0;
	const tallPos0 = tall.samples.map(s => [s.x, s.y]);
	RIVER.shrinkSmall(map, { reaches: [host, tall] }, 1);
	assert.deepEqual(tall.samples.map(s => [s.x, s.y]), tallPos0, 'COLLAPSE_RADIUS skips elongated loop');

	// 10c) COLLAPSE_LEN = 0 disables shrinkSmall
	const prevLen = RIVER.COLLAPSE_LEN;
	RIVER.COLLAPSE_LEN = 0;
	const tiny = mkEll(2.4, 2.0, 10);
	const tinyPos0 = tiny.samples.map(s => [s.x, s.y]);
	RIVER.shrinkSmall(map, { reaches: [host, tiny] }, 1);
	assert.deepEqual(tiny.samples.map(s => [s.x, s.y]), tinyPos0, 'COLLAPSE_LEN=0 disables shrink');
	RIVER.COLLAPSE_LEN = prevLen;

	// 10d) circle kink guard prevents regular hexagon (n=6, 60° turn) from imploding
	const hexPts = [];
	for (let i = 0; i < 6; i++) {
		const a = (i / 6) * Math.PI * 2;
		hexPts.push([50 + 2.2 * Math.cos(a), 60 + 2.2 * Math.sin(a)]);
	}
	const hexGuard = mkReach(hexPts);
	hexGuard.closed = true;
	hexGuard.samples.forEach(s => { s.speed = 0.2; s.load = 0; });
	const hexRaw = mkReach(hexPts);
	hexRaw.closed = true;
	hexRaw.samples.forEach(s => { s.speed = 0.2; s.load = 0; });
	const prevScale = WATER.ELASTIC_SCALE, prevTan = WATER.ELASTIC_TANGENT;
	WATER.ELASTIC_SCALE = 0; WATER.ELASTIC_TANGENT = 0;
	WATER.CLOSED_KINK_GUARD = true;
	const xG0 = hexGuard.samples[2].x, yG0 = hexGuard.samples[2].y;
	WATER.elasticReach(hexGuard);
	const dGuard = Math.hypot(hexGuard.samples[2].x - xG0, hexGuard.samples[2].y - yG0);
	WATER.CLOSED_KINK_GUARD = false;
	const xR0 = hexRaw.samples[2].x, yR0 = hexRaw.samples[2].y;
	WATER.elasticReach(hexRaw);
	const dRaw = Math.hypot(hexRaw.samples[2].x - xR0, hexRaw.samples[2].y - yR0);
	WATER.CLOSED_KINK_GUARD = true; WATER.ELASTIC_SCALE = prevScale; WATER.ELASTIC_TANGENT = prevTan;
	assert.ok(dGuard < 1e-6, `circle kink guard zeroes hexagon kink move (${dGuard})`);
	assert.ok(dRaw > 0.05, `unguarded hexagon implodes (${dRaw})`);

	// 10e) a hand-seeded discharge converts once to stored amount; birth width is the
	// amount-derived normal width from then on (the prescribed-q WIDTH_SEED_BLEND
	// easing is gone — amount arrival shapes birth width now)
	const ease = mkReach([[20, 20], [30, 30], [40, 40], [50, 50]]);
	ease.closed = true;
	ease.routeQ = 0.002;
	ease.samples.forEach(s => { s.w = 6; s.wRef = 6; });
	RIVER.refresh(map, ease, true);
	const w1 = ease.samples[1].w;
	assert.ok(w1 < 6 && w1 > 0, `birth width follows stored amount, not the hand-set width (${w1})`);
	assert.ok(ease.samples[1].vol > 0, 'hand-seeded discharge converted to stored amount');
	RIVER.refresh(map, ease, true);
	assert.equal(ease.samples[1].w, w1, 'amount-derived width is stable across refresh');

	// 10f) findCrossReachWeld ignores a bridge reach whose endpoints sit on two different reaches
	const ra = mkReach([[10, 20], [30, 20], [50, 20]]);
	const rb = mkReach([[10, 35], [30, 35], [50, 35]]); rb.closed = true; rb.dock = { to: 0, first: false, last: false };
	const bridge = mkReach([[30, 20.4], [30, 24], [30, 28], [30, 31], [30, 34.6]]);
	bridge.closed = true; bridge.dock = { to: 1, first: false, last: true };
	const brv = { reaches: [ra, rb, bridge] };
	RIVER.buildTopoGrid(map, brv);
	assert.equal(RIVER.findCrossReachWeld(brv), null, 'bridge endpoint near another reach is not re-split');
}

// 11) remnant breeding & bridge ping-pong guards (dual-end dock, penultimate weld, T-snap, dedup/cap)
{
	// 11a) dual-end bridge holds both independent targets and preserves both endpoint joints
	const r0 = mkReach([[10, 20], [30, 20], [50, 20]]);
	const r1 = mkReach([[10, 40], [30, 40], [50, 40]]);
	r1.closed = true; r1.dock = { to: 0, first: false, last: false };
	const br = mkReach([[30, 20.4], [30, 26], [30, 32], [30, 39.5]]);
	br.closed = true; br.discharge = 0;
	const rv = { reaches: [r0, r1, br] };
	RIVER.dockJoin(map, rv);
	RIVER.releaseStaleJoints(rv);
	assert.equal(RIVER.dockFirst(br.dock), 0, 'bridge head docks to r0');
	assert.equal(RIVER.dockLast(br.dock), 1, 'bridge tail docks to r1 independently');
	assert.equal(br.dock.to, 0, 'legacy primary dock.to tracks lower-index target');
	assert.equal(br.dock.first, true);
	assert.equal(br.dock.last, false);
	assert.equal(br.samples[0].joint, true, 'bridge head joint stays alive');
	assert.equal(br.samples[br.samples.length - 1].joint, true, 'bridge tail joint stays alive');
	// absorbing r1 repoints tail cleanly to r0
	RIVER.setDock(r1, 0, 0, rv.reaches, 1);
	RIVER.absorbReach(rv, 1, 0, false);
	assert.equal(RIVER.dockFirst(br.dock), 0);
	assert.equal(RIVER.dockLast(br.dock), 0, 'absorbing r1 repoints bridge tail to r0');

	// 11b) findCrossReachWeld skips penultimate vertex (iB = last - 2, tB = 1) within 2 * DOCK_R of mouth
	const t0 = mkReach([[10, 20], [30, 20], [50, 20]]);
	const t1 = mkReach([[10, 40], [30, 40], [50, 40]]);
	const acute = mkReach([[30, 20], [30, 25], [30, 30], [30, 35], [30, 38.8], [31.5, 40]]);
	acute.closed = true;
	RIVER.setDock(acute, 0, 0);
	const arv = { reaches: [t0, t1, acute] };
	RIVER.buildTopoGrid(map, arv);
	assert.equal(RIVER.findCrossReachWeld(arv), null, 'penultimate vertex near tail is not proximity-split');

	// 11c) applyCrossReachCut snaps & docks an endpoint crossing within TOUCH instead of splitting a stub
	const s0 = mkReach([[10, 30], [30, 30], [50, 30]]);
	const s1 = mkReach([[30, 29.6], [30, 33], [30, 36], [30, 39], [30, 42], [30, 45], [30, 48]]);
	s1.closed = true;
	const srv = { reaches: [s0, s1] };
	const hit = { kind: 3, rA: 0, iA: 0, tA: 1, rB: 1, iB: 0, tB: 0.12, ax: 30, ay: 30, bx: 30, by: 30 };
	assert.equal(RIVER.applyCrossReachCut(map, srv, hit), true);
	assert.equal(srv.reaches.length, 2, 'endpoint T-crossing does not spawn a stub reach');
	assert.ok(Math.hypot(s1.samples[0].x - 30, s1.samples[0].y - 30) < 1e-6, 'mouth snapped directly to hit');
	assert.equal(RIVER.dockFirst(s1.dock), 0, 'snapped mouth docked to through reach');

	// 11d) absorbDegenerate drops all-joint split shavings without archiving, conserving mass
	const host = mkReach([[10, 20], [30, 20], [50, 20]]);
	const stub = mkReach([[28, 20], [29.2, 21.8], [30.4, 20]]);
	stub.closed = true; stub.dock = { to: 0, first: true, last: true };
	stub.samples[0].joint = true; stub.samples[2].joint = true;
	stub.samples[1].load = 2.5;
	const drv = { reaches: [host, stub] };
	const m0 = mass(drv.reaches);
	assert.equal(RIVER.absorbDegenerate(drv), true);
	assert.equal(drv.reaches.length, 1);
	assert.equal((drv.remnants || []).length, 0, 'all-joint stub is not archived as a remnant');
	assert.ok(Math.abs(mass(drv.reaches) - m0) < 1e-9, 'absorbDegenerate conserves mass');

	// 11e) preserveChannel deduplicates jittered & reversed copies, keeps distinct loops, enforces REMNANT_CAP
	const pr = { reaches: [] };
	const poly = [[10, 10], [14, 16], [18, 10]].map(([x, y]) => ({ x, y, w: 2, speed: 0, kappa: 0 }));
	const jitter = [[10.2, 10.1], [14.1, 15.8], [17.9, 10.2]].map(([x, y]) => ({ x, y, w: 2, speed: 0, kappa: 0 }));
	const rev = [...poly].reverse();
	const other = [[10, 10], [14, 4], [18, 10]].map(([x, y]) => ({ x, y, w: 2, speed: 0, kappa: 0 }));
	RIVER.preserveChannel(pr, poly, 0, 2);
	RIVER.preserveChannel(pr, jitter, 0, 2);
	RIVER.preserveChannel(pr, rev, 0, 2);
	assert.equal(pr.remnants.length, 1, 'jittered and reversed duplicates are suppressed');
	RIVER.preserveChannel(pr, other, 0, 2);
	assert.equal(pr.remnants.length, 2, 'distinct loop sharing endpoints is still preserved');
	const prevCap = RIVER.REMNANT_CAP;
	RIVER.REMNANT_CAP = 3;
	for (let k = 0; k < 5; k++) {
		const y = 30 + k * 5;
		RIVER.preserveChannel(pr, [{ x: 10, y, w: 2, speed: 0, kappa: 0 }, { x: 15, y, w: 2, speed: 0, kappa: 0 }], 0, 1);
	}
	assert.equal(pr.remnants.length, 3, 'REMNANT_CAP caps archived remnants (FIFO)');
	assert.equal(pr.remnants[0].samples[0].y, 40, 'oldest remnants evicted first');
	RIVER.REMNANT_CAP = prevCap;

	// 11f) closed-loop non-straddling mouth-segment pair does not churn TOPO_PASS_CAP
	const stem = mkReach([[10, 67.35], [30.13, 67.35], [50, 67.35]]);
	const loop = mkReach([
		[31.73, 66.61], [34, 65], [36, 63], [38, 61], [40, 62], [41, 65],
		[40, 68], [38, 70], [35, 70], [32.9, 68.28], [30.13, 67.35],
	]);
	loop.closed = true; loop.discharge = 0;
	loop.dock = { to: 0, first: false, last: true };
	const cap0 = RIVER.topoStats.cap;
	const lrv = { reaches: [stem, loop] };
	RIVER.resolveTopology(map, lrv);
	assert.equal(RIVER.topoStats.cap, cap0, 'closed-loop mouth-segment weld does not hit TOPO_PASS_CAP');

	// 11g) mutual cross-connection between sibling branches stays acyclic on primary dock.to
	const m = mkReach([[0, 0], [50, 0]]);
	const b1 = mkReach([[10, 0], [20, 20], [30, 20]]); b1.closed = true;
	const b2 = mkReach([[40, 0], [30, 15], [20, 20]]); b2.closed = true;
	const mrv = { reaches: [m, b1, b2] };
	RIVER.setDock(b1, 0, 2, mrv.reaches, 1);
	RIVER.setDock(b2, 0, 1, mrv.reaches, 2);
	assert.equal(RIVER.dockLast(b1.dock), 2);
	assert.equal(RIVER.dockLast(b2.dock), 1);
	assert.equal(b1.dock.to, 0);
	assert.equal(b2.dock.to, 0);
	assert.equal(RIVER.dockReaches(mrv.reaches, 1, 2), false);
	// floating 2-loop keeps both geometric pins without creating a dock.to cycle
	RIVER.setDock(b1, 2, -1, mrv.reaches, 1);
	RIVER.setDock(b2, 1, -1, mrv.reaches, 2);
	assert.equal(RIVER.dockFirst(b1.dock), 2);
	assert.equal(RIVER.dockFirst(b2.dock), 1);
	assert.ok(!(b1.dock.to === 2 && b2.dock.to === 1), 'primary dock.to never forms a 2-cycle');
}

console.log('topology_fixtures=pass');
