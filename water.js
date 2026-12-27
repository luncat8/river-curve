// owns: step pipeline and the validated cross-section bank step
// edit for: step order, sediment transport, shore rates

const WATER = {
	// 8 halvings floor a candidate at dnMax/256; below that the step is not worth committing
	RETRIES: 8,
	// per-step shore displacement cap: a velocity/migration safety limit, never a width or curvature cap
	DN_MAX: 0.05,
	// per-step centerline move cap (cells) on the smoothed displacement field
	MIGRATION_CAP: 0.5,
	// Kleitz-Seddon wide-channel Manning kinematic-wave celerity multiplier (c = 5/3 * v)
	WAVE_CELERITY: 5 / 3,
	// safety cap (cells / time unit) on what travels along a reach, so a tiny-width pinch cannot force huge CFL substeps
	FLOW_SPEED_CAP: 10,
	// reused across calls so sim steps allocate nothing
	result: { dn: 0, factor: 0, material: 0, visible: 0, rejected: 0 },
	carveOut: { material: 0, visible: 0 },
	driveOut: { kappa: 0, driveL: 0, driveR: 0, bendDrive: 0, referenceCost: 0 },
	intentOut: { total: 0 },
	reachResult: { material: 0, eroded: 0, deposited: 0, moved: 0, rejected: 0 },
	depositResult: { spent: 0, cells: 0 },
	celScratch: null,
	// mass ledger: terrain0 + load0 is the closure baseline; recycled mass returns to a source, pending waits
	ledger: { terrain0: 0, load0: 0, input: 0, eroded: 0, deposited: 0, exported: 0, recycled: 0, pending: 0 },

	MAX_CFL: 0.9,
	// Transport floor for section length: bonded junction visits sit microscopically apart
	// after migration, and speed/span would then demand ~1e13 CFL substeps in advectReach.
	// A quarter-cell span bounds the substep count while moving a negligible extra mass.
	MIN_SPAN: 0.25,
	BED_RATE: 0.05,

	sectionLength(samples, i) {
		if (samples.length < 2) return 0;
		if (i === 0) return samples[0].ds * 0.5;
		if (i === samples.length - 1) return samples[i - 1].ds * 0.5;
		return (samples[i - 1].ds + samples[i].ds) * 0.5;
	},

	// Initial water already has the selected source concentration along the whole boot reach.
	seedSediment(river, fraction) {
		const f = fraction === undefined ? LAW.SOURCE_SEDIMENT : fraction;
		for (let r = 0; r < river.reaches.length; r++) {
			const samples = river.reaches[r].samples;
			for (let i = 0; i < samples.length; i++) {
				const sample = samples[i];
				const span = WATER.sectionLength(samples, i);
				sample.load = f * LAW.capacity(span, sample.q);
			}
		}
		return river;
	},

	// Start from the current post-dig terrain and suspended sediment as the closure baseline.
	ledgerStart(map, river) {
		const L = WATER.ledger;
		L.terrain0 = MAP.total(map);
		L.load0 = 0;
		if (river) {
			for (let r = 0; r < river.reaches.length; r++) {
				const samples = river.reaches[r].samples;
				for (let i = 0; i < samples.length; i++) L.load0 += samples[i].load;
			}
		}
		L.input = 0;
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
		const residual = mass - L.terrain0 - L.load0 - L.input;
		return {
			terrain,
			suspended,
			residual,
			drift: L.terrain0 + L.load0 > 1e-12 ? residual / (L.terrain0 + L.load0) : 0,
			terrainDelta: L.terrain0 - terrain,
			input: L.input,
			eroded: L.eroded,
			deposited: L.deposited,
			exported: L.exported,
			recycled: L.recycled,
			pending: L.pending,
		};
	},

	// Clear inflow, open sink: per-section spans with CFL substeps, reverse order so arrivals never
	// depart twice; the last section's departure is the reach export
	advectReach(reach, dt) {
		const samples = reach.samples;
		const n = samples.length;
		if (dt <= 0 || n < 2) return 0;
		CURVE.measureSpacing(samples);
		LAW.updateReach(reach);
		let maxRate = 0;
		for (let i = 0; i < n; i++) {
			const a = samples[i];
			const span = WATER.sectionLength(samples, i);
			if (a.ds > 0 && span > 0) {
				const eff = span < WATER.MIN_SPAN ? WATER.MIN_SPAN : span;
				maxRate = Math.max(maxRate, Math.min(a.speed, WATER.FLOW_SPEED_CAP) / eff);
			}
		}
		if (!maxRate) return 0;
		const steps = Math.ceil(dt * maxRate / WATER.MAX_CFL);
		const step = dt / steps;
		let exported = 0;
		for (let k = 0; k < steps; k++) {
			// Reverse order prevents arrivals from departing again in this substep.
			for (let i = n - 1; i >= 0; i--) {
				const a = samples[i];
				const span = WATER.sectionLength(samples, i);
				if (!a.load || !(a.ds > 0) || !(span > 0)) continue;
				const eff = span < WATER.MIN_SPAN ? WATER.MIN_SPAN : span;
				const mass = a.load * (Math.min(a.speed, WATER.FLOW_SPEED_CAP) * step / eff);
				a.load -= mass;
				if (a.back) samples[i > 0 ? i - 1 : 0].load += mass;
				else if (i + 1 < n) samples[i + 1].load += mass;
				else exported += mass;
			}
		}
		return exported;
	},

	// Upwind kinematic-wave transport of undipped discharge s.qBase from node 0 downstream.
	// Uses max(c_{i-1}, c_i) at each interface (monotone, TVD, handles both flood waves entering
	// dry stations and recession waves draining out) and exits immediately in steady state.
	advectFlow(reach, dt) {
		const samples = reach.samples;
		const n = samples.length;
		if (n < 2 || !(dt > 0)) return false;
		let maxDiff = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			if (!(s.qBase >= 0)) s.qBase = s.q >= 0 ? s.q : 0;
			if (i > 0 && !s.pin) {
				const d = Math.abs(samples[i - 1].qBase - s.qBase);
				if (d > maxDiff) maxDiff = d;
			}
		}
		reach.qSeeded = true;
		if (!(maxDiff > 1e-15)) return false;
		let cel = WATER.celScratch;
		if (!cel || cel.length < n) cel = WATER.celScratch = new Float64Array(n);
		const mult = WATER.WAVE_CELERITY;
		const cap = WATER.FLOW_SPEED_CAP;
		const sReach = typeof RIVER !== 'undefined' && RIVER.reachSlope ? RIVER.reachSlope(samples) : LAW.MIN_SLOPE;
		let maxRate = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			let c = LAW.speed(s.qBase, s.w, s.d) * mult;
			// wave celerity is dQ/dA, not particle speed: eroded excess width is a static area
			// offset and only the reference width responds to Q, so the normal-flow velocity at
			// the anchored slope stays finite as Q recedes instead of decaying with q/(w·d)
			if (s.qBase > 0 && reach.roughness > 0 && s.d > 0 && typeof RIVER !== 'undefined' && RIVER.sampleSlopeRef) {
				const sRef = RIVER.sampleSlopeRef(s, s.qRef > 0 ? s.qRef : s.qBase, reach.roughness, sReach);
				const cw = mult * Math.pow(s.d, 2 / 3) * Math.sqrt(sRef) / reach.roughness;
				if (cw > c) c = cw;
			}
			if (c > cap) c = cap;
			cel[i] = c;
			if (i > 0) {
				const ci = cel[i - 1] > c ? cel[i - 1] : c;
				if (ci > 0) {
					const span = WATER.sectionLength(samples, i);
					const eff = span < WATER.MIN_SPAN ? WATER.MIN_SPAN : span;
					const rate = ci / eff;
					if (rate > maxRate) maxRate = rate;
				}
			}
		}
		if (!(maxRate > 0)) return false;
		const steps = Math.ceil(dt * maxRate / WATER.MAX_CFL);
		const step = dt / steps;
		for (let k = 0; k < steps; k++) {
			for (let i = n - 1; i >= 1; i--) {
				const prev = samples[i - 1];
				const cur = samples[i];
				if (cur.pin) continue;
				const dq = prev.qBase - cur.qBase;
				if (!dq) continue;
				const ci = cel[i - 1] > cel[i] ? cel[i - 1] : cel[i];
				if (!(ci > 0)) continue;
				const span = WATER.sectionLength(samples, i);
				const eff = span < WATER.MIN_SPAN ? WATER.MIN_SPAN : span;
				const frac = ci * step / eff;
				cur.qBase += dq * (frac < 1 ? frac : 1);
			}
		}
		if (typeof RIVER !== 'undefined') RIVER.applyReachFlow(reach, true);
		LAW.updateReach(reach);
		return true;
	},

	// One section's validated sweep: budget meets local material plus one flow-column
	// resistance. No terrain changes here, so a step can probe displacements first.
	proposeSection(map, fp, wl, kappa, speed, dnMax, step, validate, context, driveOverride, referenceCost) {
		const out = WATER.result;
		out.dn = 0;
		out.factor = 0;
		out.material = 0;
		out.visible = 0;
		out.rejected = 0;
		const drive = driveOverride === undefined ? LAW.erosionDrive(kappa, speed, step) : driveOverride;
		if (!(drive > 0) || !(dnMax > 0) || !(fp.n > 0)) return out;
		let cost = 0;
		const drop = map && map.wrapY && context && typeof context.y === 'number' ? MAP.lapDrop(map) : 0;
		for (let k = 0; k < fp.n; k++) cost += MAP.advanceCost(map, fp.cells[k], WATER.cellWl(map, context, wl, fp.cells[k], drop), fp.cov[k]);
		const resistance = cost + (referenceCost > 0 ? referenceCost : 0);
		let dn = LAW.displacement(dnMax, drive, resistance);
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
		out.dn = dn;
		out.factor = dn / dnMax;
		return out;
	},

	// the accepted sweep carved into the footprint; books measured stored deltas only
	// stored-frame waterline for one footprint cell: a cell across the Y seam from the
	// station lies one lap away, so its stored target shifts by one lapDrop; without
	// this a station above the seam digs the folded row below it one lap too deep
	cellWl(map, sample, wl, cell, drop) {
		if (!drop || !map || !map.wrapY || !sample || !(map.ny > 1)) return wl;
		const ny = map.ny;
		const fold = MAP.mod(Math.floor(sample.y), ny);
		const row = (cell / map.nx) | 0;
		// one lap down the ramp is worth one lapDrop in the stored frame, whichever way
		// the ramp falls; a cell folded across the seam is one lap either way from the station
		const lap = drop * MAP.lapSign(map);
		if ((row <= 1 && fold >= ny - 2) || (row >= ny - 2 && fold <= 1)) return row <= 1 ? wl + lap : wl - lap;
		if (row < fold - ny * 0.5) return wl + lap;
		if (row > fold + ny * 0.5) return wl - lap;
		return wl;
	},

	carveSection(map, fp, wl, dn, sample) {
		const out = WATER.carveOut;
		out.material = 0;
		out.visible = 0;
		if (!(dn > 0) || !(fp.n > 0)) return out;
		const drop = map && map.wrapY && sample ? MAP.lapDrop(map) : 0;
		for (let k = 0; k < fp.n; k++) {
			const i = fp.cells[k];
			const wlCell = WATER.cellWl(map, sample, wl, i, drop);
			const unit = MAP.advanceCost(map, i, wlCell, fp.cov[k]);
			const r = MAP.carve(map, i, wlCell, dn * unit, fp.cov[k]);
			out.material += r.visible + r.virtual;
			out.visible += r.visible;
		}
		return out;
	},

	// budget meets local material, then the accepted sweep is carved
	erodeSection(map, fp, wl, kappa, speed, dnMax, step, validate, context, driveOverride, referenceCost) {
		const p = WATER.proposeSection(map, fp, wl, kappa, speed, dnMax, step, validate, context, driveOverride, referenceCost);
		if (!(p.dn > 0)) return p;
		const carved = WATER.carveSection(map, fp, wl, p.dn, context);
		p.material = carved.material;
		p.visible = carved.visible;
		return p;
	},

	// shared per-section drive split: the straight exchange plus the curvature-scaled bend
	// drive, capacity-limited against the section's suspended load
	erosionDrives(sample, i, samples, gains, step, out) {
		// A lagged bend cannot steer a locally straight section by itself.
		const localTurn = Math.abs(sample.kappa);
		const lagTurn = Math.abs(sample.kappaLag);
		const localShare = localTurn > 0 ? localTurn / (localTurn + 0.1 * lagTurn) : 0;
		const kappa = sample.kappaLag * gains[i] * localShare;
		const interior = i > 0 && (i < samples.length - 1);
		sample.kappaEff = interior ? kappa : 0;
		const span = WATER.sectionLength(samples, i);
		const saturation = LAW.saturation(sample.load, span, sample.q);
		const clean = LAW.balanceFactor(saturation);
		const bend = interior ? LAW.bendCurvature(kappa) : 0;
		let bendDrive = LAW.erosionDrive(bend, sample.speed, step) * (1 - saturation) * LAW.BEND_DRIVE_SCALE;
		let straightDrive = LAW.ERODE_RATE * sample.speed * step * clean * 0.5;
		let driveL = straightDrive + (kappa < 0 ? bendDrive : 0);
		let driveR = straightDrive + (kappa > 0 ? bendDrive : 0);
		const capacity = LAW.capacity(span, sample.q);
		const remaining = capacity - sample.load;
		const offered = driveL + driveR;
		let scale = 1;
		if (!(remaining > 0)) scale = 0;
		else if (offered > remaining) scale = remaining / offered;
		straightDrive *= scale;
		bendDrive *= scale;
		out.kappa = kappa;
		out.driveL = straightDrive + (kappa < 0 ? bendDrive : 0);
		out.driveR = straightDrive + (kappa > 0 ? bendDrive : 0);
		out.bendDrive = bendDrive;
		out.referenceCost = sample.d > 0 && sample.ds > 0 ? sample.d * sample.ds : 0;
		return out;
	},

	// The same measured curve/hydraulic values drive the cut; only its bend component steers the centerline.
	// Curvature picks the outer bank: kappa < 0 bulges toward +n (left bank), kappa > 0 toward -n.
	erodeReach(map, reach, dnMax, step, validate) {
		const out = WATER.reachResult;
		out.material = 0;
		out.eroded = 0;
		out.moved = 0;
		out.rejected = 0;
		const samples = reach.samples;
		CURVE.updateCurvature(samples);
		CURVE.lagCurvature(samples);
		const gains = CURVE.bendGains(samples, WATER.gainScratch) || WATER.gainScratch;
		WATER.gainScratch = gains;
		LAW.updateReach(reach);
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const drives = WATER.erosionDrives(sample, i, samples, gains, step, WATER.driveOut);
			const kappa = drives.kappa;
			const driveL = drives.driveL;
			const driveR = drives.driveR;
			const referenceCost = drives.referenceCost;
			let moved = false;
			for (let side = 0; side < 2; side++) {
				const drive = side === 0 ? driveL : driveR;
				if (!(drive > 0)) continue;
				const bendSide = (side === 0 ? kappa < 0 : kappa > 0) ? drives.bendDrive : 0;
				const migrationShare = bendSide / drive;
				const fp = (side === 0 ? sample.fpOutL : sample.fpOutR) || sample.fp;
				// a lap-shifted waterline is a reading, not terrain: carve against the stored level
				const result = WATER.erodeSection(map, fp, MAP.storedWl(sample), kappa, sample.speed, dnMax, step, validate, sample, drive, referenceCost);
				out.material += result.material;
				out.rejected += result.rejected;
				if (!(result.dn > 0)) continue;
				sample.load += result.material;
				const migration = result.dn * migrationShare;
				// only the visible cut widens the channel; a virtual carve under the waterline does not
				const volume = referenceCost > 0 ? result.visible / referenceCost : 0;
				if (side === 0) {
					sample.dnL += migration;
					sample.dwL = (sample.dwL || 0) + volume;
				} else {
					sample.dnR += migration;
					sample.dwR = (sample.dwR || 0) + volume;
				}
				out.eroded += result.material;
				moved = true;
			}
			if (moved) out.moved++;
		}
		return out;
	},
	gainScratch: null,

	// outer-bank footprint follows curvature sign; samples seeded before footprints keep their single fp
	outerFootprint(sample) {
		if (sample.kappa < 0 && sample.fpOutL) return sample.fpOutL;
		if (sample.kappa > 0 && sample.fpOutR) return sample.fpOutR;
		return sample.fp;
	},

	// When a bend deposits, its load splits smoothly between banks and favors the inner bank; zero curvature is symmetric.
	branch: [null, null],
	branchWeights: new Float64Array(2),
	innerFootprints(sample, out) {
		const left = sample.fpInL || null;
		const right = sample.fpInR || null;
		const kappa = Number.isFinite(sample.kappaEff) ? sample.kappaEff : sample.kappa;
		const turn = Math.abs(kappa) * sample.w;
		const bias = LAW.bendResponse(turn);
		const innerWeight = 0.5 + 0.5 * bias;
		out[0] = left;
		out[1] = right;
		WATER.branchWeights[0] = kappa > 0 ? innerWeight : kappa < 0 ? 1 - innerWeight : 0.5;
		WATER.branchWeights[1] = 1 - WATER.branchWeights[0];
		if (!left) {
			WATER.branchWeights[0] = 0;
			WATER.branchWeights[1] = right ? 1 : 0;
		}
		if (!right) {
			WATER.branchWeights[1] = 0;
			WATER.branchWeights[0] = left ? 1 : 0;
		}
		return out;
	},

	// Fill toward the immediate outward neighbor, in live ground coordinates, not a historical bank,
	// and no higher than the land around: the slope of the valley is not room to build on.
	depositTargets: null,
	// a strip beside a straight run builds this far above the land around it, in water depths
	LIP: 0.05,
	depositTarget(map, sample, fp, cell) {
		const side = fp === sample.fpInR ? -1 : 1;
		const nx = side * sample.nx;
		const ny = side * sample.ny;
		const x = cell % map.nx;
		const y = Math.floor(cell / map.nx);
		let neighbor = cell;
		if (Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) > 0) {
			const j = MAP.cellAt(map, x + Math.sign(nx), y);
			if (j >= 0) neighbor = j;
		} else if (Math.abs(ny) > 0) {
			const j = MAP.cellAt(map, x, y + Math.sign(ny));
			if (j >= 0) neighbor = j;
		}
		return Math.min(MAP.landAround(map, cell) + WATER.LIP * map.depth, MAP.ground(map, neighbor) - MAP.tiltAt(map, cell));
	},

	depositFootprint(map, sample, fp, budget, dnMax, out) {
		if (!fp || !(fp.n > 0) || !(budget > 0) || !(dnMax > 0)) return out;
		let targets = WATER.depositTargets;
		if (!targets || targets.length < fp.n) targets = WATER.depositTargets = new Float64Array(fp.n);
		let cost = 0;
		for (let k = 0; k < fp.n; k++) {
			const i = fp.cells[k];
			targets[k] = WATER.depositTarget(map, sample, fp, i);
			cost += MAP.fillCost(map, i, targets[k], fp.cov[k]);
		}
		const advance = LAW.fillAdvance(dnMax, budget, cost);
		if (!(advance > 0)) return out;
		const fraction = -Math.expm1(-advance);
		for (let k = 0; k < fp.n; k++) {
			const i = fp.cells[k];
			const r = MAP.fillCapped(map, i, targets[k], fp.cov[k], fraction);
			if (!(r.visible > 0)) continue;
			out.spent += r.visible;
			out.cells++;
		}
		return out;
	},

	// shared settling intent: saturation plus the inner-bank bend response scale the
	// discharge-aware deposition budget for one section
	depositIntent(sample, i, samples, step, rate, out) {
		const span = WATER.sectionLength(samples, i);
		const saturation = LAW.saturation(sample.load, span, sample.q);
		const kappa = Number.isFinite(sample.kappaEff) ? sample.kappaEff : sample.kappa;
		const bendResponse = LAW.bendResponse(Math.abs(kappa) * sample.w);
		const bendActivity = bendResponse * bendResponse;
		const factor = Math.max(LAW.depositionFactor(saturation), bendActivity * bendResponse);
		// scale settling rate with discharge to match Q-scaled capacity; otherwise tiny streams
		// dump their whole load in one step and collapse w to 0, choking advection
		const effRate = rate * factor * LAW.flowScale(sample.q);
		out.total = LAW.depositionBudget(sample.load, sample.speed, step, effRate, LAW.MIN_SPEED);
		return out;
	},

	// Saturation controls straight exchange; bends add an inner-bank bias and extra deposition.
	depositReach(map, reach, dnMax, step, rate) {
		const out = WATER.reachResult;
		out.deposited = 0;
		const samples = reach.samples;
		const depositRate = rate > 0 ? rate : LAW.DEPOSIT_RATE;
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const pick = WATER.innerFootprints(sample, WATER.branch);
			const weights = WATER.branchWeights;
			const total = WATER.depositIntent(sample, i, samples, step, depositRate, WATER.intentOut).total;
			if (!(total > 0)) continue;
			let shrinkL = 0;
			let shrinkR = 0;
			for (let b = 0; b < 2; b++) {
				const fp = pick[b];
				const budget = total * weights[b];
				if (!fp || !(budget > 0)) continue;
				const res = WATER.depositResult;
				res.spent = 0;
				res.cells = 0;
				WATER.depositFootprint(map, sample, fp, budget, dnMax, res);
				if (!(res.spent > 0)) continue;
				sample.load -= res.spent;
				const shrink = sample.ds > 0 && sample.d > 0 ? res.spent / (sample.d * sample.ds) : 0;
				if (fp === sample.fpInL) {
					shrinkL += shrink;
					sample.dwL = (sample.dwL || 0) - shrink;
				} else if (fp === sample.fpInR) {
					shrinkR += shrink;
					sample.dwR = (sample.dwR || 0) - shrink;
				}
				out.deposited += res.spent;
			}
			const asymmetry = Math.abs(weights[0] - weights[1]);
			const center = (shrinkL - shrinkR) * asymmetry * 0.5;
			sample.dnL -= center;
			sample.dnR += center;
		}
		return out;
	},

	// width state from measured visible cut and fill: Δw = dwL + dwR (over depth × span); the
	// geometric dn pair stays the centerline/migration input
	applyWidth(reach) {
		const samples = reach.samples;
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const delta = (sample.dwL || 0) + (sample.dwR || 0);
			if (!delta) continue;
			sample.wExcess += delta;
			if (sample.bed > 0) sample.bed = Math.max(0, sample.bed + delta);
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

	// centerline migration: Δc = (dnL - dnR)/2 along the left normal, displaced with 2 convex smoothing passes
	// on the signed displacement (never on positions), endpoints pinned. Hydraulic width is already updated
	// separately from measured terrain volume in applyWidth; remap preserves section mass on the moved curve.
	migrateReach(reach, amount) {
		const samples = reach.samples;
		const n = samples.length;
		if (n < 3) return reach;
		const source = RIVER.sourceIndex(reach);
		const gain = amount > 0 ? amount : 1;
		let disp = WATER.dispScratch;
		if (!disp || disp.length < n) disp = WATER.dispScratch = new Float64Array(n);
		for (let i = 0; i < n; i++) disp[i] = (samples[i].dnL - samples[i].dnR) * 0.5;
		for (let pass = 0; pass < RIVER.MIGRATION_SMOOTH_PASSES; pass++) {
			WATER.smoothDisplacement(disp, n);
		}
		// the growing tip stays anchored to its route while it is being dug; every other
		// station, the settled tail included, migrates with its neighbours
		const growingTip = reach.wrapFed === true;
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			// the growing tip stays anchored to its route; once the route is complete
			// the tail migrates with its neighbours (dockFollow keeps it on the line it joined)
			if (i === source || i === 0 || (i === n - 1 && growingTip)) continue;
			let dx = sample.nx * disp[i] * gain;
			let dy = sample.ny * disp[i] * gain;
			const len = Math.sqrt(dx * dx + dy * dy);
			const cap = WATER.MIGRATION_CAP;
			if (len > cap) {
				dx *= cap / len;
				dy *= cap / len;
			}
			sample.x += dx;
			sample.y += dy;
			sample.x = RIVER.boundX(sample.x);
			sample.y = RIVER.boundY(sample.y);
		}
		RIVER.remesh(samples);
		return reach;
	},

	// 2-pass convex 3-point Laplacian on the signed displacement, endpoints held; sign of impulses preserved
	smoothDisplacement(disp, n) {
		let copy = WATER.dispCopy;
		if (!copy || copy.length < n) copy = WATER.dispCopy = new Float64Array(n);
		for (let i = 0; i < n; i++) copy[i] = disp[i];
		for (let i = 1; i < n - 1; i++) disp[i] = 0.25 * copy[i - 1] + 0.5 * copy[i] + 0.25 * copy[i + 1];
		return disp;
	},

	// Fable/c52 curve-stability operators applied as weak forces on the geometry, after the
	// migration drive has had its say. The bilaplacian reacts only to curvature *change*, so a
	// broad meander is untouched while station-to-station zigzag dies; anti-kink rounds only
	// corners sharper than ~45°; tangential equalization slides a station along its own chord
	// to even the two spans it bounds, which changes spacing without changing the shape.
	// Amplitude is the section's own activity: clear, moving water is what cuts the bank, so
	// the same water relaxes the shape it cuts, and a saturated or dry section is left alone.
	// Never a fixed geometric filter — that is what drags a river off its bed. Kept small:
	// bends must still sharpen into point bars (source_deposition_test's bend contrast) while
	// station-scale kinks are left to ELASTIC_KINK and the remesh band.
	// Every elastic term scales with the station span: the bilaplacian displacement falls
	// with ds^4, the anti-kink factor q with ds^2 and the tangential ratio with ds. These
	// are quoted for SAMPLE_SPACING = 2 and reproduce the physical response the 4-cell
	// build had (x4, x4, x2), with SCALE held a little under that so the channel is free
	// to wander further. SCALE also has a ceiling: smoothed past it the deposition
	// contrast between a bend and a straight run collapses (source_deposition_test).
	ELASTIC_SCALE: 0.0035,
	ELASTIC_KINK: 1.2,
	ELASTIC_TANGENT: 0.1,
	// tan²(45°/2): bends gentler than this carry no kink drive
	ELASTIC_KINK_C0: 0.17,
	// On closed loops, raise the kink floor to tan²(π/n) so small smooth polygons don't implode
	CLOSED_KINK_GUARD: true,
	CLOSED_KINK_SCALE: 1,
	elasticScratch: null,
	// bilaplacian on curvature change, anti-kink past ~45°, tangential slide; endpoints and joints held
	elasticReach(reach) {
		const samples = reach.samples;
		const n = samples.length;
		if (n < 3) return reach;
		const source = RIVER.sourceIndex(reach);
		let kinkC0 = WATER.ELASTIC_KINK_C0;
		let kinkScale = WATER.ELASTIC_KINK;
		if (reach.closed) {
			if (WATER.CLOSED_KINK_GUARD) {
				const half = Math.tan(Math.PI / Math.max(3, n));
				const circleC0 = half * half + 1e-6;
				if (circleC0 > kinkC0) kinkC0 = circleC0;
			}
			kinkScale *= WATER.CLOSED_KINK_SCALE;
		}
		let scratch = WATER.elasticScratch;
		if (!scratch || scratch.length < n * 2) scratch = WATER.elasticScratch = new Float64Array(n * 2);
		const ly = n;
		const last = n - 1;
		for (let i = 1; i < n; i++) {
			if (i === last) break;
			const a = samples[i - 1];
			const b = samples[i];
			const c = samples[i + 1];
			scratch[i] = (a.x + c.x) * 0.5 - b.x;
			scratch[ly + i] = (a.y + c.y) * 0.5 - b.y;
		}
		scratch[0] = scratch[ly] = 0;
		scratch[last] = scratch[ly + last] = 0;
		for (let i = 1; i < n; i++) {
			if (i === last) break;
			const sample = samples[i];
			// junction visits stay anchored: the two arms of a crossing meet at one point
			// that bond snapping and dock projection own
			if (i === source || sample.joint) continue;
			const activity = WATER.elasticActivity(samples, i);
			if (!(activity > 0)) continue;
			const lx = scratch[i];
			const lyy = scratch[ly + i];
			const next = samples[i + 1];
			const nextScratch = scratch[i + 1];
			const nextYScratch = scratch[ly + i + 1];
			let dx = WATER.ELASTIC_SCALE * activity * (lx - (scratch[i - 1] + nextScratch) * 0.5);
			let dy = WATER.ELASTIC_SCALE * activity * (lyy - (scratch[ly + i - 1] + nextYScratch) * 0.5);
			const tx = next.x - samples[i - 1].x;
			const ty = next.y - samples[i - 1].y;
			const t2 = tx * tx + ty * ty;
			if (t2 > 1e-12) {
				const q = 4 * (lx * lx + lyy * lyy) / t2 - kinkC0;
				if (q > 0 && kinkScale > 0) {
					const k = kinkScale * activity * (q > 1 ? 1 : q);
					dx += k * lx;
					dy += k * lyy;
				}
				const slide = WATER.ELASTIC_TANGENT * activity * (lx * tx + lyy * ty) / t2;
				dx += slide * tx;
				dy += slide * ty;
			}
			sample.x = RIVER.boundX(sample.x + dx);
			sample.y = RIVER.boundY(sample.y + dy);
		}
		RIVER.remesh(reach.samples);
		return reach;
	},

	// 1 = clear water actively cutting, falling to a quarter for saturated or resting water
	elasticActivity(samples, i) {
		const sample = samples[i];
		const clean = LAW.balanceFactor(LAW.saturation(sample.load, WATER.sectionLength(samples, i), sample.q));
		const speed = sample.speed;
		const flow = speed > 0 ? speed / (speed + LAW.MIN_SPEED) : 0;
		return (0.25 + 0.75 * clean) * flow;
	},

	// Running water keeps its bed cut through higher ground it wanders onto: down to the lowest
	// ground it has already passed. A bed left dry goes back to the ground around it.
	holdBed(samples, dt) {
		const move = Math.min(1, WATER.BED_RATE * dt);
		let line = Infinity;
		for (let i = 0; i < samples.length; i++) line = WATER.cutBed(samples[i], false, line, move);
		line = Infinity;
		for (let i = samples.length - 1; i >= 0; i--) line = WATER.cutBed(samples[i], true, line, move);
	},

	cutBed(s, back, line, move) {
		if (s.back !== back) return Infinity;
		const low = s.ground < line ? s.ground : line;
		const flow = s.speed > 0 ? s.speed / (s.speed + LAW.MIN_SPEED) : 0;
		s.cut += (flow * (s.ground - low) - s.cut) * move;
		return low;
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
		// a routed reach answers its width to the discharge the junction gives it, so a
		// leftover running on its share reads as water and not as a dimmed ghost
		RIVER.refresh(map, reach, reach.routeQ !== undefined);
		if (!WATER.advectFlow(reach, dt)) LAW.updateReach(reach);
		const samples = reach.samples;
		WATER.holdBed(samples, dt);
		for (let i = 0; i < samples.length; i++) {
			samples[i].dnL = 0;
			samples[i].dnR = 0;
			samples[i].dwL = 0;
			samples[i].dwR = 0;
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
		reach.lastExport = exported;
		const spring = FLOWGRAPH.isSpring(reach);
		if (spring) WATER.sourceInput(reach, dt, opts.recycle, WATER.ledger);
		// the section mass is updated on the pre-move grid above; the centerline then moves and the arc
		// remap carries geometry, width and load onto the moved grid with the conserved sum intact
		// every reach is live water — a detached side path erodes and relaxes like the main channel
		WATER.migrateReach(reach, opts.migrate);
		WATER.elasticReach(reach);
		const L = WATER.ledger;
		L.eroded += out.eroded;
		L.deposited += out.deposited;
		// a docked end drains into the reach it sits on (returnExports), so only a free end
		// loses sediment. A wrap tail is never a map exit: mid-growth its load waits at the
		// tip, a closed lap returns it to the source with the water, a dock hands it over
		const dockedLast = reach.dock && RIVER.dockLast(reach.dock) >= 0;
		// a loop piece ends on the junction its head docked to: what it lets out returns
		// there (returnExports), so only a genuinely free end loses sediment off the map
		const loopBack = !!reach.loopBack;
		const loopForward = !!reach.loopForward;
		let lost = (dockedLast || loopBack || loopForward) ? 0 : exported;
		// a free tail short of a world edge is never a map exit: its load waits at the
		// tip until the channel below it exists (growing, stalled in a pit, or settled)
		if (lost > 0 && RIVER.freeEndHolds(map, reach)) {
			reach.samples[reach.samples.length - 1].load += lost;
			lost = 0;
			out.exported = 0;
		}
		if (loopBack || loopForward) out.exported = 0;
		if (opts.recycle) {
			if (spring) WATER.feedSources(reach, lost, out);
			else L.pending += lost;
			L.recycled += out.recycled;
		} else {
			L.exported += lost;
		}
		return out;
	},

	sourceIndex(reach) {
		return typeof RIVER !== 'undefined' ? RIVER.sourceIndex(reach) : 0;
	},

	sourceStation(reach) {
		return reach.samples[WATER.sourceIndex(reach)] || reach.samples[0];
	},

	// loop mode is a closed basin: the source only gets back what the sink exported, no fresh sediment;
	// open mode feeds the slider's clear-water concentration instead, capped by local capacity
	sourceInput(reach, dt, recycle, ledger) {
		const L = ledger || WATER.ledger;
		const samples = reach.samples;
		const index = WATER.sourceIndex(reach);
		const source = samples[index] || samples[0];
		const sourceCapacity = LAW.capacity(WATER.sectionLength(samples, index), source.q);
		const sourceWant = recycle ? 0 : LAW.SOURCE_SEDIMENT * LAW.capacity(source.speed * dt, source.q);
		const sourceRoom = sourceCapacity - source.load;
		const input = sourceWant < sourceRoom ? sourceWant : sourceRoom;
		if (input > 0) {
			source.load += input;
			L.input += input;
		}
		return input;
	},

	// what left through a reach without a spring goes back to all springs by their discharge
	sharePending(river, ledger) {
		const L = ledger || WATER.ledger;
		if (!(L.pending > 0)) return;
		let total = 0;
		for (let r = 0; r < river.reaches.length; r++) total += WATER.springNow(river.reaches[r]);
		if (!(total > 0)) return;
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			const q = WATER.springNow(reach);
			if (q > 0) WATER.sourceStation(reach).load += L.pending * q / total;
		}
		L.pending = 0;
	},

	springNow(reach) {
		if (!reach.samples.length || !FLOWGRAPH.isSpring(reach)) return 0;
		const source = WATER.sourceStation(reach);
		return source.q > 0 ? (reach.discharge > 0 ? reach.discharge : source.q) : 0;
	},

	// recycle: this step's sink export returns to the reach source; pending waits while the source is dry
	feedSources(reach, exported, out, ledger) {
		const samples = reach.samples;
		const active = samples.length > 0 && WATER.sourceStation(reach).q > 0;
		const source = active ? WATER.sourceStation(reach) : null;
		const L = ledger || WATER.ledger;
		if (!active) {
			L.pending += exported;
			return;
		}
		const feed = exported + L.pending;
		if (!(feed > 0)) return;
		source.load += feed;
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
		// the junctions first: every reach learns its share of the water, and the sediment
		// at a mouth splits by that share before anything moves
		RIVER.ensureWrap(map, river);
		FLOWGRAPH.route(map, river);
		WATER.divertInlets(river, dt);
		if (options && options.recycle) WATER.sharePending(river);
		for (let r = 0; r < river.reaches.length; r++) {
			const step = WATER.stepReach(map, river.reaches[r], dt, dnMax, options);
			out.eroded += step.eroded;
			out.deposited += step.deposited;
			out.exported += step.exported;
			out.recycled += step.recycled;
			out.rejected += step.rejected;
			out.moved += step.moved;
		}
		// what a docked loop exported belongs to the reach it shares a junction with: it
		// re-enters at the mouth, so the ledger only ever counts the source reach's own loss
		WATER.returnExports(river);
		// a leftover already shorter than COLLAPSE_LEN is pulled toward its own centre so
		// it visibly collapses, then merged back into the channel: small fragments glide
		// closed over time instead of lingering as kinked stubs with gaps
		RIVER.shrinkSmall(map, river, dt);
		RIVER.collapseSmall(river);
		// after every reach has migrated: weld pinched necks, cut loops into leftover reaches
		// and dock crossings, so no rendered frame ever shows the centreline crossing itself
		RIVER.resolveTopology(map, river);
		if (map.wrapY) RIVER.ensureWrap(map, river, true);
		return out;
	},

	// Sediment leaves a junction with the water: each mouth takes what its own discharge
	// carries out of the landing station in this step, the host advects the rest.
	divertInlets(river, dt) {
		const reaches = river.reaches;
		for (let r = 0; r < reaches.length; r++) {
			const { samples, dock, routeQ, tailIn } = reaches[r];
			if (!dock || !(routeQ > 0 || tailIn > 0)) continue;
			const head = samples[0];
			const tail = samples[samples.length - 1];
			if (!head.back) WATER.divert(reaches[RIVER.dockFirst(dock)], head, routeQ, dt);
			if (tailIn > 0) WATER.divert(reaches[RIVER.dockLast(dock)], tail, tailIn, dt);
		}
		return river;
	},

	divert(host, mouth, q, dt) {
		if (!host || !(q > 0) || !(host.samples.length > 1)) return;
		const at = FLOWGRAPH.landingStation(host.samples, mouth);
		const src = host.samples[at];
		const speed = Math.min(LAW.speed(q, src.w, src.d), WATER.FLOW_SPEED_CAP);
		const span = Math.max(WATER.sectionLength(host.samples, at), WATER.MIN_SPAN);
		const cut = src.load * Math.min(1, speed * dt / span);
		src.load -= cut;
		mouth.load += cut;
	},

	// what a docked end lets out stays inside the river, so no reach reports it
	returnExports(river) {
		const reaches = river.reaches;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (!(reach.lastExport > 0)) continue;
			const { samples, dock } = reach;
			const host = dock ? reaches[RIVER.dockLast(dock)] : null;
			if (host) {
				host.samples[FLOWGRAPH.landingStation(host.samples, samples[samples.length - 1])].load += reach.lastExport;
				reach.lastExport = 0;
				continue;
			}
			// a junction tail (loop piece closing on its junction, or an upstream piece
			// ending at the junction its successor docks to) returns its export to that
			// junction's station, found by identity so renumbered reaches cannot strand it
			const backAt = reach.loopBack ? reach.loopBackAt : reach.loopForwardAt;
			if (!backAt) continue;
			let target = null;
			for (let h = 0; h < reaches.length && !target; h++) {
				const at = reaches[h].samples.indexOf(backAt);
				if (at >= 0) target = reaches[h].samples[at];
			}
			if (!target && dock && RIVER.dockFirst(dock) >= 0) {
				const first = reaches[RIVER.dockFirst(dock)];
				if (first) target = first.samples[FLOWGRAPH.landingStation(first.samples, samples[0])];
			}
			if (target) target.load += reach.lastExport;
			else WATER.ledger.pending += reach.lastExport;
			reach.lastExport = 0;
		}
		return river;
	},

	defaults: { recycle: false, validate: null, depositRate: 0 },
	stepResult: { eroded: 0, deposited: 0, exported: 0, recycled: 0, rejected: 0, moved: 0 },
};

if (typeof module !== 'undefined') module.exports = WATER;
