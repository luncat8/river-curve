// owns: shared hydraulic and section rate formulas
// edit for: speed, reference width, section laws, shore displacement

const LAW = {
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

	referenceWidth(q, depth, slope, roughness) {
		if (q <= 0 || depth <= 0 || slope <= 0 || roughness <= 0) return 0;
		return q * roughness / (Math.pow(depth, 5 / 3) * Math.sqrt(slope));
	},

	widthAfterReferenceChange(width, oldReference, newReference, slope) {
		if (slope <= 0) return width;
		return Math.max(0, width + newReference - oldReference);
	},

	// non-negative material budget for one section step; NaN or adverse inputs fall to zero like the other laws
	erosionDrive(kappa, speed, step) {
		const m = Math.abs(kappa) * speed * step;
		return m > 0 ? m : 0;
	},

	// smooth saturation: exact budget below the knee, dnMax above; zero cost yields the cap, never infinity
	displacement(dnMax, material, cost) {
		if (!(material > 0) || !(dnMax > 0) || !(cost >= 0)) return 0;
		return dnMax * material / (material + cost * dnMax);
	}
};

if (typeof module !== 'undefined') module.exports = LAW;
