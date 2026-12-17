// owns: compact plain-text reports of panel settings and live river state for pasting into chat
// edit for: report fields, formatting, clipboard copy

const REPORT = {
	// fixed-precision number without trailing zeros on integers
	num(value, digits) {
		if (!Number.isFinite(value)) return String(value);
		return Number(value).toFixed(digits);
	},

	// settings snapshot: one key=value line per section, no JSON punctuation
	settings(state) {
		const lines = [];
		lines.push(`sim speed=${state.speed} paused=${state.paused} steps=${state.steps} dt=${state.dt}`);
		lines.push(`world scene=${state.scene} seed=${state.seed} noise=${state.noise.toFixed(2)} tilt=${state.tilt.toFixed(2)} depth=${state.depth.toFixed(3)} sourceDrop=${state.sourceDrop}`);
		lines.push(`river q=${state.q.toFixed(3)} n=${state.roughness.toFixed(2)} erode=${state.erodeRate.toFixed(3)} bendX=${state.bendScale} depositTurn=${state.depositTurn.toFixed(3)} curvKnee=${state.curvKnee.toFixed(3)} curvScale=${state.curvScale.toFixed(3)} source=${state.sourceSediment.toFixed(2)} loop=${state.recycle ? 1 : 0} cap=${state.capacity.toFixed(2)} deposit=${state.depositRate.toExponential(1)}`);
		lines.push(`views map=${state.mapView} river=${state.riverView}`);
		return lines.join('\n');
	},

	appendPath(lines, index, samples) {
		const xs = [];
		const ys = [];
		const ws = [];
		const vs = [];
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			xs.push(s.x.toFixed(2));
			ys.push(s.y.toFixed(2));
			ws.push(s.w.toFixed(1));
			vs.push(s.speed.toFixed(3));
		}
		lines.push(`series#${index} x=${xs.join(' ')}`);
		lines.push(`series#${index} y=${ys.join(' ')}`);
		lines.push(`series#${index} w=${ws.join(' ')}`);
		lines.push(`series#${index} v=${vs.join(' ')}`);
	},

	// river snapshot: summary line, then fixed keys and compact per-section series.
	// The viewer also draws retired remnants, so the copied geometry includes those paths.
	river(map, river) {
		const reaches = river && river.reaches ? river.reaches : [];
		const remnants = river && river.remnants ? river.remnants : [];
		const reach = reaches[0];
		if (!reach) {
			if (!remnants.length) return 'river: none';
			const lines = [`river reaches=0 open=0 closed=0 remnants=${remnants.length} paths=${remnants.length}`];
			for (let r = 0; r < remnants.length; r++) {
				lines.push(`reach r=${r} remnant samples=${remnants[r].samples.length}`);
				REPORT.appendPath(lines, r, remnants[r].samples);
			}
			return lines.join('\n');
		}
		const samples = reach.samples;
		const n = samples.length;
		const lines = [];
		let closedCount = 0;
		for (let r = 0; r < reaches.length; r++) if (reaches[r].closed) closedCount++;
		let wSum = 0;
		let wMax = 0;
		let vSum = 0;
		let loadSum = 0;
		let kMax = 0;
		let slopeSum = 0;
		let q0 = 0;
		const w = [];
		const v = [];
		const load = [];
		const kappa = [];
		const slope = [];
		const saturation = [];
		const lag = [];
		const migration = [];
		const xs = [];
		const ys = [];
		let bankExcess = -Infinity;
		let bothMaxAdvance = 0;
		let bankCostSum = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			xs.push(s.x.toFixed(2));
			ys.push(s.y.toFixed(2));
			wSum += s.w;
			if (s.w > wMax) wMax = s.w;
			vSum += s.speed;
			loadSum += s.load;
			if (Math.abs(s.kappa) > kMax) kMax = Math.abs(s.kappa);
			slopeSum += s.slope;
			if (i === 0) q0 = s.q;
			w.push(s.w.toFixed(1));
			v.push(s.speed.toFixed(3));
			load.push(s.load.toFixed(2));
			kappa.push(s.kappa.toFixed(3));
			slope.push(s.slope.toExponential(1));
			const span = typeof WATER !== 'undefined' ? WATER.sectionLength(samples, i) : 0;
			saturation.push((typeof LAW !== 'undefined' ? LAW.saturation(s.load, span) : 0).toFixed(2));
			lag.push((s.kappaLag || 0).toFixed(3));
			migration.push(((s.dnL - s.dnR) * 0.5 || 0).toExponential(1));
			if (typeof WATER !== 'undefined' && s.dnL >= WATER.DN_MAX * 0.99 && s.dnR >= WATER.DN_MAX * 0.99) bothMaxAdvance++;
			if (typeof MAP === 'undefined') continue;
			for (const outer of [s.fpOutL, s.fpOutR]) {
				if (!outer) continue;
				for (let k = 0; k < outer.n; k++) bankCostSum += MAP.advanceCost(map, outer.cells[k], s.wl, outer.cov[k]);
			}
			if (typeof WATER === 'undefined') continue;
			for (const fp of [s.fpInL, s.fpInR]) {
				if (!fp) continue;
				for (let k = 0; k < fp.n; k++) {
					const cell = fp.cells[k];
					bankExcess = Math.max(bankExcess, map.heights[cell] - WATER.depositTarget(map, s, fp, cell));
				}
			}
		}
		const count = Math.max(1, n);
		lines.push(`river samples=${n} q0=${q0.toFixed(3)} wMean=${(wSum / count).toFixed(2)} wMax=${wMax.toFixed(1)} vMean=${(vSum / count).toFixed(3)} loadSum=${loadSum.toFixed(3)} kappaMax=${kMax.toFixed(3)} slopeMean=${(slopeSum / count).toExponential(1)}`);
		lines.push(`river reaches=${reaches.length} open=${reaches.length - closedCount} closed=${closedCount} remnants=${remnants.length} paths=${reaches.length + remnants.length}`);
		lines.push(`reach r=0 ${reach.closed ? 'closed' : 'open'} samples=${n} dock=${reach.dock && reach.dock.to >= 0 ? reach.dock.to : 'none'}`);
		if (typeof WATER !== 'undefined' && WATER.ledgerReconcile) {
			const led = WATER.ledgerReconcile(map, river);
			lines.push(`ledger eroded=${led.eroded.toFixed(1)} deposited=${led.deposited.toFixed(1)} exported=${led.exported.toFixed(1)} drifted=${led.terrainDelta.toFixed(1)} drift=${led.drift.toExponential(1)}`);
		}
		lines.push(`series x=${xs.join(' ')}`);
		lines.push(`series y=${ys.join(' ')}`);
		lines.push(`series w=${w.join(' ')}`);
		lines.push(`series v=${v.join(' ')}`);
		lines.push(`series load=${load.join(' ')}`);
		lines.push(`series kappa=${kappa.join(' ')}`);
		lines.push(`series slope=${slope.join(' ')}`);
		lines.push(`series saturation=${saturation.join(' ')}`);
		lines.push(`series kappaLag=${lag.join(' ')}`);
		lines.push(`series migration=${migration.join(' ')}`);
		lines.push(`terrain innerAboveOutwardNeighborMax=${Number.isFinite(bankExcess) ? bankExcess.toExponential(2) : 'none'} (current terrain, not deposit history)`);
		lines.push(`exchange bothBanksNearAdvanceCap=${bothMaxAdvance}/${n} meanBankCost=${(bankCostSum / (2 * count)).toExponential(2)} (last-step displacement; current footprints)`);
		for (let r = 1; r < reaches.length; r++) {
			const path = reaches[r];
			const dock = path.dock;
			const kind = path.closed ? 'closed' : 'open';
			let q0 = 0;
			if (path.samples.length) q0 = path.samples[0].q;
			lines.push(`reach r=${r} ${kind} samples=${path.samples.length} dock=${dock && dock.to >= 0 ? dock.to : 'none'} q0=${q0.toFixed(3)}`);
			REPORT.appendPath(lines, r, path.samples);
		}
		for (let r = 0; r < remnants.length; r++) {
			const index = reaches.length + r;
			lines.push(`reach r=${index} remnant samples=${remnants[r].samples.length}`);
			REPORT.appendPath(lines, index, remnants[r].samples);
		}
		return lines.join('\n');
	},

	// synchronous textarea fallback for file:// windows without the async clipboard API
	copyFallback(text) {
		if (typeof document === 'undefined' || !document.body || typeof document.execCommand !== 'function') return false;
		const area = document.createElement('textarea');
		area.value = text;
		area.style.position = 'fixed';
		area.style.opacity = '0';
		document.body.appendChild(area);
		if (typeof area.select === 'function') area.select();
		const ok = document.execCommand('copy');
		if (typeof area.remove === 'function') area.remove();
		else if (typeof document.body.removeChild === 'function') document.body.removeChild(area);
		return !!ok;
	},

	// clipboard write: async API when allowed (secure context), textarea fallback otherwise; always try once
	copy(text) {
		const nav = typeof navigator !== 'undefined' ? navigator : null;
		if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
			const pending = nav.clipboard.writeText(text);
			if (pending && typeof pending.catch === 'function') {
				pending.catch(() => REPORT.copyFallback(text));
			}
			return true;
		}
		return REPORT.copyFallback(text);
	},
};

if (typeof module !== 'undefined') module.exports = REPORT;
