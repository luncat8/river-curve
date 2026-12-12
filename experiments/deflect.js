// owns: hill deflection: same seeded bend, hill moved -> different bend; hill vs flat -> deflects
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 300;
const DT = 1 / 15;
const NP = 64;

function profile(mode, hillX) {
	sim.settings.mode = mode;
	sim.settings.Q = 12;
	sim.settings.tilt = 1;
	sim.mapRebuild(0, 0);
	if (hillX >= 0) sim.mapHill(hillX, 110, 24, 0.08);
	sim.riverInit(64, 8);
	const cv = sim.rivers[0].cv;
	cv.n = 0;
	for (let y = 10; y <= 240; y += 1.5) sim.curveGrow(cv, 64 + 8 * Math.sin(2 * Math.PI * (y - 10) / 80), y, 12, 0);
	sim.rivers[0].growing = false;
	const steps = Math.round(T / DT);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) sim.waterStep(DT);
	const ns = Number(process.hrtime.bigint() - t0);
	const out = new Float32Array(NP);
	const arc = new Float32Array(4096);
	arc[0] = 0;
	for (let i = 1; i < cv.n; i++) {
		const dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	const L = arc[cv.n - 1];
	let j = 0;
	for (let s2 = 0; s2 < NP; s2++) {
		const target = L * s2 / (NP - 1);
		while (j < cv.n - 2 && arc[j + 1] < target) j++;
		out[s2] = cv.xy[2 * j];
	}
	return { out, stepMs: ns / 1e6 / steps };
}

function maxDiff(a, b) {
	let m = 0;
	for (let i = 0; i < NP; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
	return m;
}

function run(mode) {
	const flat = profile(mode, -1);
	const hillA = profile(mode, 44);
	const hillB = profile(mode, 84);
	const dHill = maxDiff(hillA.out, flat.out);
	const dMoved = maxDiff(hillA.out, hillB.out);
	console.log(
		'mode=' + mode + ' seed=sine Q=12 t=' + T +
		' d_hill=' + dHill.toFixed(2) +
		' d_moved=' + dMoved.toFixed(2) +
		' step_ms=' + flat.stepMs.toFixed(2)
	);
}

for (const mode of ['central', 'shores']) run(mode);
