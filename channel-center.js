// A classic <script> shares one global scope with every other file, so the free
// functions below must stay private: both engines define initReach/stepReach.
(function () {
// Each graph reach owns one instance; module scratch stays shared because reaches are
// stepped one at a time.
function createCenterChannel() {
	const inst = {
	MAX_PTS: spline.MAX_PTS,
	n: 0,
	x: new Float32Array(spline.MAX_PTS),
	y: new Float32Array(spline.MAX_PTS),
	w: new Float32Array(spline.MAX_PTS),
	d: new Float32Array(spline.MAX_PTS),
	v: new Float32Array(spline.MAX_PTS),
	load: new Float32Array(spline.MAX_PTS),
	loadNext: new Float32Array(spline.MAX_PTS),
	capacity: new Float32Array(spline.MAX_PTS),
	tx: new Float32Array(spline.MAX_PTS),
	ty: new Float32Array(spline.MAX_PTS),
	nx: new Float32Array(spline.MAX_PTS),
	ny: new Float32Array(spline.MAX_PTS),
	kappaRaw: new Float32Array(spline.MAX_PTS),
	kappaLag: new Float32Array(spline.MAX_PTS),
	theta: new Float32Array(spline.MAX_PTS),
	lx: new Float32Array(spline.MAX_PTS),
	ly: new Float32Array(spline.MAX_PTS),
	rx: new Float32Array(spline.MAX_PTS),
	ry: new Float32Array(spline.MAX_PTS),
	dnLeft: new Float32Array(spline.MAX_PTS),
	dnRight: new Float32Array(spline.MAX_PTS),
	Q: 1,
	sourceX: 0,
	sourceY: 0,
	sinkX: 0,
	sinkY: 0,
	loadIn: 0,
	loadOut: 0,
	cutTotal: 0,
	fillTotal: 0,
	initialMass: 0,
	hashTick: 0,
	};
	inst.initReach = function (x0, y0, x1, y1, q, amp) { return initReach(inst, x0, y0, x1, y1, q, amp); };
	inst.stepReach = function (dt) { return stepReach(inst, dt); };
	inst.syncBanks = function () { return syncBanks(inst); };
	inst.constrainBanks = function () { return constrainBanks(inst); };
	inst.exportState = function () { return exportState(inst); };
	inst.fromState = function (state) { return fromState(inst, state); };
	inst.totalLoad = function () { return totalLoad(inst); };
	inst.systemMass = function () { return systemMass(inst); };
	inst.view = {
		n: 0,
		x: inst.x,
		y: inst.y,
		w: inst.w,
		d: inst.d,
		v: inst.v,
		load: inst.load,
		capacity: inst.capacity,
		kappa: inst.kappaLag,
		lx: inst.lx,
		ly: inst.ly,
		rx: inst.rx,
		ry: inst.ry,
		nLeft: 0,
		nRight: 0,
		nSpine: 0,
		Q: 1,
		engine: 'centerline',
		sourceX: 0,
		sourceY: 0,
		sinkX: 0,
		sinkY: 0,
	};
	Object.defineProperty(inst.view, 'n', { get() { return inst.n; }, enumerable: true });
	Object.defineProperty(inst.view, 'nSpine', { get() { return inst.n; }, enumerable: true });
	Object.defineProperty(inst.view, 'nLeft', { get() { return inst.n; }, enumerable: true });
	Object.defineProperty(inst.view, 'nRight', { get() { return inst.n; }, enumerable: true });
	return inst;
}


// owns: Engine A centerline reach, implicit bank widths, Channel contract and sediment boundary.
// edit for: reach seeding, endpoint rules, curve smoothing, bank synchronization and fold guards.


const centerControlX = new Float32Array(spline.MAX_PTS);
const centerControlY = new Float32Array(spline.MAX_PTS);
const centerControlW = new Float32Array(spline.MAX_PTS);
const centerControlLoad = new Float32Array(spline.MAX_PTS);
const centerNextX = new Float32Array(spline.MAX_PTS);
const centerNextY = new Float32Array(spline.MAX_PTS);
const centerNextW = new Float32Array(spline.MAX_PTS);
const centerNextLoad = new Float32Array(spline.MAX_PTS);
const centerSmoothX = new Float32Array(spline.MAX_PTS);
const centerSmoothY = new Float32Array(spline.MAX_PTS);

const BANK_WIDTH_PER_RADIUS = 0.8;
const BANK_FOLD_SPAN = 16;
const BANK_FOLD_PASSES = 6;
const BANK_FOLD_SHRINK = 0.92;

function initReach(inst, sourceX, sourceY, sinkX, sinkY, discharge, amplitude) {
	inst.sourceX = sourceX;
	inst.sourceY = sourceY;
	inst.sinkX = sinkX;
	inst.sinkY = sinkY;
	inst.Q = discharge;
	inst.loadIn = 0;
	inst.loadOut = 0;
	inst.hashTick = 0;
	const distance = Math.hypot(sinkX - sourceX, sinkY - sourceY);
	const controls = Math.max(8, Math.min(spline.MAX_PTS, Math.round(distance / 6) + 1));
	const width = hydro.equilibriumWidth(discharge);
	const cycles = Math.max(1, Math.round(distance / 88));
	const seedAmplitude = amplitude || 0;
	for (let i = 0; i < controls; i++) {
		const t = i / (controls - 1);
		centerControlX[i] = sourceX + (sinkX - sourceX) * t + seedAmplitude * Math.sin(t * cycles * Math.PI * 2);
		centerControlY[i] = sourceY + (sinkY - sourceY) * t;
		centerControlW[i] = width;
		centerControlLoad[i] = 0;
	}
	inst.n = spline.resample(centerControlX, centerControlY, centerControlW,
		centerControlLoad, controls, inst.x, inst.y, inst.w, inst.load);
	spline.evaluate(inst.x, inst.y, inst.w, inst.n,
		inst.tx, inst.ty, inst.nx, inst.ny,
		inst.kappaRaw, inst.kappaLag, inst.theta);
	inst.constrainBanks();
	hydro.updateHydraulics(inst);
	inst.syncBanks();
	for (let pass = 0; pass < 10; pass++) {
		for (let i = 0; i < inst.n; i++) {
			const half = inst.w[i] * 0.5;
			terrain.carveCrossSection(inst.x[i], inst.y[i], inst.nx[i], inst.ny[i],
				half, half, terrain.hWater - inst.d[i], Infinity, 0);
		}
	}
	inst.initialMass = inst.systemMass();
	return inst;
}

function stepReach(inst, dt) {
	spline.evaluate(inst.x, inst.y, inst.w, inst.n,
		inst.tx, inst.ty, inst.nx, inst.ny,
		inst.kappaRaw, inst.kappaLag, inst.theta);
	inst.constrainBanks();
	hydro.updateHydraulics(inst);
	hydro.beginStep(inst);
	const loadBeforeSolve = inst.totalLoad();
	inst.dnLeft.fill(0);
	inst.dnRight.fill(0);
	for (let i = 1; i < inst.n - 1; i++) hydro.solveCrossSection(inst, i, dt);
	hydro.rebalanceLoad(inst.load, inst.n,
		loadBeforeSolve + inst.cutTotal - inst.fillTotal);
	applyDisplacements(inst);
	smoothCurve(inst);
	const loadBefore = inst.totalLoad();
	const nextN = spline.resample(inst.x, inst.y, inst.w, inst.load,
		inst.n, centerNextX, centerNextY, centerNextW, centerNextLoad);
	hydro.rebalanceLoad(centerNextLoad, nextN, loadBefore);
	for (let i = 0; i < nextN; i++) {
		inst.x[i] = centerNextX[i];
		inst.y[i] = centerNextY[i];
		inst.w[i] = centerNextW[i];
		inst.load[i] = centerNextLoad[i];
	}
	inst.n = nextN;
	spline.evaluate(inst.x, inst.y, inst.w, inst.n,
		inst.tx, inst.ty, inst.nx, inst.ny,
		inst.kappaRaw, inst.kappaLag, inst.theta);
	inst.constrainBanks();
	hydro.updateHydraulics(inst);
	inst.syncBanks();
	hydro.advectLoad(inst, dt);
	inst.hashTick = (inst.hashTick + 1) & 3;
	if (inst.hashTick === 0) spline.buildHash(inst.x, inst.y, inst.n);
}

function applyDisplacements(inst) {
	const last = inst.n - 1;
	for (let i = 1; i < last; i++) {
		const shift = 0.5 * (inst.dnLeft[i] - inst.dnRight[i]);
		inst.x[i] = Math.max(1, Math.min(terrain.W - 2,
			inst.x[i] + inst.nx[i] * shift));
		inst.y[i] = Math.max(1, Math.min(terrain.H - 2,
			inst.y[i] + inst.ny[i] * shift));
		inst.w[i] = Math.max(hydro.params.wMin,
			inst.w[i] + inst.dnLeft[i] + inst.dnRight[i]);
	}
	inst.x[0] = inst.sourceX;
	inst.y[0] = inst.sourceY;
	inst.x[last] = Math.max(1, Math.min(terrain.W - 2, inst.x[last]));
	inst.y[last] = inst.sinkY;
}

function smoothCurve(inst) {
	const last = inst.n - 1;
	for (let i = 1; i < last; i++) {
		centerSmoothX[i] = inst.x[i] + 0.04 *
			(inst.x[i - 1] + inst.x[i + 1] - 2 * inst.x[i]);
		centerSmoothY[i] = inst.y[i] + 0.04 *
			(inst.y[i - 1] + inst.y[i + 1] - 2 * inst.y[i]);
	}
	centerSmoothX[0] = inst.x[0];
	centerSmoothY[0] = inst.y[0];
	centerSmoothX[last] = inst.x[last];
	centerSmoothY[last] = inst.y[last];
	for (let i = 1; i < last; i++) {
		inst.x[i] = centerSmoothX[i] - 0.03 *
			(centerSmoothX[i - 1] + centerSmoothX[i + 1] - 2 * centerSmoothX[i]);
		inst.y[i] = centerSmoothY[i] - 0.03 *
			(centerSmoothY[i - 1] + centerSmoothY[i + 1] - 2 * centerSmoothY[i]);
	}
}

function syncBanks(inst) {
	for (let i = 0; i < inst.n; i++) {
		const half = inst.w[i] * 0.5;
		inst.lx[i] = inst.x[i] + inst.nx[i] * half;
		inst.ly[i] = inst.y[i] + inst.ny[i] * half;
		inst.rx[i] = inst.x[i] - inst.nx[i] * half;
		inst.ry[i] = inst.y[i] - inst.ny[i] * half;
	}
}

function constrainBanks(inst) {
	limitBankWidth(inst);
	for (let pass = 0; pass < BANK_FOLD_PASSES; pass++) {
		syncBanks(inst);
		if (guardBankFolds(inst, inst.lx, inst.ly)) continue;
		syncBanks(inst);
		if (guardBankFolds(inst, inst.rx, inst.ry)) continue;
		break;
	}
	syncBanks(inst);
}

function limitBankWidth(inst) {
	// The inner offset radius is r - w/2; keep it positive with margin.
	const minWidth = hydro.params.wMin;
	for (let i = 0; i < inst.n; i++) {
		const radius = 1 / Math.max(1e-6, Math.abs(inst.kappaRaw[i]));
		const maxWidth = Math.max(minWidth, BANK_WIDTH_PER_RADIUS * radius);
		inst.w[i] = Math.min(inst.w[i], maxWidth);
	}
}

function guardBankFolds(inst, x, y) {
	// Nonlocal neck crossings belong to the lake-node graph, not the offset guard.
	const last = inst.n - 1;
	for (let i = 0; i < last; i++) {
		const ax = x[i];
		const ay = y[i];
		const bx = x[i + 1];
		const by = y[i + 1];
		const end = Math.min(last, i + BANK_FOLD_SPAN);
		for (let j = i + 2; j < end; j++) {
			if (!bankSegmentsCross(ax, ay, bx, by, x[j], y[j], x[j + 1], y[j + 1])) continue;
			shrinkBankWidth(inst, i, j);
			return true;
		}
	}
	return false;
}

function bankSegmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
	const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
	const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
	const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
	const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
	return abC * abD < 0 && cdA * cdB < 0;
}

function shrinkBankWidth(inst, i, j) {
	const minWidth = hydro.params.wMin;
	inst.w[i] = Math.max(minWidth, inst.w[i] * BANK_FOLD_SHRINK);
	inst.w[i + 1] = Math.max(minWidth, inst.w[i + 1] * BANK_FOLD_SHRINK);
	inst.w[j] = Math.max(minWidth, inst.w[j] * BANK_FOLD_SHRINK);
	inst.w[j + 1] = Math.max(minWidth, inst.w[j + 1] * BANK_FOLD_SHRINK);
}

function exportState(inst) {
	const view = inst.view;
	view.n = inst.n;
	view.nLeft = inst.n;
	view.nRight = inst.n;
	view.nSpine = inst.n;
	view.Q = inst.Q;
	view.sourceX = inst.sourceX;
	view.sourceY = inst.sourceY;
	view.sinkX = inst.sinkX;
	view.sinkY = inst.sinkY;
	return view;
}

function fromState(inst, state) {
	const n = state.nSpine || state.n || 0;
	if (n < 2) return inst;
	inst.n = Math.min(spline.MAX_PTS, n);
	inst.Q = state.Q;
	inst.sourceX = state.sourceX !== undefined ? state.sourceX : state.x[0];
	inst.sourceY = state.sourceY !== undefined ? state.sourceY : state.y[0];
	inst.sinkX = state.sinkX !== undefined ? state.sinkX : state.x[n - 1];
	inst.sinkY = state.sinkY !== undefined ? state.sinkY : state.y[n - 1];
	for (let i = 0; i < inst.n; i++) {
		inst.x[i] = state.x[i];
		inst.y[i] = state.y[i];
		inst.w[i] = state.w ? state.w[i] : hydro.equilibriumWidth(inst.Q);
		inst.load[i] = state.load ? state.load[i] : 0;
	}
	spline.evaluate(inst.x, inst.y, inst.w, inst.n,
		inst.tx, inst.ty, inst.nx, inst.ny,
		inst.kappaRaw, inst.kappaLag, inst.theta);
	inst.constrainBanks();
	hydro.updateHydraulics(inst);
	inst.syncBanks();
	inst.initialMass = inst.systemMass();
	return inst;
}

function totalLoad(inst) {
	return sumArray(inst.load, inst.n);
}

function systemMass(inst) {
	return terrain.totalMass() + inst.totalLoad();
}

function sumArray(values, count) {
	let sum = 0;
	let compensation = 0;
	for (let i = 0; i < count; i++) {
		const value = values[i] - compensation;
		const next = sum + value;
		compensation = (next - sum) - value;
		sum = next;
	}
	return sum;
}


const channelCenter = createCenterChannel();
globalThis.channelCenter = channelCenter;
globalThis.createCenterChannel = createCenterChannel;
if (typeof module !== 'undefined') module.exports = channelCenter;
})();
