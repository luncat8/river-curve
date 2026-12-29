// owns: step pipeline, stored water amount transport/ledger and the validated cross-section bank step
// edit for: step order, amount transport, junction delivery, sediment transport, shore rates

const WATER = {
	// 8 halvings floor a candidate at dnMax/256; below that the step is not worth committing
	RETRIES: 8,
	// per-step shore displacement cap: a velocity/migration safety limit, never a width or curvature cap
	DN_MAX: 0.05,
	// per-step centerline move cap (cells) on the smoothed displacement field
	MIGRATION_CAP: 0.5,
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
	// water amount ledger: springs in, genuine exits and vanished pools out; `held` counts
	// only water stranded at a cut end whose hand-off is missing — a settled or growing
	// open tip pools by design, stays stored in its station, and is not counted
	amount: { stored0: 0, spring: 0, exported: 0, pooled: 0, held: 0, moved: 0 },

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
		WATER.amountStart(river);
		return L;
	},

	// stored water amount over all stations of all reaches (remnants carry none by design)
	storedVolume(river) {
		let sum = 0;
		if (!river) return sum;
		for (let r = 0; r < river.reaches.length; r++) {
			const samples = river.reaches[r].samples;
			for (let i = 0; i < samples.length; i++) sum += samples[i].vol || 0;
		}
		return sum;
	},

	amountStart(river) {
		const A = WATER.amount;
		A.stored0 = WATER.storedVolume(river);
		A.spring = 0;
		A.exported = 0;
		A.pooled = 0;
		A.held = 0;
		A.moved = 0;
		return A;
	},

	// closure: spring inflow minus genuine exits and vanished pools equals the stored change
	amountReconcile(river) {
		const A = WATER.amount;
		const stored = WATER.storedVolume(river);
		return {
			stored,
			spring: A.spring,
			exported: A.exported,
			pooled: A.pooled,
			held: A.held,
			moved: A.moved,
			residual: A.spring - A.exported - A.pooled - (stored - A.stored0),
		};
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

	// Wave celerity at one station: the anchored-slope normal-flow celerity (LAW.celerity),
	// capped so a pinch cannot force huge CFL substeps in advectVolume.
	celerityAt(reach, s, sReach) {
		const sRef = RIVER.sampleSlopeRef(s, s.qRef > 0 ? s.qRef : (s.q > 0 ? s.q : 0), reach.roughness, sReach);
		return LAW.celerity(s.d, sRef, reach.roughness);
	},

	// Where water leaving this end lands: a station object to receive it, null to pool at
	// the end station, or 'exit' for the one genuine way out (a free tail at the sink row
	// of a plain map). A wrapped tail is never an exit; a periodic loop hands back to its head.
	endTarget(map, river, reach, last) {
		const samples = reach.samples;
		const n = samples.length;
		if (!n) return null;
		const at = last ? n - 1 : 0;
		const endS = samples[at];
		if (river) {
			const r = river.reaches.indexOf(reach);
			const dock = reach.dock;
			const hostIdx = dock ? (last ? RIVER.dockLast(dock) : RIVER.dockFirst(dock)) : -1;
			const host = hostIdx >= 0 && hostIdx < river.reaches.length && hostIdx !== r ? river.reaches[hostIdx] : null;
			// a dock across the seam still lands on the host station folded home; the graph's
			// same-lap rule frames steady levels, amount simply crosses at the meeting point
			if (host && host.samples.length > 1) {
				const at = FLOWGRAPH.landingStation(host.samples, endS);
				if (at >= 0) return host.samples[at];
			}
			const backAt = reach.loopBack ? reach.loopBackAt : reach.loopForwardAt;
			if (backAt) {
				for (let h = 0; h < river.reaches.length; h++) {
					const hs = river.reaches[h].samples;
					const idx = hs.indexOf(backAt);
					if (idx >= 0) return hs[idx];
				}
			}
		} else if (reach.dock && ((last && RIVER.dockLast(reach.dock) >= 0) || (!last && RIVER.dockFirst(reach.dock) >= 0))) {
			return null;
		}
		if (RIVER.isPeriodicLoop(map, reach)) return samples[last ? 0 : n - 1];
		if (!last) return null;
		if (reach.closed || reach.cutLast) return null;
		if (!map) return null;
		return RIVER.freeEndHolds(map, reach) ? null : 'exit';
	},

	// Finite-volume wave transport of stored amount: each station keeps vol, outflow is
	// c·A·dt of it per substep (CFL-bounded, reverse order so arrivals do not depart twice).
	// Boundary outflow is collected in volOutF/volOutL and handed on by deliverVolume;
	// a pooling end suppresses its outflow so the water visibly stands at the tail.
	advectVolume(map, river, reach, dt) {
		const samples = reach.samples;
		const n = samples.length;
		reach.volOutF = 0;
		reach.volOutL = 0;
		reach.volToF = null;
		reach.volToL = null;
		if (n < 2 || !(dt > 0)) return 0;
		CURVE.measureSpacing(samples);
		const toF = WATER.endTarget(map, river, reach, false);
		const toL = WATER.endTarget(map, river, reach, true);
		reach.volToF = toF;
		reach.volToL = toL;
		const sReach = RIVER.reachSlope(samples);
		let cel = WATER.celScratch;
		if (!cel || cel.length < n) cel = WATER.celScratch = new Float64Array(n);
		let maxRate = 0;
		for (let i = 0; i < n; i++) {
			const c = WATER.celerityAt(reach, samples[i], sReach);
			cel[i] = c;
			if (c > 0) {
				const span = WATER.sectionLength(samples, i);
				const eff = span < WATER.MIN_SPAN ? WATER.MIN_SPAN : span;
				const rate = c / eff;
				if (rate > maxRate) maxRate = rate;
			}
		}
		if (!(maxRate > 0)) return 0;
		const steps = Math.ceil(dt * maxRate / WATER.MAX_CFL);
		const step = dt / steps;
		const A = WATER.amount;
		// only a cut end expects a hand-off: an open tip with no target pools or grows by
		// design, so its standing water is stored, not stranded in a handover
		const heldF = !!(reach.closed || reach.cutFirst || (reach.dock && RIVER.dockFirst(reach.dock) >= 0));
		const heldL = !!(reach.closed || reach.cutLast || (reach.dock && RIVER.dockLast(reach.dock) >= 0));
		for (let k = 0; k < steps; k++) {
			for (let i = n - 1; i >= 0; i--) {
				const a = samples[i];
				if (!(a.vol > 0)) continue;
				const back = a.back;
				const span = WATER.sectionLength(samples, i);
				const eff = span < WATER.MIN_SPAN ? WATER.MIN_SPAN : span;
				let frac = cel[i] * step / eff;
				if (!(frac > 0)) continue;
				if (frac > 1) frac = 1;
				if (back && i === 0 && toF === null) { if (heldF) A.held += a.vol * frac; continue; }
				if (!back && i === n - 1 && toL === null) { if (heldL) A.held += a.vol * frac; continue; }
				const mass = a.vol * frac;
				a.vol -= mass;
				A.moved += mass;
				if (back) {
					if (i > 0) samples[i - 1].vol += mass;
					else reach.volOutF += mass;
				} else if (i + 1 < n) samples[i + 1].vol += mass;
				else reach.volOutL += mass;
			}
		}
		return reach.volOutF + reach.volOutL;
	},

	// Hand each boundary outflow to its resolved end: into the receiving station's stored
	// amount, back to the end station when it pools, or out of the world at a genuine exit.
	deliverVolume(reach) {
		const samples = reach.samples;
		if (!samples.length) return;
		const A = WATER.amount;
		if (reach.volOutL > 0) {
			const to = reach.volToL;
			if (to === 'exit') A.exported += reach.volOutL;
			else if (to) to.vol += reach.volOutL;
			else samples[samples.length - 1].vol += reach.volOutL;
			reach.volOutL = 0;
		}
		if (reach.volOutF > 0) {
			const to = reach.volToF;
			if (to === 'exit') A.exported += reach.volOutF;
			else if (to) to.vol += reach.volOutF;
			else samples[0].vol += reach.volOutF;
			reach.volOutF = 0;
		}
	},

	// Springs inject amount at the head station: Q·dt per step. Switching a source off
	// stops the inflow; the stored water already in the channel flows on by transport.
	injectSources(river, dt) {
		if (!(dt > 0)) return;
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			if (!reach.discharge || reach.discharge <= 0 || !FLOWGRAPH.isSpring(reach)) continue;
			const head = reach.samples[WATER.sourceIndex(reach)];
			if (!head) continue;
			const amt = reach.discharge * dt;
			head.vol += amt;
			head.volLive = true;
			WATER.amount.spring += amt;
		}
	},

	// A docked mouth takes its graph share of what leaves its landing station this step:
	// fraction = the mouth edge's solved share of the node's outflow (persisted by
	// FLOWGRAPH.route while springs are live, standing while a pulse is in transit).
	divertVolume(map, river, reach, dt) {
		const dock = reach.dock;
		const samples = reach.samples;
		if (!dock || !river || samples.length < 2) return;
		const head = samples[0];
		const tail = samples[samples.length - 1];
		const hf = RIVER.dockFirst(dock);
		const hl = RIVER.dockLast(dock);
		if (hf >= 0 && hf < river.reaches.length && !head.back && head.divertFrac > 0 && !WATER.handsOver(map, river, river.reaches[hf], head, true)) {
			WATER.divertVol(river.reaches[hf], head, head.divertFrac, dt);
		}
		if (hl >= 0 && hl < river.reaches.length && tail.back && tail.divertFrac > 0 && !WATER.handsOver(map, river, river.reaches[hl], tail, false)) {
			WATER.divertVol(river.reaches[hl], tail, tail.divertFrac, dt);
		}
	},

	// A mouth that shares its host's end cross-section is that channel's continuation: the host's
	// own transport carries the water across the seam (endTarget/deliverVolume for the amount,
	// returnExports for the load). Diverting the mouth's graph share from that same station on
	// top of the handover drains the node in one step — a full share emptied it outright — so the
	// upstream stub runs dry, the downstream head swells, and every seam reads as a width step
	// plus a bank blob. A mouth on an interior host station is a take-off and does divert.
	// `outgoing` names the host end in question: the one water leaves from, or enters at.
	handsOver(map, river, host, mouth, outgoing) {
		if (!host || host.samples.length < 2 || !river || !mouth) return false;
		const at = FLOWGRAPH.landingStation(host.samples, mouth);
		const last = host.samples.length - 1;
		if (at === last && outgoing) return WATER.endTarget(map, river, host, true) === mouth;
		if (at === 0 && !outgoing) return WATER.endTarget(map, river, host, false) === mouth;
		return false;
	},

	divertVol(host, mouth, frac, dt) {
		if (!host || !(frac > 0) || !(dt > 0) || host.samples.length < 2) return;
		const at = FLOWGRAPH.landingStation(host.samples, mouth);
		const src = host.samples[at];
		if (!src || !(src.vol > 0)) return;
		const c = WATER.celerityAt(host, src, RIVER.reachSlope(host.samples));
		const span = Math.max(WATER.sectionLength(host.samples, at), WATER.MIN_SPAN);
		// Host transport will move fraction F of what remains this step, so the divert
		// rate κ must satisfy κ/(κ+F·(1−κ)) = frac: κ = F·frac/(1−frac+F·frac), with F
		// the compounded fraction transport would move. Plain frac·F would double-count
		// the outflow and give the mouth only frac/(1+frac) of it.
		const F = 1 - Math.exp(-c * dt / span);
		let amt = src.vol * (F * frac / (1 - frac + F * frac));
		if (!(amt > 0)) return;
		if (amt > src.vol) amt = src.vol;
		src.vol -= amt;
		mouth.vol += amt;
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
		// the booking divisor is the strip the sweep cuts, floored like transport's span:
		// bonded junction visits sit microscopically apart, and an unfloored divisor turns
		// one cut cell into a huge width delta that the seam pool then averages into every
		// party of the vertex
		out.referenceCost = sample.d > 0 && sample.ds > 0 ? sample.d * Math.max(sample.ds, WATER.MIN_SPAN) : 0;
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
			const shrink = sample.ds > 0 && sample.d > 0 ? res.spent / (sample.d * Math.max(sample.ds, WATER.MIN_SPAN)) : 0;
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

	// Bank cut/fill moves the carved bed width (Δw = dwL + dwR over depth × span). Wet width
	// is the stored amount's own width and does not answer to the sweep; dry width is the bed.
	applyWidth(reach) {
		const samples = reach.samples;
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const delta = (sample.dwL || 0) + (sample.dwR || 0);
			if (!delta) continue;
			if (sample.bed > 0) sample.bed = Math.max(0, sample.bed + delta);
			sample.wExcess = sample.bed - sample.wRef;
			if (!(sample.vol > 0) && sample.bed > 0) sample.w = sample.bed;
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
	stepReach(map, reach, dt, dnMax, options, river) {
		const opts = options || WATER.defaults;
		const out = WATER.stepResult;
		out.eroded = 0;
		out.deposited = 0;
		out.exported = 0;
		out.recycled = 0;
		out.rejected = 0;
		out.moved = 0;
		RIVER.refresh(map, reach, true);
		WATER.advectVolume(map, river, reach, dt);
		WATER.deliverVolume(reach);
		// no second applyReachFlow here: refresh already derived q from the pre-transport
		// amount; re-deriving after transport would report the drained volume downstream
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
		// a closed circuit has no outflow to hand to: endTarget pools its amount at the tail,
		// so the sediment that travelled with the water settles there too instead of leaving
		const pooling = !!reach.closed && !dockedLast && !loopBack && !loopForward;
		let lost = (dockedLast || loopBack || loopForward || pooling) ? 0 : exported;
		if (pooling && exported > 0) reach.samples[reach.samples.length - 1].load += exported;
		// a free tail short of a world edge is never a map exit: its load waits at the
		// tip until the channel below it exists (growing, stalled in a pit, or settled)
		if (lost > 0 && RIVER.freeEndHolds(map, reach)) {
			reach.samples[reach.samples.length - 1].load += lost;
			lost = 0;
			out.exported = 0;
		}
		if (loopBack || loopForward || pooling) out.exported = 0;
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
		// seams first: a junction vertex two curves share is one cross-section, so its
		// parties must carry one amount and one carved bed before anything moves
		RIVER.fuseJoints(map, river, WATER.endTarget);
		WATER.injectSources(river, dt);
		// junction inflow before any transport: every mouth takes its share of its landing
		// station's outflow, so hosts then transport only what the mouths left behind
		for (let r = 0; r < river.reaches.length; r++) WATER.divertVolume(map, river, river.reaches[r], dt);
		WATER.divertInlets(map, river, dt);
		if (options && options.recycle) WATER.sharePending(river);
		for (let r = 0; r < river.reaches.length; r++) {
			const step = WATER.stepReach(map, river.reaches[r], dt, dnMax, options, river);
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
	divertInlets(map, river, dt) {
		const reaches = river.reaches;
		for (let r = 0; r < reaches.length; r++) {
			const { samples, dock, routeQ, tailIn } = reaches[r];
			if (!dock || !(routeQ > 0 || tailIn > 0)) continue;
			const head = samples[0];
			const tail = samples[samples.length - 1];
			if (!head.back && head.divertFrac > 0 && !WATER.handsOver(map, river, reaches[RIVER.dockFirst(dock)], head, true)) WATER.divert(reaches[RIVER.dockFirst(dock)], head, head.divertFrac, dt);
			if (tailIn > 0 && tail.divertFrac > 0 && !WATER.handsOver(map, river, reaches[RIVER.dockLast(dock)], tail, false)) WATER.divert(reaches[RIVER.dockLast(dock)], tail, tail.divertFrac, dt);
		}
		return river;
	},

	// sediment leaves a junction with the water: the mouth takes its routed share of the
	// landing station's load outflow. Parcel transport then moves fraction f of what is
	// left, so the divert rate κ must satisfy κ/(κ+f·(1−κ)) = frac, giving
	// κ = f·frac/(1−frac+f·frac) — the old speed-ratio split in stored-volume terms.
	divert(host, mouth, frac, dt) {
		if (!host || !(frac > 0) || !(dt > 0) || !(host.samples.length > 1)) return;
		const at = FLOWGRAPH.landingStation(host.samples, mouth);
		const src = host.samples[at];
		if (!src || !(src.load > 0)) return;
		const speed = Math.min(src.speed, WATER.FLOW_SPEED_CAP);
		const span = Math.max(WATER.sectionLength(host.samples, at), WATER.MIN_SPAN);
		const f = 1 - Math.exp(-speed * dt / span);
		if (!(f > 0)) return;
		const cut = src.load * (f * frac / (1 - frac + f * frac));
		if (!(cut > 0)) return;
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
				const at = FLOWGRAPH.landingStation(host.samples, samples[samples.length - 1]);
				if (at >= 0) {
					host.samples[at].load += reach.lastExport;
					reach.lastExport = 0;
					continue;
				}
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
