// owns: the two-shore water curve — water surface from the heightmap, width and speed, precise shores, bed carve.
// edit for: reach seeding, station spacing, shore derivation, surface rule, bed guarantee, sediment boundary.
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

// Convex weights: a deposition impulse must keep its sign.
const DN_SMOOTH_ALPHA = 0.25;
const DN_SMOOTH_PASSES = 2;
// A cross-section much wider than its bend radius folds its own shores.
const WIDTH_PER_RADIUS = 1.6;

function createChannel(mode) {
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
		grade: new Float32Array(spline.MAX_PTS),
		ratio: new Float32Array(spline.MAX_PTS),
		boundary: new Float32Array(spline.MAX_PTS),
		surf: new Float32Array(spline.MAX_PTS),
		dnLeft: new Float32Array(spline.MAX_PTS),
		dnRight: new Float32Array(spline.MAX_PTS),
		lx: new Float32Array(spline.MAX_PTS),
		ly: new Float32Array(spline.MAX_PTS),
		rx: new Float32Array(spline.MAX_PTS),
		ry: new Float32Array(spline.MAX_PTS),
		Q: 1,
		mode: mode === 'centerline' ? 'centerline' : 'shores',
		growing: false,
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
	inst.headOpen = () => headOpen(inst);
	inst.updateHydraulics = () => updateDepths(inst);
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
		surf: inst.surf,
		lx: inst.lx,
		ly: inst.ly,
		rx: inst.rx,
		ry: inst.ry,
		Q: 1,
		mode: inst.mode,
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
		controlW[i] = Math.max(0.5, width);
	}
	for (let i = 0; i < controls; i++) controlLoad[i] = 0;
	inst.n = spline.resample(controlX, controlY, controlW, controlLoad, controls,
		inst.x, inst.y, inst.w, inst.load);
	evaluate(inst);
	computeSurfaces(inst);
	carveBed(inst);
	computeSurfaces(inst);
	updateDepths(inst);
	syncShores(inst);
	inst.initialMass = inst.systemMass();
	return inst;
}

// Water surface = ground the channel has carved + one water depth. carves keep
// the sum(land) + sum(load) ledger exact. Where the ground rises, the water
// pools (the surface clamps to the upstream one) instead of flowing uphill.
function computeSurfaces(inst) {
	const n = inst.n;
	if (n < 1) return;
	const depth = hydro.depthFor(inst.Q);
	const minDrop = 1e-3;
	let upstream = terrain.sampleHeight(inst.x[0], inst.y[0]) + depth;
	inst.surf[0] = upstream;
	for (let i = 1; i < n; i++) {
		const stand = terrain.sampleHeight(inst.x[i], inst.y[i]) + depth;
		upstream = Math.min(stand, upstream - minDrop);
		inst.surf[i] = upstream;
	}
}

// The two flow variables: depth follows the discharge; speed is continuity, so
// narrow water runs faster. Water standing deeper than the discharge depth (a
// pool behind a rise) is a surface feature, not extra channel depth.
function updateDepths(inst) {
	const discharge = Math.max(0, inst.Q);
	const depth = hydro.depthFor(discharge);
	for (let i = 0; i < inst.n; i++) {
		inst.d[i] = depth;
		inst.v[i] = discharge / Math.max(1e-6, inst.w[i] * depth);
	}
}

// The along-flow grade the heightmap supports, sampled over a width-scaled run
// so carve noise and station-scale steps do not reach the width law.
function surfaceGrade(inst, i) {
	const reach = Math.max(4, Math.min(10, inst.w[i] * 0.5 + 2));
	const back = Math.min(inst.n - 1, i + Math.max(1, Math.round(reach / spline.DS)));
	const front = Math.max(0, i - Math.max(1, Math.round(reach / spline.DS)));
	const span = (back - front) * spline.DS;
	if (span <= 1e-6) return Math.max(1e-5, terrain.slope);
	const grade = (terrain.sampleHeight(inst.x[front], inst.y[front]) -
		terrain.sampleHeight(inst.x[back], inst.y[back])) / span;
	return Math.max(1e-5, grade);
}

// The shores are the state; the ground is written from them. This is what makes
// "water cannot disappear" structural: whatever the curves say is wet is carved
// to the water surface every step, so a shore can never end up on dry land.
// Only the volume that actually moved is booked, to the station that moved it.
function carveBed(inst) {
	const depth = hydro.depthFor(inst.Q);
	let cut = 0;
	for (let i = 0; i < inst.n; i++) {
		if (inst.Q <= 0) break;
		const bed = inst.surf[i] - depth;
		// The whole band is brought to the bed, not just the centerline: a shore
		// that widened onto dry ground must find water there. Displacement is
		// per-cell (fractional steps), so a moving shore arrives progressively.
		const half = Math.max(0.6, inst.w[i] * 0.5);
		const need = terrain.sampleHeight(inst.x[i], inst.y[i]) - bed;
		if (need <= 1e-5) continue;
		const result = terrain.carveBed(inst.x[i], inst.y[i], inst.nx[i], inst.ny[i],
			half, -Math.min(need, 0.35), need * Math.max(1, inst.w[i]) * spline.DS);
		inst.load[i] += result.cut;
		cut += result.cut;
	}
	return cut;
}

// A head whose tail bend has used up the soft turn limit has nowhere left to go:
// it stops growing rather than coiling onto its own tail.
function headOpen(inst) {
	if (inst.n < 9) return true;
	const tail = inst.n - 1;
	return Math.abs(inst.theta[tail]) < hydro.params.bendRef * hydro.params.headTurnLimit;
}

// Advance a growing reach: pin the tail at the new head, recompute the surface
// under it, carve the fresh bed and book the cut to the tail load.
function growHead(inst, headX, headY) {
	inst.sinkX = headX;
	inst.sinkY = headY;
	const last = inst.n - 1;
	inst.x[last] = headX;
	inst.y[last] = headY;
	evaluate(inst);
	computeSurfaces(inst);
	// carveBed books each station's own measured cut, so growth must not add it
	// a second time here.
	inst.cutTotal += carveBed(inst);
	syncShores(inst);
}

// A regenerated heightmap is plain again; the existing water curve is re-carved
// into it, so noise and seed can change under a live river. Every station's
// measured cut is booked to that station, so the mass ledger survives it.
function restamp(inst) {
	evaluate(inst);
	computeSurfaces(inst);
	updateDepths(inst);
	carveBed(inst);
	syncShores(inst);
	inst.initialMass = inst.systemMass();
}

function evaluate(inst) {
	spline.evaluate(inst);
	exportCounts(inst);
}

function exportCounts(inst) {
	inst.view.Q = inst.Q;
	inst.view.mode = inst.mode;
	inst.view.sourceX = inst.sourceX;
	inst.view.sourceY = inst.sourceY;
	inst.view.sinkX = inst.sinkX;
	inst.view.sinkY = inst.sinkY;
}

function stepReach(inst, dt) {
	evaluate(inst);
	computeSurfaces(inst);
	updateDepths(inst);
	hydro.beginStep(inst);
	inst.dnLeft.fill(0);
	inst.dnRight.fill(0);
	for (let i = 0; i < inst.n; i++) inst.grade[i] = surfaceGrade(inst, i);
	for (let i = 0; i < inst.n; i++) hydro.solveSection(inst, i, dt);
	if (inst.mode === 'shores') {
		for (let i = 0; i < inst.n - 1; i++) hydro.applyWidthResponse(inst, i, dt);
	} else {
		for (let i = 0; i < inst.n; i++) hydro.applyWidthResponse(inst, i, dt);
	}
	smoothDisplacements(inst);
	applyDisplacements(inst);
	capWidths(inst);
	resampleReach(inst);
	evaluate(inst);
	computeSurfaces(inst);
	updateDepths(inst);
	// The bed cut is a transport term: it enters the load before advection, so the
	// ledger is closed for every station, not only the one that was cut.
	const cut = carveBed(inst);
	inst.cutTotal += cut;
	syncShores(inst);
	hydro.advectLoad(inst, dt);
	exportCounts(inst);
}

// Bank migration varies smoothly along a real channel; filtering the displacement
// field removes station-to-station zigzag without damping bend growth.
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

// Shores are the water edges: a width change moves both, so they stay on their
// own sides of the centerline and can never cross.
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

// Water that cannot physically be met on a bend tighter than the channel is wide:
// the shore offset would fold. The excess stands as open water instead.
function capWidths(inst) {
	for (let i = 0; i < inst.n; i++) {
		const radius = 1 / Math.max(1e-6, Math.abs(inst.kappaLag[i]));
		const cap = WIDTH_PER_RADIUS * radius;
		if (inst.w[i] > cap && cap > 0.5) inst.w[i] = cap;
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
	computeSurfaces(inst);
	updateDepths(inst);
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
