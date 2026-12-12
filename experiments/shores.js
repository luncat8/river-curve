// owns: two-shore mode measurements: settle, bend, oxbow, mode switch, click api, crossing
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 1500;
const DT = 1 / 15;

function wEqOf(Q) {
	return 6 * Math.sqrt(Q / 3);
}

function meanW(cv, from, to) {
	let s = 0;
	for (let i = from; i < to; i++) s += cv.w[i];
	return s / (to - from);
}

function seedStraight(cv, x, w0) {
	cv.n = 0;
	for (let y = 8; y <= 248; y += 1.5) sim.curveGrow(cv, x, y, w0, 0);
}

function fresh(mode, Q) {
	sim.settings.mode = mode;
	sim.settings.Q = Q;
	sim.settings.tilt = 1;
	sim.mapRebuild(0, 0);
	sim.riverInit(64, 8);
	return sim.rivers[0];
}

function nanOf(cv) {
	for (let i = 0; i < cv.n; i++) {
		if (Number.isNaN(cv.xy[2 * i]) || Number.isNaN(cv.w[i])) return 1;
	}
	return 0;
}

// acceptance: a wide seed narrows to w_eq, a narrow one widens, no overshoot
function settle(w0, Q) {
	const riv = fresh('2 shores', Q);
	seedStraight(riv.cv, 64, w0);
	riv.growing = false;
	const wEq = wEqOf(Q);
	const sign0 = Math.sign(w0 - wEq) || 1;
	let crossed = false, overshoot = 0, wEnd = 0;
	const steps = Math.round(T / DT);
	const tailFrom = steps - Math.round(0.05 * steps);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) {
		sim.waterStep(DT);
		const w = meanW(riv.cv, 10, riv.cv.n - 10);
		if (!crossed && Math.sign(w - wEq) !== sign0) crossed = true;
		if (crossed && -sign0 * (w - wEq) > overshoot) overshoot = -sign0 * (w - wEq);
		if (s >= tailFrom) wEnd += w;
	}
	const stepMs = Number(process.hrtime.bigint() - t0) / 1e6 / steps;
	wEnd /= steps - tailFrom;
	console.log(
		'mode=shores seed=straight Q=' + Q + ' S=x1 t=' + T + ' w0=' + w0 +
		' w_eq=' + wEq.toFixed(2) +
		' w_end=' + wEnd.toFixed(2) +
		' w_err=' + (Math.abs(wEnd - wEq) / wEq).toFixed(4) +
		' overshoot=' + Math.max(overshoot, 0).toFixed(2) +
		' step_ms=' + stepMs.toFixed(2) +
		' nan=' + nanOf(riv.cv)
	);
}

function firstApex(cv) {
	// apex of the upstream wave: the bend band's first lobe, y < 110
	let best = 0, bi = 0;
	for (let i = 0; i < cv.n; i++) {
		if (cv.xy[2 * i + 1] > 110) break;
		const d = Math.abs(cv.xy[2 * i] - 64);
		if (d > best) { best = d; bi = i; }
	}
	return { x: cv.xy[2 * bi], y: cv.xy[2 * bi + 1], amp: best };
}

// acceptance: the outer bank erodes, the inner deposits, w stays put while the bend moves
function bend() {
	const riv = fresh('2 shores', 12);
	const cv = riv.cv;
	cv.n = 0;
	for (let y = 8; y <= 248; y += 1.5) sim.curveGrow(cv, 64 + 14 * Math.sin(2 * Math.PI * (y - 8) / 90), y, 12, 0);
	riv.growing = false;
	const a0 = firstApex(cv);
	const steps = Math.round(300 / DT);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) sim.waterStep(DT);
	const stepMs = Number(process.hrtime.bigint() - t0) / 1e6 / steps;
	const a1 = firstApex(cv);
	let wMin = Infinity, wMax = -Infinity;
	for (let i = 10; i < cv.n - 10; i++) {
		if (cv.w[i] < wMin) wMin = cv.w[i];
		if (cv.w[i] > wMax) wMax = cv.w[i];
	}
	console.log(
		'mode=shores seed=bend Q=12 t=300' +
		' w_min=' + wMin.toFixed(2) + ' w_max=' + wMax.toFixed(2) +
		' amp=' + a1.amp.toFixed(1) + ' apex_dy=' + (a1.y - a0.y).toFixed(1) +
		' step_ms=' + stepMs.toFixed(2) +
		' nan=' + nanOf(cv)
	);
}

// acceptance: a forced neck closes into a retained oxbow, never a crossing
function oxbow() {
	const riv = fresh('2 shores', 12);
	const cv = riv.cv;
	cv.n = 0;
	const add = (x, y) => sim.curveGrow(cv, x, y, 12, 0);
	for (let y = 20; y <= 140; y += 4) add(44, y);
	for (let x = 48; x <= 84; x += 4) add(x, 144);
	for (let y = 140; y >= 24; y -= 4) add(84, y);
	add(80, 18); add(56, 14); add(48, 30); add(45, 44);
	riv.growing = false;
	const n0 = cv.n;
	const steps = Math.round(600 / DT);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) sim.waterStep(DT);
	const stepMs = Number(process.hrtime.bigint() - t0) / 1e6 / steps;
	console.log(
		'mode=shores seed=loop Q=12 t=600' +
		' cutoff=' + riv.oxbows.length +
		' pair=' + (riv.oxbows.length && riv.oxbows[0].pair ? 1 : 0) +
		' lake=' + (riv.oxbows.length ? riv.oxbows[0].n : 0) +
		' n0=' + n0 + ' n_end=' + cv.n +
		' step_ms=' + stepMs.toFixed(2) +
		' nan=' + nanOf(cv)
	);
}

// gui.1: mode changes rebuild from the current curves, no jump in w
function modeSwitch() {
	const riv = fresh('central line', 3);
	seedStraight(riv.cv, 64, 24);
	riv.growing = false;
	for (let s = 0; s < 300; s++) sim.waterStep(DT);
	const before = Float32Array.from(riv.cv.w.subarray(0, riv.cv.n));
	sim.settings.mode = '2 shores';
	sim.waterSyncAll();
	let jump = 0;
	for (let i = 0; i < riv.cv.n; i++) {
		const dx = riv.L[2 * i] - riv.R[2 * i], dy = riv.L[2 * i + 1] - riv.R[2 * i + 1];
		const d = Math.abs(Math.sqrt(dx * dx + dy * dy) - before[i]);
		if (d > jump) jump = d;
	}
	sim.settings.mode = 'central line';
	sim.waterSyncAll();
	let back = 0;
	for (let i = 0; i < riv.cv.n; i++) {
		const d = Math.abs(riv.cv.w[i] - before[i]);
		if (d > back) back = d;
	}
	console.log('mode=switch seed=straight Q=3 w_jump=' + jump.toFixed(4) + ' w_back=' + back.toFixed(4));
}

// gui.1 click-source: click spawns, a second click on the source removes, both step clean
function clickApi() {
	sim.settings.mode = 'central line';
	sim.settings.Q = 3;
	sim.mapRebuild(0, 0);
	sim.riverInit(64, 8);
	const n0 = sim.rivers.length;
	sim.riverClick(30, 60, 5);
	const nSpawn = sim.rivers.length;
	sim.riverClick(30, 60, 5);
	const nAfterRm = sim.rivers.length;
	sim.riverClick(100, 200, 7);
	const nEnd = sim.rivers.length;
	for (let s = 0; s < 60; s++) sim.waterStep(DT);
	let nan = 0;
	for (const r of sim.rivers) nan |= nanOf(r.cv);
	console.log('mode=click n0=' + n0 + ' n_spawn=' + nSpawn + ' n_after_rm=' + nAfterRm + ' n_end=' + nEnd + ' nan=' + nan);
}

// acceptance: two rivers crossing keep both Q and stay finite (no node, no exchange)
function crossing() {
	sim.settings.mode = '2 shores';
	sim.settings.Q = 3;
	sim.settings.tilt = 1;
	sim.mapRebuild(0, 0);
	sim.riverInit(64, 8);
	sim.riverSpawn(20, 128, 12);
	const a = sim.rivers[0], b = sim.rivers[1];
	seedStraight(a.cv, 64, 10);
	b.cv.n = 0;
	for (let x = 20; x <= 108; x += 1.5) sim.curveGrow(b.cv, x, 128, 10, 0);
	a.growing = false; b.growing = false;
	for (let s = 0; s < 200; s++) sim.waterStep(DT);
	const nan = nanOf(a.cv) | nanOf(b.cv);
	console.log(
		'mode=shores seed=cross q_a=' + a.src.Q + ' q_b=' + b.src.Q +
		' n_a=' + a.cv.n + ' n_b=' + b.cv.n +
		' nan=' + nan
	);
}

for (const w0 of [3, 12, 24, 40]) settle(w0, 3);
for (const Q of [12, 32]) settle(24, Q);
bend();
oxbow();
modeSwitch();
clickApi();
crossing();
