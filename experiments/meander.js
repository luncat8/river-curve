// owns: seeded-noise meander metrics: wavelength selection, translation, cutoffs
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 600;
const DT = 1 / 30;
const NP = 64;

const arcS = new Float32Array(4096);
const p1 = new Float32Array(NP);
const p2 = new Float32Array(NP);
const o = new Float32Array(NP);
const o1 = new Float32Array(NP);
const z = new Float32Array(NP);

function sampleX(cv, out) {
	const n = cv.n;
	arcS[0] = 0;
	for (let i = 1; i < n; i++) {
		const dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		arcS[i] = arcS[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	const L = arcS[n - 1];
	let j = 0;
	for (let s = 0; s < NP; s++) {
		const target = L * s / (NP - 1);
		while (j < n - 2 && arcS[j + 1] < target) j++;
		const s0 = arcS[j], s1 = arcS[j + 1];
		const t = s1 > s0 ? (target - s0) / (s1 - s0) : 0;
		out[s] = cv.xy[2 * j] + (cv.xy[2 * j + 2] - cv.xy[2 * j]) * t;
	}
	return L;
}

function detrend(series, out) {
	let m = 0;
	for (let i = 0; i < NP; i++) m += series[i];
	m /= NP;
	const mid = (NP - 1) / 2;
	let sxy = 0, sxx = 0;
	for (let i = 0; i < NP; i++) {
		const d = i - mid;
		sxy += d * (series[i] - m);
		sxx += d * d;
	}
	const b = sxx > 0 ? sxy / sxx : 0;
	for (let i = 0; i < NP; i++) out[i] = series[i] - m - b * (i - mid);
}

// wavelength via inflection spacing: robust for one or many bends
function lambdaW(series) {
	for (let i = 1; i < NP - 1; i++) z[i] = series[i + 1] - 2 * series[i] + series[i - 1];
	const hits = [];
	for (let i = 2; i < NP - 1; i++) if (z[i - 1] * z[i] < 0) hits.push(i);
	if (hits.length < 2) return 0;
	let gaps = 0;
	for (let i = 1; i < hits.length; i++) gaps += hits[i] - hits[i - 1];
	return 2 * gaps / (hits.length - 1);
}

function shiftW() {
	detrend(p1, o1);
	detrend(p2, o);
	let best = -1e9, bestLag = 0;
	for (let lag = -16; lag <= 16; lag++) {
		let r = 0;
		for (let i = 0; i < NP; i++) {
			const j = i + lag;
			if (j < 0 || j >= NP) continue;
			r += o1[i] * o[j];
		}
		if (r > best) { best = r; bestLag = lag; }
	}
	return bestLag;
}

function run(seed, mode) {
	sim.settings.mode = mode;
	sim.settings.Q = 12;
	sim.settings.tilt = 1;
	sim.settings.noiseAmp = 0.05;
	sim.mapRebuild(seed, 0.05);
	sim.riverInit(64, 8);
	const cv = sim.rivers[0].cv;
	cv.n = 0;
	let h = seed * 7919 | 0;
	for (let y = 8; y <= 248; y += 1.5) {
		h = (h * 1103515245 + 12345) & 0x7fffffff;
		sim.curveGrow(cv, 64 + 0.6 * ((h / 0x7fffffff) * 2 - 1), y, 12, 0);
	}
	sim.rivers[0].growing = false;
	const steps = Math.round(T / DT);
	const mark = steps / 2 | 0;
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) {
		sim.waterStep(DT);
		if (s === mark) sampleX(sim.rivers[0].cv, p1);
	}
	const ns = Number(process.hrtime.bigint() - t0);
	const L = sampleX(cv, p2);
	let wEnd = 0;
	for (let i = 10; i < cv.n - 10; i++) wEnd += cv.w[i];
	wEnd /= cv.n - 20;
	const ds = L / (NP - 1);
	const lam1 = lambdaW(p1) * ds / Math.max(wEnd, 1);
	const lam2 = lambdaW(p2) * ds / Math.max(wEnd, 1);
	const shift = shiftW() * ds / Math.max(wEnd, 1);
	detrend(p2, o);
	let amp = 0;
	for (let i = 0; i < NP; i++) if (Math.abs(o[i]) > amp) amp = Math.abs(o[i]);
	let disp = 0;
	for (let j = 0; j < NP; j++) disp += Math.abs(p2[j] - p1[j]);
	const mig = disp / NP / (T / 2) * 60;
	const stepMs = ns / 1e6 / steps;
	const bad = Number.isNaN(lam1) || Number.isNaN(mig) ? ' nan=1' : '';
	console.log(
		'mode=' + mode + ' seed=noise' + seed + ' Q=12 t=' + T +
		' w_end=' + wEnd.toFixed(2) +
		' lambda=' + lam1.toFixed(2) + 'w' +
		' lambda2=' + lam2.toFixed(2) + 'w' +
		' amp=' + amp.toFixed(1) +
		' shift=' + shift.toFixed(2) + 'w' +
		' mig=' + mig.toFixed(2) +
		' cutoff=' + sim.rivers[0].oxbows.length +
		' step_ms=' + stepMs.toFixed(2) + bad
	);
}

for (const mode of ['central', 'shores']) for (const seed of [1, 2, 3]) run(seed, mode);
