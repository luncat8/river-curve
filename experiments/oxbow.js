// owns: forced-neck scenario: cutoff fires, the loop freezes as a pair, the reach keeps flowing
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 300;
const DT = 1 / 15;

function run(mode) {
	sim.settings.mode = mode;
	sim.settings.Q = 3;
	sim.mapRebuild(0, 0);
	sim.riverInit(64, 8);
	const riv = sim.rivers[0];
	const cv = riv.cv;
	cv.n = 0;
	// hairpin: two legs 4 px apart, w = 6 -> neck lim 6 px closes on the first scan
	for (let y = 10; y <= 100; y += 1.5) sim.curveGrow(cv, 50, y, 6, 0);
	for (let a = 0; a <= 180; a += 1.5) {
		const r = a * Math.PI / 180;
		sim.curveGrow(cv, 52 + 2 * Math.sin(r), 100 + 2 * (1 - Math.cos(r)), 6, 0);
	}
	for (let y = 100; y >= 10; y -= 1.5) sim.curveGrow(cv, 54, y, 6, 0);
	riv.growing = false;
	const steps = Math.round(T / DT);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) sim.waterStep(DT);
	const ns = Number(process.hrtime.bigint() - t0);
	const lake = riv.oxbows[0];
	let frozen = 0, nan = 0;
	if (lake) {
		const snap = Float32Array.from(lake.L.xy.subarray(0, 2 * lake.L.n));
		for (let s = 0; s < 60; s++) sim.waterStep(DT);
		frozen = snap.every((v, i) => v === lake.L.xy[i]) ? 1 : 0;
	}
	for (let i = 0; i < cv.n; i++) if (!isFinite(cv.xy[2 * i]) || !isFinite(cv.w[i])) nan++;
	console.log(
		'mode=' + mode + ' seed=hairpin Q=3 t=' + T +
		' cutoff=' + riv.oxbows.length +
		' frozen=' + frozen +
		' lake_n=' + (lake ? lake.L.n : 0) +
		' main_n=' + cv.n +
		' Q=' + riv.Q.toFixed(2) +
		' step_ms=' + (ns / 1e6 / steps).toFixed(2) +
		(nan ? ' nan=1' : '')
	);
}

for (const mode of ['central', 'shores']) run(mode);
