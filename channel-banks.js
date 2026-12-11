// A classic <script> shares one global scope with every other file, so the free
// functions below must stay private: both engines define initReach/stepReach.
(function () {
// Per-graph-reach instances share module scratch; reaches are stepped one at a time.
function createBankChannel() {
	const inst = {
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
	};
	inst.initReach = function (x0, y0, x1, y1, q, amp) { return initReach(inst, x0, y0, x1, y1, q, amp); };
	inst.stepReach = function (dt) { return stepReach(inst, dt); };
	inst.syncBanks = function () { return syncBanks(inst); };
	inst.exportState = function () { return exportState(inst); };
	inst.fromState = function (state) { return fromState(inst, state); };
	inst.totalLoad = function () { return totalLoad(inst); };
	inst.systemMass = function () { return systemMass(inst); };
	inst.view = {
		n: 0,
		x: inst.spineX,
		y: inst.spineY,
		w: inst.spineW,
		d: spineD,
		v: spineV,
		load: inst.spineLoad,
		capacity: spineCapacity,
		kappa: spineKappaLag,
		lx: inst.lx,
		ly: inst.ly,
		rx: inst.rx,
		ry: inst.ry,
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
	Object.defineProperty(inst.view, 'n', { get() { return inst.nSpine; }, enumerable: true });
	Object.defineProperty(inst.view, 'nSpine', { get() { return inst.nSpine; }, enumerable: true });
	Object.defineProperty(inst.view, 'nLeft', { get() { return inst.nLeft; }, enumerable: true });
	Object.defineProperty(inst.view, 'nRight', { get() { return inst.nRight; }, enumerable: true });
	// Hydraulic view of the reconstructed spine; hydro mutates it in place each step.
	inst.spineState = {
		n: 0,
		x: inst.spineX,
		y: inst.spineY,
		w: inst.spineW,
		d: spineD,
		v: spineV,
		load: inst.spineLoad,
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
	return inst;
}

// owns: Engine B independent bank splines, correspondence spine, Channel contract, bank switching.
// edit for: bank resampling, spine projection, anti-crossing, Engine A/B conversion.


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
const dnSmoothLeft = new Float32Array(spline.MAX_PTS);
const dnSmoothRight = new Float32Array(spline.MAX_PTS);
// Convex weights prevent a deposition impulse turning into alternating erosion spikes.
const DN_SMOOTH_ALPHA = 0.25;
const DN_SMOOTH_PASSES = 2;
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
const SPINE_SMOOTH_ALPHA = 0.2;
const remapOld = new Float32Array(spline.MAX_PTS);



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
		spineControlX[i] = sourceX + (sinkX - sourceX) * t + seedAmplitude * Math.sin(t * cycles * Math.PI * 2);
		spineControlY[i] = sourceY + (sinkY - sourceY) * t;
		spineControlW[i] = width;
		spineControlLoad[i] = 0;
	}
	inst.nSpine = spline.resample(spineControlX, spineControlY, spineControlW,
		spineControlLoad, controls, inst.spineX, inst.spineY, inst.spineW, inst.spineLoad);
	spline.evaluate(inst.spineX, inst.spineY, inst.spineW, inst.nSpine,
		spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
	buildBanksFromSpine(inst);
	resampleBothBanks(inst);
	reconstructSpine(inst);
	inst.spineLoad.fill(0, 0, inst.nSpine);
	prepareSpineState(inst);
	hydro.updateHydraulics(inst.spineState);
	for (let pass = 0; pass < 10; pass++) {
		for (let i = 0; i < inst.nSpine; i++) {
			const half = inst.spineW[i] * 0.5;
			terrain.carveCrossSection(inst.spineX[i], inst.spineY[i], spineNx[i], spineNy[i],
				half, half, terrain.hWater - spineD[i], Infinity, 0);
		}
	}
	inst.initialMass = inst.systemMass();
	return inst;
}

function buildBanksFromSpine(inst) {
	inst.nLeft = inst.nSpine;
	inst.nRight = inst.nSpine;
	for (let i = 0; i < inst.nSpine; i++) {
		const half = inst.spineW[i] * 0.5;
		inst.lx[i] = inst.spineX[i] + spineNx[i] * half;
		inst.ly[i] = inst.spineY[i] + spineNy[i] * half;
		inst.rx[i] = inst.spineX[i] - spineNx[i] * half;
		inst.ry[i] = inst.spineY[i] - spineNy[i] * half;
	}
}
function resampleBothBanks(inst) {
	inst.nLeft = resampleBank(inst.lx, inst.ly, inst.nLeft,
		bankControlX, bankControlY, bankControlW, bankControlLoad, bankNextX, bankNextY, bankNextW, bankNextLoad);
	copyBank(bankNextX, bankNextY, inst.nLeft, inst.lx, inst.ly);
	inst.nRight = resampleBank(inst.rx, inst.ry, inst.nRight,
		bankControlX, bankControlY, bankControlW, bankControlLoad, bankNextX, bankNextY, bankNextW, bankNextLoad);
	copyBank(bankNextX, bankNextY, inst.nRight, inst.rx, inst.ry);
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

const arcPointScratch = [0, 0, 0, 0, 0];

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

const RECON_GUARD = 3;
const RECON_ITERS = 3;

// Foot of perpendicular near sGuess, sliding no more than RECON_GUARD*ds backwards.
// Arc-fraction guesses alone pair bend sides out of phase and can stack stations.
function projectSlide(px, py, x, y, arc, n, sGuess, total) {
	const center = segAtArc(arc, n, sGuess);
	const from = Math.max(0, center - 6);
	const to = Math.min(n - 2, center + 6);
	let bestDist = Infinity;
	let bestSeg = center;
	let bestT = 0;
	for (let seg = from; seg <= to; seg++) {
		const ax = x[seg];
		const ay = y[seg];
		const dx = x[seg + 1] - ax;
		const dy = y[seg + 1] - ay;
		const lenSq = dx * dx + dy * dy;
		let t = lenSq > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const qx = ax + dx * t - px;
		const qy = ay + dy * t - py;
		const d = qx * qx + qy * qy;
		if (d < bestDist) {
			bestDist = d;
			bestSeg = seg;
			bestT = t;
		}
	}
	const span = arc[bestSeg + 1] - arc[bestSeg];
	let s = arc[bestSeg] + span * bestT;
	const minS = Math.max(0, sGuess - RECON_GUARD * spline.DS);
	if (s < minS) {
		s = minS;
		bestSeg = segAtArc(arc, n, s);
		bestT = 0;
	}
	if (s > total) {
		s = total;
		bestSeg = segAtArc(arc, n, total);
		bestT = 1;
	}
	const segDx = x[bestSeg + 1] - x[bestSeg];
	const segDy = y[bestSeg + 1] - y[bestSeg];
	const segLen = Math.sqrt(segDx * segDx + segDy * segDy);
	arcPointScratch[0] = x[bestSeg] + segDx * bestT;
	arcPointScratch[1] = y[bestSeg] + segDy * bestT;
	arcPointScratch[2] = s;
	arcPointScratch[3] = segLen > 1e-9 ? segDx / segLen : 0;
	arcPointScratch[4] = segLen > 1e-9 ? segDy / segLen : 1;
}

function reconstructSpine(inst) {
	const nL = inst.nLeft;
	const nR = inst.nRight;
	if (nL < 2 || nR < 2) {
		inst.nSpine = 0;
		return 0;
	}
	const totalL = computeArcLengths(inst.lx, inst.ly, nL, arcL);
	const totalR = computeArcLengths(inst.rx, inst.ry, nR, arcR);
	const nSpine = Math.max(4, Math.min(spline.MAX_PTS, Math.round(0.5 * (totalL + totalR) / spline.DS) + 1));
	inst.nSpine = nSpine;
	inst.spineX[0] = 0.5 * (inst.lx[0] + inst.rx[0]);
	inst.spineY[0] = 0.5 * (inst.ly[0] + inst.ry[0]);
	inst.spineW[0] = Math.max(hydro.params.wMin,
		Math.hypot(inst.lx[0] - inst.rx[0], inst.ly[0] - inst.ry[0]));
	spineArcL[0] = 0;
	spineArcR[0] = 0;
	let sL = 0;
	let sR = 0;
	for (let k = 1; k < nSpine; k++) {
		const u = k / (nSpine - 1);
		// Bank arc per station can be shorter than DS, so a fraction guess may overshoot the
		// bank end; pointAtArc then clamps and the pair seed flies off the curve.
		pointAtArc(inst.lx, inst.ly, arcL, nL, Math.min(u * totalL, totalL - 1e-6), arcPointScratch);
		const seedLx = arcPointScratch[0];
		const seedLy = arcPointScratch[1];
		pointAtArc(inst.rx, inst.ry, arcR, nR, Math.min(u * totalR, totalR - 1e-6), arcPointScratch);
		let seedX = 0.5 * (seedLx + arcPointScratch[0]);
		let seedY = 0.5 * (seedLy + arcPointScratch[1]);
		let plx = seedX;
		let ply = seedY;
		let prx = seedX;
		let pry = seedY;
		for (let iter = 0; iter < RECON_ITERS; iter++) {
			projectSlide(seedX, seedY, inst.lx, inst.ly, arcL, nL, sL, totalL);
			plx = arcPointScratch[0];
			ply = arcPointScratch[1];
			sL = arcPointScratch[2];
			projectSlide(seedX, seedY, inst.rx, inst.ry, arcR, nR, sR, totalR);
			prx = arcPointScratch[0];
			pry = arcPointScratch[1];
			sR = arcPointScratch[2];
			// A common normal joins both feet; pulling the seed toward their midpoint sharpens the pair.
			seedX = 0.5 * (seedX + 0.5 * (plx + prx));
			seedY = 0.5 * (seedY + 0.5 * (ply + pry));
		}
		if (k === nSpine - 1) {
			// Pin the terminal station to the true bank ends; a clamped slide stalls one step short.
			plx = inst.lx[nL - 1];
			ply = inst.ly[nL - 1];
			prx = inst.rx[nR - 1];
			pry = inst.ry[nR - 1];
			sL = totalL;
			sR = totalR;
		}
		inst.spineX[k] = 0.5 * (plx + prx);
		inst.spineY[k] = 0.5 * (ply + pry);
		inst.spineW[k] = Math.max(hydro.params.wMin, Math.hypot(plx - prx, ply - pry));
		spineArcL[k] = sL;
		spineArcR[k] = sR;
	}
	smoothReconstructedSpine(inst);
	spline.evaluate(inst.spineX, inst.spineY, inst.spineW, inst.nSpine,
		spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
	return inst.nSpine;
}

function smoothReconstructedSpine(inst) {
	// Resampled feet carry sub-cell noise into the second derivative. One gentle low-pass
	// (no unsharp beta) keeps station spacing monotone; a Taubin pass amplifies the clamped
	// overflow past the last station into off-curve spikes.
	const n = inst.nSpine;
	if (n < 5) return;
	for (let i = 1; i < n - 1; i++) {
		bankSmoothX[i] = inst.spineX[i] + SPINE_SMOOTH_ALPHA *
			(inst.spineX[i - 1] + inst.spineX[i + 1] - 2 * inst.spineX[i]);
		bankSmoothY[i] = inst.spineY[i] + SPINE_SMOOTH_ALPHA *
			(inst.spineY[i - 1] + inst.spineY[i + 1] - 2 * inst.spineY[i]);
	}
	for (let i = 1; i < n - 1; i++) {
		inst.spineX[i] = bankSmoothX[i];
		inst.spineY[i] = bankSmoothY[i];
	}
}

function prepareSpineState(inst) {
	const s = inst.spineState;
	s.n = inst.nSpine;
	s.x = inst.spineX;
	s.y = inst.spineY;
	s.w = inst.spineW;
	s.load = inst.spineLoad;
	s.Q = inst.Q;
	s.sourceX = inst.sourceX;
	s.sourceY = inst.sourceY;
	s.sinkX = inst.sinkX;
	s.sinkY = inst.sinkY;
}

function stepReach(inst, dt) {
	reconstructSpine(inst);
	prepareSpineState(inst);
	hydro.updateHydraulics(inst.spineState);
	hydro.beginStep(inst.spineState);
	const loadBeforeSolve = sumLoad(inst.spineLoad, inst.nSpine);
	spineDnLeft.fill(0);
	spineDnRight.fill(0);
	for (let i = 1; i < inst.nSpine - 1; i++) hydro.solveCrossSection(inst.spineState, i, dt);
	hydro.rebalanceLoad(inst.spineLoad, inst.nSpine,
		loadBeforeSolve + inst.spineState.cutTotal - inst.spineState.fillTotal);
	inst.cutTotal = inst.spineState.cutTotal;
	inst.fillTotal = inst.spineState.fillTotal;

	smoothSpineDisplacements(inst);
	applyBankDisplacements(inst);
	reconstructSpine(inst);
	constrainBanks(inst);
	resampleBanks(inst);

	const oldN = inst.nSpine;
	for (let i = 0; i < oldN; i++) remapOld[i] = inst.spineLoad[i];
	const loadBeforeRemap = sumLoad(remapOld, oldN);
	reconstructSpine(inst);
	remapLoadByArcFraction(remapOld, oldN, inst.spineLoad, inst.nSpine);
	hydro.rebalanceLoad(inst.spineLoad, inst.nSpine, loadBeforeRemap);
	prepareSpineState(inst);
	hydro.updateHydraulics(inst.spineState);
	hydro.advectLoad(inst.spineState, dt);
	inst.loadIn = inst.spineState.loadIn;
	inst.loadOut = inst.spineState.loadOut;

	inst.hashTick = (inst.hashTick + 1) & 3;
	if (inst.hashTick === 0) spline.buildHash(inst.spineX, inst.spineY, inst.nSpine);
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

function smoothSpineDisplacements(inst) {
	// Bank migration varies smoothly along a real channel; a light 3-point pass on the
	// displacement field removes station-to-station width noise without touching bend growth.
	const n = inst.nSpine;
	if (n < 5) return;
	for (let pass = 0; pass < DN_SMOOTH_PASSES; pass++) {
		dnSmoothLeft[0] = spineDnLeft[0];
		dnSmoothRight[0] = spineDnRight[0];
		for (let k = 1; k < n - 1; k++) {
			dnSmoothLeft[k] = spineDnLeft[k] + DN_SMOOTH_ALPHA * (spineDnLeft[k - 1] + spineDnLeft[k + 1] - 2 * spineDnLeft[k]);
			dnSmoothRight[k] = spineDnRight[k] + DN_SMOOTH_ALPHA * (spineDnRight[k - 1] + spineDnRight[k + 1] - 2 * spineDnRight[k]);
		}
		dnSmoothLeft[n - 1] = spineDnLeft[n - 1];
		dnSmoothRight[n - 1] = spineDnRight[n - 1];
		for (let k = 0; k < n; k++) {
			spineDnLeft[k] = dnSmoothLeft[k];
			spineDnRight[k] = dnSmoothRight[k];
		}
	}
}

function applyBankDisplacements(inst) {
	const nL = inst.nLeft;
	const nR = inst.nRight;
	computeArcLengths(inst.lx, inst.ly, nL, arcL);
	computeArcLengths(inst.rx, inst.ry, nR, arcR);

	for (let i = 1; i < nL - 1; i++) {
		sampleSpineAtArc(arcL[i], spineArcL, inst.nSpine, spineDnLeft);
		inst.lx[i] = clampX(inst.lx[i] + sampleScratch[0] * sampleScratch[2]);
		inst.ly[i] = clampY(inst.ly[i] + sampleScratch[1] * sampleScratch[2]);
	}
	for (let j = 1; j < nR - 1; j++) {
		sampleSpineAtArc(arcR[j], spineArcR, inst.nSpine, spineDnRight);
		inst.rx[j] = clampX(inst.rx[j] - sampleScratch[0] * sampleScratch[2]);
		inst.ry[j] = clampY(inst.ry[j] - sampleScratch[1] * sampleScratch[2]);
	}
}
function clampX(value) {
	return Math.max(1, Math.min(terrain.W - 2, value));
}

function clampY(value) {
	return Math.max(1, Math.min(terrain.H - 2, value));
}

function constrainBanks(inst) {
	enforceMinWidth(inst);
	guardBankSelfCrossings(inst, inst.lx, inst.ly, inst.nLeft);
	guardBankSelfCrossings(inst, inst.rx, inst.ry, inst.nRight);
}

function enforceMinWidth(inst) {
	const nL = inst.nLeft;
	const nR = inst.nRight;
	if (nL < 2 || nR < 2 || inst.nSpine < 2) return;
	computeArcLengths(inst.lx, inst.ly, nL, arcL);
	computeArcLengths(inst.rx, inst.ry, nR, arcR);
	const minW = hydro.params.wMin;
	for (let k = 0; k < inst.nSpine; k++) {
		const sL = spineArcL[k];
		const sR = spineArcR[k];
		pointAtArc(inst.lx, inst.ly, arcL, nL, sL, arcPointScratch);
		const plx = arcPointScratch[0];
		const ply = arcPointScratch[1];
		const segL = arcPointScratch[2];
		pointAtArc(inst.rx, inst.ry, arcR, nR, sR, arcPointScratch);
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
		applyPushToSegment(inst.lx, inst.ly, arcL, nL, segL, sL, nx * push, ny * push);
		applyPushToSegment(inst.rx, inst.ry, arcR, nR, segR, sR, -nx * push, -ny * push);
	}
}

function applyPushToSegment(x, y, arc, n, seg, s, dx, dy) {
	const i0 = Math.max(0, Math.min(n - 2, seg));
	const i1 = i0 + 1;
	const span = arc[i1] - arc[i0];
	// Correspondence arcs precede bank motion; never extrapolate beyond the end segment.
	const t = span > 1e-9 ? Math.max(0, Math.min(1, (s - arc[i0]) / span)) : 0;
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

function guardBankSelfCrossings(inst, x, y, n) {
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
function resampleBanks(inst) {
	inst.nLeft = resampleBank(inst.lx, inst.ly, inst.nLeft);
	inst.nRight = resampleBank(inst.rx, inst.ry, inst.nRight);
}

// No geometric bank smoothing: a Laplacian/single-pass filter on the shore curves damps
// the sub-ds meander growth Engine A gets for free (see 0.4.0 worklog). Displacement
// smoothing upstream keeps the vertices calm instead.
function resampleBank(x, y, n) {
	if (n < 3) return n;
	for (let i = 0; i < n; i++) {
		bankControlX[i] = x[i];
		bankControlY[i] = y[i];
		bankControlW[i] = 1;
		bankControlLoad[i] = 0;
	}
	const nextN = spline.resample(bankControlX, bankControlY, bankControlW, bankControlLoad, n,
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

function syncBanks(inst) {
	reconstructSpine(inst);
}

function exportState(inst) {
	const banksView = inst.view;
	banksView.n = inst.nSpine;
	banksView.nSpine = inst.nSpine;
	banksView.nLeft = inst.nLeft;
	banksView.nRight = inst.nRight;
	banksView.Q = inst.Q;
	banksView.sourceX = inst.sourceX;
	banksView.sourceY = inst.sourceY;
	banksView.sinkX = inst.sinkX;
	banksView.sinkY = inst.sinkY;
	return banksView;
}

function fromState(inst, state) {
	inst.Q = state.Q;
	inst.sourceX = state.sourceX !== undefined ? state.sourceX : (state.x ? state.x[0] : 0);
	inst.sourceY = state.sourceY !== undefined ? state.sourceY : (state.y ? state.y[0] : 0);
	const srcLast = state.n || state.nSpine || 0;
	inst.sinkX = state.sinkX !== undefined ? state.sinkX : (state.x && srcLast > 0 ? state.x[srcLast - 1] : 0);
	inst.sinkY = state.sinkY !== undefined ? state.sinkY : (state.y && srcLast > 0 ? state.y[srcLast - 1] : 0);

	const nLeft = state.nLeft || state.n || 0;
	const nRight = state.nRight || state.n || 0;
	const hasBanks = state.lx && state.ly && state.rx && state.ry && nLeft > 1 && nRight > 1;
	const srcN = state.nSpine || state.n || 0;
	const hasCenterline = state.x && state.y && state.w && srcN > 1;

	if (hasBanks) {
		inst.nLeft = copyArray(state.lx, inst.lx, nLeft);
		copyArray(state.ly, inst.ly, nLeft);
		inst.nRight = copyArray(state.rx, inst.rx, nRight);
		copyArray(state.ry, inst.ry, nRight);

		if (state.engine !== 'banks' && hasCenterline) {
			// Preserve centerline at switch instant (zero-discontinuity A->B).
			inst.nSpine = Math.min(spline.MAX_PTS, srcN);
			for (let i = 0; i < inst.nSpine; i++) {
				inst.spineX[i] = state.x[i];
				inst.spineY[i] = state.y[i];
				inst.spineW[i] = state.w[i];
			}
			copyLoadFromState(inst, state);
			computeArcLengths(inst.lx, inst.ly, inst.nLeft, arcL);
			computeArcLengths(inst.rx, inst.ry, inst.nRight, arcR);
			const totalL = arcL[inst.nLeft - 1];
			const totalR = arcR[inst.nRight - 1];
			for (let k = 0; k < inst.nSpine; k++) {
				const u = inst.nSpine === 1 ? 0 : k / (inst.nSpine - 1);
				spineArcL[k] = u * totalL;
				spineArcR[k] = u * totalR;
			}
			spline.evaluate(inst.spineX, inst.spineY, inst.spineW, inst.nSpine,
				spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
		} else {
			reconstructSpine(inst);
			copyLoadFromState(inst, state);
		}
		prepareSpineState(inst);
		hydro.updateHydraulics(inst.spineState);
		inst.initialMass = inst.systemMass();
		return inst;
	}

	if (!hasCenterline) return inst;
	inst.nSpine = Math.min(spline.MAX_PTS, srcN);
	for (let i = 0; i < inst.nSpine; i++) {
		inst.spineX[i] = state.x[i];
		inst.spineY[i] = state.y[i];
		inst.spineW[i] = state.w ? state.w[i] : hydro.equilibriumWidth(inst.Q);
	}
	spline.evaluate(inst.spineX, inst.spineY, inst.spineW, inst.nSpine,
		spineTx, spineTy, spineNx, spineNy, spineKappaRaw, spineKappaLag, spineTheta);
	buildBanksFromSpine(inst);
	resampleBothBanks(inst);
	reconstructSpine(inst);
	copyLoadFromState(inst, state);
	prepareSpineState(inst);
	hydro.updateHydraulics(inst.spineState);
	inst.initialMass = inst.systemMass();
	return inst;
}

function copyLoadFromState(inst, state) {
	const srcN = state.nSpine || state.n || 0;
	const src = state.load;
	if (!src || srcN <= 0) {
		for (let i = 0; i < inst.nSpine; i++) inst.spineLoad[i] = 0;
		return;
	}
	for (let i = 0; i < srcN; i++) remapOld[i] = src[i];
	const target = sumLoad(remapOld, srcN);
	remapLoadByArcFraction(remapOld, srcN, inst.spineLoad, inst.nSpine);
	hydro.rebalanceLoad(inst.spineLoad, inst.nSpine, target);
}

function copyArray(src, dst, n) {
	for (let i = 0; i < n; i++) dst[i] = src[i];
	return n;
}

function totalLoad(inst) {
	return sumLoad(inst.spineLoad, inst.nSpine);
}

function systemMass(inst) {
	return terrain.totalMass() + inst.totalLoad();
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



const channelBanks = createBankChannel();
globalThis.channelBanks = channelBanks;
globalThis.createBankChannel = createBankChannel;
if (typeof module !== 'undefined') module.exports = channelBanks;
})();
