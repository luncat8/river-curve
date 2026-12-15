// owns: shared hydraulic and section rate formulas
// edit for: speed, reference width, section laws, shore displacement

const LAW = {
	// bar height above the local waterline in stored-height units; zero would leave no fill headroom
	BAR_HEIGHT: 0.01,
	// deposition potential: k_d * step / v, capped by the locally available load
	DEPOSIT_RATE: 1e-4,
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

	// bank erodibility: material budget per unit curvature·speed·step. At 1 the reserve cost of a bank
	// cell holds the retreat under a hundredth of a cell per 1000 steps; 8 makes a seeded bend migrate a
	// cell every few hundred steps while the inner bank still keeps up (rate parity keeps width steady)
	ERODE_RATE: 8,
	// non-negative material budget for one section step; NaN or adverse inputs fall to zero like the other laws
	erosionDrive(kappa, speed, step) {
		const m = Math.abs(kappa) * speed * step * LAW.ERODE_RATE;
		return m > 0 ? m : 0;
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
