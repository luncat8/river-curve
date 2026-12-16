// owns: shared hydraulic and section rate formulas
// edit for: speed, reference width, section laws, shore displacement

const LAW = {
	// bar height above the local waterline in stored-height units; zero would leave no fill headroom
	BAR_HEIGHT: 0.01,
	// deposition potential: k_d * step / v, capped by the locally available load
	DEPOSIT_RATE: 2.5e-4,
	// speed floor keeps the 1/v potential finite at rest
	MIN_SPEED: 0.05,
	// |kappa| * w below this reads as a straight reach: deposit symmetrically on both banks
	STRAIGHT_BEND: 0.05,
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
	// bend-only drive multiplier: |kappa|·v is ~1e-2 while the footprint cost is ~0.1, so the raw bend
	// budget is ~100x below visible migration; the straight exchange is not scaled
	BEND_DRIVE_SCALE: 100,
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

	// curvature where the bend erosion response peaks, and the tight limit it tapers to zero at;
	// live effective curvature (|kappaLag| x bend gain) mostly sits below the optimum; tighter bends taper
	CURV_OPT: 0.02,
	CURV_LIMIT: 0.1,
	// effective curvature: linear up to the optimum, then a squared taper to zero at the limit so a
	// too-tight bend stalls instead of eating the bank away
	bendCurvature(kappa) {
		const k = Math.abs(kappa);
		const opt = LAW.CURV_OPT;
		const lim = LAW.CURV_LIMIT;
		if (!(k > 0)) return 0;
		if (!(opt > 0)) return k;
		if (k <= opt) return k;
		if (!(lim > opt)) return 0;
		const u = (k - opt) / (lim - opt);
		if (!(u < 1)) return 0;
		const taper = 1 - u;
		return opt * taper * taper;
	},

	// smooth saturation: exact budget below the knee, dnMax above; zero cost yields the cap, never infinity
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
