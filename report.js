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

	// river snapshot: summary line, then fixed keys and compact per-section series
	river(map, river) {
		const reaches = river && river.reaches ? river.reaches : [];
		const reach = reaches[0];
		if (!reach) return 'river: none';
		const samples = reach.samples;
		const n = samples.length;
		const lines = [];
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
		let bankExcess = -Infinity;
		let bothMaxAdvance = 0;
		let bankCostSum = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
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
			for (const side of [-1, 1]) {
				const fp = side > 0 ? s.fpInL : s.fpInR;
				if (!fp) continue;
				for (let k = 0; k < fp.n; k++) {
					const cell = fp.cells[k];
					const x = cell % map.nx;
					const y = Math.floor(cell / map.nx);
					const bank = MAP.sampleBankGround(map,
						x + RIVER.BANK_REFERENCE_OFFSET * side * s.nx,
						y + RIVER.BANK_REFERENCE_OFFSET * side * s.ny);
					if (map.heights[cell] > map.bankReference[cell]) {
						bankExcess = Math.max(bankExcess, MAP.ground(map, cell) - bank);
					}
				}
			}
		}
		const count = Math.max(1, n);
		lines.push(`river samples=${n} q0=${q0.toFixed(3)} wMean=${(wSum / count).toFixed(2)} wMax=${wMax.toFixed(1)} vMean=${(vSum / count).toFixed(3)} loadSum=${loadSum.toFixed(3)} kappaMax=${kMax.toFixed(3)} slopeMean=${(slopeSum / count).toExponential(1)}`);
		if (typeof WATER !== 'undefined' && WATER.ledgerReconcile) {
			const led = WATER.ledgerReconcile(map, river);
			lines.push(`ledger eroded=${led.eroded.toFixed(1)} deposited=${led.deposited.toFixed(1)} exported=${led.exported.toFixed(1)} drifted=${led.terrainDelta.toFixed(1)} drift=${led.drift.toExponential(1)}`);
		}
		lines.push(`series w=${w.join(' ')}`);
		lines.push(`series v=${v.join(' ')}`);
		lines.push(`series load=${load.join(' ')}`);
		lines.push(`series kappa=${kappa.join(' ')}`);
		lines.push(`series slope=${slope.join(' ')}`);
		lines.push(`series saturation=${saturation.join(' ')}`);
		lines.push(`series kappaLag=${lag.join(' ')}`);
		lines.push(`series migration=${migration.join(' ')}`);
		lines.push(`terrain depositedInnerStripAboveBankReferenceMax=${Number.isFinite(bankExcess) ? bankExcess.toExponential(2) : 'none'} bankOffsetCells=${RIVER.BANK_REFERENCE_OFFSET}`);
		lines.push(`exchange bothBanksNearAdvanceCap=${bothMaxAdvance}/${n} meanBankCost=${(bankCostSum / (2 * count)).toExponential(2)} (last-step displacement; current footprints)`);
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
