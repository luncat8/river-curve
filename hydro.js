// owns: flow speed, Manning width target, shore and bed erosion rates, sediment capacity and advection.
// edit for: hydraulic constants, shore/bed thresholds, capacity law, boundary feed modes.

// Water carries two variables per station: its width and its speed. Depth follows
// the discharge (one law), and the water surface follows the bed the heightmap
// supports. Shores are curve coordinates moved by sub-cell demands; the heightmap
// is carved and filled to stay consistent with them.
const hydro = {
	params: {
		manningN: 0.025,
		depthScale: 0.10,
		// Shore erosion starts when the current outruns the grade's Manning speed.
		erodeOnset: 0.85,
		// Lateral shore motion, cells per (morph dt) per unit excess.
		shoreErode: 2.5,
		shoreDeposit: 1.2,
		// Vertical bed motion, same units.
		bedErode: 0.5,
		bedDeposit: 0.35,
		capacityK: 0.22,
		capacityExp: 2.5,
		// The soft turn limit: about a hundred degrees, the recovered tight-mode
		// reference. Migration stalls at the cap and reverses past it. The run the
		// cap is measured over is width-scaled but bounded, so a long arc with the
		// same total turn is judged as the loose bend it is.
		bendRef: 100 * Math.PI / 180,
		widthRate: 0.9,
		minWidth: 1.0,
			maxWidthFactor: 1.6,
		sourceFeed: 'loop',
		headTurnLimit: 1.35,
		morphScale: 3,
	},
	ownsFeed: false,
	updateHydraulics,
	beginStep,
	rebalanceLoad,
	depthFor,
	manningVelocity,
	equilibriumWidth,
	equilibriumLoad,
	transportCapacity,
	solveSection,
	applyWidthResponse,
	advectLoad,
};

const HYDRAULIC_EPSILON = 1e-6;

function depthFor(discharge) {
	return hydro.params.depthScale * Math.pow(Math.max(0, discharge), 0.3);
}

function manningVelocity(depth, grade) {
	return Math.pow(Math.max(0, depth), 2 / 3) * Math.sqrt(Math.max(1e-5, grade)) / hydro.params.manningN;
}

// Manning normal width: what a reach of this discharge and local grade carries.
// Dimensionless depth keeps d^(5/3) = Q^0.5, so w scales as Q^0.5 at fixed grade.
function equilibriumWidth(discharge, slope) {
	const q = Math.max(0, discharge);
	if (q === 0) return 0;
	const grade = Math.max(1e-5, slope === undefined ? terrain.slope : slope);
	const depth = depthFor(q);
	return q / Math.max(HYDRAULIC_EPSILON, depth * manningVelocity(depth, grade));
}

function equilibriumLoad(discharge, slope) {
	const grade = Math.max(1e-5, slope === undefined ? terrain.slope : slope);
	const depth = depthFor(Math.max(0, discharge));
	const width = equilibriumWidth(discharge, grade);
	const velocity = Math.max(0, discharge) / Math.max(HYDRAULIC_EPSILON, width * depth);
	return transportCapacity(velocity, grade, depth);
}

function updateHydraulics(state) {
	const discharge = Math.max(0, state.Q);
	for (let i = 0; i < state.n; i++) {
		const depth = depthFor(discharge);
		const width = Math.max(HYDRAULIC_EPSILON, state.w[i]);
		state.d[i] = Math.min(depth, width);
		state.v[i] = discharge / Math.max(HYDRAULIC_EPSILON, width * depth);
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
		const value = values[i] + correction;
		if (value < 0) {
			clamped -= value;
			values[i] = 0;
		} else {
			values[i] = value;
		}
	}
	if (clamped <= 0) return;
	let kept = 0;
	for (let i = 0; i < count; i++) kept += values[i];
	const scale = kept > 0 ? Math.max(0, target) / kept : 0;
	for (let i = 0; i < count; i++) values[i] *= scale;
}

// Sediment the current keeps moving, volume per unit length. The per-station
// depth scale keeps the number inside the range the load field can hold.
function transportCapacity(velocity, grade, depth) {
	const term = Math.pow(Math.max(1e-6, velocity), hydro.params.capacityExp) *
		Math.sqrt(Math.max(1e-5, grade));
	return hydro.params.capacityK * term * Math.max(0.05, depth) * spline.DS;
}

// The soft turn limit, as an attractor rather than a switch. A bend of the
// current run can turn at most the reference angle (about a hundred degrees)
// before migration stalls; past it the same term turns negative and the bend is
// pushed back. kappa * (1 - (kappa/kappaCap)^2) is smooth, bounded, and cannot
// feed the fold it is meant to stop.
// The cap is the turn a bend may make over its own run. A long arc that turns
// slowly is a loose bend and stays free; a coil that accumulates a large angle
// over a short run is braked. The run is floored at a few widths so the scale is
// never finer than the water the bend is made of.
function bendCap(state, i) {
	const run = state.runLen ? state.runLen[i] : 60;
	const span = Math.max(run, 3 * state.w[i], 12);
	return hydro.params.bendRef / span;
}

function bendCurvature(state, i) {
	const kappa = state.kappaLag[i];
	const cap = bendCap(state, i);
	if (cap < 1e-6) return 0;
	const ratio = kappa / cap;
	return kappa * (1 - ratio * ratio);
}

// One station of bank balance. Three controls, kept deliberately separate:
//  - migration: the outer shore of the bend advances along the normal at
//    v*kappa, and the inner shore follows the width law; the surface the water
//    stands on never gains water from the move, so a growing bend cannot feed
//    itself and self-amplify into a loop.
//  - width: the discharge law plus lee-shore deposition paid from the load.
//  - bed: incision where the current outruns its grade's Manning speed,
//    aggradation where the load exceeds capacity.
// The shore-erosion and bed-erosion settings scale migration and the vertical
// work separately.
function solveSection(state, i, dt) {
	const width = state.w[i];
	const depth = state.d[i];
	const grade = state.grade[i];
	const gain = 1;
	const velocity = state.v[i];
	const capacity = transportCapacity(velocity, grade, depth);
	const ratio = velocity / Math.max(HYDRAULIC_EPSILON, manningVelocity(depth, grade));
	const kappa = bendCurvature(state, i);
	state.capacity[i] = capacity;
	state.ratio[i] = ratio;
	const morphDt = dt * hydro.params.morphScale;
	const surface = state.surf[i];
	const hBed = surface - depth;
	const half = width * 0.5;
	let dnLeft = 0;
	let dnRight = 0;
	let cut = 0;
	let fill = 0;
	const inWater = state.Q > 0;
	const surplus = capacity > 1e-9 && state.load[i] > capacity
		? Math.min(1, (state.load[i] - capacity) / state.load[i]) : 0;

	// Migration: the concave shore cuts outward where the current outruns its
	// grade (the shore-erosion control), gated by the bend brake. The centerline
	// re-centers on the new section (applyDisplacements), not here.
	if (inWater && ratio > hydro.params.erodeOnset && Math.abs(kappa) > 1e-4) {
		const excess = Math.min(2, ratio - hydro.params.erodeOnset);
		const outerLeft = kappa > 0;
		const step = Math.min(0.3, hydro.params.shoreErode * excess * Math.abs(kappa) *
			width * gain * morphDt);
		if (step > 1e-5) {
			if (outerLeft) dnLeft += step;
			else dnRight += step;
		}
	}
	// Lee-shore deposition: the water drops what it can no longer carry on the
	// inner shore, paid from its own load so a shore never shrinks for free, and
	// never below the one-cell channel while there is water.
	if (inWater && surplus > 0 && width > hydro.params.minWidth + 0.25) {
		const shift = Math.min(0.3, hydro.params.shoreDeposit * surplus * gain * morphDt);
		const budget = Math.min(state.load[i], shift * Math.max(0.05, depth) * spline.DS);
		if (shift > 1e-5 && budget > 0) {
			const innerLeft = kappa >= 0;
			if (innerLeft) dnLeft -= shift;
			else dnRight -= shift;
			// No fill is booked here: the channel writes the ground from the shores
			// and books exactly the volume it moved. Booking an estimate as well was
			// counting the same sediment twice and losing it from the terrain side.
		}
	}
	// Bed: its own erosion control.
	const bedArea = Math.max(1, width) * spline.DS;
	if (inWater && ratio > hydro.params.erodeOnset) {
		const excess = Math.min(2, ratio - hydro.params.erodeOnset);
		const incise = Math.min(0.02, hydro.params.bedErode * excess * depth * morphDt);
		if (incise > 1e-5) {
			const bed = terrain.carveBed(state.x[i], state.y[i], state.nx[i], state.ny[i],
				Math.max(0.6, half), -incise, incise * bedArea);
			cut += bed.cut;
		}
	}
	if (inWater && surplus > 0 && state.load[i] - fill > 1e-6) {
		const rise = Math.min(0.02, hydro.params.bedDeposit * surplus * depth * morphDt);
		if (rise > 1e-5) {
			const budget = Math.min(state.load[i] - fill, rise * bedArea);
			const bed = terrain.carveBed(state.x[i], state.y[i], state.nx[i], state.ny[i],
				Math.max(0.6, half), rise, budget);
			fill += bed.fill;
		}
	}
	state.load[i] += cut - fill;
	state.cutTotal += cut;
	state.fillTotal += fill;
	state.dnLeft[i] = dnLeft;
	state.dnRight[i] = dnRight;
}

// Shores carry the water amount: the wet width relaxes toward the Q target and
// collapses when the source stops. Bounded, so the curve never jumps. The target
// uses each station's own grade, so the same Q is wider on flat ground.
function applyWidthResponse(state, i, dt) {
	const grade = state.grade[i] > 0 ? state.grade[i] : terrain.slope;
	const local = equilibriumWidth(state.Q, grade);
	const nominal = equilibriumWidth(state.Q, terrain.slope);
	// A section much wider than its bend radius would fold its own shores.
	const radius = 1 / Math.max(1e-6, Math.abs(state.kappaLag[i]));
	const target = Math.min(local, nominal * hydro.params.maxWidthFactor, radius);
	const width = state.w[i];
	const blend = 1 - Math.exp(-hydro.params.widthRate * dt);
	const limit = 0.5;
	let change = Math.max(-limit, Math.min(limit, (target - width) * blend));
	// Water never disappears: a collapsing shore stops at the one-cell channel and
	// only vanishes when the discharge itself does.
	if (state.Q > 0 && width + change < hydro.params.minWidth) {
		change = Math.max(0, hydro.params.minWidth - width);
	}
	state.dnLeft[i] += 0.5 * change;
	state.dnRight[i] += 0.5 * change;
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

if (typeof module !== 'undefined') module.exports = hydro;
