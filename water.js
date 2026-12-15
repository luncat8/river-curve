// owns: step pipeline and the validated cross-section shore step
// edit for: step order, sediment transport, shore rates

const WATER = {
	// 8 halvings floor a candidate at dnMax/256; below that the step is not worth committing
	RETRIES: 8,
	// reused across calls so sim steps allocate nothing
	result: { dn: 0, factor: 0, material: 0, rejected: 0 },
	reachResult: { material: 0, moved: 0, rejected: 0 },

	MAX_CFL: 0.9,

	// Clear inflow, open sink. Return exported mass for the caller's ledger.
	advectReach(reach, dt) {
		const samples = reach.samples;
		if (dt <= 0 || samples.length < 2) return 0;
		CURVE.measureSpacing(samples);
		LAW.updateReach(reach);
		let maxRate = 0;
		for (let i = 0; i < samples.length; i++) {
			const a = samples[i];
			if (a.ds > 0) maxRate = Math.max(maxRate, a.speed / a.ds);
		}
		if (!maxRate) return 0;
		const steps = Math.ceil(dt * maxRate / WATER.MAX_CFL);
		const step = dt / steps;
		let exported = 0;
		for (let k = 0; k < steps; k++) {
			// Reverse order prevents arrivals from departing again in this substep.
			for (let i = samples.length - 1; i >= 0; i--) {
				const a = samples[i];
				if (!a.load || !a.ds) continue;
				const mass = a.load * (a.speed * step / a.ds);
				a.load -= mass;
				if (i + 1 < samples.length) samples[i + 1].load += mass;
				else exported += mass;
			}
		}
		return exported;
	},

	// one section: drive M → footprint cost → displacement → halve-and-retry → carve commit
	// curvature sign picks the bank upstream; lag and elastic resistance apply before the call
	erodeSection(map, fp, wl, kappa, speed, dnMax, step, validate, context) {
		const out = WATER.result;
		out.dn = 0;
		out.factor = 0;
		out.material = 0;
		out.rejected = 0;
		const drive = LAW.erosionDrive(kappa, speed, step);
		if (!(drive > 0) || !(dnMax > 0) || !(fp.n > 0)) return out;
		let cost = 0;
		for (let k = 0; k < fp.n; k++) cost += MAP.advanceCost(map, fp.cells[k], wl, fp.cov[k]);
		let dn = LAW.displacement(dnMax, drive, cost);
		let accepted = !validate || validate(dn, context);
		let tries = 0;
		while (!accepted && tries < WATER.RETRIES) {
			dn *= 0.5;
			tries++;
			accepted = validate(dn, context);
		}
		if (!accepted) {
			out.rejected = 1;
			return out;
		}
		let material = 0;
		for (let k = 0; k < fp.n; k++) {
			const i = fp.cells[k];
			const unit = MAP.advanceCost(map, i, wl, fp.cov[k]);
			const r = MAP.carve(map, i, wl, dn * unit, fp.cov[k]);
			material += r.visible + r.virtual;
		}
		out.dn = dn;
		out.factor = dn / dnMax;
		out.material = material;
		return out;
	},

	// The same measured curve/hydraulic values used for river views drive each section's carve.
	// Curvature picks the outer bank: kappa < 0 bulges toward +n (left bank), kappa > 0 toward -n.
	erodeReach(map, reach, dnMax, step, validate) {
		const out = WATER.reachResult;
		out.material = 0;
		out.eroded = 0;
		out.moved = 0;
		out.rejected = 0;
		const samples = reach.samples;
		CURVE.updateCurvature(samples);
		LAW.updateReach(reach);
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const fp = WATER.outerFootprint(sample);
			const result = WATER.erodeSection(map, fp, sample.wl, sample.kappa, sample.speed, dnMax, step, validate, sample);
			out.material += result.material;
			if (result.dn > 0) {
				sample.load += result.material;
				out.eroded += result.material;
				out.moved++;
			}
			out.rejected += result.rejected;
		}
		return out;
	},

	// outer-bank footprint follows curvature sign; samples seeded before footprints keep their single fp
	outerFootprint(sample) {
		if (sample.kappa < 0 && sample.fpOutL) return sample.fpOutL;
		if (sample.kappa > 0 && sample.fpOutR) return sample.fpOutR;
		return sample.fp;
	},
};

if (typeof module !== 'undefined') module.exports = WATER;
