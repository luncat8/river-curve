// owns: the channel model — one water curve, its width, derived shores, Channel contract.
// edit for: reach seeding, station spacing, shore derivation, sediment boundary.
(function () {
// Reaches are stepped one at a time, so module scratch is shared by all of them.
const controlX = new Float32Array(spline.MAX_PTS);
const controlY = new Float32Array(spline.MAX_PTS);
const controlW = new Float32Array(spline.MAX_PTS);
const controlLoad = new Float32Array(spline.MAX_PTS);
const nextX = new Float32Array(spline.MAX_PTS);
const nextY = new Float32Array(spline.MAX_PTS);
const nextW = new Float32Array(spline.MAX_PTS);
const nextLoad = new Float32Array(spline.MAX_PTS);
const dnSmoothLeft = new Float32Array(spline.MAX_PTS);
const dnSmoothRight = new Float32Array(spline.MAX_PTS);

// Convex weights: a deposition impulse must keep its sign (findings: seed-3).
const DN_SMOOTH_ALPHA = 0.25;
const DN_SMOOTH_PASSES = 2;
// A cross-section much wider than its bend radius folds its own shores; the
// excess is lake geometry for the graph contact sweep, never a cross-section.
const WIDTH_PER_RADIUS = 1.6;

function createChannel() {
	const inst = {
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
		kappa: new Float32Array(spline.MAX_PTS),
		kappaLag: new Float32Array(spline.MAX_PTS),
		theta: new Float32Array(spline.MAX_PTS),
		runLen: new Float32Array(spline.MAX_PTS),
		dnLeft: new Float32Array(spline.MAX_PTS),
		dnRight: new Float32Array(spline.MAX_PTS),
		lx: new Float32Array(spline.MAX_PTS),
		ly: new Float32Array(spline.MAX_PTS),
		rx: new Float32Array(spline.MAX_PTS),
		ry: new Float32Array(spline.MAX_PTS),
		Q: 1,
		sourceX: 0,
		sourceY: 0,
		sinkX: 0,
		sinkY: 0,
		loadIn: 0,
		loadOut: 0,
		externalInflow: 0,
		cutTotal: 0,
		fillTotal: 0,
		initialMass: 0,
	};
	inst.initReach = (x0, y0, x1, y1, q, amp) => initReach(inst, x0, y0, x1, y1, q, amp);
	inst.growHead = (x, y) => growHead(inst, x, y);
	inst.restamp = () => restamp(inst);
	inst.stepReach = dt => stepReach(inst, dt);
	inst.exportState = () => inst.view;
	inst.fromState = state => fromState(inst, state);
	inst.totalLoad = () => sumLoad(inst.load, inst.n);
	inst.systemMass = () => terrain.totalMass() + inst.totalLoad();
	inst.view = {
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
		Q: 1,
		sourceX: 0,
		sourceY: 0,
		sinkX: 0,
		sinkY: 0,
	};
	defineCount(inst.view, 'n', () => inst.n);
	return inst;
}

function defineCount(target, name, read) {
	Object.defineProperty(target, name, { get: read, enumerable: true });
}

function initReach(inst, sourceX, sourceY, sinkX, sinkY, discharge, amplitude) {
	inst.sourceX = sourceX;
	inst.sourceY = sourceY;
	inst.sinkX = sinkX;
	inst.sinkY = sinkY;
	inst.Q = Math.max(0, discharge);
	inst.loadIn = 0;
	inst.loadOut = 0;
	const distance = Math.hypot(sinkX - sourceX, sinkY - sourceY);
	const controls = Math.max(8, Math.min(spline.MAX_PTS, Math.round(distance / 6) + 1));
	const width = hydro.equilibriumWidth(inst.Q, terrain.slope);
	const cycles = Math.max(1, Math.round(distance / 88));
	const seedAmplitude = amplitude || 0;
	for (let i = 0; i < controls; i++) {
		const t = i / (controls - 1);
		controlX[i] = sourceX + (sinkX - sourceX) * t + seedAmplitude * Math.sin(t * cycles * Math.PI * 2);
		controlY[i] = sourceY + (sinkY - sourceY) * t;
		controlW[i] = width;
		controlLoad[i] = 0;
	}
	inst.n = spline.resample(controlX, controlY, controlW, controlLoad, controls,
		inst.x, inst.y, inst.w, inst.load);
	evaluate(inst);
	hydro.updateHydraulics(inst);
	syncShores(inst);
	// Repeated passes: one stamp only lowers a cell by its budget, so a fresh
	// channel needs several to reach bed depth.
	for (let pass = 0; pass < 10; pass++) {
		for (let i = 0; i < inst.n; i++) stampSection(inst, i, 0, 0);
	}
	inst.initialMass = inst.systemMass();
	return inst;
}

// Advance a growing reach: pin the tail at the new head, then cut the fresh bed
// down over several passes and book the removed mass to the tail's load, so the
// water front always sits on wet ground without drifting the system mass.
function growHead(inst, headX, headY) {
	inst.sinkX = headX;
	inst.sinkY = headY;
	const last = inst.n - 1;
	inst.x[last] = headX;
	inst.y[last] = headY;
	let cut = 0;
	for (let pass = 0; pass < 10; pass++) {
		stampSection(inst, last, 0, 0);
		cut += terrain.stampResult.cut;
		if (terrain.stampResult.cut < 1e-6) break;
	}
	inst.load[last] += cut;
}

// A regenerated heightmap is plain again; carving the existing water curve into
// it is what lets terrain generation change under a live river.
function restamp(inst) {
	evaluate(inst);
	hydro.updateHydraulics(inst);
	for (let pass = 0; pass < 10; pass++) {
		for (let i = 0; i < inst.n; i++) stampSection(inst, i, 0, 0);
	}
	syncShores(inst);
	inst.initialMass = inst.systemMass();
}

function evaluate(inst) {
	spline.evaluate(inst);
	exportCounts(inst);
}

function exportCounts(inst) {
	inst.view.Q = inst.Q;
	inst.view.sourceX = inst.sourceX;
	inst.view.sourceY = inst.sourceY;
	inst.view.sinkX = inst.sinkX;
	inst.view.sinkY = inst.sinkY;
}

function stepReach(inst, dt) {
	evaluate(inst);
	hydro.updateHydraulics(inst);
	hydro.beginStep(inst);
	const loadBeforeSolve = sumLoad(inst.load, inst.n);
	inst.dnLeft.fill(0);
	inst.dnRight.fill(0);
	for (let i = 1; i < inst.n - 1; i++) hydro.solveCrossSection(inst, i, dt);
	// The pinned source and head stations carry no cross-section solve, but their
	// water still drains and returns with the discharge.
	hydro.applyWaterWidthResponse(inst, 0, dt, inst.w[0]);
	hydro.applyWaterWidthResponse(inst, inst.n - 1, dt, inst.w[inst.n - 1]);
	hydro.rebalanceLoad(inst.load, inst.n,
		loadBeforeSolve + inst.cutTotal - inst.fillTotal);
	smoothDisplacements(inst);
	applyDisplacements(inst);
	resampleReach(inst);
	evaluate(inst);
	hydro.updateHydraulics(inst);
	syncShores(inst);
	hydro.advectLoad(inst, dt);
	exportCounts(inst);
}

// Bank migration varies smoothly along a real channel; filtering the displacement
// field removes station-to-station zigzag without the meander-killing effect of
// smoothing the curve itself (findings: geometry and shores).
function smoothDisplacements(inst) {
	const n = inst.n;
	if (n < 5) return;
	for (let pass = 0; pass < DN_SMOOTH_PASSES; pass++) {
		dnSmoothLeft[0] = inst.dnLeft[0];
		dnSmoothRight[0] = inst.dnRight[0];
		for (let i = 1; i < n - 1; i++) {
			dnSmoothLeft[i] = inst.dnLeft[i] + DN_SMOOTH_ALPHA *
				(inst.dnLeft[i - 1] + inst.dnLeft[i + 1] - 2 * inst.dnLeft[i]);
			dnSmoothRight[i] = inst.dnRight[i] + DN_SMOOTH_ALPHA *
				(inst.dnRight[i - 1] + inst.dnRight[i + 1] - 2 * inst.dnRight[i]);
		}
		dnSmoothLeft[n - 1] = inst.dnLeft[n - 1];
		dnSmoothRight[n - 1] = inst.dnRight[n - 1];
		for (let i = 0; i < n; i++) {
			inst.dnLeft[i] = dnSmoothLeft[i];
			inst.dnRight[i] = dnSmoothRight[i];
		}
	}
}

// The centerline carries the bend migration; the shores are the water edges, so a
// width change moves both of them and no shore can end up on the far side.
function applyDisplacements(inst) {
	const last = inst.n - 1;
	for (let i = 1; i < last; i++) {
		const shift = 0.5 * (inst.dnLeft[i] - inst.dnRight[i]);
		inst.x[i] = clampX(inst.x[i] + inst.nx[i] * shift);
		inst.y[i] = clampY(inst.y[i] + inst.ny[i] * shift);
		inst.w[i] = Math.max(0, inst.w[i] + inst.dnLeft[i] + inst.dnRight[i]);
	}
	inst.x[0] = inst.sourceX;
	inst.y[0] = inst.sourceY;
	inst.x[last] = inst.sinkX;
	inst.y[last] = inst.sinkY;
	inst.w[0] = Math.max(0, inst.w[0] + inst.dnLeft[0] + inst.dnRight[0]);
	inst.w[last] = Math.max(0, inst.w[last] + inst.dnLeft[last] + inst.dnRight[last]);
}

function resampleReach(inst) {
	const before = sumLoad(inst.load, inst.n);
	const nextN = spline.resample(inst.x, inst.y, inst.w, inst.load, inst.n,
		nextX, nextY, nextW, nextLoad);
	hydro.rebalanceLoad(nextLoad, nextN, before);
	for (let i = 0; i < nextN; i++) {
		inst.x[i] = nextX[i];
		inst.y[i] = nextY[i];
		inst.w[i] = nextW[i];
		inst.load[i] = nextLoad[i];
	}
	inst.n = nextN;
	capWidths(inst);
}

// The water target cannot physically be met on a bend tighter than the channel is
// wide: the shore offset would fold onto itself. Water that cannot fit is lake
// geometry; dropping it here (after interpolation, on filtered curvature) keeps
// the width honest instead of losing volume mid-step.
function capWidths(inst) {
	for (let i = 0; i < inst.n; i++) {
		const radius = 1 / Math.max(1e-6, Math.abs(inst.kappaLag[i]));
		const cap = WIDTH_PER_RADIUS * radius;
		if (inst.w[i] > cap) inst.w[i] = cap;
	}
}

function syncShores(inst) {
	for (let i = 0; i < inst.n; i++) {
		const half = inst.w[i] * 0.5;
		inst.lx[i] = inst.x[i] + inst.nx[i] * half;
		inst.ly[i] = inst.y[i] + inst.ny[i] * half;
		inst.rx[i] = inst.x[i] - inst.nx[i] * half;
		inst.ry[i] = inst.y[i] - inst.ny[i] * half;
	}
}

function stampSection(inst, i, dnLeft, dnRight) {
	const half = inst.w[i] * 0.5;
	terrain.carveCrossSection(inst.x[i], inst.y[i], inst.nx[i], inst.ny[i],
		half + dnLeft, half + dnRight, terrain.hWater - inst.d[i], Infinity, 0);
}

function fromState(inst, state) {
	const n = state.n;
	if (n < 2) return inst;
	inst.n = Math.min(spline.MAX_PTS, n);
	inst.Q = state.Q;
	inst.sourceX = state.sourceX !== undefined ? state.sourceX : state.x[0];
	inst.sourceY = state.sourceY !== undefined ? state.sourceY : state.y[0];
	inst.sinkX = state.sinkX !== undefined ? state.sinkX : state.x[inst.n - 1];
	inst.sinkY = state.sinkY !== undefined ? state.sinkY : state.y[inst.n - 1];
	for (let i = 0; i < inst.n; i++) {
		inst.x[i] = state.x[i];
		inst.y[i] = state.y[i];
		inst.w[i] = state.w ? state.w[i] : hydro.equilibriumWidth(inst.Q, terrain.slope);
		inst.load[i] = state.load ? state.load[i] : 0;
	}
	evaluate(inst);
	hydro.updateHydraulics(inst);
	syncShores(inst);
	inst.initialMass = inst.systemMass();
	return inst;
}

function clampX(value) {
	return Math.max(1, Math.min(terrain.W - 2, value));
}

function clampY(value) {
	return Math.max(1, Math.min(terrain.H - 2, value));
}

function sumLoad(values, count) {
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

globalThis.createChannel = createChannel;
if (typeof module !== 'undefined') module.exports = createChannel;
})();
