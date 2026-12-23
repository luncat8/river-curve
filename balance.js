// owns: erosion-deposition balance factor evaluation, RGB 0-1-2 mode catalog and regime descriptions
// edit for: balance mode definitions, color ramps, regime notes, factor formulas

const BALANCE_RGB_02 = [
	0.0, 225, 36, 36,
	0.5, 24, 170, 62,
	1.0, 34, 98, 232,
];
const BALANCE_RGB_01 = [
	0.0, 225, 36, 36,
	1.0, 24, 170, 62,
];
const BALANCE_RGB_12 = [
	0.0, 24, 170, 62,
	1.0, 34, 98, 232,
];
const BALANCE_TURBO = [
	0.00, 48, 18, 59,
	0.13, 70, 107, 227,
	0.25, 36, 172, 220,
	0.38, 32, 208, 141,
	0.50, 122, 234, 75,
	0.63, 214, 197, 47,
	0.75, 251, 145, 27,
	0.88, 231, 69, 9,
	1.00, 122, 4, 3,
];
const BALANCE_BLUERED = [
	0.00, 46, 104, 220,
	0.50, 236, 242, 246,
	1.00, 232, 86, 74,
];

const BALANCE_KEYS = [
	'net', 'curv', 'curvRaw', 'speed', 'sat',
	'bendDep', 'gain', 'local', 'cap', 'elastic',
	'kappa', 'kappaLag', 'kappaEff', 'bend',
	'gainRaw', 'localRaw', 'r', 'r3',
	'satRaw', 'clean', 'satDep', 'capScale',
	'erode', 'erodeStraight', 'erodeBend',
	'dep', 'depWant', 'v', 'load', 'span', 'innerWeight',
];

const BALANCE_MODES = {
	bal_net: { label: 'Net balance (E vs D)', cmin: 0, cmax: 2, ramp: BALANCE_RGB_02, ticks: ['0 erode', '1 neutral', '2 deposit'], field: 'net', swatch: 'sw-rgb02' },
	bal_curv: { label: 'Curvature erode (κ_eff)', cmin: 0, cmax: 1, ramp: BALANCE_RGB_01, ticks: ['0 erode', '0.5', '1 none'], field: 'curv', swatch: 'sw-rgb01' },
	bal_curv_raw: { label: 'Curvature erode (raw κ)', cmin: 0, cmax: 1, ramp: BALANCE_RGB_01, ticks: ['0 erode', '0.5', '1 none'], field: 'curvRaw', swatch: 'sw-rgb01' },
	bal_speed: { label: 'Water speed', cmin: 0, cmax: 2, ramp: BALANCE_RGB_02, ticks: ['0 erode', '1 neutral', '2 deposit'], field: 'speed', swatch: 'sw-rgb02' },
	bal_sat: { label: 'Dissolved material', cmin: 0, cmax: 2, ramp: BALANCE_RGB_02, ticks: ['0 clear', '1 neutral', '2 full'], field: 'sat', swatch: 'sw-rgb02' },
	bal_bend_dep: { label: 'Bend deposit (r³)', cmin: 1, cmax: 2, ramp: BALANCE_RGB_12, ticks: ['1 none', '1.5', '2 deposit'], field: 'bendDep', swatch: 'sw-rgb12' },
	bal_gain: { label: 'Turn-run gain', cmin: 0, cmax: 1, ramp: BALANCE_RGB_01, ticks: ['0 full', '0.5', '1 damped'], field: 'gain', swatch: 'sw-rgb01' },
	bal_local: { label: 'Local curvature share', cmin: 0, cmax: 1, ramp: BALANCE_RGB_01, ticks: ['0 curved', '0.5', '1 straight'], field: 'local', swatch: 'sw-rgb01' },
	bal_cap: { label: 'Capacity clamp', cmin: 0, cmax: 1, ramp: BALANCE_RGB_01, ticks: ['0 open', '0.5', '1 blocked'], field: 'cap', swatch: 'sw-rgb01' },
	bal_elastic: { label: 'Elastic activity', cmin: 0, cmax: 1, ramp: BALANCE_RGB_01, ticks: ['0 active', '0.5', '1 resting'], field: 'elastic', swatch: 'sw-rgb01' },
	bal_pressure: { label: 'Width pressure', cmin: 0, cmax: 2, ramp: BALANCE_RGB_02, ticks: ['0 widens', '1 steady', '2 narrows'], field: 'pressure', swatch: 'sw-rgb02' },
	bal_gravity: { label: 'Valley slope', cmin: 0, cmax: 2, ramp: BALANCE_RGB_02, ticks: ['0 advances', '1 level', '2 retreats'], field: 'gravity', swatch: 'sw-rgb02' },
	bal_bank: { label: 'Land in the way', cmin: 0, cmax: 2, ramp: BALANCE_RGB_02, ticks: ['0 old bed', '1 flat land', '2 high bank'], field: 'bank', swatch: 'sw-rgb02' },
};

const BALANCE_DESC = {
	speed: 'Flow speed at each station (live, pasted report, or solved overlay speed).',
	sediments: 'Suspended sediment mass carried per section along the channel.',
	width: 'Wet channel surface width at each station (anchored 0–10+ cell scale so inlet changes do not flash downstream colors), or brush width for drawn strokes.',
	curvature: 'Signed geometric centerline curvature κ = 1/R from three adjacent points. Opposite colors mark left vs right bends.',
	ka: 'Unsigned geometric bending |κ|. Higher values mark tighter local bends regardless of turn direction.',
	saturation: 'Sediment saturation, load / (cap · span · Q / Q_ref), from 0 (clear) to 1 (full capacity).',
	slope: 'Local centerline water-surface slope along the channel.',
	q: 'Discharge Q: live per-station discharge (anchored 0–0.08+ scale so Source Q waves do not flash downstream colors), or network-solved split when overlay channels are active.',
	dq: 'Discharge difference Q_repo − Q_draw on the overlay network. Enables both laws to reveal bend-loss shifts.',
	bal_net: 'Combined pre-terrain erosion vs deposition: 2·D / (E + D). 0 (red) = erosion only, 1 (green) = balanced or idle, 2 (blue) = deposition only.',
	bal_curv: 'Effective curvature drive used to cut the outer bank. Takes raw κ, adds downstream lag (2.5·w), turn-run gain, and local share (κ_eff = κ_lag · gain · share), then curves toward κ scale. Compare with raw κ to see damping.',
	bal_curv_raw: 'Same bend-erosion curve applied directly to local geometric κ, without lag, turn-run damping, or local-share gating. Shows pure bend sharpness; compare with κ_eff to see what flow filters reduce.',
	bal_speed: 'Speed-driven erosion vs settling balance: 1 (green) at v_eq = √(deposit / erode). Faster flow shifts toward 0 (red, erodes); slower flow shifts toward 2 (blue, deposits).',
	bal_sat: 'Suspended sediment level (2 · sat). 0 (red) = clear water, 1 (green) = neutral (sat = 0.5), 2 (blue) = full saturation (sat = 1).',
	bal_bend_dep: 'Extra inner-bank deposition in tight bends (1 + r³, where r rises with |κ_eff| · w). 1 (green) = none; toward 2 (blue) = bend deposition even below 0.5 saturation.',
	bal_gain: 'Damping from cumulative same-sign turning (1 − gain, scale 200°). 0 (red) = full drive on short turns; toward 1 (green) = strongly damped on long loops.',
	bal_local: 'Gate muting lagged erosion where the local bend straightens (1 − |κ| / (|κ| + 0.1·|κ_lag|)). 0 (red) = locally curved; 1 (green) = straight, lag tail muted.',
	bal_cap: 'Reduction when erosion would exceed section capacity (cap · span · Q / Q_ref). 0 (red) = unconstrained; 1 (green) = blocked because the section is full.',
	bal_elastic: 'Migration relaxation activity (1 − elasticActivity) from clean-water margin and v / (v + v_min). 0 (red) = active; 1 (green) = resting.',
	bal_pressure: 'Speed of the section against the speed its valley sustains. 0 (red) = too fast, the shores move apart; 1 (green) = steady; 2 (blue) = too slow, they draw in.',
	bal_gravity: 'Lean of the water on its lower shore. 0 (red) = the shore moves into lower land; 1 (green) = level ground; 2 (blue) = the shore leaves the higher side.',
	bal_bank: 'Land a shore has to move to advance: its height above the water and the bed below. 0 (red) = an old bed, open to the river; 1 (green) = flat land; 2 (blue) = a high bank that holds.',
};

const BALANCE_LIST = [
	{ group: 'flow', id: 'speed', label: 'Speed', swatch: 'sw-speed' },
	{ group: 'flow', id: 'sediments', label: 'Sediments', swatch: 'sw-load' },
	{ group: 'flow', id: 'width', label: 'Width', swatch: 'sw-width' },
	{ group: 'flow', id: 'curvature', label: 'Curvature', swatch: 'sw-bluered' },
	{ group: 'flow', id: 'ka', label: '|Curvature|', swatch: 'sw-turbo' },
	{ group: 'flow', id: 'saturation', label: 'Saturation', swatch: 'sw-turbo' },
	{ group: 'flow', id: 'slope', label: 'Slope', swatch: 'sw-turbo' },
	{ group: 'flow', id: 'q', label: 'Q (discharge)', swatch: 'sw-turbo' },
	{ group: 'flow', id: 'dq', label: 'ΔQ (repo − draw)', swatch: 'sw-bluered', only: 'central-line' },
	{ group: 'balance', id: 'bal_net', label: 'Net balance (0–2)', swatch: 'sw-rgb02' },
	{ group: 'balance', id: 'bal_curv', label: 'Curvature κ_eff (0–1)', swatch: 'sw-rgb01' },
	{ group: 'balance', id: 'bal_curv_raw', label: 'Curvature raw κ (0–1)', swatch: 'sw-rgb01' },
	{ group: 'balance', id: 'bal_speed', label: 'Water speed (0–2)', swatch: 'sw-rgb02' },
	{ group: 'balance', id: 'bal_sat', label: 'Dissolved mat (0–2)', swatch: 'sw-rgb02' },
	{ group: 'balance', id: 'bal_bend_dep', label: 'Bend deposit r³ (1–2)', swatch: 'sw-rgb12' },
	{ group: 'balance', id: 'bal_gain', label: 'Turn-run gain (0–1)', swatch: 'sw-rgb01', only: 'central-line' },
	{ group: 'balance', id: 'bal_local', label: 'Local share (0–1)', swatch: 'sw-rgb01', only: 'central-line' },
	{ group: 'balance', id: 'bal_cap', label: 'Capacity clamp (0–1)', swatch: 'sw-rgb01' },
	{ group: 'balance', id: 'bal_elastic', label: 'Elastic activity (0–1)', swatch: 'sw-rgb01', only: 'central-line' },
	{ group: 'balance', id: 'bal_pressure', label: 'Width pressure (0–2)', swatch: 'sw-rgb02', only: 'two-shores' },
	{ group: 'balance', id: 'bal_gravity', label: 'Valley slope (0–2)', swatch: 'sw-rgb02', only: 'two-shores' },
	{ group: 'balance', id: 'bal_bank', label: 'Land in the way (0–2)', swatch: 'sw-rgb02', only: 'two-shores' },
];

const BALANCE = {
	MODES: BALANCE_MODES,
	DESC: BALANCE_DESC,
	LIST: BALANCE_LIST,
	RGB_02: BALANCE_RGB_02,
	RGB_01: BALANCE_RGB_01,
	RGB_12: BALANCE_RGB_12,
	TURBO: BALANCE_TURBO,
	BLUERED: BALANCE_BLUERED,
	scratch: [],
	gains: null,
	rgb: new Float32Array(3),
	summaryOut: { min: 0, max: 0, erodePct: 0, depPct: 0, count: 0, vEq: null },

	// a view that belongs to one solver mode says so in the list
	offered(view, mode) {
		for (const item of BALANCE_LIST) if (item.id === view) return !item.only || item.only === mode;
		return false;
	},

	isBalance(mode) {
		return !!BALANCE_MODES[mode];
	},

	clamp01(x) {
		return x < 0 ? 0 : x > 1 ? 1 : x;
	},

	sampleRamp(ramp, t, out) {
		const v = t < 0 ? 0 : t > 1 ? 1 : t;
		let k = 0;
		while (k + 4 < ramp.length && v > ramp[k + 4]) k += 4;
		if (k + 4 >= ramp.length) k = ramp.length - 4;
		const span = ramp[k + 4] - ramp[k];
		const a = span > 0 ? Math.min(1, Math.max(0, (v - ramp[k]) / span)) : 0;
		out[0] = ramp[k + 1] + (ramp[k + 5] - ramp[k + 1]) * a;
		out[1] = ramp[k + 2] + (ramp[k + 6] - ramp[k + 2]) * a;
		out[2] = ramp[k + 3] + (ramp[k + 7] - ramp[k + 3]) * a;
	},

	color(score) {
		this.sampleRamp(BALANCE_RGB_02, this.clamp01(score * 0.5), this.rgb);
		return `rgb(${this.rgb[0] | 0},${this.rgb[1] | 0},${this.rgb[2] | 0})`;
	},

	fmt(v) {
		if (v === null || v === undefined || !Number.isFinite(v)) return '—';
		const a = Math.abs(v);
		if (a === 0) return '0';
		if (a >= 1000) return v.toFixed(1);
		if (a >= 10) return v.toFixed(2);
		if (a >= 0.1) return v.toFixed(3);
		if (a >= 1e-3) return v.toFixed(4);
		return v.toExponential(2);
	},

	fmtSigned(v) {
		if (!Number.isFinite(v)) return '—';
		return (v > 0 ? '+' : '') + this.fmt(v);
	},

	alloc(n, reuse) {
		const out = reuse || {};
		if (out.n !== n || out.bufCap < n) {
			const bufCap = Math.max(n, reuse && reuse.bufCap ? reuse.bufCap : 0);
			if (!out.bufCap || out.bufCap < n) {
				for (let i = 0; i < BALANCE_KEYS.length; i++) out[BALANCE_KEYS[i]] = new Float64Array(bufCap);
				out.bufCap = bufCap;
			}
			out.n = n;
		}
		return out;
	},

	ensureScratch(n) {
		const arr = this.scratch;
		while (arr.length < n) {
			arr.push({ x: 0, y: 0, w: 0, d: 0, q: undefined, speed: 0, load: 0, kappa: 0, kappaLag: 0, s: 0, ds: 0 });
		}
		arr.length = n;
		return arr;
	},

	sampleAt(arr, n, k) {
		if (!arr || n <= 0) return 0;
		const last = n - 1;
		if (k <= 0) return arr[0];
		if (k >= last) return arr[last];
		const j = Math.floor(k);
		return arr[j] + (arr[j + 1] - arr[j]) * (k - j);
	},

	// Evaluates all 10 balance factors via root CURVE, LAW and WATER without mutating source samples.
	evaluateSamples(samples, dt, reuse, pre) {
		if (typeof LAW === 'undefined' || typeof CURVE === 'undefined' || typeof WATER === 'undefined') return null;
		const n = samples ? samples.length : 0;
		if (n < 2) return null;
		const work = this.ensureScratch(n);
		for (let i = 0; i < n; i++) {
			const src = samples[i];
			const dst = work[i];
			dst.x = src.x;
			dst.y = src.y;
			dst.w = src.w > 0 ? src.w : 0;
			dst.d = src.d > 0 ? src.d : 0;
			dst.q = pre && pre.qAt ? pre.qAt(i) : src.q;
			dst.speed = pre && pre.speedAt ? Math.max(0, pre.speedAt(i)) : (src.speed > 0 ? src.speed : 0);
			dst.load = 0;
			dst.kappa = 0;
			dst.kappaLag = 0;
			dst.s = 0;
			dst.ds = 0;
		}

		CURVE.measureSpacing(work);
		CURVE.updateCurvature(work);
		let kappaSrc = 'CURVE';
		if (pre && pre.kappa) {
			for (let i = 0; i < n; i++) work[i].kappa = pre.kappa(i);
			kappaSrc = pre.kappaSrc || 'report';
		} else if (pre && pre.useSampleKappa) {
			for (let i = 0; i < n; i++) {
				if (Number.isFinite(samples[i].kappa)) work[i].kappa = samples[i].kappa;
			}
			kappaSrc = 'report';
		}
		CURVE.lagCurvature(work);
		let lagSrc = 'CURVE';
		if (pre && pre.kappaLag) {
			for (let i = 0; i < n; i++) work[i].kappaLag = pre.kappaLag(i);
			lagSrc = pre.lagSrc || 'report';
		} else if (pre && pre.useSampleLag) {
			for (let i = 0; i < n; i++) {
				if (Number.isFinite(samples[i].kappaLag)) work[i].kappaLag = samples[i].kappaLag;
			}
			lagSrc = 'report';
		}
		const gains = pre && pre.gains ? null : (this.gains = CURVE.bendGains(work, this.gains));

		const out = this.alloc(n, reuse);
		const step = dt > 0 ? dt : 0;
		const cScale = LAW.BEND_CURVATURE_SCALE;
		const erodeRate = LAW.ERODE_RATE;
		const depRate = LAW.DEPOSIT_RATE;
		const minSpeed = LAW.MIN_SPEED;
		const srcSat = this.clamp01(LAW.SOURCE_SEDIMENT);
		let sawLoad = false;

		for (let i = 0; i < n; i++) {
			const s = work[i];
			const src = samples[i];
			const span = pre && pre.span ? Math.max(0, pre.span(i)) : WATER.sectionLength(work, i);
			const qScale = LAW.flowScale(s.q);
			const cap = LAW.capacity(span, s.q);
			let load = 0;
			let satFallback = null;
			const lv = pre && pre.loadAt ? pre.loadAt(i) : (pre && pre.noSampleLoad ? null : src.load);
			const sv = pre && pre.satAt ? pre.satAt(i) : src.saturation;
			if (lv !== null && lv !== undefined && Number.isFinite(lv)) {
				load = lv > 0 ? lv : 0;
				sawLoad = true;
			} else if (sv !== null && sv !== undefined && Number.isFinite(sv)) {
				satFallback = this.clamp01(sv);
				load = satFallback * cap;
				sawLoad = true;
			} else {
				load = srcSat * cap;
			}
			s.load = load;
			const sat = satFallback !== null && !(cap > 0) ? satFallback : LAW.saturation(load, span, s.q);
			const clean = LAW.balanceFactor(sat);
			const satDep = LAW.depositionFactor(sat);
			const gVal = pre && pre.gains ? pre.gains(i) : gains[i];
			const localTurn = Math.abs(s.kappa);
			const lagTurn = Math.abs(s.kappaLag);
			const localShare = localTurn > 0 ? localTurn / (localTurn + 0.1 * lagTurn) : 0;
			const interior = pre && pre.interior ? pre.interior(i) : (i > 0 && i < n - 1);
			const kappaEff = interior ? s.kappaLag * gVal * localShare : 0;
			const bend = interior ? LAW.bendCurvature(kappaEff) : 0;
			const bendRaw = interior ? LAW.bendCurvature(s.kappa) : 0;

			const bendDrive = LAW.erosionDrive(bend, s.speed, step) * (1 - sat) * LAW.BEND_DRIVE_SCALE;
			const straightDrive = erodeRate * s.speed * step * clean;
			const offered = straightDrive + bendDrive;
			const remaining = cap - load;
			const capScale = !(remaining > 0) ? 0 : offered > remaining ? remaining / offered : 1;
			const erodeStraight = straightDrive * capScale;
			const erodeBend = bendDrive * capScale;
			const erode = erodeStraight + erodeBend;

			const r = LAW.bendResponse(Math.abs(kappaEff) * s.w);
			const r3 = r * r * r;
			const depFactor = satDep > r3 ? satDep : r3;
			const depEff = depRate * qScale;
			const vEff = s.speed > minSpeed ? s.speed : minSpeed;
			const depWant = vEff > 0 && depEff > 0 && depFactor > 0 && step > 0 ? depEff * depFactor * step / vEff : 0;
			const dep = LAW.depositionBudget(load, s.speed, step, depEff * depFactor, minSpeed);

			let speedScore = 1;
			if (erodeRate > 0 && depRate > 0) {
				const vEq2 = depRate / erodeRate;
				speedScore = 2 * vEq2 / (s.speed * vEff + vEq2);
			} else if (erodeRate > 0) {
				speedScore = s.speed > 0 ? 0 : 1;
			} else if (depRate > 0) {
				speedScore = 2;
			}
			const flow = s.speed > 0 && (s.speed + minSpeed) > 0 ? s.speed / (s.speed + minSpeed) : 0;
			const elastic = pre && pre.span ? (0.25 + 0.75 * clean) * flow : WATER.elasticActivity(work, i);

			out.net[i] = erode + dep > 0 ? 2 * dep / (erode + dep) : 1;
			out.curv[i] = cScale > 0 ? 1 - this.clamp01(bend / cScale) : 1;
			out.curvRaw[i] = cScale > 0 ? 1 - this.clamp01(bendRaw / cScale) : 1;
			out.speed[i] = speedScore;
			out.sat[i] = 2 * sat;
			out.bendDep[i] = 1 + r3;
			out.gain[i] = 1 - gVal;
			out.local[i] = 1 - localShare;
			out.cap[i] = 1 - capScale;
			out.elastic[i] = 1 - elastic;

			out.kappa[i] = s.kappa;
			out.kappaLag[i] = s.kappaLag;
			out.kappaEff[i] = kappaEff;
			out.bend[i] = bend;
			out.gainRaw[i] = gVal;
			out.localRaw[i] = localShare;
			out.r[i] = r;
			out.r3[i] = r3;
			out.satRaw[i] = sat;
			out.clean[i] = clean;
			out.satDep[i] = satDep;
			out.capScale[i] = capScale;
			out.erode[i] = erode;
			out.erodeStraight[i] = erodeStraight;
			out.erodeBend[i] = erodeBend;
			out.dep[i] = dep;
			out.depWant[i] = depWant;
			out.v[i] = s.speed;
			out.load[i] = load;
			out.span[i] = span;
			out.innerWeight[i] = 0.5 + 0.5 * r;
		}
		out.loadSrc = pre && pre.loadSrc ? pre.loadSrc : (sawLoad ? (pre && pre.isPasted ? 'report' : 'live') : 'source');
		out.vSrc = (pre && pre.vSrc) || (pre && pre.isPasted ? 'report' : 'live');
		out.kappaSrc = kappaSrc;
		out.lagSrc = lagSrc;
		out.vEq = erodeRate > 0 && depRate >= 0 ? Math.sqrt(depRate / erodeRate) : null;
		return out;
	},

	reverse(f) {
		if (!f) return null;
		const n = f.n;
		const half = n >> 1;
		for (let k = 0; k < BALANCE_KEYS.length; k++) {
			const arr = f[BALANCE_KEYS[k]];
			for (let i = 0; i < half; i++) {
				const j = n - 1 - i;
				const tmp = arr[i];
				arr[i] = arr[j];
				arr[j] = tmp;
			}
		}
		return f;
	},

	evaluateRiver(river, dt, cache) {
		const out = cache || [];
		const reaches = river && river.reaches ? river.reaches : [];
		out.length = reaches.length;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const hs = reach.hasSeries;
			const pre = hs ? {
				isPasted: !!river.pasted,
				useSampleKappa: !!hs.kappa,
				useSampleLag: !!hs.kappaLag,
				noSampleLoad: !hs.load,
				vSrc: hs.v ? 'report' : 'none',
			} : null;
			out[r] = this.evaluateSamples(reach.samples, dt, out[r], pre);
		}
		return out;
	},

	mean(arr, n) {
		if (!arr || n <= 0) return null;
		let s = 0;
		let c = 0;
		for (let i = 0; i < n; i++) {
			if (Number.isFinite(arr[i])) { s += arr[i]; c++; }
		}
		return c ? s / c : null;
	},

	summary(sets, field) {
		const res = this.summaryOut;
		let fMin = Infinity;
		let fMax = -Infinity;
		let erodeN = 0;
		let depN = 0;
		let count = 0;
		for (let i = 0; i < sets.length; i++) {
			const f = sets[i];
			if (!f) continue;
			const arr = f[field];
			const n = f.n;
			for (let j = 0; j < n; j++) {
				const v = arr[j];
				if (!Number.isFinite(v)) continue;
				if (v < fMin) fMin = v;
				if (v > fMax) fMax = v;
				count++;
				if (v < 0.999) erodeN++;
				else if (v > 1.001) depN++;
			}
		}
		res.min = count ? fMin : 0;
		res.max = count ? fMax : 0;
		res.erodePct = count ? (100 * erodeN / count) : 0;
		res.depPct = count ? (100 * depN / count) : 0;
		res.count = count;
		res.vEq = typeof LAW !== 'undefined' && LAW.ERODE_RATE > 0 ? Math.sqrt(LAW.DEPOSIT_RATE / LAW.ERODE_RATE) : null;
		return res;
	},
};

if (typeof module !== 'undefined') module.exports = BALANCE;
