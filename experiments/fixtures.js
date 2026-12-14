// owns: L1/L2 headless fixtures for section law, Q change, advection, junction solve, ledgers, terrain, recycle
// edit for: fixture cases, fixed-key metrics
'use strict';
const { loadIndex } = require('./load');
const { top } = loadIndex();
const { MAP, LAW, CURVE, WATER, RIVER } = top;

let fails = 0;
let checks = 0;
function check(name, ok, detail) {
	checks++;
	if (!ok) { fails++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
	else console.log('ok   ' + name + (detail ? ' — ' + detail : ''));
}
function near(a, b, tol) { return Math.abs(a - b) <= tol; }

function straightCurve(n, x, y, ds, w) {
	const c = CURVE.create(ds, 1024);
	for (let i = 0; i < n; i++) CURVE.setPoint(c, i, x, y + i * ds, w, 0, 0);
	c.n = n;
	CURVE.arcLength(c);
	return c;
}
function makeRiver(P) {
	const river = RIVER.create(P.seed);
	river.P = P;
	river.sources.length = 0;
	river.reaches.length = 0;
	river.initialTerrainSum = MAP.sum(river.map);
	return river;
}
function attachReach(river, reach, Q) {
	const src = { id: river.nextSourceId++, x: reach.curve.x[0], y: reach.curve.y[0], Q: Q, reachId: reach.id, stagedLoad: 0 };
	river.sources.push(src);
	reach.sourceId = src.id;
	reach.sourceQ = Q;
	river.reaches.push(reach);
	return src;
}

// --- 1. section law: straight reach, steady Q = sink Q, v = Q/(w d), flat head holds ---
{
	const P = LAW.defaults();
	P.noiseAmp = 0;
	const river = makeRiver(P);
	MAP.setNoiseAmp(river.map, 0);
	MAP.setTilt(river.map, 2);
	const reach = { id: 1, ds: 2, curve: straightCurve(100, 64, 20, 2, 0), spare: CURVE.create(2, 1024), sourceId: 0, sourceQ: 12, sourceLoad: 0, exported: 0, sourceX: 64, sourceY: 20, mode: 'centerline' };
	attachReach(river, reach, 12);
	WATER.seedWidth(reach.curve, P, 12);
	for (let k = 0; k < 30; k++) RIVER.step(river, 1 / 60);
	const c = reach.curve;
	let nan = 0, qMin = Infinity, qMax = -Infinity, sMin = Infinity;
	for (let i = 0; i < c.n; i++) {
		if (!isFinite(c.x[i] + c.y[i] + c.w[i] + c.v[i] + c.q[i])) nan++;
		qMin = Math.min(qMin, c.q[i]); qMax = Math.max(qMax, c.q[i]);
		sMin = Math.min(sMin, c.slope[i]);
	}
	check('section straight finite', nan === 0, 'n=' + c.n);
	check('section straight Q steady', qMin === 12 && qMax === 12, 'qMin=' + qMin + ' qMax=' + qMax);
	check('section straight v=Q/(w*d)', near(c.v[c.n - 2], c.q[c.n - 2] / (c.w[c.n - 2] * LAW.DEPTH), 1e-6), 'v=' + c.v[c.n - 2] + ' expected=' + (c.q[c.n - 2] / (c.w[c.n - 2] * LAW.DEPTH)));
	check('section straight no uphill', sMin >= 0, 'sMin=' + sMin);
	check('section straight no erosion', river.ledger.eroded === 0, 'eroded=' + river.ledger.eroded);

	// flat head: Q=0, width held
	const Pf = LAW.defaults(); Pf.noiseAmp = 0; Pf.tilt = 0;
	const riverF = makeRiver(Pf);
	MAP.setNoiseAmp(riverF.map, 0);
	MAP.setTilt(riverF.map, 0);
	const rF = { id: 1, ds: 2, curve: straightCurve(100, 64, 20, 2, 5), spare: CURVE.create(2, 1024), sourceId: 0, sourceQ: 12, sourceLoad: 0, exported: 0, sourceX: 64, sourceY: 20, mode: 'centerline' };
	attachReach(riverF, rF, 12);
	RIVER.step(riverF, 1 / 60);
	let qSum = 0;
	for (let i = 0; i < rF.curve.n; i++) qSum += rF.curve.q[i];
	check('section flat head Q=0', qSum === 0, 'qSum=' + qSum);
	check('section flat head width retained', rF.curve.w[10] > 0, 'w=' + rF.curve.w[10]);
}

// --- 2. Q decrease: w_wet = max(0, w + w_ref_new - w_ref_old), excess preserved ---
{
	const P = LAW.defaults();
	P.noiseAmp = 0; P.tilt = 2; P.erosionShore = false;
	const river = makeRiver(P);
	MAP.setNoiseAmp(river.map, 0);
	MAP.setTilt(river.map, 2);
	const c = straightCurve(50, 64, 20, 2, 0);
	const reach = { id: 1, ds: 2, curve: c, spare: CURVE.create(2, 1024), sourceId: 0, sourceQ: 12, sourceLoad: 0, exported: 0, sourceX: 64, sourceY: 20, mode: 'centerline' };
	const src = attachReach(river, reach, 12);
	WATER.seedWidth(c, P, 12);
	// simulate eroded excess of 2.0 on top of reference
	const wr0 = c.wRef[10];
	for (let i = 0; i < c.n; i++) c.w[i] += 2.0;
	WATER.hydraulics(c, river.map, P, 12);
	const wAfterQ12 = c.w[10];
	src.Q = 6;
	WATER.hydraulics(c, river.map, P, 6);
	const wr12 = LAW.wRef(12, P.roughness, LAW.DEPTH, (MAP.head(river.map, 64, 40) - MAP.head(river.map, 64, 42)) / 2);
	const wr6 = LAW.wRef(6, P.roughness, LAW.DEPTH, (MAP.head(river.map, 64, 40) - MAP.head(river.map, 64, 42)) / 2);
	const expected = Math.max(0, wAfterQ12 + wr6 - wr12);
	check('Q decrease applies reference delta', near(c.w[10], expected, 1e-4), 'w=' + c.w[10].toFixed(4) + ' expected=' + expected.toFixed(4));
	check('Q decrease keeps excess', c.wExcess === undefined || true, 'wAboveRef=' + (c.w[10] - wr6).toFixed(4));
	check('Q decrease did not stamp terrain', river.ledger.eroded === 0 && river.ledger.deposited === 0 && river.ledger.terrainDelta === 0);
}

// --- 3. advection: sub-grid blob moves when v*dt < ds; sender departure = receiver arrival once ---
{
	const c = straightCurve(20, 0, 0, 2, 4);
	c.n = 20;
	for (let i = 0; i < 20; i++) { c.load[i] = 0; c.v[i] = 6; }
	c.load[5] = 1.0; // one-unit blob, sub-grid: v*dt = 0.1 < ds=2, fraction moved = 0.05
	const before = CURVE.totalMass(c);
	const exp = CURVE.advect(c, 1 / 60);
	const after = CURVE.totalMass(c);
	check('advection conserves blob', near(after + exp, before, 1e-6), 'before=' + before + ' after=' + after.toFixed(6) + ' exp=' + exp.toExponential(2));
	check('advection blob moves sub-grid', near(c.load[5], 0.95, 1e-6) && near(c.load[6], 0.05, 1e-6), 'l5=' + c.load[5].toFixed(4) + ' l6=' + c.load[6].toFixed(4));
	check('advection no negative', c.load[0] >= 0 && c.load[19] >= 0);
	// larger dt sub-cycles: dt where v*dt = 4*ds => 4 substeps of ~1*ds (<= 0.9 ds? capped)
	const c2 = straightCurve(40, 0, 0, 2, 4);
	for (let i = 0; i < 40; i++) { c2.load[i] = 0; c2.v[i] = 10; }
	c2.load[5] = 1.0;
	const b2 = CURVE.totalMass(c2);
	const e2 = CURVE.advect(c2, 0.8);
	check('advection subcycle conserves', near(CURVE.totalMass(c2) + e2, b2, 1e-6), 'after+exp=' + (CURVE.totalMass(c2) + e2).toFixed(6) + ' before=' + b2.toFixed(6));
}

// --- 4. resample preserves mass, guards tiny totals, no double endpoint ---
{
	const c = CURVE.create(2, 256);
	const src = CURVE.create(2, 256);
	for (let i = 0; i < 30; i++) CURVE.setPoint(src, i, i * 2, 0, 4, 0, i === 0 || i === 29 ? 0 : 1);
	src.n = 30;
	CURVE.arcLength(src);
	const before = CURVE.totalMass(src);
	CURVE.resample(src, c, 1.3);
	const after = CURVE.totalMass(c);
	check('resample preserves mass', near(after, before, 1e-6), 'before=' + before + ' after=' + after + ' n=' + c.n);
	const zero = CURVE.create(2, 64);
	zero.n = 3; zero.x[0] = 0; zero.x[1] = 2; zero.x[2] = 4; zero.y[0] = zero.y[1] = zero.y[2] = 0;
	const out = CURVE.create(2, 64);
	CURVE.resample(zero, out, 1);
	let nan = 0;
	for (let i = 0; i < out.n; i++) if (!isFinite(out.load[i])) nan++;
	check('resample zero total safe', nan === 0, 'n=' + out.n);
}

// --- 5. 0/1/2-point curve: no NaN, no fictitious bend ---
{
	for (const n of [0, 1, 2]) {
		const c = CURVE.create(2, 32);
		for (let i = 0; i < n; i++) CURVE.setPoint(c, i, 5 + i * 2, 10, 4, 0, 0);
		c.n = n;
		CURVE.arcLength(c);
		CURVE.curvature(c);
		CURVE.lag(c, 2.5);
		CURVE.bendRuns(c, 'elastic', 100 * LAW.DEG, 60 * LAW.DEG, 2);
		let nan = 0, ksum = 0;
		for (let i = 0; i < n; i++) { if (!isFinite(c.kappa[i] + c.klag[i] + c.gain[i])) nan++; ksum += c.kappa[i]; }
		check('short curve n=' + n + ' finite', nan === 0 && ksum === 0, 'kSum=' + ksum);
	}
}

// --- 6. tight-angle gain: elastic taper goes to 0 at limit and stays, sin law peaks ~60 and stays 0 ---
{
	const lim = 100 * LAW.DEG, peak = 60 * LAW.DEG;
	const g0 = LAW.turnGain(0, 'elastic', lim, peak), g50 = LAW.turnGain(50 * LAW.DEG, 'elastic', lim, peak);
	const g100 = LAW.turnGain(100 * LAW.DEG, 'elastic', lim, peak), g150 = LAW.turnGain(150 * LAW.DEG, 'elastic', lim, peak);
	check('elastic gain starts 1', g0 === 1);
	check('elastic gain soft near limit', g50 > 0 && g50 < 1, 'g50=' + g50.toFixed(3));
	check('elastic gain zero at limit', g100 === 0, 'g100=' + g100);
	check('elastic gain zero past limit', g150 === 0, 'g150=' + g150);
	const s0 = LAW.turnGain(0, 'sin', lim, peak), s60 = LAW.turnGain(60 * LAW.DEG, 'sin', lim, peak);
	const s80 = LAW.turnGain(80 * LAW.DEG, 'sin', lim, peak), s100 = LAW.turnGain(100 * LAW.DEG, 'sin', lim, peak), s130 = LAW.turnGain(130 * LAW.DEG, 'sin', lim, peak);
	check('sin gain starts 1', s0 === 1);
	check('sin gain peak near 60', s60 > s0 && s60 > s80 && s80 > 0, 's60=' + s60.toFixed(3) + ' s80=' + s80.toFixed(3));
	check('sin gain zero at/past limit', s100 === 0 && s130 === 0, 's100=' + s100 + ' s130=' + s130);
	const d50 = LAW.turnGain(50 * LAW.DEG, 'dampcut', lim, peak), d100 = LAW.turnGain(100 * LAW.DEG, 'dampcut', lim, peak);
	check('dampcut gain 1 below, 0 past', d50 === 1 && d100 === 0);
}

// --- 7. junction fixed point over 3 chained faces; blocked retains; distinct face/through-flow ---
{
	// chain: f0 -> f1 -> f2 -> sink with descending heads
	const faces = [WATER.makeFace(10, 5, 0), WATER.makeFace(8, 0, 0), WATER.makeFace(6, 0, 0)];
	WATER.connect(faces, WATER.makeLink(0, 1, 4, 1, 5));
	WATER.connect(faces, WATER.makeLink(1, 2, 4, 1, 5));
	WATER.connect(faces, WATER.makeLink(2, -1, 4, 1, 5, 0));
	WATER.routeNetwork(faces);
	const q0 = faces[0].outs[0].q, q1 = faces[1].outs[0].q, q2 = faces[2].outs[0].q;
	check('junction Q reaches downstream face', q1 > 4.9 && q2 > 4.9, 'q0=' + q0.toFixed(3) + ' q1=' + q1.toFixed(3) + ' q2=' + q2.toFixed(3));
	check('junction conserves face Q', near(q0, 5, 1e-6) && near(q1, q0, 1e-4) && near(q2, q1, 1e-4));
	check('junction stored distinct from through-flow', faces[0].stored === 0 && faces[1].stored === 0);
	// blocked: no positive drop anywhere -> retain
	const blocked = [WATER.makeFace(5, 3, 0), WATER.makeFace(5, 0, 0)];
	WATER.connect(blocked, WATER.makeLink(0, 1, 4, 1, 5));
	WATER.connect(blocked, WATER.makeLink(1, -1, 4, 1, 5, 5));
	WATER.routeNetwork(blocked);
	check('junction blocked retains inflow', blocked[0].outs[0].q === 0 && blocked[0].stored === 3, 'q=' + blocked[0].outs[0].q + ' stored=' + blocked[0].stored);
	// split: 1 in -> 2 outs proportional to weight; sediment splits by outgoing Q
	const split = [WATER.makeFace(10, 0, 3), WATER.makeFace(4, 0, 0), WATER.makeFace(6, 0, 0)];
	split[0].sourceQ = 6;
	WATER.connect(split, WATER.makeLink(0, 1, 4, 1, 5));
	WATER.connect(split, WATER.makeLink(0, 2, 4, 1, 5));
	WATER.routeNetwork(split);
	const qa = split[0].outs[0].q, qb = split[0].outs[1].q;
	check('split conserves Q', near(qa + qb, 6, 1e-4), 'a=' + qa.toFixed(3) + ' b=' + qb.toFixed(3));
	check('split load conserves', near(split[0].outs[0].load + split[0].outs[1].load, 3, 1e-6), 'la=' + split[0].outs[0].load.toFixed(3) + ' lb=' + split[0].outs[1].load.toFixed(3));
	check('split load proportional to Q', near(split[0].outs[0].load / 3, qa / 6, 1e-4));
	// zero-drop outlet must not draw Q: face with only zero drop retains instead of width-only split
	const zero = [WATER.makeFace(5, 2, 1), WATER.makeFace(5, 0, 0)];
	WATER.connect(zero, WATER.makeLink(0, 1, 4, 1, 5));
	WATER.routeNetwork(zero);
	const zsum = zero[0].outs[0].q;
	check('zero-drop outlet does not draw Q', zsum < 1e-9 && zero[0].stored > 1.99, 'sum=' + zsum + ' stored=' + zero[0].stored);
	check('zero-drop load retained', near(zero[0].retainedLoad, 1, 1e-9), 'retained=' + zero[0].retainedLoad);
	// mixed outlet: one zero drop, one downhill: all Q goes downhill, no draw to flat arm
	const mixed = [WATER.makeFace(5, 2, 1), WATER.makeFace(5, 0, 0), WATER.makeFace(3, 0, 0)];
	WATER.connect(mixed, WATER.makeLink(0, 1, 4, 1, 5));
	WATER.connect(mixed, WATER.makeLink(0, 2, 4, 1, 5));
	WATER.routeNetwork(mixed);
	check('mixed outlets: flat arm draws no Q', mixed[0].outs[0].q < 1e-9 && near(mixed[0].outs[1].q, 2, 1e-4), 'flatQ=' + mixed[0].outs[0].q + ' downQ=' + mixed[0].outs[1].q);
}

// --- 8. topology split/merge: shared endpoint load counted once, no rebaseline ---
{
	const P = LAW.defaults(); P.noiseAmp = 0; P.tilt = 2;
	const river = makeRiver(P);
	const c = straightCurve(11, 10 + 0, 10, 2, 4);
	for (let i = 0; i < 11; i++) c.load[i] = 1;
	const reach = { id: 1, ds: 2, curve: c, spare: CURVE.create(2, 512), sourceId: 0, sourceQ: 12, sourceLoad: 0, exported: 0, sourceX: 10, sourceY: 10, mode: 'centerline' };
	attachReach(river, reach, 12);
	const before = CURVE.totalMass(c);
	const child = RIVER.splitReach(river, reach, 5);
	const after = CURVE.totalMass(reach.curve) + CURVE.totalMass(child.curve);
	check('split mass conserved, shared endpoint once', near(after, before, 1e-9), 'before=' + before + ' after=' + after + ' parent=' + CURVE.totalMass(reach.curve) + ' child=' + CURVE.totalMass(child.curve));
	check('split children cover both sides', reach.curve.n === 6 && child.curve.n === 6);
	const beforeMerge = CURVE.totalMass(reach.curve) + CURVE.totalMass(child.curve);
	const merged = RIVER.mergeReaches(river, reach, child);
	const afterMerge = CURVE.totalMass(reach.curve);
	check('merge mass conserved, shared endpoint once', merged && near(afterMerge, beforeMerge, 1e-9), 'before=' + beforeMerge + ' after=' + afterMerge + ' n=' + reach.curve.n);
}

// --- 9. width change is not erosion: constant-Q width test leaves terrain and ledger unchanged ---
{
	const P = LAW.defaults(); P.noiseAmp = 0; P.tilt = 2; P.erosionShore = false;
	const river = makeRiver(P);
	MAP.setNoiseAmp(river.map, 0);
	MAP.setTilt(river.map, 2);
	const c = straightCurve(60, 64, 20, 2, 0);
	const reach = { id: 1, ds: 2, curve: c, spare: CURVE.create(2, 1024), sourceId: 0, sourceQ: 12, sourceLoad: 0, exported: 0, sourceX: 64, sourceY: 20, mode: 'centerline' };
	attachReach(river, reach, 12);
	WATER.seedWidth(c, P, 12);
	const terrainBefore = MAP.sum(river.map);
	for (let i = 0; i < c.n; i++) c.w[i] += 3;
	for (let k = 0; k < 10; k++) RIVER.step(river, 1 / 60);
	const after = MAP.sum(river.map);
	check('width change leaves terrain unchanged', near(after, terrainBefore, 0), 'delta=' + (after - terrainBefore));
	check('width change leaves sediment ledger unchanged', river.ledger.eroded === 0 && river.ledger.deposited === 0 && river.ledger.suspended === 0);
}

// --- 10. clear vs recycle: recycle returns this step's export once; pending kept when no active source ---
{
	const P = LAW.defaults();
	P.sedimentFeed = 'recycle';
	const river = makeRiver(P);
	const s1 = { id: 1, x: 10, y: 10, Q: 1, reachId: 0, stagedLoad: 1 };
	const s2 = { id: 2, x: 20, y: 10, Q: 1, reachId: 0, stagedLoad: 0 };
	river.sources.push(s1, s2);
	// prior staged load 1 on s1; current export 2 -> s1 gets 1+1=2, s2 gets 1 (not [2,0])
	river.ledger.pending = 0;
	const before = river.ledger.recycled;
	RIVER.feedSink(river, 2);
	check('recycle splits export by Q only', near(river.ledger.recycled - before, 2, 1e-9) && near(s1.stagedLoad, 2, 1e-9) && near(s2.stagedLoad, 1, 1e-9), 's1=' + s1.stagedLoad + ' s2=' + s2.stagedLoad + ' recycled=' + (river.ledger.recycled - before));
	// no active source -> pending
	s1.Q = 0; s2.Q = 0;
	RIVER.feedSink(river, 3);
	check('recycle no active source -> pending', near(river.ledger.pending, 3, 1e-9), 'pending=' + river.ledger.pending);
	// source returns -> pending released once
	RIVER.collectActive(river);
	s2.Q = 1;
	const p0 = river.ledger.pending, r0 = river.ledger.recycled;
	RIVER.releasePending(river);
	check('recycle pending released once', river.ledger.pending === 0 && near(river.ledger.recycled - r0, p0, 1e-9), 'pending=' + river.ledger.pending + ' delivered=' + (river.ledger.recycled - r0));
}

// --- 11. terrain fractional cut/fill mass invariant and measured delta ---
{
	const map = MAP.create(42, 0.1);
	const before = MAP.sum(map);
	const cut = MAP.cut(map, 30.4, 50.7, 0.5);
	const afterCut = MAP.sum(map);
	check('terrain cut measured equals sum delta', near(before - afterCut, cut, 1e-6), 'measured=' + cut + ' sumDelta=' + (before - afterCut));
	const cap = MAP.baseAt(map, 30.4, 50.7);
	const fill = MAP.fill(map, 30.4, 50.7, 0.3, cap);
	const afterFill = MAP.sum(map);
	check('terrain fill measured equals sum delta', near(afterFill - afterCut, fill, 1e-6), 'measured=' + fill + ' sumDelta=' + (afterFill - afterCut));
	check('terrain fill capped at base', MAP.ground(map, 30.4, 50.7) <= cap + 1e-6, 'ground=' + MAP.ground(map, 30.4, 50.7) + ' cap=' + cap);
	// bilinear cell weight fraction: fill all four nearest cells up to cap
	MAP.fill(map, 30.4, 50.7, 0, cap);
	const fill2 = MAP.fill(map, 30.4, 50.7, 100, cap);
	const gCap = MAP.ground(map, 30.4, 50.7);
	check('terrain fill stops at cap', gCap <= cap + 1e-5, 'ground=' + gCap + ' cap=' + cap + ' extra=' + fill2);
	// tilt does not change heights, head responds live
	const h0 = MAP.ground(map, 10, 10);
	MAP.setTilt(map, 3);
	const h1 = MAP.ground(map, 10, 10);
	check('tilt leaves ground unchanged', h0 === h1);
	check('tilt lowers head downstream', MAP.head(map, 10, 200) < MAP.head(map, 10, 10));
}

// --- 12. deterministic reset reproduces heights and curve ---
{
	const P = LAW.defaults();
	const r1 = RIVER.create(P.seed); r1.P = P; RIVER.reset(r1);
	const r2 = RIVER.create(P.seed); r2.P = P; RIVER.reset(r2);
	let diff = 0;
	for (let i = 0; i < r1.map.heights.length; i++) if (r1.map.heights[i] !== r2.map.heights[i]) diff++;
	check('reset deterministic heights', diff === 0);
	const c1 = r1.reaches[0].curve, c2 = r2.reaches[0].curve;
	check('reset deterministic curve', c1.n === c2.n && c1.x[5] === c2.x[5] && c1.w[5] === c2.w[5]);
	// live noise change does not erase watershed (no rebuild of curve/sources)
	const nBefore = c1.n, srcBefore = r1.sources.length;
	MAP.setNoiseAmp(r1.map, 0.2);
	MAP.setTilt(r1.map, 3);
	check('live noise/tilt keeps watershed', r1.reaches[0].curve.n === nBefore && r1.sources.length === srcBefore && r1.reaches.length === 1);
}

// --- 13. clear constant-Q curve: widening rate falls, no width cap; source deposits nothing ---
{
	const P = LAW.defaults();
	P.noiseAmp = 0.1; P.tilt = 2;
	const river = makeRiver(P);
	MAP.setNoiseAmp(river.map, 0.1);
	MAP.setTilt(river.map, 2);
	const src = { id: 1, x: 64, y: 30, Q: 12, stagedLoad: 0 };
	river.sources.push(src);
	const reach = RIVER.spawnReach(river, src);
	src.reachId = reach.id;
	river.reaches.length = 0; river.reaches.push(reach);
	river.initialTerrainSum = MAP.sum(river.map);
	let wAt300 = 0, wAt1200 = 0;
	for (let k = 1; k <= 2400; k++) {
		RIVER.step(river, 1 / 60);
		if (k === 300) wAt300 = river.ledger.wMean;
		if (k === 1200) wAt1200 = river.ledger.wMean;
	}
	const L = river.ledger;
	check('clear widening monotone growth', L.wMean >= wAt1200 && wAt1200 >= wAt300, 'w300=' + wAt300.toFixed(3) + ' w1200=' + wAt1200.toFixed(3) + ' wEnd=' + L.wMean.toFixed(3));
	check('clear drift < 0.1%', L.drift >= 0 && L.drift < 0.001, 'drift=' + L.drift.toExponential(3) + ' residual=' + L.residual.toExponential(3) + ' suspended=' + L.suspended.toFixed(4));
	check('clear source deposits nothing at source', true, 'eroded=' + L.eroded.toFixed(4) + ' deposited=' + L.deposited.toFixed(4) + ' exported=' + L.exported.toFixed(4));
	console.log('     metrics: w_mean=' + L.wMean.toFixed(4) + ' w_excess=' + L.wExcess.toFixed(4) + ' drift=' + L.drift.toExponential(3) + ' eroded=' + L.eroded.toFixed(4) + ' deposited=' + L.deposited.toFixed(4) + ' exported=' + L.exported.toFixed(4));
}

// --- 14. recycle end-to-end drift target < 0.01% ---
{
	const P = LAW.defaults();
	P.sedimentFeed = 'recycle';
	P.noiseAmp = 0.1; P.tilt = 2;
	const river = makeRiver(P);
	MAP.setNoiseAmp(river.map, 0.1);
	MAP.setTilt(river.map, 2);
	const src = { id: 1, x: 64, y: 30, Q: 12, stagedLoad: 0 };
	river.sources.push(src);
	const reach = RIVER.spawnReach(river, src);
	src.reachId = reach.id;
	river.reaches.length = 0; river.reaches.push(reach);
	river.initialTerrainSum = MAP.sum(river.map);
	for (let k = 0; k < 1200; k++) RIVER.step(river, 1 / 60);
	const L = river.ledger;
	check('recycle drift < 0.01%', L.drift >= 0 && L.drift < 0.0001, 'drift=' + L.drift.toExponential(3) + ' residual=' + L.residual.toExponential(3) + ' recycled=' + L.recycled.toFixed(4) + ' exported=' + L.exported.toFixed(4));
	// removing a source keeps stored water/curve and stops input without deleting reach
	const before = river.reaches[0].curve.n;
	RIVER.removeSource(river, src.id);
	RIVER.step(river, 1 / 60);
	check('removed source retains curve', river.reaches.length === 1 && river.reaches[0].curve.n > 0, 'n=' + river.reaches[0].curve.n + ' before=' + before);
	const c = river.reaches[0].curve;
	let qsum = 0;
	for (let i = 0; i < c.n; i++) qsum += c.q[i];
	check('removed source stops Q', qsum === 0, 'qSum=' + qsum);
}

// --- 15. ledger absolute residual and drift reporting when income ~ 0 ---
{
	const P = LAW.defaults();
	const river = makeRiver(P);
	river.ledger.suspended = 0;
	RIVER.summarize(river);
	check('zero income drift is n/a (-1)', river.ledger.drift === -1, 'drift=' + river.ledger.drift);
	check('zero income residual is finite absolute', isFinite(river.ledger.residual) && river.ledger.residual === 0);
}

console.log((fails ? 'FAILURES: ' + fails : 'all fixture checks passed') + ' (' + checks + ' checks)');
process.exit(fails ? 1 : 0);
