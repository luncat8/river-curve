// owns: straight-seed width settling sweeps, one log line per run
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 1500;
const DT = 1 / 15;

const RUNS = [];
for (const w0 of [3, 12, 24, 40]) RUNS.push({ w0, Q: 3, tilt: 1 });
for (const Q of [3, 12, 32]) RUNS.push({ w0: 24, Q, tilt: 1 });
for (const tilt of [1, 4, 0.25]) RUNS.push({ w0: 24, Q: 3, tilt });

function wEqOf(Q, tilt) {
	return 6 * Math.sqrt(Q / 3) / Math.sqrt(tilt);
}

function meanW(cv) {
	let s = 0, n = 0;
	for (let i = 10; i < cv.n - 10; i++) {
		s += cv.w[i];
		n++;
	}
	return s / n;
}

function run(r, mode) {
	sim.settings.mode = mode;
	sim.settings.Q = r.Q;
	sim.settings.tilt = r.tilt;
	sim.mapRebuild(0, 0);
	sim.riverInit(64, 8);
	const cv = sim.rivers[0].cv;
	cv.n = 0;
	for (let y = 8; y <= 248; y += 1.5) sim.curveGrow(cv, 64, y, r.w0, 0);
	sim.rivers[0].growing = false;
	const wEq = wEqOf(r.Q, r.tilt);
	const sign0 = Math.sign(r.w0 - wEq) || 1;
	let crossed = false;
	let overshoot = 0;
	let wEnd = 0;
	const steps = Math.round(T / DT);
	const tailFrom = steps - Math.round(0.05 * steps);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) {
		sim.waterStep(DT);
		const w = meanW(cv);
		if (!crossed && Math.sign(w - wEq) !== sign0) crossed = true;
		if (crossed && -sign0 * (w - wEq) > overshoot) overshoot = -sign0 * (w - wEq);
		if (s >= tailFrom) wEnd += w;
	}
	const ns = Number(process.hrtime.bigint() - t0);
	wEnd /= steps - tailFrom;
	const stepMs = ns / 1e6 / steps;
	const bad = Number.isNaN(wEnd) ? ' nan=1' : '';
	console.log(
		'mode=' + mode + ' seed=straight Q=' + r.Q + ' S=x' + r.tilt +
		' t=' + T + ' w0=' + r.w0 +
		' w_eq=' + wEq.toFixed(2) +
		' w_end=' + wEnd.toFixed(2) +
		' w_err=' + (Math.abs(wEnd - wEq) / wEq).toFixed(4) +
		' overshoot=' + Math.max(overshoot, 0).toFixed(2) +
		' step_ms=' + stepMs.toFixed(2) + bad
	);
}

for (const mode of ['central', 'shores']) for (const r of RUNS) run(r, mode);
