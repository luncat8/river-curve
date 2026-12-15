// owns: step pipeline and the validated cross-section shore step
// edit for: step order, solver modes, shore rates

const WATER = {
	// 8 halvings floor a candidate at dnMax/256; below that the step is not worth committing
	RETRIES: 8,
	// reused across calls so sim steps allocate nothing
	result: { dn: 0, factor: 0, material: 0, rejected: 0 },

	// one section: drive M → footprint cost → displacement → halve-and-retry → carve commit
	// curvature sign picks the bank upstream; lag and elastic resistance apply before the call
	erodeSection(map, fp, wl, kappa, speed, dnMax, step, validate) {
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
		let accepted = !validate || validate(dn);
		let tries = 0;
		while (!accepted && tries < WATER.RETRIES) {
			dn *= 0.5;
			tries++;
			accepted = validate(dn);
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
};

if (typeof module !== 'undefined') module.exports = WATER;
