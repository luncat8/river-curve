// owns: Engine B independent bank splines, correspondence spine, Channel contract, bank switching.
// edit for: bank resampling, spine projection, anti-crossing, Engine A/B conversion.

const channelBanks = {
	MAX_BANK_PTS: 512,
	MAX_SPINE_PTS: spline.MAX_PTS,
	nLeft: 0,
	nRight: 0,
	nSpine: 0,
	lx: new Float32Array(512),
	ly: new Float32Array(512),
	rx: new Float32Array(512),
	ry: new Float32Array(512),
	spineX: new Float32Array(spline.MAX_PTS),
	spineY: new Float32Array(spline.MAX_PTS),
	spineW: new Float32Array(spline.MAX_PTS),
	spineLoad: new Float32Array(spline.MAX_PTS),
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
	fromState,
	totalLoad,
	systemMass,
};

const arcL = new Float32Array(512);
const arcR = new Float32Array(512);
const spineArcL = new Float32Array(spline.MAX_PTS);
const spineArcR = new Float32Array(spline.MAX_PTS);
const spineTx = new Float32Array(spline.MAX_PTS);
const spineTy = new Float32Array(spline.MAX_PTS);
const spineNx = new Float32Array(spline.MAX_PTS);
const spineNy = new Float32Array(spline.MAX_PTS);
const spineKappaRaw = new Float32Array(spline.MAX_PTS);
const spineKappaLag = new Float32Array(spline.MAX_PTS);
const spineTheta = new Float32Array(spline.MAX_PTS);
const spineD = new Float32Array(spline.MAX_PTS);
const spineV = new Float32Array(spline.MAX_PTS);
const spineLoadNext = new Float32Array(spline.MAX_PTS);
const spineCapacity = new Float32Array(spline.MAX_PTS);
const spineDnLeft = new Float32Array(spline.MAX_PTS);
const spineDnRight = new Float32Array(spline.MAX_PTS);
const spineControlX = new Float32Array(spline.MAX_PTS);
const spineControlY = new Float32Array(spline.MAX_PTS);
const spineControlW = new Float32Array(spline.MAX_PTS);
const spineControlLoad = new Float32Array(spline.MAX_PTS);

const bankControlX = new Float32Array(512);
const bankControlY = new Float32Array(512);
const bankControlW = new Float32Array(512);
const bankControlLoad = new Float32Array(512);
const bankNextX = new Float32Array(512);
const bankNextY = new Float32Array(512);
const bankNextW = new Float32Array(512);
const bankNextLoad = new Float32Array(512);
const bankSmoothX = new Float32Array(512);
const bankSmoothY = new Float32Array(512);
const remapOld = new Float32Array(spline.MAX_PTS);

const spineState = {
	n: 0,
	x: channelBanks.spineX,
	y: channelBanks.spineY,
	w: channelBanks.spineW,
	d: spineD,
	v: spineV,
	load: channelBanks.spineLoad,
	loadNext: spineLoadNext,
	capacity: spineCapacity,
	tx: spineTx,
	ty: spineTy,
	nx: spineNx,
	ny: spineNy,
	kappaRaw: spineKappaRaw,
	kappaLag: spineKappaLag,
	theta: spineTheta,
	dnLeft: spineDnLeft,
	dnRight: spineDnRight,
	Q: 1,
	sourceX: 0,
	sourceY: 0,
	sinkX: 0,
	sinkY: 0,
	loadIn: 0,
	loadOut: 0,
	cutTotal: 0,
	fillTotal: 0,
};

const banksView = {
	n: 0,
	x: channelBanks.spineX,
	y: channelBanks.spineY,
	w: channelBanks.spineW,
	d: spineD,
	v: spineV,
	load: channelBanks.spineLoad,
	lx: channelBanks.lx,
	ly: channelBanks.ly,
	rx: channelBanks.rx,
	ry: channelBanks.ry,
	nLeft: 0,
	nRight: 0,
	nSpine: 0,
	Q: 1,
	engine: 'banks',
	sourceX: 0,
	sourceY: 0,
	sinkX: 0,
	sinkY: 0,
};

function initReach(sourceX, sourceY, sinkX, sinkY, discharge, amplitude) {
	channelBanks.sourceX = sourceX;
	channelBanks.sourceY = sourceY;
	channelBanks.sinkX = sinkX;
	channelBanks.sinkY = sinkY;
	channelBanks.Q = discharge;
	channelBanks.loadIn = 0;
	channelBanks.loadOut = 0;
	channelBanks.hashTick = 0;
	const distance = Math.hypot(sinkX - sourceX, sinkY - sourceY);
	const controls = Math.max(8, Math.min(spline.MAX_PTS, Math.round(distance / 6) + 1));
	const width = hydro.equilibriumWidth(discharge);
	const cycles = Math.max(1, Math.round(distance / 88));
	const seedAmplitude = amplitude || 0;
	for (let i = 0; i < controls; i++) {
		const t = i / (controls - 1);
		spineControlX[i] = sourceX + (sinkX - sourceX) * t + seedAmplitude * Math.sin(t * cycles * Math.PI * 2);
		spineControlY[i] = sourceY + (sinkY - sourceY) * t;
		spineControlW[i] = width;
		spineControlLoad[i] = 0;
	}
	channelBanks.nSpine = spline.resample(spineControlX, spineControlY, spineControlW,
		spineControlLoad, controls, channelBanks.spineX, channelBanks.spineY, channelBanks.spineW, channelBanks.spineLoad);
	spline.evaluate(channelBanks.spineX, channelBanks.spineY, channelBanks.spineW, channelBanks.nSpine,
		spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
	buildBanksFromSpine();
	resampleBothBanks();
	reconstructSpine();
	channelBanks.spineLoad.fill(0, 0, channelBanks.nSpine);
	prepareSpineState();
	hydro.updateHydraulics(spineState);
	for (let pass = 0; pass < 10; pass++) {
		for (let i = 0; i < channelBanks.nSpine; i++) {
			const half = channelBanks.spineW[i] * 0.5;
			terrain.carveCrossSection(channelBanks.spineX[i], channelBanks.spineY[i], spineNx[i], spineNy[i],
				half, half, terrain.hWater - spineD[i], Infinity, 0);
		}
	}
	channelBanks.initialMass = channelBanks.systemMass();
	return channelBanks;
}

function buildBanksFromSpine() {
	channelBanks.nLeft = channelBanks.nSpine;
	channelBanks.nRight = channelBanks.nSpine;
	for (let i = 0; i < channelBanks.nSpine; i++) {
		const half = channelBanks.spineW[i] * 0.5;
		channelBanks.lx[i] = channelBanks.spineX[i] + spineNx[i] * half;
		channelBanks.ly[i] = channelBanks.spineY[i] + spineNy[i] * half;
		channelBanks.rx[i] = channelBanks.spineX[i] - spineNx[i] * half;
		channelBanks.ry[i] = channelBanks.spineY[i] - spineNy[i] * half;
	}
}
function resampleBothBanks() {
	channelBanks.nLeft = resampleBank(channelBanks.lx, channelBanks.ly, channelBanks.nLeft,
		bankControlX, bankControlY, bankControlW, bankControlLoad, bankNextX, bankNextY, bankNextW, bankNextLoad);
	copyBank(bankNextX, bankNextY, channelBanks.nLeft, channelBanks.lx, channelBanks.ly);
	channelBanks.nRight = resampleBank(channelBanks.rx, channelBanks.ry, channelBanks.nRight,
		bankControlX, bankControlY, bankControlW, bankControlLoad, bankNextX, bankNextY, bankNextW, bankNextLoad);
	copyBank(bankNextX, bankNextY, channelBanks.nRight, channelBanks.rx, channelBanks.ry);
}

function resampleBank(x, y, n, cx, cy, cw, cl, ox, oy, ow, ol) {
	for (let i = 0; i < n; i++) {
		cx[i] = x[i];
		cy[i] = y[i];
		cw[i] = 1;
		cl[i] = 0;
	}
	return spline.resample(cx, cy, cw, cl, n, ox, oy, ow, ol);
}

function copyBank(x, y, n, ox, oy) {
	for (let i = 0; i < n; i++) {
		ox[i] = x[i];
		oy[i] = y[i];
	}
}

function computeArcLengths(x, y, n, arc) {
	arc[0] = 0;
	for (let i = 1; i < n; i++) {
		const dx = x[i] - x[i - 1];
		const dy = y[i] - y[i - 1];
		arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	return arc[n - 1];
}

const arcPointScratch = [0, 0, 0];

function pointAtArc(x, y, arc, n, s, out) {
	const total = arc[n - 1];
	if (s <= 0) {
		out[0] = x[0];
		out[1] = y[0];
		out[2] = 0;
		return;
	}
	if (s >= total) {
		out[0] = x[n - 1];
		out[1] = y[n - 1];
		out[2] = n - 2;
		return;
	}
	let lo = 0;
	let hi = n - 1;
	while (lo < hi - 1) {
		const mid = (lo + hi) >> 1;
		if (arc[mid] <= s) lo = mid;
		else hi = mid;
	}
	const seg = lo;
	const span = arc[seg + 1] - arc[seg];
	const t = span > 1e-9 ? (s - arc[seg]) / span : 0;
	out[0] = x[seg] + (x[seg + 1] - x[seg]) * t;
	out[1] = y[seg] + (y[seg + 1] - y[seg]) * t;
	out[2] = seg;
}
function segAtArc(arc, n, s) {
	if (s <= arc[0]) return 0;
	if (s >= arc[n - 1]) return n - 2;
	let lo = 0;
	let hi = n - 1;
	while (lo < hi - 1) {
		const mid = (lo + hi) >> 1;
		if (arc[mid] <= s) lo = mid;
		else hi = mid;
	}
	return lo;
}

function projectLocal(px, py, x, y, arc, n, sGuess, windowSegs, minS) {
	const center = segAtArc(arc, n, sGuess);
	const start = Math.max(0, center - windowSegs);
	const end = Math.min(n - 2, center + windowSegs);
	let bestDist = Infinity;
	let bestX = x[center];
	let bestY = y[center];
	let bestS = sGuess;
	for (let seg = start; seg <= end; seg++) {
		const ax = x[seg];
		const ay = y[seg];
		const bx = x[seg + 1];
		const by = y[seg + 1];
		const dx = bx - ax;
		const dy = by - ay;
		const lenSq = dx * dx + dy * dy;
		let t = 0;
		if (lenSq > 1e-12) t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
		if (t < 0) t = 0;
		else if (t > 1) t = 1;
		const qx = ax + dx * t;
		const qy = ay + dy * t;
		const d = (px - qx) * (px - qx) + (py - qy) * (py - qy);
		const s = arc[seg] + Math.sqrt(lenSq) * t;
		if (d < bestDist) {
			bestDist = d;
			bestX = qx;
			bestY = qy;
			bestS = s;
		}
	}
	if (bestS < minS) {
		pointAtArc(x, y, arc, n, minS, arcPointScratch);
		bestX = arcPointScratch[0];
		bestY = arcPointScratch[1];
		bestS = minS;
	}
	arcPointScratch[0] = bestX;
	arcPointScratch[1] = bestY;
	arcPointScratch[2] = bestS;
}

function reconstructSpine() {
	const nL = channelBanks.nLeft;
	const nR = channelBanks.nRight;
	if (nL < 2 || nR < 2) {
		channelBanks.nSpine = 0;
		return 0;
	}
	const totalL = computeArcLengths(channelBanks.lx, channelBanks.ly, nL, arcL);
	const totalR = computeArcLengths(channelBanks.rx, channelBanks.ry, nR, arcR);
	const nSpine = Math.max(4, Math.min(spline.MAX_PTS, Math.round(0.5 * (totalL + totalR) / spline.DS) + 1));
	channelBanks.nSpine = nSpine;

	let prevSL = -1;
	let prevSR = -1;
	for (let k = 0; k < nSpine; k++) {
		const u = nSpine === 1 ? 0 : k / (nSpine - 1);
		const sLGuess = u * totalL;
		const sRGuess = u * totalR;
		pointAtArc(channelBanks.lx, channelBanks.ly, arcL, nL, sLGuess, arcPointScratch);
		const gLx = arcPointScratch[0];
		const gLy = arcPointScratch[1];
		pointAtArc(channelBanks.rx, channelBanks.ry, arcR, nR, sRGuess, arcPointScratch);
		const gRx = arcPointScratch[0];
		const gRy = arcPointScratch[1];
		const gMx = 0.5 * (gLx + gRx);
		const gMy = 0.5 * (gLy + gRy);

		projectLocal(gMx, gMy, channelBanks.lx, channelBanks.ly, arcL, nL, sLGuess, 6, prevSL);
		const plx = arcPointScratch[0];
		const ply = arcPointScratch[1];
		const sL = arcPointScratch[2];
		projectLocal(gMx, gMy, channelBanks.rx, channelBanks.ry, arcR, nR, sRGuess, 6, prevSR);
		const prx = arcPointScratch[0];
		const pry = arcPointScratch[1];
		const sR = arcPointScratch[2];

		channelBanks.spineX[k] = 0.5 * (plx + prx);
		channelBanks.spineY[k] = 0.5 * (ply + pry);
		channelBanks.spineW[k] = Math.max(hydro.params.wMin, Math.hypot(plx - prx, ply - pry));
		spineArcL[k] = sL;
		spineArcR[k] = sR;
		prevSL = sL;
		prevSR = sR;
	}

	spline.evaluate(channelBanks.spineX, channelBanks.spineY, channelBanks.spineW, channelBanks.nSpine,
		spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
	return channelBanks.nSpine;
}
function prepareSpineState() {
	spineState.n = channelBanks.nSpine;
	spineState.Q = channelBanks.Q;
	spineState.sourceX = channelBanks.sourceX;
	spineState.sourceY = channelBanks.sourceY;
	spineState.sinkX = channelBanks.sinkX;
	spineState.sinkY = channelBanks.sinkY;
}

function stepReach(dt) {
	reconstructSpine();
	prepareSpineState();
	hydro.updateHydraulics(spineState);
	hydro.beginStep(spineState);
	const loadBeforeSolve = sumLoad(channelBanks.spineLoad, channelBanks.nSpine);
	spineDnLeft.fill(0);
	spineDnRight.fill(0);
	for (let i = 1; i < channelBanks.nSpine - 1; i++) hydro.solveCrossSection(spineState, i, dt);
	hydro.rebalanceLoad(channelBanks.spineLoad, channelBanks.nSpine,
		loadBeforeSolve + spineState.cutTotal - spineState.fillTotal);
	channelBanks.cutTotal = spineState.cutTotal;
	channelBanks.fillTotal = spineState.fillTotal;

	applyBankDisplacements();
	reconstructSpine();
	constrainBanks();
	smoothAndResampleBanks();

	const oldN = channelBanks.nSpine;
	for (let i = 0; i < oldN; i++) remapOld[i] = channelBanks.spineLoad[i];
	const loadBeforeRemap = sumLoad(remapOld, oldN);
	reconstructSpine();
	remapLoadByArcFraction(remapOld, oldN, channelBanks.spineLoad, channelBanks.nSpine);
	hydro.rebalanceLoad(channelBanks.spineLoad, channelBanks.nSpine, loadBeforeRemap);
	prepareSpineState();
	hydro.updateHydraulics(spineState);
	hydro.advectLoad(spineState, dt);
	channelBanks.loadIn = spineState.loadIn;
	channelBanks.loadOut = spineState.loadOut;

	channelBanks.hashTick = (channelBanks.hashTick + 1) & 3;
	if (channelBanks.hashTick === 0) spline.buildHash(channelBanks.spineX, channelBanks.spineY, channelBanks.nSpine);
}

const sampleScratch = [0, 0, 0, 0];

function sampleSpineAtArc(arcPos, spineArc, nSpine, dnArray) {
	const total = spineArc[nSpine - 1];
	let t = 0;
	let idx = 0;
	if (arcPos <= spineArc[0]) {
		idx = 0;
		t = 0;
	} else if (arcPos >= total) {
		idx = nSpine - 2;
		t = 1;
	} else {
		let lo = 0;
		let hi = nSpine - 1;
		while (lo < hi - 1) {
			const mid = (lo + hi) >> 1;
			if (spineArc[mid] <= arcPos) lo = mid;
			else hi = mid;
		}
		idx = lo;
		const span = spineArc[idx + 1] - spineArc[idx];
		t = span > 1e-9 ? (arcPos - spineArc[idx]) / span : 0;
	}
	const i0 = idx;
	const i1 = idx + 1;
	sampleScratch[0] = spineNx[i0] + (spineNx[i1] - spineNx[i0]) * t;
	sampleScratch[1] = spineNy[i0] + (spineNy[i1] - spineNy[i0]) * t;
	sampleScratch[2] = dnArray[i0] + (dnArray[i1] - dnArray[i0]) * t;
}

function applyBankDisplacements() {
	const nL = channelBanks.nLeft;
	const nR = channelBanks.nRight;
	computeArcLengths(channelBanks.lx, channelBanks.ly, nL, arcL);
	computeArcLengths(channelBanks.rx, channelBanks.ry, nR, arcR);

	for (let i = 1; i < nL - 1; i++) {
		sampleSpineAtArc(arcL[i], spineArcL, channelBanks.nSpine, spineDnLeft);
		channelBanks.lx[i] = clampX(channelBanks.lx[i] + sampleScratch[0] * sampleScratch[2]);
		channelBanks.ly[i] = clampY(channelBanks.ly[i] + sampleScratch[1] * sampleScratch[2]);
	}
	for (let j = 1; j < nR - 1; j++) {
		sampleSpineAtArc(arcR[j], spineArcR, channelBanks.nSpine, spineDnRight);
		channelBanks.rx[j] = clampX(channelBanks.rx[j] - sampleScratch[0] * sampleScratch[2]);
		channelBanks.ry[j] = clampY(channelBanks.ry[j] - sampleScratch[1] * sampleScratch[2]);
	}
}
function clampX(value) {
	return Math.max(1, Math.min(terrain.W - 2, value));
}

function clampY(value) {
	return Math.max(1, Math.min(terrain.H - 2, value));
}

function constrainBanks() {
	enforceMinWidth();
	guardBankSelfCrossings(channelBanks.lx, channelBanks.ly, channelBanks.nLeft);
	guardBankSelfCrossings(channelBanks.rx, channelBanks.ry, channelBanks.nRight);
}

function enforceMinWidth() {
	const nL = channelBanks.nLeft;
	const nR = channelBanks.nRight;
	if (nL < 2 || nR < 2 || channelBanks.nSpine < 2) return;
	computeArcLengths(channelBanks.lx, channelBanks.ly, nL, arcL);
	computeArcLengths(channelBanks.rx, channelBanks.ry, nR, arcR);
	const minW = hydro.params.wMin;
	for (let k = 0; k < channelBanks.nSpine; k++) {
		const sL = spineArcL[k];
		const sR = spineArcR[k];
		pointAtArc(channelBanks.lx, channelBanks.ly, arcL, nL, sL, arcPointScratch);
		const plx = arcPointScratch[0];
		const ply = arcPointScratch[1];
		const segL = arcPointScratch[2];
		pointAtArc(channelBanks.rx, channelBanks.ry, arcR, nR, sR, arcPointScratch);
		const prx = arcPointScratch[0];
		const pry = arcPointScratch[1];
		const segR = arcPointScratch[2];
		const dx = plx - prx;
		const dy = ply - pry;
		const dist = Math.sqrt(dx * dx + dy * dy);
		if (dist >= minW) continue;
		const nx = spineNx[k];
		const ny = spineNy[k];
		const deficit = minW - dist;
		const push = deficit * 0.5;
		applyPushToSegment(channelBanks.lx, channelBanks.ly, arcL, nL, segL, sL, nx * push, ny * push);
		applyPushToSegment(channelBanks.rx, channelBanks.ry, arcR, nR, segR, sR, -nx * push, -ny * push);
	}
}

function applyPushToSegment(x, y, arc, n, seg, s, dx, dy) {
	const i0 = Math.max(0, Math.min(n - 2, seg));
	const i1 = i0 + 1;
	const span = arc[i1] - arc[i0];
	const t = span > 1e-9 ? (s - arc[i0]) / span : 0;
	const w0 = 1 - t;
	const w1 = t;
	if (i0 > 0 && i0 < n - 1) {
		x[i0] = clampX(x[i0] + dx * w0);
		y[i0] = clampY(y[i0] + dy * w0);
	}
	if (i1 > 0 && i1 < n - 1) {
		x[i1] = clampX(x[i1] + dx * w1);
		y[i1] = clampY(y[i1] + dy * w1);
	}
}

function guardBankSelfCrossings(x, y, n) {
	if (n < 5) return;
	for (let pass = 0; pass < 4; pass++) {
		let fixed = false;
		const last = n - 1;
		for (let i = 0; i < last; i++) {
			const ax = x[i];
			const ay = y[i];
			const bx = x[i + 1];
			const by = y[i + 1];
			const end = Math.min(last, i + 16);
			for (let j = i + 2; j < end; j++) {
				if (!segmentsCross(ax, ay, bx, by, x[j], y[j], x[j + 1], y[j + 1])) continue;
				// Pull the folded pair toward their midpoint to untangle locally.
				const mx = (x[i] + x[i + 1] + x[j] + x[j + 1]) * 0.25;
				const my = (y[i] + y[i + 1] + y[j] + y[j + 1]) * 0.25;
				pullToward(x, y, n, i, mx, my);
				pullToward(x, y, n, i + 1, mx, my);
				pullToward(x, y, n, j, mx, my);
				pullToward(x, y, n, j + 1, mx, my);
				fixed = true;
			}
		}
		if (!fixed) return;
	}
}

function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
	const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
	const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
	const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
	const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
	return abC * abD < 0 && cdA * cdB < 0;
}

function pullToward(x, y, n, i, tx, ty) {
	if (i <= 0 || i >= n - 1) return;
	x[i] = clampX(x[i] + (tx - x[i]) * 0.25);
	y[i] = clampY(y[i] + (ty - y[i]) * 0.25);
}
function smoothAndResampleBanks() {
	channelBanks.nLeft = smoothAndResampleBank(channelBanks.lx, channelBanks.ly, channelBanks.nLeft);
	channelBanks.nRight = smoothAndResampleBank(channelBanks.rx, channelBanks.ry, channelBanks.nRight);
}

function smoothAndResampleBank(x, y, n) {
	if (n < 3) return n;
	for (let i = 0; i < n; i++) {
		bankControlX[i] = x[i];
		bankControlY[i] = y[i];
		bankControlW[i] = 1;
		bankControlLoad[i] = 0;
	}
	for (let i = 1; i < n - 1; i++) {
		bankSmoothX[i] = bankControlX[i] + 0.04 * (bankControlX[i - 1] + bankControlX[i + 1] - 2 * bankControlX[i]);
		bankSmoothY[i] = bankControlY[i] + 0.04 * (bankControlY[i - 1] + bankControlY[i + 1] - 2 * bankControlY[i]);
	}
	bankSmoothX[0] = bankControlX[0];
	bankSmoothY[0] = bankControlY[0];
	bankSmoothX[n - 1] = bankControlX[n - 1];
	bankSmoothY[n - 1] = bankControlY[n - 1];
	const nextN = spline.resample(bankSmoothX, bankSmoothY, bankControlW, bankControlLoad, n,
		bankNextX, bankNextY, bankNextW, bankNextLoad);
	for (let i = 0; i < nextN; i++) {
		x[i] = bankNextX[i];
		y[i] = bankNextY[i];
	}
	return nextN;
}

function remapLoadByArcFraction(oldLoad, oldN, outLoad, newN) {
	if (newN <= 0) return;
	if (oldN <= 1) {
		const value = oldN === 1 ? oldLoad[0] : 0;
		for (let i = 0; i < newN; i++) outLoad[i] = value;
		return;
	}
	for (let k = 0; k < newN; k++) {
		const u = newN === 1 ? 0 : k / (newN - 1);
		const pos = u * (oldN - 1);
		const i0 = Math.min(oldN - 2, Math.floor(pos));
		const t = pos - i0;
		outLoad[k] = oldLoad[i0] + (oldLoad[i0 + 1] - oldLoad[i0]) * t;
	}
}

function syncBanks() {
	reconstructSpine();
}

function exportState() {
	banksView.n = channelBanks.nSpine;
	banksView.nSpine = channelBanks.nSpine;
	banksView.nLeft = channelBanks.nLeft;
	banksView.nRight = channelBanks.nRight;
	banksView.Q = channelBanks.Q;
	banksView.sourceX = channelBanks.sourceX;
	banksView.sourceY = channelBanks.sourceY;
	banksView.sinkX = channelBanks.sinkX;
	banksView.sinkY = channelBanks.sinkY;
	return banksView;
}

function fromState(state) {
	channelBanks.Q = state.Q;
	channelBanks.sourceX = state.sourceX !== undefined ? state.sourceX : (state.x ? state.x[0] : 0);
	channelBanks.sourceY = state.sourceY !== undefined ? state.sourceY : (state.y ? state.y[0] : 0);
	const srcLast = state.n || state.nSpine || 0;
	channelBanks.sinkX = state.sinkX !== undefined ? state.sinkX : (state.x && srcLast > 0 ? state.x[srcLast - 1] : 0);
	channelBanks.sinkY = state.sinkY !== undefined ? state.sinkY : (state.y && srcLast > 0 ? state.y[srcLast - 1] : 0);

	const nLeft = state.nLeft || state.n || 0;
	const nRight = state.nRight || state.n || 0;
	const hasBanks = state.lx && state.ly && state.rx && state.ry && nLeft > 1 && nRight > 1;
	const srcN = state.nSpine || state.n || 0;
	const hasCenterline = state.x && state.y && state.w && srcN > 1;

	if (hasBanks) {
		channelBanks.nLeft = copyArray(state.lx, channelBanks.lx, nLeft);
		copyArray(state.ly, channelBanks.ly, nLeft);
		channelBanks.nRight = copyArray(state.rx, channelBanks.rx, nRight);
		copyArray(state.ry, channelBanks.ry, nRight);

		if (state.engine !== 'banks' && hasCenterline) {
			// Preserve centerline at switch instant (zero-discontinuity A->B).
			channelBanks.nSpine = Math.min(spline.MAX_PTS, srcN);
			for (let i = 0; i < channelBanks.nSpine; i++) {
				channelBanks.spineX[i] = state.x[i];
				channelBanks.spineY[i] = state.y[i];
				channelBanks.spineW[i] = state.w[i];
			}
			copyLoadFromState(state);
			computeArcLengths(channelBanks.lx, channelBanks.ly, channelBanks.nLeft, arcL);
			computeArcLengths(channelBanks.rx, channelBanks.ry, channelBanks.nRight, arcR);
			const totalL = arcL[channelBanks.nLeft - 1];
			const totalR = arcR[channelBanks.nRight - 1];
			for (let k = 0; k < channelBanks.nSpine; k++) {
				const u = channelBanks.nSpine === 1 ? 0 : k / (channelBanks.nSpine - 1);
				spineArcL[k] = u * totalL;
				spineArcR[k] = u * totalR;
			}
			spline.evaluate(channelBanks.spineX, channelBanks.spineY, channelBanks.spineW, channelBanks.nSpine,
				spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
		} else {
			reconstructSpine();
			copyLoadFromState(state);
		}
		prepareSpineState();
		hydro.updateHydraulics(spineState);
		channelBanks.initialMass = channelBanks.systemMass();
		return channelBanks;
	}

	if (!hasCenterline) return channelBanks;
	channelBanks.nSpine = Math.min(spline.MAX_PTS, srcN);
	for (let i = 0; i < channelBanks.nSpine; i++) {
		channelBanks.spineX[i] = state.x[i];
		channelBanks.spineY[i] = state.y[i];
		channelBanks.spineW[i] = state.w ? state.w[i] : hydro.equilibriumWidth(channelBanks.Q);
	}
	spline.evaluate(channelBanks.spineX, channelBanks.spineY, channelBanks.spineW, channelBanks.nSpine,
		spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
	buildBanksFromSpine();
	resampleBothBanks();
	reconstructSpine();
	copyLoadFromState(state);
	prepareSpineState();
	hydro.updateHydraulics(spineState);
	channelBanks.initialMass = channelBanks.systemMass();
	return channelBanks;
}

function copyLoadFromState(state) {	channelBanks.initialMass = channelBanks.systemMass();
	return channelBanks;
}

function copyLoadFromState(state) {
	const srcN = state.nSpine || state.n || 0;
	const src = state.load;
	if (!src || srcN <= 0) {
		for (let i = 0; i < channelBanks.nSpine; i++) channelBanks.spineLoad[i] = 0;
		return;
	}
	for (let i = 0; i < srcN; i++) remapOld[i] = src[i];
	const target = sumLoad(remapOld, srcN);
	remapLoadByArcFraction(remapOld, srcN, channelBanks.spineLoad, channelBanks.nSpine);
	hydro.rebalanceLoad(channelBanks.spineLoad, channelBanks.nSpine, target);
}

function copyArray(src, dst, n) {
	for (let i = 0; i < n; i++) dst[i] = src[i];
	return n;
}

function totalLoad() {
	return sumLoad(channelBanks.spineLoad, channelBanks.nSpine);
}

function systemMass() {
	return terrain.totalMass() + channelBanks.totalLoad();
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

if (typeof module !== 'undefined') module.exports = channelBanks;
