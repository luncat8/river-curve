// owns: shared hydraulic and section rate formulas
// edit for: speed, reference width, section laws, shore displacement

const LAW = {
	// deposition potential: k_d * step / v, capped by the locally available load
	DEPOSIT_RATE: 2.5e-4,
	// speed floor keeps the 1/v potential finite at rest
	MIN_SPEED: 0.05,
	// |kappa| * w scale for smooth bend-local deposition and a gradual inner-bank bias.
	BEND_DEPOSITION_SCALE: 0.2,
	// Routing supplies zero discharge at flat or adverse head.
	speed(q, width, depth) {
		if (q <= 0 || width <= 0 || depth <= 0) return 0;
		return q / (width * depth);
	},

	// Hydraulics owns actual section velocity; geometry only supplies Q, wet width and depth.
	updateReach(reach) {
		const samples = reach.samples;
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			sample.speed = LAW.speed(sample.q, sample.w, sample.d);
		}
		return reach;
	},

	// Manning starting width; positive slopes below MIN_SLOPE use the floor so near-flat water stays finite
	MIN_SLOPE: 2e-5,

	referenceWidth(q, depth, slope, roughness) {
		if (q <= 0 || depth <= 0 || slope <= 0 || roughness <= 0) return 0;
		const s = slope < LAW.MIN_SLOPE ? LAW.MIN_SLOPE : slope;
		return q * roughness / (Math.pow(depth, 5 / 3) * Math.sqrt(s));
	},

	widthAfterReferenceChange(width, oldReference, newReference, slope) {
		if (slope <= 0) return width;
		return Math.max(0, width + newReference - oldReference);
	},

	// material budget per unit speed·step for clean-water exchange; live UI may override this
	ERODE_RATE: 0.01,
	// Bend-only scaling keeps curvature-driven migration visible without amplifying symmetric straight widening.
	BEND_DRIVE_SCALE: 250,
	// local transport capacity as sediment mass per arc-length cell
	SEDIMENT_CAPACITY: 0.1,
	// 0 = clear, 0.5 = neutral straight-flow concentration, 1 = capacity-full source;
	// the default source is 30% clear water so erosion outruns the deposits it feeds
	SOURCE_SEDIMENT: 0.3,

	saturation(load, ds) {
		const capacity = LAW.SEDIMENT_CAPACITY * ds;
		if (!(capacity > 0) || !(load > 0)) return 0;
		const value = load / capacity;
		return value > 1 ? 1 : value;
	},

	balanceFactor(saturation) {
		return saturation < 0.5 ? 1 - 2 * saturation : 0;
	},

	depositionFactor(saturation) {
		return saturation > 0.5 ? 2 * saturation - 1 : 0;
	},

	// non-negative material budget for one section step; NaN or adverse inputs fall to zero like the other laws
	erosionDrive(kappa, speed, step) {
		const m = Math.abs(kappa) * speed * step * LAW.ERODE_RATE;
		return m > 0 ? m : 0;
	},

	// A linear low-curvature response blends smoothly toward a scale; tight bends keep eroding instead of hitting a dead zone.
	BEND_CURVATURE_KNEE: 0.02,
	BEND_CURVATURE_SCALE: 0.1,
	bendCurvature(kappa) {
		const k = Math.abs(kappa);
		if (!(k > 0)) return 0;
		const knee = LAW.BEND_CURVATURE_KNEE;
		const span = LAW.BEND_CURVATURE_SCALE - knee;
		if (k <= knee || !(span > 0)) return k;
		return knee + span * -Math.expm1(-(k - knee) / span);
	},

	// Smooth dimensionless bend response: no depositional turn at zero curvature, approaching one in tight bends.
	bendResponse(turn) {
		const t = Math.abs(turn);
		if (!(t > 0) || !Number.isFinite(t)) return 0;
		const scale = LAW.BEND_DEPOSITION_SCALE;
		if (!Number.isFinite(scale) || scale < 0) return 0;
		return scale > 0 ? t / (t + scale) : 1;
	},

	// Smooth budget solver; the erosion adapter adds flow-column cost so an exhausted bank cannot jump to dnMax.
	displacement(dnMax, material, cost) {
		if (!(material > 0) || !(dnMax > 0) || !(cost >= 0)) return 0;
		return dnMax * material / (material + cost * dnMax);
	},

	// fill advance stops when the covered footprint has no material cost: nothing is below the target
	fillAdvance(dnMax, budget, cost) {
		if (!(budget > 0) || !(dnMax > 0) || !(cost > 0)) return 0;
		return dnMax * budget / (budget + cost * dnMax);
	},

	// 1/v potential: slower water drops more of its load, floored so zero speed stays finite
	depositionBudget(load, speed, step, rate, minSpeed) {
		if (!(load > 0) || !(rate > 0) || !(step > 0) || Number.isNaN(speed)) return 0;
		const v = speed > minSpeed ? speed : minSpeed;
		const want = rate * step / v;
		return want < load ? want : load;
	}
};

if (typeof module !== 'undefined') module.exports = LAW;
