// owns: junction acceptance (0.5): X crossing mixes and balances, ground gradient
// splits the outflow, a double cross forms two pools with the reach between them
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 300;
const DT = 1 / 15;

function seedReach(x0, y0, x1, y1, w0, q) {
	sim.riverSpawn(x0, y0, q);
	const riv = sim.rivers[sim.rivers.length - 1];
	const cv = riv.cv;
	cv.n = 0;
	const dx = x1 - x0, dy = y1 - y0;
	const len = Math.sqrt(dx * dx + dy * dy);
	const steps = Math.max(2, Math.round(len / 1.5));
	for (let i = 0; i <= steps; i++) sim.curveGrow(cv, x0 + dx * i / steps, y0 + dy * i / steps, w0, 0);
	riv.growing = false;
	riv.tipX = x1;
	riv.tipY = y1;
	return riv;
}

function seedPolyline(pts, w0, q) {
	sim.riverSpawn(pts[0][0], pts[0][1], q);
	const riv = sim.rivers[sim.rivers.length - 1];
	const cv = riv.cv;
	cv.n = 0;
	for (const [x, y] of pts) sim.curveGrow(cv, x, y, w0, 0);
	riv.growing = false;
	riv.tipX = pts[pts.length - 1][0];
	riv.tipY = pts[pts.length - 1][1];
	return riv;
}

function step(t) {
	const steps = Math.round(t / DT);
	for (let s = 0; s < steps; s++) sim.waterStep(DT);
}

function reset() {
	sim.settings.mode = 'shores';
	sim.mapRebuild(0, 0);
	sim.sources.length = 0;
	sim.rivers.length = 0;
}

function qOut(pool) {
	return pool.outs.reduce((s, o) => s + o.reach.Q, 0);
}

// X crossing: one pool, both arms carry the blend, sum out = sum in = 6
function crossingX() {
	reset();
	const A = seedReach(20, 80, 108, 80, 6, 3);
	const B = seedReach(64, 30, 64, 130, 6, 3);
	step(20 * DT);
	const pool = sim.rivers.find(r => r.outs);
	const formed = !!pool && pool.outs.length === 2 && sim.rivers.length === 5;
	step(T);
	let mix = 0, bal = 0, qOk = 0;
	if (formed) {
		const [o1, o2] = pool.outs.map(o => o.reach);
		mix = Math.abs(o1.cv.c[0] - o2.cv.c[0]) < 1e-6 ? 1 : 0;
		bal = Math.abs(qOut(pool) - pool.Q) < 1e-6 && Math.abs(pool.Q - 6) < 1e-6 ? 1 : 0;
		qOk = Math.abs(A.Q - 3) < 1e-6 && Math.abs(B.Q - 3) < 1e-6 ? 1 : 0;
	}
	const pass = formed && mix && bal && qOk;
	console.log(
		'mode=shores seed=jx Q=3 t=' + T +
		' pool=' + (formed ? 1 : 0) +
		' mix=' + mix +
		' balance=' + bal +
		' q_preserved=' + qOk +
		' pass=' + (pass ? 1 : 0)
	);
	return pass ? 0 : 1;
}

// gradient split: a hill on one arm's downstream face steepens it; it must take >= 60%
function redistribute() {
	reset();
	const A = seedReach(20, 80, 108, 80, 6, 3);
	const B = seedReach(64, 30, 64, 130, 6, 3);
	step(20 * DT);
	const pool = sim.rivers.find(r => r.outs);
	if (!pool || pool.outs.length !== 2) {
		console.log('mode=shores seed=jgrad pool=0 pass=0');
		return 1;
	}
	// steepen arm 0: hill just upstream of its ~24 px lookahead, so the ground falls
	// along the flow where the share samples the descent
	const arm = pool.outs[0].reach;
	let run = 0, li = 1;
	for (let s = 1; s < arm.cv.n && run < 24; s++) {
		run += Math.hypot(arm.cv.xy[2 * s] - arm.cv.xy[2 * s - 2], arm.cv.xy[2 * s + 1] - arm.cv.xy[2 * s - 1]);
		li = s;
	}
	const lx = arm.cv.xy[2 * li], ly = arm.cv.xy[2 * li + 1];
	sim.mapHill(lx - 8, ly, 14, 0.07);
	step(60 * DT); // shares recompute every 16 passes
	const s0 = pool.outs[0].share, s1 = pool.outs[1].share;
	const wBefore = arm.cv.w[2];
	const q0 = pool.outs[0].reach.Q;
	const v0 = q0 / (Math.max(wBefore, 1) * 0.5 * Math.sqrt(q0 / 3));
	step(T - 60 * DT);
	const wAfter = arm.cv.w[2];
	const steep = s0 >= 0.6 && s0 + s1 > 0.999 && s0 + s1 < 1.001;
	const grew = wAfter > wBefore + 0.2;
	const pass = steep && grew;
	console.log(
		'mode=shores seed=jgrad Q=3 t=' + T +
		' share0=' + s0.toFixed(3) + ' share1=' + s1.toFixed(3) +
		' w0=' + wBefore.toFixed(2) + '->' + wAfter.toFixed(2) +
		' pass=' + (pass ? 1 : 0)
	);
	return pass ? 0 : 1;
}

// double cross: two pools on the same pair, the reach between them survives, no cycle
function doubleCross() {
	reset();
	const A = seedReach(20, 80, 108, 80, 6, 3);
	const B = seedPolyline([[64, 30], [64, 110], [95, 70]], 6, 3); // crosses y=80 at x=64 and x~87
	step(40 * DT); // two formation passes at the 16-pass cadence
	const pools = sim.rivers.filter(r => r.outs);
	const twoPools = pools.length === 2;
	let bal = pools.length ? 1 : 0;
	for (const p of pools) {
		if (Math.abs(qOut(p) - p.Q) < 1e-6) continue;
		bal = 0;
	}
	// the segment between the crossings is its own reach with water on both sides
	const between = sim.rivers.find(r => !r.outs && r.cv.n >= 3 &&
		r.cv.xy[2] > 64 && r.cv.xy[2] < 80 && Math.abs(r.cv.xy[3] - 80) < 12);
	const survive = !!between && Math.abs(between.Q - 3) < 1e-6;
	step(T);
	const stillTwo = sim.rivers.filter(r => r.outs).length === 2;
	const pass = twoPools && bal && survive && stillTwo;
	console.log(
		'mode=shores seed=jh Q=3 t=' + T +
		' pools=' + pools.length +
		' balance=' + bal +
		' between=' + (survive ? 1 : 0) +
		' stable=' + (stillTwo ? 1 : 0) +
		' pass=' + (pass ? 1 : 0)
	);
	return pass ? 0 : 1;
}

process.exit(crossingX() + redistribute() + doubleCross());
