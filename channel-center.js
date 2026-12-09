// owns: Engine A centerline reach, implicit bank widths, Channel contract and sediment boundary.
// edit for: reach seeding, endpoint rules, curve smoothing, centerline-to-bank synchronization.

const channelCenter = {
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
	initReach,
	stepReach,
	syncBanks,
	exportState,
	totalLoad,
	systemMass,
};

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
const centerView = {
	n: 0,
	x: channelCenter.x,
	y: channelCenter.y,
	w: channelCenter.w,
	d: channelCenter.d,
	v: channelCenter.v,
	load: channelCenter.load,
	lx: channelCenter.lx,
	ly: channelCenter.ly,
	rx: channelCenter.rx,
	ry: channelCenter.ry,
	Q: 1,
};

function initReach(sourceX, sourceY, sinkX, sinkY, discharge, amplitude) {
	channelCenter.sourceX = sourceX;
	channelCenter.sourceY = sourceY;
	channelCenter.sinkX = sinkX;
	channelCenter.sinkY = sinkY;
	channelCenter.Q = discharge;
	channelCenter.loadIn = 0;
	channelCenter.loadOut = 0;
	channelCenter.hashTick = 0;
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
	channelCenter.n = spline.resample(centerControlX, centerControlY, centerControlW,
		centerControlLoad, controls, channelCenter.x, channelCenter.y, channelCenter.w, channelCenter.load);
	spline.evaluate(channelCenter.x, channelCenter.y, channelCenter.w, channelCenter.n,
		channelCenter.tx, channelCenter.ty, channelCenter.nx, channelCenter.ny,
		channelCenter.kappaRaw, channelCenter.kappaLag, channelCenter.theta);
	hydro.updateHydraulics(channelCenter);
	channelCenter.syncBanks();
	for (let pass = 0; pass < 10; pass++) {
		for (let i = 0; i < channelCenter.n; i++) {
			const half = channelCenter.w[i] * 0.5;
			terrain.carveCrossSection(channelCenter.x[i], channelCenter.y[i], channelCenter.nx[i], channelCenter.ny[i],
				half, half, terrain.hWater - channelCenter.d[i], Infinity, 0);
		}
	}
	channelCenter.initialMass = channelCenter.systemMass();
	return channelCenter;
}

function stepReach(dt) {
	spline.evaluate(channelCenter.x, channelCenter.y, channelCenter.w, channelCenter.n,
		channelCenter.tx, channelCenter.ty, channelCenter.nx, channelCenter.ny,
		channelCenter.kappaRaw, channelCenter.kappaLag, channelCenter.theta);
	hydro.updateHydraulics(channelCenter);
	hydro.beginStep(channelCenter);
	const loadBeforeSolve = channelCenter.totalLoad();
	channelCenter.dnLeft.fill(0);
	channelCenter.dnRight.fill(0);
	for (let i = 1; i < channelCenter.n - 1; i++) hydro.solveCrossSection(channelCenter, i, dt);
	hydro.rebalanceLoad(channelCenter.load, channelCenter.n,
		loadBeforeSolve + channelCenter.cutTotal - channelCenter.fillTotal);
	applyDisplacements();
	smoothCurve();
	const loadBefore = channelCenter.totalLoad();
	const nextN = spline.resample(channelCenter.x, channelCenter.y, channelCenter.w, channelCenter.load,
		channelCenter.n, centerNextX, centerNextY, centerNextW, centerNextLoad);
	hydro.rebalanceLoad(centerNextLoad, nextN, loadBefore);
	for (let i = 0; i < nextN; i++) {
		channelCenter.x[i] = centerNextX[i];
		channelCenter.y[i] = centerNextY[i];
		channelCenter.w[i] = centerNextW[i];
		channelCenter.load[i] = centerNextLoad[i];
	}
	channelCenter.n = nextN;
	spline.evaluate(channelCenter.x, channelCenter.y, channelCenter.w, channelCenter.n,
		channelCenter.tx, channelCenter.ty, channelCenter.nx, channelCenter.ny,
		channelCenter.kappaRaw, channelCenter.kappaLag, channelCenter.theta);
	hydro.updateHydraulics(channelCenter);
	channelCenter.syncBanks();
	hydro.advectLoad(channelCenter, dt);
	channelCenter.hashTick = (channelCenter.hashTick + 1) & 3;
	if (channelCenter.hashTick === 0) spline.buildHash(channelCenter.x, channelCenter.y, channelCenter.n);
}

function applyDisplacements() {
	const last = channelCenter.n - 1;
	for (let i = 1; i < last; i++) {
		const shift = 0.5 * (channelCenter.dnLeft[i] - channelCenter.dnRight[i]);
		channelCenter.x[i] = Math.max(1, Math.min(terrain.W - 2,
			channelCenter.x[i] + channelCenter.nx[i] * shift));
		channelCenter.y[i] = Math.max(1, Math.min(terrain.H - 2,
			channelCenter.y[i] + channelCenter.ny[i] * shift));
		channelCenter.w[i] = Math.max(hydro.params.wMin,
			channelCenter.w[i] + channelCenter.dnLeft[i] + channelCenter.dnRight[i]);
	}
	channelCenter.x[0] = channelCenter.sourceX;
	channelCenter.y[0] = channelCenter.sourceY;
	channelCenter.x[last] = Math.max(1, Math.min(terrain.W - 2, channelCenter.x[last]));
	channelCenter.y[last] = channelCenter.sinkY;
}

function smoothCurve() {
	const last = channelCenter.n - 1;
	for (let i = 1; i < last; i++) {
		centerSmoothX[i] = channelCenter.x[i] + 0.04 *
			(channelCenter.x[i - 1] + channelCenter.x[i + 1] - 2 * channelCenter.x[i]);
		centerSmoothY[i] = channelCenter.y[i] + 0.04 *
			(channelCenter.y[i - 1] + channelCenter.y[i + 1] - 2 * channelCenter.y[i]);
	}
	centerSmoothX[0] = channelCenter.x[0];
	centerSmoothY[0] = channelCenter.y[0];
	centerSmoothX[last] = channelCenter.x[last];
	centerSmoothY[last] = channelCenter.y[last];
	for (let i = 1; i < last; i++) {
		channelCenter.x[i] = centerSmoothX[i] - 0.03 *
			(centerSmoothX[i - 1] + centerSmoothX[i + 1] - 2 * centerSmoothX[i]);
		channelCenter.y[i] = centerSmoothY[i] - 0.03 *
			(centerSmoothY[i - 1] + centerSmoothY[i + 1] - 2 * centerSmoothY[i]);
	}
}

function syncBanks() {
	for (let i = 0; i < channelCenter.n; i++) {
		const half = channelCenter.w[i] * 0.5;
		channelCenter.lx[i] = channelCenter.x[i] + channelCenter.nx[i] * half;
		channelCenter.ly[i] = channelCenter.y[i] + channelCenter.ny[i] * half;
		channelCenter.rx[i] = channelCenter.x[i] - channelCenter.nx[i] * half;
		channelCenter.ry[i] = channelCenter.y[i] - channelCenter.ny[i] * half;
	}
}

function exportState() {
	centerView.n = channelCenter.n;
	centerView.Q = channelCenter.Q;
	return centerView;
}

function totalLoad() {
	return sumArray(channelCenter.load, channelCenter.n);
}

function systemMass() {
	return terrain.totalMass() + channelCenter.totalLoad();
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

if (typeof module !== 'undefined') module.exports = channelCenter;
