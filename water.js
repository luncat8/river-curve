// owns: step pipeline and the validated cross-section shore step
// edit for: step order, sediment transport, shore rates

const WATER = {
	// 8 halvings floor a candidate at dnMax/256; below that the step is not worth committing
	RETRIES: 8,
	// per-step shore displacement cap: a velocity/migration safety limit, never a width or curvature cap
	DN_MAX: 0.05,
	// reused across calls so sim steps allocate nothing
	result: { dn: 0, factor: 0, material: 0, rejected: 0 },
	reachResult: { material: 0, eroded: 0, deposited: 0, moved: 0, rejected: 0 },
	depositResult: { spent: 0, cells: 0 },
	// mass ledger: terrain0 + load0 is the closure baseline; recycled mass returns to a source, pending waits
	ledger: { terrain0: 0, load0: 0, eroded: 0, deposited: 0, exported: 0, recycled: 0, pending: 0 },

	MAX_CFL: 0.9,

	// Start from the current post-dig terrain and empty sediment as the closure baseline.
	ledgerStart(map) {
		const L = WATER.ledger;
		L.terrain0 = MAP.total(map);
		L.load0 = 0;
		L.eroded = 0;
		L.deposited = 0;
		L.exported = 0;
		L.recycled = 0;
		L.pending = 0;
		return L;
	},

	// closure: terrain+reserve + suspended + pending + exported equals the baseline plus external input
	ledgerReconcile(map, river) {
		const L = WATER.ledger;
		const terrain = MAP.total(map);
		let suspended = 0;
		for (let r = 0; r < river.reaches.length; r++) {
			const samples = river.reaches[r].samples;
			for (let i = 0; i < samples.length; i++) suspended += samples[i].load;
		}
		const mass = terrain + suspended + L.pending + L.exported;
		const residual = mass - L.terrain0 - L.load0;
		return {
			terrain,
			suspended,
			residual,
			drift: L.terrain0 + L.load0 > 1e-12 ? residual / (L.terrain0 + L.load0) : 0,
			terrainDelta: L.terrain0 - terrain,
			eroded: L.eroded,
			deposited: L.deposited,
			exported: L.exported,
			recycled: L.recycled,
			pending: L.pending,
		};
	},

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
		WATER.updateBendGains(samples);
		const gains = WATER.gainScratch;
		LAW.updateReach(reach);
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const kappa = sample.kappa * gains[i];
			if (!(Math.abs(kappa) > 0)) continue;
			const fp = (kappa < 0 ? sample.fpOutL : sample.fpOutR) || sample.fp;
			const result = WATER.erodeSection(map, fp, sample.wl, kappa, sample.speed, dnMax, step, validate, sample);
			out.material += result.material;
			if (result.dn > 0) {
				sample.load += result.material;
				if (kappa < 0) sample.dnL += result.dn;
				else sample.dnR += result.dn;
				out.eroded += result.material;
				out.moved++;
			}
			out.rejected += result.rejected;
		}
		return out;
	},

	// elastic banks: total signed turn over each same-sign bend run tapers the drive to zero at turnMax;
	// the squared taper never recovers past its reference, straight runs keep full gain
	gainScratch: null,
	TURN_MAX: 100 * Math.PI / 180,
	updateBendGains(samples) {
		const n = samples.length;
		let gains = WATER.gainScratch;
		if (!gains || gains.length < n) gains = WATER.gainScratch = new Float32Array(Math.max(n, 16));
		let runStart = 0;
		let runTurn = 0;
		let sign = 0;
		for (let i = 0; i <= n; i++) {
			const ds = i < n && samples[i].ds > 0 ? samples[i].ds : 0;
			const turn = i < n ? samples[i].kappa * ds : 0;
			const s = turn > 0 ? 1 : turn < 0 ? -1 : sign;
			if (i === n || (sign !== 0 && s !== sign)) {
				const total = Math.abs(runTurn);
				const u = total / WATER.TURN_MAX;
				const gain = u < 1 ? (1 - u) * (1 - u) : 0;
				for (let k = runStart; k < i; k++) gains[k] = gain;
				runStart = i;
				runTurn = 0;
				sign = 0;
			}
			if (!sign && s) sign = s;
			if (s === sign) runTurn += turn;
		}
		return gains;
	},

	// outer-bank footprint follows curvature sign; samples seeded before footprints keep their single fp
	outerFootprint(sample) {
		if (sample.kappa < 0 && sample.fpOutL) return sample.fpOutL;
		if (sample.kappa > 0 && sample.fpOutR) return sample.fpOutR;
		return sample.fp;
	},

	// inner-bank footprint: opposite the eroded outer bank; near-straight reaches deposit on both banks
	innerFootprints(sample, out) {
		const kappa = sample.kappa;
		const bend = Math.abs(kappa) * sample.w;
		if (bend >= LAW.STRAIGHT_BEND) {
			const fp = kappa > 0 ? sample.fpInL : sample.fpInR;
			if (fp) {
				out[0] = fp;
				out[1] = null;
				return out;
			}
		}
		if (sample.fpInL && sample.fpInR) {
			out[0] = sample.fpInL;
			out[1] = sample.fpInR;
			return out;
		}
		out[0] = sample.fp || null;
		out[1] = null;
		return out;
	},

	// one deposit footprint: budget → smooth advance against the fill cost → fraction of headroom filled → measured rise
	depositFootprint(map, sample, fp, budget, dnMax, out) {
		if (!fp || !(fp.n > 0) || !(budget > 0) || !(dnMax > 0)) return out;
		const wl = sample.wl + LAW.BAR_HEIGHT;
		let cost = 0;
		for (let k = 0; k < fp.n; k++) {
			const i = fp.cells[k];
			cost += MAP.fillCost(map, i, wl - MAP.tiltAt(map, i), fp.cov[k]);
		}
		const rise = LAW.fillAdvance(dnMax, budget, cost);
		if (!(rise > 0)) return out;
		for (let k = 0; k < fp.n; k++) {
			const i = fp.cells[k];
			const r = MAP.fillCapped(map, i, wl - MAP.tiltAt(map, i), fp.cov[k], rise);
			if (!(r.visible > 0)) continue;
			out.spent += r.visible;
			out.cells++;
		}
		return out;
	},

	// branch[0]/branch[1] reused per call: a bent reach has one inner bank, a straight reach splits evenly
	branch: [null, null],
	depositReach(map, reach, dnMax, step, rate) {
		const out = WATER.reachResult;
		out.deposited = 0;
		const samples = reach.samples;
		const depositRate = rate > 0 ? rate : LAW.DEPOSIT_RATE;
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const pick = WATER.innerFootprints(sample, WATER.branch);
			const split = pick[1] ? 2 : 1;
			const total = LAW.depositionBudget(sample.load, sample.speed, step, depositRate, LAW.MIN_SPEED);
			if (!(total > 0)) continue;
			for (let b = 0; b < 2; b++) {
				const fp = pick[b];
				if (!fp) continue;
				const res = WATER.depositResult;
				res.spent = 0;
				res.cells = 0;
				res.dn = 0;
				WATER.depositFootprint(map, sample, fp, total / split, dnMax, res);
				if (!(res.spent > 0)) continue;
				sample.load -= res.spent;
				// bar volume fills the water column: narrowing = spent / (depth * section length)
				const shrink = sample.ds > 0 && sample.d > 0 ? res.spent / (sample.d * sample.ds) : 0;
				const part = split > 1 ? shrink * 0.5 : shrink;
				if (split > 1 || fp === sample.fpInL) sample.dnL -= part;
				if (split > 1 || fp === sample.fpInR) sample.dnR -= part;
				out.deposited += res.spent;
			}
		}
		return out;
	},

	// bank displacements move the wet edges only: Δw = dnL + dnR, excess rides the Manning reference
	applyWidth(reach) {
		const samples = reach.samples;
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const delta = sample.dnL + sample.dnR;
			if (!delta) continue;
			sample.wExcess += delta;
			const w = sample.wRef + sample.wExcess;
			if (w > 0) {
				sample.w = w;
			} else {
				sample.wExcess = -sample.wRef;
				sample.w = 0;
			}
		}
		return reach;
	},

	// one reach step: refresh live metrics → erode outer footprint → deposit inner footprint → advect → book export
	// deposition precedes advection so the locally eroded load can feed the same section's bar; the sink sees post-step load
	stepReach(map, reach, dt, dnMax, options) {
		const opts = options || WATER.defaults;
		const out = WATER.stepResult;
		out.eroded = 0;
		out.deposited = 0;
		out.exported = 0;
		out.recycled = 0;
		out.rejected = 0;
		out.moved = 0;
		RIVER.refresh(map, reach);
		const samples = reach.samples;
		for (let i = 0; i < samples.length; i++) {
			samples[i].dnL = 0;
			samples[i].dnR = 0;
		}
		const cap = dnMax > 0 ? dnMax : WATER.DN_MAX;
		const erode = WATER.erodeReach(map, reach, cap, dt, opts.validate);
		out.eroded = erode.eroded;
		out.moved = erode.moved;
		out.rejected = erode.rejected;
		const deposit = WATER.depositReach(map, reach, cap, dt, opts.depositRate);
		out.deposited = deposit.deposited;
		WATER.applyWidth(reach);
		LAW.updateReach(reach);
		const exported = WATER.advectReach(reach, dt);
		out.exported = exported;
		const L = WATER.ledger;
		L.eroded += out.eroded;
		L.deposited += out.deposited;
		if (opts.recycle) {
			WATER.feedSources(reach, exported, out);
			L.recycled += out.recycled;
		} else {
			L.exported += exported;
		}
		return out;
	},

	// recycle: this step's sink export returns to the reach source; pending waits while the source is dry
	feedSources(reach, exported, out) {
		const samples = reach.samples;
		const active = samples.length > 0 && samples[0].q > 0;
		const L = WATER.ledger;
		if (!active) {
			L.pending += exported;
			return;
		}
		const feed = exported + L.pending;
		if (!(feed > 0)) return;
		samples[0].load += feed;
		L.pending = 0;
		out.recycled = exported;
	},

	// every reach of a river object advances in order; returns the combined step totals
	riverResult: { eroded: 0, deposited: 0, exported: 0, recycled: 0, rejected: 0, moved: 0 },
	stepRiver(map, river, dt, dnMax, options) {
		const out = WATER.riverResult;
		out.eroded = 0;
		out.deposited = 0;
		out.exported = 0;
		out.recycled = 0;
		out.rejected = 0;
		out.moved = 0;
		const reachRes = WATER.stepResult;
		if (!(dt > 0) || !river) return out;
		for (let r = 0; r < river.reaches.length; r++) {
			const step = WATER.stepReach(map, river.reaches[r], dt, dnMax, options);
			out.eroded += step.eroded;
			out.deposited += step.deposited;
			out.exported += step.exported;
			out.recycled += step.recycled;
			out.rejected += step.rejected;
			out.moved += step.moved;
		}
		return out;
	},

	defaults: { recycle: false, validate: null, depositRate: 0 },
	stepResult: { eroded: 0, deposited: 0, exported: 0, recycled: 0, rejected: 0, moved: 0 },
};

if (typeof module !== 'undefined') module.exports = WATER;
