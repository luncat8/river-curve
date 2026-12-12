// owns: load ledger: (eroded - deposited) + (in - out) + (width term) = change of in-transit load
// the width term is exact: d(c*w) = w*dc + c*dw, and the model's widening water carries
// concentration c (index.md's c' = c + volume/(w*ds)); at steady state dw -> 0 and the plan's
// "eroded = deposited + exported" is this identity with dM = 0. D is capped by the load
// present, the rest is bank collapse. loop mode.
// edit for: run matrix, metrics, run length

const path = require('path');
const { loadPage } = require('./lib/vm.js');

const sim = loadPage(path.join(__dirname, '..'));

const T = 900;
const DT = 1 / 15;
const arc = new Float32Array(4096);
const cPre = new Float32Array(4096);
const wPre = new Float32Array(4096);
const dsBuf = new Float32Array(4096);

function sumM(cv) {
	const n = cv.n;
	arc[0] = 0;
	for (let i = 1; i < n; i++) {
		const dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	let M = 0;
	for (let i = 1; i < n; i++) M += cv.c[i] * cv.w[i] * (arc[i] - arc[i - 1]);
	return M;
}

function run(mode, w0) {
	sim.settings.mode = mode;
	sim.settings.sourceFeed = 'loop';
	sim.settings.k_e = 0.05;
	sim.settings.k_d = 0.1;
	sim.settings.Q = 3;
	sim.settings.tilt = 1;
	sim.mapRebuild(0, 0);
	sim.riverInit(64, 8);
	const cv = sim.rivers[0].cv;
	cv.n = 0;
	for (let y = 8; y <= 248; y += 1.5) sim.curveGrow(cv, 64, y, w0, 0);
	sim.rivers[0].growing = false;
	let E = 0, D = 0, In = 0, Out = 0, A = 0, dM = 0, M0 = 0;
	const steps = Math.round(T / DT);
	const tail = Math.round(600 / DT);
	const t0 = process.hrtime.bigint();
	for (let s = 0; s < steps; s++) {
		const n = cv.n;
		for (let i = 0; i < n; i++) {
			cPre[i] = cv.c[i];
			wPre[i] = cv.w[i];
		}
		const c0pre = cv.c[0];
		if (s === tail) M0 = sumM(cv);
		sim.waterStep(DT);
		if (s < tail) continue;
		const m = cv.n;
		arc[0] = 0;
		for (let i = 1; i < m; i++) {
			const dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
			arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
		}
		for (let i = 1; i < m; i++) dsBuf[i] = arc[i] - arc[i - 1];
		dsBuf[0] = dsBuf[1] || 1;
		// section 0 is overwritten by the source feed each step, so its exchange is void
		for (let i = 1; i < Math.min(n, m); i++) {
			const ex = sim.wtr.bal[i] * DT;
			if (ex > 0) E += ex * dsBuf[i];
			else D += Math.min(-ex, cPre[i] * cv.w[i]) * dsBuf[i];
			A += cPre[i] * (cv.w[i] - wPre[i]) * dsBuf[i];
		}
		In += c0pre * sim.wtr.v[0] * cv.w[0] * DT;
		const e = Math.min(m, n) - 1;
		Out += cPre[n - 1] * sim.wtr.v[e] * cv.w[e] * DT;
		const M1 = sumM(cv);
		dM += M1 - M0;
		M0 = M1;
	}
	const ns = Number(process.hrtime.bigint() - t0);
	const led = dM - (E - D + In - Out + A);
	const scale = Math.max(E, D, In, Math.abs(Out), Math.abs(A), Math.abs(dM), 1);
	const err = Math.abs(led) / scale;
	console.log(
		'mode=' + mode + ' seed=straight Q=3 t=' + T + ' feed=loop w0=' + w0 +
		' E=' + E.toFixed(3) + ' D=' + D.toFixed(3) +
		' In=' + In.toFixed(3) + ' Out=' + Out.toFixed(3) +
		' width=' + A.toFixed(3) +
		' dM=' + dM.toFixed(4) +
		' ledger_err=' + err.toFixed(5) +
		' pass=' + (err < 0.001 ? 1 : 0) +
		' step_ms=' + (ns / 1e6 / steps).toFixed(2)
	);
	return err < 0.001 ? 0 : 1;
}

let fail = 0;
for (const mode of ['central', 'shores']) for (const w0 of [3, 24]) fail += run(mode, w0);
process.exit(fail);
