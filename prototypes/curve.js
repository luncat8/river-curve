// owns: one centerline channel — Q width scaling, resample, lagged curvature, section drive, cutoff, ledger
// edit for: Q width scaling, step order, lag and window lengths, cutoff rule, source feed
//
// consumes LAW.section() per cross-section. the ledger uses one density-sum unit throughout:
//   eroded + fed_in = deposited + exported + suspended_now + retired
// m[i] and each section's contribution are cells^2; resampling preserves sum(m).

var CURVE = {
	opts: {
		ds: 0.5, dt: 0.5,
		lagW: 2.0,          // lag length of the bend measurement, in widths
		winW: 4.0,          // half-width of the box average, in widths
		cutoffK: 1.1,       // neck pinches when gap < cutoffK * width
		cutoffEvery: 10,    // zero disables the topology scan for isolated law tests
		resist: null        // (x, y) -> 0..1 erodibility multiplier from the heightmap
	},

	channel(nmax, q) {
		return {
			n: 0, nmax, q, L: 0, t: 0, steps: 0, cuts: 0,
			x: new Float64Array(nmax), y: new Float64Array(nmax),
			w: new Float64Array(nmax), m: new Float64Array(nmax),
			hd: new Float64Array(nmax), kap: new Float64Array(nmax),
			kLag: new Float64Array(nmax), kTmp: new Float64Array(nmax),
			xs: new Float64Array(nmax), ys: new Float64Array(nmax),
			ws: new Float64Array(nmax), ms: new Float64Array(nmax),
			flux: new Float64Array(nmax),
			oxbows: [],
			sumEro: 0, sumDep: 0, sumOut: 0, sumIn: 0, sumRetired: 0, L0: 0, dsGrid: 0,
			stat: { t: 0, steps: 0, amp: 0, wMean: 0, wStd: 0, vMean: 0, speedMean: 0, kMax: 0, lam: 0, cuts: 0, drift: 0, sin: 1 }
		};
	},

	initLine(ch, x0, y0, x1, y1, seedAmp, seedWaves) {
		const o = CURVE.opts;
		const len = Math.hypot(x1 - x0, y1 - y0);
		const n = Math.max(8, Math.min(ch.nmax, Math.round(len / o.ds) + 1));
		const w0 = LAW.wEq(ch.q, LAW.p.slope);
		const wave = 2 * Math.PI * (seedWaves || 2);
		for (let i = 0; i < n; i++) {
			const u = i / (n - 1);
			ch.x[i] = x0 + (x1 - x0) * u + (seedAmp || 0) * Math.sin(u * wave);
			ch.y[i] = y0 + (y1 - y0) * u;
			ch.w[i] = w0;
			ch.m[i] = 0;
			ch.kLag[i] = 0;
		}
		ch.n = n;
		ch.L = 0;
		for (let i = 1; i < n; i++) ch.L += Math.hypot(ch.x[i] - ch.x[i - 1], ch.y[i] - ch.y[i - 1]);
		ch.L0 = ch.L;
		CURVE.measure(ch);
		return ch;
	},

	// Hydraulic geometry rescales the wet width when discharge changes; erosion remains
	// cumulative between changes, so reducing Q does not reset a channel's widening history.
	setQ(ch, q) {
		if (q === ch.q) return;
		const slope = LAW.p.slope;
		const scale = LAW.wEq(q, slope) / LAW.wEq(ch.q, slope);
		for (let i = 0; i < ch.n; i++) ch.w[i] *= scale;
		ch.q = q;
		CURVE.measure(ch);
	},

	step(ch) {
		const o = CURVE.opts;
		const n = ch.n;
		if (n < 8) return;
		const x = ch.x, y = ch.y, w = ch.w, m = ch.m;
		const hd = ch.hd, kap = ch.kap, kLag = ch.kLag, kTmp = ch.kTmp;
		const resist = o.resist;
		const ds = ch.L / (n - 1);
		const d = LAW.depth(ch.q);
		const wEq = LAW.wEq(ch.q, LAW.p.slope);
		const lagC = 1 - Math.exp(-ds / (o.lagW * wEq));
		const kWin = Math.max(1, Math.round(o.winW * wEq / ds));

		for (let i = 1; i < n - 1; i++) hd[i] = Math.atan2(y[i + 1] - y[i - 1], x[i + 1] - x[i - 1]);
		hd[0] = hd[1];
		hd[n - 1] = hd[n - 2];
		for (let i = 1; i < n - 1; i++) kap[i] = LAW.wrap(hd[i + 1] - hd[i - 1]) / (2 * ds);
		kap[0] = kap[1];
		kap[n - 1] = kap[n - 2];

		// causal lag downstream: peak bank cut sits behind the apex, bends travel downstream.
		// centered box average afterwards: non-local bend measurement, suppresses grid sawtooth
		let kg = kap[0];
		for (let i = 0; i < n; i++) {
			kg += (kap[i] - kg) * lagC;
			kTmp[i] = kg;
		}
		CURVE.boxAvg(kTmp, kLag, n, kWin);

		let sumE = 0, sumD = 0;
		for (let i = 2; i < n - 1; i++) {
			const wi = w[i];
			const speedNorm = LAW.speedNorm(ch.q, wi);
			const j0 = i - kWin < 1 ? 1 : i - kWin;
			const j1 = i + kWin > n - 2 ? n - 2 : i + kWin;
			const turn = Math.abs(LAW.wrap(hd[j1] - hd[j0])) * 180 / Math.PI;
			const gain = LAW.turnGain(turn);
			const availRate = m[i] / (d * o.dt);
			const kappa = kLag[i];
			const hx = -Math.sin(hd[i]), hy = Math.cos(hd[i]);
			const outerLeft = kappa < 0;
			let rOut = 1, rIn = 1;
			if (resist) {
				const t = outerLeft ? 1 : -1;
				rOut = resist(x[i] + hx * t * 0.5 * wi, y[i] + hy * t * 0.5 * wi);
				rIn = resist(x[i] - hx * t * 0.5 * wi, y[i] - hy * t * 0.5 * wi);
			}
			const r = LAW.section(speedNorm, kappa, availRate);
			const eOut = r.eOut * gain * o.dt * rOut;
			const eIn = r.eIn * gain * o.dt;
			const dOut = r.dOut * gain * o.dt;
			const dIn = r.dIn * gain * o.dt * rIn;
			sumE += (eOut + eIn) * d;
			sumD += (dOut + dIn) * d;
			// Width has no target or positive floor; zero is only the bank-contact state.
			const dl = outerLeft ? eOut - dOut : eIn - dIn;
			const dr = outerLeft ? eIn - dIn : eOut - dOut;
			x[i] += hx * 0.5 * (dl - dr);
			y[i] += hy * 0.5 * (dl - dr);
			w[i] = Math.max(0, wi + dl + dr);
			m[i] = Math.max(0, m[i] + ((eOut + eIn) - (dOut + dIn)) * d);
		}
		ch.t += o.dt;
		ch.steps++;
		ch.sumEro += sumE;
		ch.sumDep += sumD;

		CURVE.advect(ch, ds, d, wEq);
		CURVE.relax(ch);
		CURVE.resample(ch);
		if (o.cutoffEvery > 0 && ch.steps % o.cutoffEvery === 0) CURVE.cutoffs(ch);
		CURVE.measure(ch);
	},

	// flux-form upwind, sub-cycled to true transport speed. segment 1 is the ghost cell holding
	// the source feed; injection that later reaches segment 2 is the ledger's income.
	advect(ch, ds, d, wEq) {
		const p = LAW.p;
		const o = CURVE.opts;
		const n = ch.n;
		const w = ch.w, m = ch.m, flux = ch.flux;
		const feed = p.supply * LAW.capacity(1) * w[1] * d;
		const vAdv = ch.q / (wEq * d);
		const nSub = Math.max(1, Math.ceil(vAdv * o.dt / ds / 0.9));
		const sub = o.dt / nSub;
		let out = 0;
		for (let k = 0; k < nSub; k++) {
			// refill the ghost so every substep injects exactly feed through segment 1's edge
			m[1] = feed;
			for (let i = 1; i < n; i++) flux[i] = Math.min(0.9, ch.q / (w[i] * d) * sub / ds) * m[i];
			// The source and every segment transfer the same density-sum unit.
			ch.sumIn += flux[1];
			// Flux moves that unit between sections; no ledger term is converted by ds.
			for (let i = n - 1; i > 1; i--) m[i] += flux[i - 1] - flux[i];
			out += flux[n - 1];
		}
		ch.sumOut += Math.max(0, out);
		m[0] = 0;
	},

	// one explicit diffusion sweep: migration is anti-diffusive, this is the stabilizer.
	// stable only for k <= 0.25; migration needs k >= migK*w^2/ds^2 (see findings)
	relax(ch) {
		const n = ch.n;
		if (n < 3) return;
		const k = LAW.p.smoothK;
		const x = ch.x, y = ch.y;
		const xs = ch.xs, ys = ch.ys;
		xs[0] = x[0];
		ys[0] = y[0];
		xs[n - 1] = x[n - 1];
		ys[n - 1] = y[n - 1];
		for (let i = 1; i < n - 1; i++) {
			xs[i] = x[i] + k * (x[i + 1] - 2 * x[i] + x[i - 1]);
			ys[i] = y[i] + k * (y[i + 1] - 2 * y[i] + y[i - 1]);
		}
		x.set(xs.subarray(0, n));
		y.set(ys.subarray(0, n));
	},

	boxAvg(src, dst, n, r) {
		let sum = 0;
		let lo = 0;
		let hi = 0;
		for (let i = 0; i < n; i++) {
			const r0 = i - r < 0 ? 0 : i - r;
			const r1 = i + r > n - 1 ? n - 1 : i + r;
			while (hi <= r1) { sum += src[hi]; hi++; }
			while (lo < r0) { sum -= src[lo]; lo++; }
			dst[i] = sum / (hi - lo);
		}
	},

	// constant-ds resample: meandering must not inflate the grid step, so n follows L
	resample(ch) {
		const o = CURVE.opts;
		const N = ch.n;
		const x = ch.x, y = ch.y, w = ch.w, m = ch.m;
		const xs = ch.xs, ys = ch.ys, ws = ch.ws, ms = ch.ms;
		// re-measure the polyline: the previous step moved points, ch.L may be stale
		let L = 0;
		for (let i = 1; i < N; i++) L += Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
		L = Math.max(L, 1e-9);
		const n = Math.min(ch.nmax, Math.max(8, Math.round(L / o.ds) + 1));
		const oldDs = L / Math.max(1, N - 1);
		ch.L = L;
		ch.dsGrid = oldDs;
		if (n === ch.n) return;
		let oldTotal = 0;
		for (let i = 2; i < N; i++) oldTotal += m[i];
		const ds = L / (n - 1);
		let j = 1;
		let s0 = 0;
		let s1 = Math.hypot(x[1] - x[0], y[1] - y[0]);
		for (let i = 0; i < n; i++) {
			const s = i * ds;
			while (j < N - 1 && s1 < s) {
				j++;
				s0 = s1;
				s1 += Math.hypot(x[j] - x[j - 1], y[j] - y[j - 1]);
			}
			const f = (s - s0) / Math.max(1e-12, s1 - s0);
			xs[i] = x[j - 1] + (x[j] - x[j - 1]) * f;
			ys[i] = y[j - 1] + (y[j] - y[j - 1]) * f;
			ws[i] = w[j - 1] + (w[j] - w[j - 1]) * f;
			ms[i] = m[j - 1] + (m[j] - m[j - 1]) * f;
		}
		xs[0] = x[0];
		ys[0] = y[0];
		xs[n - 1] = x[N - 1];
		ys[n - 1] = y[N - 1];
		x.set(xs.subarray(0, n));
		y.set(ys.subarray(0, n));
		w.set(ws.subarray(0, n));
		// Interpolation changes the density sum slightly, so restore the measured sum.
		let newTotal = 0;
		for (let i = 2; i < n; i++) newTotal += ms[i];
		const scale = newTotal > 1e-12 ? oldTotal / newTotal : 1;
		for (let i = 0; i < n; i++) ms[i] *= scale;
		m.set(ms.subarray(0, n));
		ch.n = n;
		ch.dsGrid = ds;
	},

	// neck cutoff: points far apart along the arc but close in space. local window keeps this
	// O(n * window / ds) per sweep instead of O(n^2)
	cutoffs(ch) {
		const o = CURVE.opts;
		const n = ch.n;
		if (n < 24) return;
		const x = ch.x, y = ch.y, w = ch.w;
		const ds = ch.L / (n - 1);
		const skip = Math.max(4, Math.round(4 * w[(n / 2) | 0] / ds));
		for (let i = 2; i < n - skip - 4; i++) {
			const gap = o.cutoffK * 0.5 * (w[i] + w[i + skip]);
			let best = gap * gap;
			let bj = -1;
			const jEnd = Math.min(n - 3, i + 4 * skip);
			for (let j = i + skip; j < jEnd; j++) {
				const dx = x[j] - x[i], dy = y[j] - y[i];
				const d2 = dx * dx + dy * dy;
				if (d2 < best) { best = d2; bj = j; }
			}
			if (bj < 0) continue;
			CURVE.splice(ch, i, bj);
			ch.cuts++;
			return;
		}
	},

	// a cutoff retires the severed loop along with the sediment it held
	splice(ch, i, j) {
		const n = ch.n;
		const x = ch.x, y = ch.y, w = ch.w, m = ch.m;
		const pts = [];
		let mass = 0;
		for (let k = i; k <= j; k++) { pts.push(x[k], y[k], w[k]); mass += m[k]; }
		ch.sumRetired += mass;
		ch.oxbows.push({ t: ch.t, pts });
		let len = 0;
		for (let k = j; k < n; k++, len++) {
			x[i + len] = x[k];
			y[i + len] = y[k];
			w[i + len] = w[k];
			m[i + len] = m[k];
		}
		ch.n = i + len;
		ch.L = 0;
		for (let k = 1; k < ch.n; k++) ch.L += Math.hypot(x[k] - x[k - 1], y[k] - y[k - 1]);
	},

	measure(ch) {
		const n = ch.n;
		const x = ch.x, y = ch.y, w = ch.w;
		const st = ch.stat;
		const vEq = LAW.vEq(ch.q, LAW.p.slope);
		const vRef = LAW.vEq(LAW.p.qRef, LAW.p.slope);
		st.t = ch.t;
		st.steps = ch.steps;
		st.cuts = ch.cuts;
		let wm = 0, sus = 0, speedSum = 0;
		// ledger works in density-sum units: resample preserves this exactly
		for (let i = 0; i < n; i++) {
			wm += w[i];
			speedSum += LAW.speed(ch.q, w[i]);
			if (i !== 1) sus += ch.m[i];
		}
		wm /= n;
		const ax = x[0], ay = y[0];
		const bx = x[n - 1] - ax, by = y[n - 1] - ay;
		const cl = Math.max(1e-9, Math.hypot(bx, by));
		let sy = 0, sw = 0, km = 0;
		for (let i = 0; i < n; i++) {
			const dist = ((x[i] - ax) * by - (y[i] - ay) * bx) / cl;
			sy += dist * dist;
			sw += (w[i] - wm) ** 2;
			const a = Math.abs(ch.kLag[i]);
			if (a > km) km = a;
		}
		let cross = 0;
		for (let i = 1; i < n; i++) if ((ch.kLag[i] > 0) !== (ch.kLag[i - 1] > 0)) cross++;
		st.amp = Math.sqrt(sy / n);
		st.wMean = wm;
		st.wStd = Math.sqrt(sw / n);
		st.vMean = speedSum / n / vEq;
		st.speedMean = speedSum / n / vRef;
		st.kMax = km;
		st.lam = cross > 0 ? (2 * ch.L) / cross : 0;
		st.sin = ch.L0 ? ch.L / ch.L0 : 1;
		const income = ch.sumEro + ch.sumIn;
		st.residual = income - ch.sumDep - ch.sumOut - sus - ch.sumRetired;
		st.drift = Math.abs(st.residual) / Math.max(1e-9, income);
	}
};

if (typeof module !== 'undefined') module.exports = CURVE;
