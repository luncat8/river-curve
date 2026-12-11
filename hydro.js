// owns: shared flow, width law, bank/sediment balance, scale-aware bend response, sediment advection.
// edit for: hydraulic constants, migration response, capacity law, boundary feed modes.

const hydro = {
	params: {
		manningN: 0.025,
		depthScale: 0.10,
		capK: 0.08,
		capExp: 2.5,
		vErode: 0.85,
		vDeposit: 0.65,
		migRate: 5,
		widenRate: 0.15,
		waterWidthRate: 0.9,
		// 100 deg is an example bend budget, not a limit on adjacent vertices; the
		// measured angle is a whole bend turn over its arc run (spline.measureBends).
		bendAngleRef: 100 * Math.PI / 180,
		bendRunWidths: 10,
		sourceFeed: 'loop',
		morphScale: 3,
	},
	// The graph owns source/sink sediment routing while active; the standalone
	// boundary feed inside advectLoad would double-count its loop.
	ownsFeed: false,
	updateHydraulics,
	beginStep,
	rebalanceLoad,
	equilibriumWidth,
	equilibriumLoad,
	solveCrossSection,
	applyWaterWidthResponse,
	advectLoad,
	effectiveCurvature,
	bendScales,
};

const HYDRAULIC_EPSILON = 1e-6;

// Manning normal width: every shore separation in the model relaxes to it.
// Dimensionless depth keeps d^(5/3) = Q^0.5, so width settles as Q^0.5
// (Leopold-Maddock) while the bed stays inside the heightmap (findings).
function equilibriumWidth(discharge, slope) {
	const q = Math.max(0, discharge);
	if (q === 0) return 0;
	const grade = slope === undefined ? terrain.slope : slope;
	const depth = hydro.params.depthScale * Math.pow(q, 0.3);
	return q / Math.max(HYDRAULIC_EPSILON, depth * manningVelocity(depth, grade));
}

function equilibriumLoad(discharge, slope) {
	const grade = slope === undefined ? terrain.slope : slope;
	const width = equilibriumWidth(discharge, grade);
	const depth = hydro.params.depthScale * Math.pow(Math.max(0, discharge), 0.3);
	const velocity = Math.max(0, discharge) / Math.max(HYDRAULIC_EPSILON, width * depth);
	const ratio = velocity / Math.max(HYDRAULIC_EPSILON, manningVelocity(depth, grade));
	return transportCapacity(ratio);
}

function manningVelocity(depth, slope) {
	return Math.pow(Math.max(0, depth), 2 / 3) *
		Math.sqrt(Math.max(1e-4, slope)) / hydro.params.manningN;
}

function updateHydraulics(state) {
	const discharge = Math.max(0, state.Q);
	const depth = hydro.params.depthScale * Math.pow(discharge, 0.3);
	for (let i = 0; i < state.n; i++) {
		state.d[i] = depth;
		state.v[i] = discharge / Math.max(HYDRAULIC_EPSILON, state.w[i] * depth);
	}
}

function beginStep(state) {
	state.cutTotal = 0;
	state.fillTotal = 0;
}

function rebalanceLoad(values, count, target) {
	let sum = 0;
	let compensation = 0;
	for (let i = 0; i < count; i++) {
		const value = values[i] - compensation;
		const next = sum + value;
		compensation = (next - sum) - value;
		sum = next;
	}
	const correction = (target - sum) / count;
	let clamped = 0;
	for (let i = 0; i < count; i++) {
		// Resample interpolation undershoots below zero; a negative station would
		// emit a negative outflow and silently kill the sediment loop.
		const value = values[i] + correction;
		if (value < 0) {
			clamped -= value;
			values[i] = 0;
		} else {
			values[i] = value;
		}
	}
	if (clamped <= 0) return;
	// Zeroing instead of going negative creates mass; rescale the survivors so
	// the total still lands exactly on target.
	let kept = 0;
	for (let i = 0; i < count; i++) kept += values[i];
	const scale = kept > 0 ? Math.max(0, target) / kept : 0;
	for (let i = 0; i < count; i++) values[i] *= scale;
}

function speedRatio(state, i) {
	const slope = terrain.localSlope(state.x[i], state.y[i], state.tx[i], state.ty[i]);
	return state.v[i] / Math.max(HYDRAULIC_EPSILON, manningVelocity(state.d[i], slope));
}

// The bend is judged by the turn it would make over bendRunWidths channel
// widths, so a long shallow arc is not "tight" just because it is long. Below
// the reference angle a bend is free to grow; past it the gain tapers smoothly
// to zero at twice the angle, so a too-tight bend stalls instead of closing up.
function bendGain(state, i) {
	const run = Math.max(spline.DS, state.runLen[i]);
	const reference = Math.max(spline.DS, hydro.params.bendRunWidths * state.w[i]);
	const ratio = (Math.abs(state.theta[i]) / hydro.params.bendAngleRef) * (reference / run);
	if (ratio <= 1) return 1;
	if (ratio >= 2) return 0;
	const drop = (ratio - 1) * (ratio - 1) * (3 - 2 * (ratio - 1));
	return 1 - drop;
}

// Erosion and deposition lean toward the outer bank of the bend (tanh of
// curvature times width), so the inner side fills and the outer side cuts.
const bendScaleScratch = new Float64Array(2);

function bendScales(width) {
	const lean = Math.tanh(2 * width);
	bendScaleScratch[0] = 0.5 * (1 + lean);
	bendScaleScratch[1] = 0.5 * (1 - lean);
	return bendScaleScratch;
}

function solveCrossSection(state, i, dt) {
	const width = state.w[i];
	const velocity = state.v[i];
	const ratio = speedRatio(state, i);
	const curvature = hydro.effectiveCurvature(state.kappaLag[i], width);
	const gain = bendGain(state, i);
	const capacity = transportCapacity(ratio);
	state.capacity[i] = capacity;
	const morphDt = dt * hydro.params.morphScale;
	const scales = bendScales(width);
	let dnLeft = 0;
	let dnRight = 0;
	if (ratio > hydro.params.vErode) {
		const cut = hydro.params.migRate * velocity * Math.abs(curvature) * width * gain * morphDt;
		if (curvature >= 0) dnLeft += cut;
		else dnRight += cut;
		if (state.load[i] < capacity) {
			const deficit = capacity - state.load[i];
			const widen = hydro.params.widenRate * deficit * morphDt * gain /
				(spline.DS * Math.max(0.02, terrain.hPlain - terrain.hWater + state.d[i]));
			dnLeft += widen * scales[0];
			dnRight += widen * scales[1];
		}
	}
	if (ratio < hydro.params.vDeposit || state.load[i] > capacity) {
		const supply = ratio < hydro.params.vDeposit ? state.load[i] * 0.5 : state.load[i] - capacity;
		const available = Math.min(state.load[i], Math.max(0, supply) * morphDt);
		const deposit = hydro.params.widenRate * available * gain /
			(spline.DS * Math.max(HYDRAULIC_EPSILON, state.d[i]));
		dnLeft -= deposit * scales[1];
		dnRight -= deposit * scales[0];
	}
	clampDisplacements(state, i, width, dnLeft, dnRight);
	// A station can arrive on uncarved plain through displacement smoothing or
	// resampling with no morphological demand of its own; guaranteeing the bed
	// keeps the channel wet, and the cut is booked to the load like any other.
	const hBed = terrain.hWater - state.d[i];
	const bedNeed = state.Q > 0 ? Math.max(0, terrain.sampleHeight(state.x[i], state.y[i]) - hBed) : 0;
	const cutDemand = bedNeed + (Math.max(0, state.dnLeft[i]) + Math.max(0, state.dnRight[i])) *
		spline.DS * Math.max(0.02, terrain.hPlain - terrain.hWater + state.d[i]);
	const fillDemand = Math.min(state.load[i],
		(-Math.min(0, state.dnLeft[i]) - Math.min(0, state.dnRight[i])) * spline.DS * state.d[i]);
	if (cutDemand < 1e-6 && fillDemand < 1e-6) {
		state.dnLeft[i] = 0;
		state.dnRight[i] = 0;
		applyWaterWidthResponse(state, i, dt, width);
		return;
	}
	const half = width * 0.5;
	terrain.carveCrossSection(state.x[i], state.y[i], state.nx[i], state.ny[i],
		half + state.dnLeft[i], half + state.dnRight[i], hBed,
		cutDemand, fillDemand);
	const result = terrain.stampResult;
	state.load[i] += result.cut - result.fill;
	state.cutTotal += result.cut;
	state.fillTotal += result.fill;
	const cutRatio = cutDemand > 1e-10 ? Math.min(1, result.cut / cutDemand) : 1;
	const fillRatio = fillDemand > 1e-10 ? Math.min(1, result.fill / fillDemand) : 1;
	if (state.dnLeft[i] > 0) state.dnLeft[i] *= cutRatio;
	else if (state.dnLeft[i] < 0) state.dnLeft[i] *= fillRatio;
	if (state.dnRight[i] > 0) state.dnRight[i] *= cutRatio;
	else if (state.dnRight[i] < 0) state.dnRight[i] *= fillRatio;
	applyWaterWidthResponse(state, i, dt, width);
}

// Shores represent the amount of water: the wet width relaxes toward the Q
// target and collapses to zero when the source stops. Bounded, so the curve
// never turns into a jump and never needs an emergency crossing guard.
function applyWaterWidthResponse(state, i, dt, width) {
	const target = hydro.equilibriumWidth(state.Q, terrain.slope);
	const blend = 1 - Math.exp(-hydro.params.waterWidthRate * dt);
	const limit = 0.25 * spline.DS;
	const change = Math.max(-limit, Math.min(limit, (target - width) * blend));
	state.dnLeft[i] += 0.5 * change;
	state.dnRight[i] += 0.5 * change;
}

function clampDisplacements(state, i, width, dnLeft, dnRight) {
	const limit = 0.25 * spline.DS;
	dnLeft = Math.max(-limit, Math.min(limit, dnLeft));
	dnRight = Math.max(-limit, Math.min(limit, dnRight));
	const sum = dnLeft + dnRight;
	if (sum < -width) {
		const scale = width / -sum;
		dnLeft *= scale;
		dnRight *= scale;
	}
	state.dnLeft[i] = dnLeft;
	state.dnRight[i] = dnRight;
}

function transportCapacity(ratio) {
	const excess = Math.max(0, ratio - hydro.params.vErode);
	return hydro.params.capK * Math.pow(excess, hydro.params.capExp) * spline.DS;
}

function advectLoad(state, dt) {
	const n = state.n;
	const before = sumLoad(state.load, n);
	// A station's departure is what its downstream neighbour receives, so a speed
	// change between stations can no longer create or lose sediment.
	let depart = 0;
	for (let i = 0; i < n; i++) {
		const cfl = Math.min(0.8, Math.max(0, state.v[i] * dt / spline.DS));
		state.loadNext[i] = state.load[i] * (1 - cfl) + depart;
		depart = state.load[i] * cfl;
	}
	const out = depart;
	let incoming = 0;
	if (!hydro.ownsFeed) {
		if (hydro.params.sourceFeed === 'loop') incoming = out;
		else if (hydro.params.sourceFeed === 'graded') {
			const sourceCfl = Math.min(0.8, Math.max(0, state.v[0] * dt / spline.DS));
			incoming = hydro.equilibriumLoad(state.Q) * sourceCfl;
		}
	}
	// Sediment an owning graph hands over this step; injected at the head inside
	// the advection rebalance, exactly where a standalone loop feed lands it.
	const external = state.externalInflow > 0 ? state.externalInflow : 0;
	state.externalInflow = 0;
	state.loadNext[0] += incoming + external;
	for (let i = 0; i < n; i++) state.load[i] = state.loadNext[i];
	state.loadOut = out;
	state.loadIn = incoming + external;
	rebalanceLoad(state.load, n, before - out + incoming + external);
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

function effectiveCurvature(curvature, width) {
	return curvature / (1 + 4 * curvature * curvature * width * width);
}

if (typeof module !== 'undefined') module.exports = hydro;
