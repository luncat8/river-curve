// owns: two-reach scenarios: crossing forms a mixing junction (0.5), confluence sums Q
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

function step(t) {
	const steps = Math.round(t / DT);
	for (let s = 0; s < steps; s++) sim.waterStep(DT);
}

function crossing() {
	sim.settings.mode = 'shores';
	sim.mapRebuild(0, 0);
	sim.sources.length = 0;
	sim.rivers.length = 0;
	const A = seedReach(20, 80, 108, 80, 6, 3); // tips sit past the other band: mid-body crossing
	const B = seedReach(64, 30, 64, 130, 6, 3);
	step(T);
	const pool = sim.rivers.find(r => r.outs);
	const formed = !!pool && pool.outs.length === 2;
	const links = sim.rivers.filter(r => r.down).length;
	const qOk = Math.abs(A.Q - 3) < 1e-6 && Math.abs(B.Q - 3) < 1e-6;
	let mix = 0, bal = 0;
	if (formed) {
		const [o1, o2] = pool.outs.map(o => o.reach);
		mix = Math.abs(o1.cv.c[0] - o2.cv.c[0]) < 1e-6 ? 1 : 0;
		const outQ = pool.outs.reduce((s, o) => s + o.reach.Q, 0);
		bal = Math.abs(outQ - pool.Q) < 1e-6 && Math.abs(pool.Q - 6) < 1e-6 ? 1 : 0;
	}
	console.log(
		'mode=shores seed=crossing Q=3 t=' + T +
		' rivers=' + sim.rivers.length +
		' links=' + links +
		' pool=' + (formed ? 1 : 0) +
		' mix=' + mix +
		' balance=' + bal +
		' q_preserved=' + (qOk ? 1 : 0) +
		' wA=' + A.cv.w[10].toFixed(2) + ' wB=' + B.cv.w[10].toFixed(2)
	);
}

function confluence() {
	sim.settings.mode = 'shores';
	sim.mapRebuild(0, 0);
	sim.sources.length = 0;
	sim.rivers.length = 0;
	const A = seedReach(64, 10, 64, 140, 6, 3);
	const P = seedReach(90, 100, 66, 100, 6, 3); // P's tip lands inside A's band
	step(20 * DT); // cover one full contact-scan cadence (16 passes) plus pin and sum
	const Y = sim.rivers.find(r => r !== A && r !== P);
	const split = !!Y && A.down === Y && P.down === Y;
	const qSum = !!Y && Math.abs(Y.Q - 6) < 1e-6;
	// pin writes L/R after the local steps, so the tail matches the child head exactly
	const pin = !!Y &&
		Math.hypot(P.L.xy[2 * (P.cv.n - 1)] - Y.L.xy[0], P.L.xy[2 * (P.cv.n - 1) + 1] - Y.L.xy[1]) < 1e-6 &&
		Math.hypot(P.R.xy[2 * (P.cv.n - 1)] - Y.R.xy[0], P.R.xy[2 * (P.cv.n - 1) + 1] - Y.R.xy[1]) < 1e-6;
	step(T);
	const qAfter = !!Y && Math.abs(Y.Q - 6) < 1e-6 && Y.cv.n > 2;
	console.log(
		'mode=shores seed=confluence Q=3 t=' + T +
		' rivers=' + sim.rivers.length +
		' split=' + (split ? 1 : 0) +
		' q_sum=' + (qSum ? 1 : 0) +
		' pinned=' + (pin ? 1 : 0) +
		' q_after=' + (qAfter ? 1 : 0) +
		' y_n=' + (Y ? Y.cv.n : 0)
	);
}

function joinHead() {
	sim.settings.mode = 'shores';
	sim.mapRebuild(0, 0);
	sim.sources.length = 0;
	sim.rivers.length = 0;
	const X = seedReach(64, 10, 64, 120, 6, 3);
	const P = seedReach(90, 10, 64, 10, 6, 3); // P's tip at X's head: join, no split
	step(20 * DT); // one full contact-scan cadence plus pin
	const joined = P.down === X && sim.rivers.length === 2;
	const qOk = Math.abs(X.Q - 6) < 1e-6;
	console.log(
		'mode=shores seed=joinhead Q=3 t=' + T +
		' rivers=' + sim.rivers.length +
		' joined=' + (joined ? 1 : 0) +
		' q_sum=' + (qOk ? 1 : 0)
	);
}

crossing();
confluence();
joinHead();
