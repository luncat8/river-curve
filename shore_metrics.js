// owns: numbers behind the river views of the two-shores mode — per water cell and per shore node, their scale
// edit for: what a view means between two shores, captions, scale rules, data-tab figures

const SHOREMETRICS = {
	// what the water does fills the water; what a bank feels is drawn along the bank
	WATER: { speed: 1, sediments: 1, width: 1, curvature: 1, ka: 1, saturation: 1, slope: 1, q: 1, bal_speed: 1, bal_sat: 1, bal_pressure: 1 },
	BANK: { bal_net: 1, bal_curv: 1, bal_curv_raw: 1, bal_bend_dep: 1, bal_cap: 1, bal_gravity: 1, bal_bank: 1 },
	DESC: {
		speed: 'Flow speed of the water between the shores.',
		sediments: 'Suspended sediment per cell of water. It rises along cut banks and falls where bars grow.',
		width: 'Distance between the facing shores, averaged along the water around each point.',
		saturation: 'Suspended sediment against what the water can carry at its speed. At 1 it cannot cut any more.',
		curvature: 'Bend the flow feels, carried downstream from the shores. Opposite colors mark left and right bends. Still water feels none.',
		ka: 'Bend the flow feels, regardless of the turn direction.',
		slope: 'Slope of the water surface along the flow.',
		q: 'Discharge through the local cross-section: speed × width × depth. It shows how arms share the river.',
		bal_net: 'What the flow does to each bank: 2·D / (E + D). 0 (red) = the bank is cut, 1 (green) = balanced or idle, 2 (blue) = it silts up.',
		bal_curv: 'Bend erosion each bank feels. The bend comes from both shores, spreads across the water and is carried downstream. 0 (red) = strongest cut on the outside of a bend; 1 (green) = none.',
		bal_curv_raw: 'Same bend-erosion curve applied to the shape of the shore line alone, without the flow. Compare it with κ_eff to see what the water carries downstream.',
		bal_speed: 'Speed alone: cutting against settling. 0 (red) = fast enough to cut; 1 (green) = both equal; 2 (blue) = slow enough to settle.',
		bal_sat: 'Suspended sediment level (2 · sat). 0 (red) = clear water, 1 (green) = half of the capacity, 2 (blue) = full.',
		bal_bend_dep: 'Extra settling on the inside of a bend (1 + r³). 1 (green) = none; toward 2 (blue) = a point bar grows even from clear water.',
		bal_cap: 'Share of the cut the water has no room to carry away. 0 (red) = free to cut; 1 (green) = blocked by its own load.',
	},
	// slower water than this share of the valley's speed fades out of the flow metrics
	STILL: 0.2,
	SPREAD: 24,
	// a scale reaches this many times the typical value, so one odd cell cannot set it
	REACH: 2.5,
	// share of the way a scale moves to its new top per step
	EASE: 0.02,

	bank: null,
	width: null,
	shoreLength: null,
	tmpA: null,
	tmpL: null,
	seen: { view: '', tick: -1, top: 0 },

	describe(view) {
		return this.DESC[view] || BALANCE.DESC[view] || '';
	},

	has(view) {
		return !!(this.WATER[view] || this.BANK[view]) && SHOREFLOW.n > 0;
	},

	// ---- water

	// call before value(): some views need a pass over the whole water first
	prepare(map, view) {
		SHORE.measure();
		TWOSHORES.probe();
		if (this.BANK[view]) this.readBanks(map, view);
		else if (view === 'width' || view === 'q') this.readWidth();
	},

	value(view, k) {
		const F = SHOREFLOW;
		const c = F.cell[k];
		const speed = F.speed[k];
		if (view === 'speed') return speed;
		if (view === 'sediments') return F.load[c] / (F.area[c] * F.H * F.H);
		if (view === 'curvature') return F.bend[k] * this.flowing(speed);
		if (view === 'ka') return Math.abs(F.bend[k]) * this.flowing(speed);
		if (view === 'slope') return (speed / TWOSHORES.conveyance) ** 2;
		if (view === 'width') return this.width[k];
		if (view === 'q') return this.width[k] * F.pace[k] * TWOSHORES.depth;
		if (view === 'bal_pressure') return 1 - TWOSHORES.pressure(k, 1) / TWOSHORES.PRESSURE_RATE;
		if (view === 'bal_speed') return this.speedScore(speed);
		return view === 'bal_sat' ? 2 * this.saturation(k) : this.saturation(k);
	},

	flowing(speed) {
		return Math.min(1, speed / (this.STILL * TWOSHORES.regime));
	},

	// still water has no capacity, so any crumb would read as full
	saturation(k) {
		const F = SHOREFLOW;
		const floor = 0.05 * TWOSHORES.fullLoad(TWOSHORES.regime, F.area[F.cell[k]] * F.H * F.H);
		return Math.max(0, Math.min(1, F.load[F.cell[k]] / Math.max(TWOSHORES.capacity(k), floor)));
	},

	speedScore(speed) {
		const erode = LAW.ERODE_RATE * speed * TWOSHORES.grip(speed);
		const settle = LAW.DEPOSIT_RATE / Math.max(speed, LAW.MIN_SPEED);
		return erode + settle > 0 ? 2 * settle / (erode + settle) : 1;
	},

	// Water area over shore length is half the width; both are averaged over the same stretch.
	readWidth() {
		const S = SHORE;
		const F = SHOREFLOW;
		const { n, west, north, gW, gN, H } = F;
		if (!this.width || this.width.length < n) {
			for (const key of ['width', 'shoreLength', 'tmpA', 'tmpL']) this[key] = new Float64Array(F.cap);
		}
		const { width, shoreLength, tmpA, tmpL } = this;
		for (let k = 0; k < n; k++) {
			width[k] = F.area[F.cell[k]] * H * H;
			shoreLength[k] = 0;
		}
		for (let i = 0; i < S.size; i++) if (TWOSHORES.water[i] >= 0) shoreLength[TWOSHORES.water[i]] += S.span[i];
		for (let pass = 0; pass < this.SPREAD; pass++) {
			for (let k = 0; k < n; k++) {
				tmpA[k] = width[k];
				tmpL[k] = shoreLength[k];
			}
			for (let k = 0; k < n; k++) {
				if (gW[k]) this.blend(k, west[k]);
				if (gN[k]) this.blend(k, north[k]);
			}
		}
		for (let k = 0; k < n; k++) width[k] = shoreLength[k] > 1e-9 ? 2 * width[k] / shoreLength[k] : F.meanWidth;
	},

	blend(a, b) {
		const da = SHOREFLOW.MIX * (this.tmpA[b] - this.tmpA[a]);
		const dl = SHOREFLOW.MIX * (this.tmpL[b] - this.tmpL[a]);
		this.width[a] += da;
		this.width[b] -= da;
		this.shoreLength[a] += dl;
		this.shoreLength[b] -= dl;
	},

	// ---- banks

	readBanks(map, view) {
		const S = SHORE;
		if (!this.bank || this.bank.length < S.cap) this.bank = new Float64Array(S.cap);
		for (let i = 0; i < S.size; i++) {
			this.bank[i] = 1;
			if (S.next[i] < 0 || TWOSHORES.water[i] < 0 || !(S.span[i] > 0)) continue;
			TWOSHORES.forces(map, i, 1);
			this.bank[i] = this.bankValue(view, i, TWOSHORES.force);
		}
		// a shore moves by the smoothed force, so it is shown smoothed too
		TWOSHORES.smooth(this.bank);
	},

	bankValue(view, i, f) {
		if (view === 'bal_net') return this.net(f);
		if (view === 'bal_curv') return 1 - this.bendShare(f.press);
		if (view === 'bal_curv_raw') return 1 - this.bendShare(SHORE.kappa[i]);
		if (view === 'bal_bend_dep') return 1 + f.inner;
		if (view === 'bal_cap') return f.offered > f.room ? 1 - f.room / f.offered : 0;
		if (view === 'bal_gravity') return 1 - f.gravity / TWOSHORES.GRAVITY_RATE;
		return 2 * f.column / (f.column + TWOSHORES.depth);
	},

	// a bank where next to nothing happens reads as balanced, not as noise
	net(f) {
		const sum = f.cut + f.silt;
		return 1 + (f.silt - f.cut) / (sum + 1e-5);
	},

	bendShare(kappa) {
		return kappa > 0 && LAW.BEND_CURVATURE_SCALE > 0 ? Math.min(1, LAW.bendCurvature(kappa) / LAW.BEND_CURVATURE_SCALE) : 0;
	},

	// ---- scale

	scale(view, range) {
		range.valid = this.has(view);
		if (!range.valid) return;
		range.cmin = 0;
		const mode = BALANCE.MODES[view];
		if (mode) {
			range.cmin = mode.cmin;
			range.cmax = mode.cmax;
		} else if (view === 'saturation') range.cmax = 1;
		else if (view === 'q') range.cmax = Math.max(1e-9, 1.25 * TWOSHORES.springQ);
		else range.cmax = this.steadyTop(view);
		if (view === 'curvature') range.cmin = -range.cmax;
	},

	// The top follows the river slowly: a scale that jumps recolours the whole river at once.
	steadyTop(view) {
		const F = SHOREFLOW;
		const { seen } = this;
		let sum = 0;
		let most = 0;
		for (let k = 0; k < F.n; k++) {
			const a = F.area[F.cell[k]];
			const v = Math.abs(this.value(view, k));
			sum += a * v * v;
			if (v > most) most = v;
		}
		const top = Math.max(1e-9, Math.min(most, this.REACH * Math.sqrt(sum / F.wetArea * F.H * F.H)));
		const steps = TWOSHORES.tick - seen.tick;
		if (seen.view !== view || steps < 0) seen.top = top;
		else seen.top += (top - seen.top) * (1 - (1 - this.EASE) ** steps);
		seen.view = view;
		seen.tick = TWOSHORES.tick;
		return seen.top;
	},

	// ---- figures

	stats(map, view, fmt) {
		const F = SHOREFLOW;
		const L = TWOSHORES.ledger;
		const rows = [
			['Shores', `${SHORE.loopCount} closed curves`],
			['Q in → out', `${fmt(TWOSHORES.springQ)} → ${fmt(F.outflow)}`],
			['Mean width', fmt(F.meanWidth)],
			['Water area', fmt(F.wetArea)],
			['In the water', fmt(F.totalLoad())],
			['Cut / built', `${fmt(L.eroded)} / ${fmt(L.deposited)}`],
			['Left the map', fmt(L.exported)],
		];
		const mode = BALANCE.MODES[view];
		if (!mode || !this.has(view)) return rows;
		this.prepare(map, view);
		let low = 0;
		let high = 0;
		let all = 0;
		const count = (v, weight) => {
			all += weight;
			if (v < 0.95) low += weight;
			else if (v > 1.05) high += weight;
		};
		if (this.BANK[view]) for (let i = 0; i < SHORE.size; i++) { if (SHORE.next[i] >= 0) count(this.bank[i], SHORE.span[i]); }
		else for (let k = 0; k < F.n; k++) count(this.value(view, k), F.area[F.cell[k]]);
		rows.push([mode.label, this.BANK[view] ? 'share of the shore line' : 'share of the water']);
		rows.push(['below 1', `${(100 * low / all).toFixed(0)}%`]);
		if (mode.cmax > 1) rows.push(['above 1', `${(100 * high / all).toFixed(0)}%`]);
		return rows;
	},
};

if (typeof module !== 'undefined') module.exports = SHOREMETRICS;
