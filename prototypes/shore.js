// owns: two shore curves, resampling, section displacements, and neck cutoff candidates
// edit for: shore state, hydraulic scaling, geometry retries, neck splices, reach slices

var SHORE = {
	opts: { ds: 0.5, dt: 0.5, window: 64, retries: 3, lagW: 2, winW: 4, cutoffK: 1.1, neckEndMargin: 8, resist: null, commonSmooth: 1 },

	create(nmax, q = 20) {
		nmax = Math.max(2, Math.floor(nmax) || 2);
		return {
			nmax, q, ln: 0, rn: 0, n: 0, nextLN: 0, nextRN: 0, t: 0, steps: 0, rejected: 0, retries: 0, rejectedQ: 0,
			lx: new Float64Array(nmax), ly: new Float64Array(nmax), rx: new Float64Array(nmax), ry: new Float64Array(nmax),
			nextLX: new Float64Array(nmax), nextLY: new Float64Array(nmax), nextRX: new Float64Array(nmax), nextRY: new Float64Array(nmax),
			tmpLX: new Float64Array(nmax), tmpLY: new Float64Array(nmax), tmpRX: new Float64Array(nmax), tmpRY: new Float64Array(nmax),
			leftArc: new Float64Array(nmax), rightArc: new Float64Array(nmax),
			hd: new Float64Array(nmax), kap: new Float64Array(nmax), kLag: new Float64Array(nmax), kTmp: new Float64Array(nmax),
			leftDx: new Float64Array(nmax), leftDy: new Float64Array(nmax), rightDx: new Float64Array(nmax), rightDy: new Float64Array(nmax),
			eroAmt: new Float64Array(nmax), depAmt: new Float64Array(nmax),
			commonDx: new Float64Array(nmax), commonDy: new Float64Array(nmax),
			spine: SPINE.create(nmax), trial: SPINE.create(nmax), kWin: 1, kValid: false,
			ero: 0, dep: 0, sumEro: 0, sumDep: 0,
			neck: { i: -1, j: -1, gap: Infinity },
			stat: { wMean: 0, wStd: 0, speedMean: 0, vMean: 0, kMax: 0, amp: 0, L: 0, rejected: 0 }
		};
	},

	copy(x, y, n, outX, outY) {
		for (let i = 0; i < n; i++) { outX[i] = x[i]; outY[i] = y[i]; }
	},

	commit(sh, ln, rn) {
		SHORE.copy(sh.nextLX, sh.nextLY, ln, sh.lx, sh.ly);
		SHORE.copy(sh.nextRX, sh.nextRY, rn, sh.rx, sh.ry);
		sh.ln = ln; sh.rn = rn;
		const old = sh.spine;
		sh.spine = sh.trial; sh.trial = old; sh.n = sh.spine.n; sh.kValid = false;
		SPINE.bind(sh.spine, sh.lx, sh.ly, ln, sh.rx, sh.ry, rn);
		SHORE.measure(sh);
	},

	pair(sh) {
		const n = SPINE.pair(sh.lx, sh.ly, sh.ln, sh.rx, sh.ry, sh.rn, sh.spine, SHORE.opts.window, SHORE.opts.ds);
		sh.n = n || sh.spine.n;
		if (n) SHORE.measure(sh);
		return n;
	},

	resampleLine(x, y, n, arc, outX, outY, capacity, ds) {
		if (n < 2 || n > capacity || !(ds > 0) || !Number.isFinite(ds)) return 0;
		const length = SPINE.arc(x, y, n, arc);
		if (!(length > 0)) return 0;
		const target = Math.min(capacity, Math.max(2, Math.round(length / ds) + 1));
		let j = 0;
		for (let i = 0; i < target; i++) {
			const s = i * length / (target - 1);
			while (j < n - 2 && arc[j + 1] < s) j++;
			const span = arc[j + 1] - arc[j];
			const f = span > 0 ? Math.max(0, Math.min(1, (s - arc[j]) / span)) : 0;
			outX[i] = x[j] + (x[j + 1] - x[j]) * f;
			outY[i] = y[j] + (y[j + 1] - y[j]) * f;
		}
		outX[0] = x[0]; outY[0] = y[0]; outX[target - 1] = x[n - 1]; outY[target - 1] = y[n - 1];
		return target;
	},

	resampleCandidate(sh, ln, rn) {
		const o = SHORE.opts;
		const nl = SHORE.resampleLine(sh.nextLX, sh.nextLY, ln, sh.leftArc, sh.tmpLX, sh.tmpLY, sh.nmax, o.ds);
		const nr = SHORE.resampleLine(sh.nextRX, sh.nextRY, rn, sh.rightArc, sh.tmpRX, sh.tmpRY, sh.nmax, o.ds);
		if (nl < 2 || nr < 2) return 0;
		SHORE.copy(sh.tmpLX, sh.tmpLY, nl, sh.nextLX, sh.nextLY);
		SHORE.copy(sh.tmpRX, sh.tmpRY, nr, sh.nextRX, sh.nextRY);
		sh.nextLN = nl; sh.nextRN = nr;
		return true;
	},

	validate(sh, ln, rn) {
		const n = SPINE.pair(sh.nextLX, sh.nextLY, ln, sh.nextRX, sh.nextRY, rn, sh.trial, SHORE.opts.window, SHORE.opts.ds);
		// Keep fixed source/outlet endpoints in the paired domain instead of silently shortening the reach.
		const end = SHORE.opts.window * 2 + 1;
		if (n < 2 || sh.trial.intersections || sh.trial.leftPos[0] > end || sh.trial.rightPos[0] > end) return 0;
		if (sh.trial.leftPos[n - 1] < ln - 1 - end || sh.trial.rightPos[n - 1] < rn - 1 - end) return 0;
		return n;
	},

	resample(sh) {
		SHORE.copy(sh.lx, sh.ly, sh.ln, sh.nextLX, sh.nextLY);
		SHORE.copy(sh.rx, sh.ry, sh.rn, sh.nextRX, sh.nextRY);
		if (!SHORE.resampleCandidate(sh, sh.ln, sh.rn)) return 0;
		if (!SHORE.validate(sh, sh.nextLN, sh.nextRN)) return 0;
		SHORE.commit(sh, sh.nextLN, sh.nextRN);
		return sh.n;
	},

	fromCenterline(sh, x, y, w, n) {
		if (!SPINE.fromCenterline(x, y, w, n, sh.nextLX, sh.nextLY, sh.nextRX, sh.nextRY, sh.nmax)) return 0;
		if (!SHORE.validate(sh, n, n)) return 0;
		SHORE.commit(sh, n, n);
		return sh.n;
	},

	initLine(sh, x0, y0, x1, y1, width, seedAmp = 0, seedWaves = 2) {
		const len = Math.hypot(x1 - x0, y1 - y0);
		if (!(len > 0)) return 0;
		const n = Math.min(sh.nmax, Math.max(2, Math.round(len / SHORE.opts.ds) + 1));
		const w = width === undefined && typeof LAW !== 'undefined' ? LAW.wEq(sh.q, LAW.p.slope) : width;
		if (!(w > 0) || !Number.isFinite(w)) return 0;
		const wave = 2 * Math.PI * seedWaves, nx = (y1 - y0) / len, ny = -(x1 - x0) / len;
		for (let i = 0; i < n; i++) {
			const u = i / (n - 1), offset = seedAmp * Math.sin(u * wave);
			sh.tmpLX[i] = x0 + (x1 - x0) * u + nx * offset;
			sh.tmpLY[i] = y0 + (y1 - y0) * u + ny * offset;
		}
		if (!SPINE.fromCenterline(sh.tmpLX, sh.tmpLY, w, n, sh.nextLX, sh.nextLY, sh.nextRX, sh.nextRY, sh.nmax)) return 0;
		if (!SHORE.resampleCandidate(sh, n, n) || !SHORE.validate(sh, sh.nextLN, sh.nextRN)) return 0;
		SHORE.commit(sh, sh.nextLN, sh.nextRN);
		sh.t = 0; sh.steps = 0; sh.rejected = 0; sh.retries = 0; sh.rejectedQ = 0;
		sh.ero = 0; sh.dep = 0; sh.sumEro = 0; sh.sumDep = 0; sh.stat.rejected = 0;
		sh.eroAmt.fill(0); sh.depAmt.fill(0);
		return sh.n;
	},

	setQ(sh, q) {
		if (q === sh.q) return true;
		if (!(q > 0) || !Number.isFinite(q) || !(sh.q > 0) || !sh.spine.valid || typeof LAW === 'undefined') { sh.rejectedQ++; return false; }
		const scale = LAW.wEq(q, LAW.p.slope) / LAW.wEq(sh.q, LAW.p.slope);
		if (!SPINE.scaleWidth(sh.spine, sh.lx, sh.ly, sh.ln, sh.rx, sh.ry, sh.rn, scale, sh.nextLX, sh.nextLY, sh.nextRX, sh.nextRY) || !SHORE.validate(sh, sh.ln, sh.rn)) { sh.rejectedQ++; return false; }
		SHORE.commit(sh, sh.ln, sh.rn);
		sh.q = q;
		SHORE.measure(sh);
		return true;
	},

	boxAvg(src, dst, n, r) {
		let sum = 0, lo = 0, hi = 0;
		for (let i = 0; i < n; i++) {
			const a = Math.max(0, i - r), b = Math.min(n - 1, i + r);
			while (hi <= b) sum += src[hi++];
			while (lo < a) sum -= src[lo++];
			dst[i] = sum / (hi - lo);
		}
	},

	curvature(sh) {
		const s = sh.spine, n = s.n, o = SHORE.opts;
		if (n < 3 || !(s.ds > 0)) return 0;
		for (let i = 1; i < n - 1; i++) sh.hd[i] = Math.atan2(s.y[i + 1] - s.y[i - 1], s.x[i + 1] - s.x[i - 1]);
		sh.hd[0] = sh.hd[1]; sh.hd[n - 1] = sh.hd[n - 2];
		for (let i = 1; i < n - 1; i++) sh.kap[i] = LAW.wrap(sh.hd[i + 1] - sh.hd[i - 1]) / (2 * s.ds);
		sh.kap[0] = sh.kap[1]; sh.kap[n - 1] = sh.kap[n - 2];
		const wEq = LAW.wEq(sh.q, LAW.p.slope);
		const lag = 1 - Math.exp(-s.ds / (o.lagW * wEq));
		sh.kWin = Math.max(1, Math.round(o.winW * wEq / s.ds));
		let k = sh.kap[0];
		for (let i = 0; i < n; i++) { k += (sh.kap[i] - k) * lag; sh.kTmp[i] = k; }
		SHORE.boxAvg(sh.kTmp, sh.kLag, n, sh.kWin);
		sh.kValid = true;
		let max = 0;
		for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(sh.kLag[i]));
		sh.stat.kMax = max;
		return n;
	},

	rates(sh, load) {
		const s = sh.spine, n = s.n, o = SHORE.opts;
		if (!SHORE.curvature(sh)) return false;
		const d = LAW.depth(sh.q), dt = o.dt;
		let sumE = 0, sumD = 0;
		for (let i = 0; i < n; i++) {
			sh.leftDx[i] = 0; sh.leftDy[i] = 0; sh.rightDx[i] = 0; sh.rightDy[i] = 0;
			sh.eroAmt[i] = 0; sh.depAmt[i] = 0;
			if (i < 2 || i >= n - 1) continue;
			const j0 = Math.max(1, i - sh.kWin), j1 = Math.min(n - 2, i + sh.kWin);
			const turn = Math.abs(LAW.wrap(sh.hd[j1] - sh.hd[j0])) * 180 / Math.PI;
			const gain = LAW.turnGain(turn);
			const avail = load && i < load.length ? load[i] / (d * dt) : 0;
			const r = LAW.section(LAW.speedNorm(sh.q, s.w[i]), sh.kLag[i], avail);
			const outerLeft = sh.kLag[i] < 0;
			let rOut = 1, rIn = 1;
			if (o.resist) {
				const lx = SPINE.at(sh.lx, sh.ln, s.leftPos[i]), ly = SPINE.at(sh.ly, sh.ln, s.leftPos[i]);
				const rx = SPINE.at(sh.rx, sh.rn, s.rightPos[i]), ry = SPINE.at(sh.ry, sh.rn, s.rightPos[i]);
				rOut = o.resist(outerLeft ? lx : rx, outerLeft ? ly : ry);
				rIn = o.resist(outerLeft ? rx : lx, outerLeft ? ry : ly);
			}
			const eOut = r.eOut * gain * dt * rOut, eIn = r.eIn * gain * dt;
			const dOut = r.dOut * gain * dt, dIn = r.dIn * gain * dt * rIn;
			const dl = outerLeft ? eOut - dOut : eIn - dIn;
			const dr = outerLeft ? eIn - dIn : eOut - dOut;
			const nx = -Math.sin(sh.hd[i]), ny = Math.cos(sh.hd[i]);
			sh.leftDx[i] = nx * dl; sh.leftDy[i] = ny * dl;
			sh.rightDx[i] = -nx * dr; sh.rightDy[i] = -ny * dr;
			sh.eroAmt[i] = (eOut + eIn) * d; sh.depAmt[i] = (dOut + dIn) * d;
			sumE += sh.eroAmt[i]; sumD += sh.depAmt[i];
		}
		// Filter only shared motion; the law's differential component still controls width.
		const smooth = o.commonSmooth;
		if (smooth > 0 && n > 4) {
			const commonX = sh.commonDx, commonY = sh.commonDy;
			for (let i = 0; i < n; i++) {
				commonX[i] = (sh.leftDx[i] + sh.rightDx[i]) * 0.5;
				commonY[i] = (sh.leftDy[i] + sh.rightDy[i]) * 0.5;
			}
			for (let i = 2; i < n - 2; i++) {
				const dx = smooth * (commonX[i - 1] - 2 * commonX[i] + commonX[i + 1]);
				const dy = smooth * (commonY[i - 1] - 2 * commonY[i] + commonY[i + 1]);
				sh.leftDx[i] += dx; sh.leftDy[i] += dy;
				sh.rightDx[i] += dx; sh.rightDy[i] += dy;
			}
		}
		sh.ero = sumE; sh.dep = sumD;
		return true;
	},

	step(sh, load) {
		if (!sh.spine.valid) { sh.rejected++; sh.stat.rejected = sh.rejected; return false; }
		if (!SHORE.rates(sh, load)) { sh.rejected++; sh.stat.rejected = sh.rejected; return false; }
		const n = sh.spine.n;
		let factor = 1;
		for (let attempt = 0; attempt <= SHORE.opts.retries; attempt++) {
			if (SPINE.move(sh.spine, sh.lx, sh.ly, sh.ln, sh.rx, sh.ry, sh.rn, sh.leftDx, sh.leftDy, sh.rightDx, sh.rightDy, factor, sh.nextLX, sh.nextLY, sh.nextRX, sh.nextRY)) {
				if (SHORE.resampleCandidate(sh, sh.ln, sh.rn) && SHORE.validate(sh, sh.nextLN, sh.nextRN)) {
					for (let i = 0; i < n; i++) { sh.eroAmt[i] *= factor; sh.depAmt[i] *= factor; }
					SHORE.commit(sh, sh.nextLN, sh.nextRN);
					sh.t += SHORE.opts.dt; sh.steps++; sh.retries = attempt;
					sh.ero *= factor; sh.dep *= factor; sh.sumEro += sh.ero; sh.sumDep += sh.dep;
					return true;
				}
			}
			factor *= 0.5;
		}
		for (let i = 0; i < n; i++) { sh.eroAmt[i] = 0; sh.depAmt[i] = 0; }
		sh.rejected++; sh.retries = SHORE.opts.retries + 1; sh.ero = 0; sh.dep = 0;
		sh.stat.rejected = sh.rejected;
		return false;
	},

	measure(sh) {
		const s = sh.spine, n = s.n, st = sh.stat;
		if (n < 1) return;
		let wm = 0, speed = 0, km = 0;
		for (let i = 0; i < n; i++) {
			wm += s.w[i];
			if (typeof LAW !== 'undefined') speed += LAW.speed(sh.q, s.w[i]);
			if (sh.kValid && i < sh.kLag.length) km = Math.max(km, Math.abs(sh.kLag[i]));
		}
		wm /= n;
		let sw = 0, amp = 0;
		const ax = s.x[0], ay = s.y[0], bx = s.x[n - 1] - ax, by = s.y[n - 1] - ay;
		const chord = Math.max(1e-12, Math.hypot(bx, by));
		for (let i = 0; i < n; i++) {
			sw += (s.w[i] - wm) ** 2;
			const dist = ((s.x[i] - ax) * by - (s.y[i] - ay) * bx) / chord;
			amp += dist * dist;
		}
		st.wMean = wm; st.wStd = Math.sqrt(sw / n); st.amp = Math.sqrt(amp / n); st.L = s.L; st.kMax = km; st.rejected = sh.rejected;
		if (typeof LAW !== 'undefined') {
			st.speedMean = speed / n / LAW.vEq(LAW.p.qRef, LAW.p.slope);
			st.vMean = speed / n / LAW.vEq(sh.q, LAW.p.slope);
		}
	},

	// A splice must keep the coverage the reach already had. Testing the spliced shores
	// against their own ends cannot catch this: a bridge across the neck shortens both
	// banks, so the dropped source-end sections look like they never existed.
	preserves(sh) {
		const s = sh.spine, t = sh.trial;
		if (t.leftPos[0] > s.leftPos[0] + SHORE.opts.ds || t.rightPos[0] > s.rightPos[0] + SHORE.opts.ds) return false;
		return t.leftPos[t.n - 1] >= s.leftPos[s.n - 1] - SHORE.opts.ds && t.rightPos[t.n - 1] >= s.rightPos[s.n - 1] - SHORE.opts.ds;
	},

	cutoffCandidate(sh, i, j) {
		const s = sh.spine;
		if (!s.valid || i < 2 || j <= i || j >= s.n - 1) return false;
		const n = i + 1 + s.n - j;
		if (n > sh.nmax) return false;
		let k = 0;
		for (let a = 0; a <= i; a++) {
			sh.tmpLX[k] = s.x[a]; sh.tmpLY[k] = s.y[a]; sh.trial.rawW[k++] = s.w[a];
		}
		for (let a = j; a < s.n; a++) {
			sh.tmpLX[k] = s.x[a]; sh.tmpLY[k] = s.y[a]; sh.trial.rawW[k++] = s.w[a];
		}
		if (!SPINE.fromCenterline(sh.tmpLX, sh.tmpLY, sh.trial.rawW, n, sh.nextLX, sh.nextLY, sh.nextRX, sh.nextRY, sh.nmax)) return false;
		if (!SHORE.resampleCandidate(sh, n, n)) return false;
		return !!SHORE.validate(sh, sh.nextLN, sh.nextRN) && SHORE.preserves(sh);
	},

	// A neck joins limbs travelling either with the current (chute) or against it (oxbow),
	// so their tangents are parallel or anti-parallel. A pinch across unrelated bends meets
	// near right angles; bridging it would install a 90-degree corner in the channel.
	neckAngle(s, i, j) {
		const a = Math.max(0, i - 1), b = Math.min(s.n - 1, i + 1);
		const c = Math.max(0, j - 1), d = Math.min(s.n - 1, j + 1);
		const ti = Math.atan2(s.y[b] - s.y[a], s.x[b] - s.x[a]);
		const tj = Math.atan2(s.y[d] - s.y[c], s.x[d] - s.x[c]);
		return Math.abs(Math.cos(LAW.wrap(tj - ti)));
	},

	// A throat can meet one end, but a pair near both ends pinches the whole reach. For equal
	// gaps prefer the shorter loop so parallel limbs do not tie at the end of the reach.
	neckScan(sh) {
		const s = sh.spine, n = s.n, out = sh.neck;
		out.i = -1; out.j = -1; out.gap = Infinity;
		if (n < 24 || !(s.ds > 0)) return false;
		const skip = Math.max(4, Math.round(4 * s.w[(n / 2) | 0] / s.ds));
		const endMargin = SHORE.opts.neckEndMargin;
		for (let i = 0; i < n - skip - 4; i++) {
			for (let j = i + skip; j < Math.min(n - 3, i + 8 * skip); j++) {
				if (i < endMargin && j > n - 1 - endMargin) continue;
				const gap = Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i]);
				if (gap >= SHORE.opts.cutoffK * 0.5 * (s.w[i] + s.w[j])) continue;
				if (gap > out.gap + 1e-9) continue;
				if (Math.abs(gap - out.gap) <= 1e-9 && j - i >= out.j - out.i) continue;
				if (SHORE.neckAngle(s, i, j) < 0.5) continue;
				out.i = i; out.j = j; out.gap = gap;
			}
		}
		return out.i >= 0;
	},

	// A subset of a reach is the bank polylines between two spine sections. Rebuilding
	// those banks from the spine would drop shape the medial axis does not store.
	cutPoly(x, y, n, a, b, outX, outY, capacity) {
		if (!(b > a) || n < 2 || capacity < 2) return 0;
		const start = Math.max(0, Math.min(n - 1, a)), end = Math.max(0, Math.min(n - 1, b));
		if (!(end > start)) return 0;
		let k = 0;
		const push = (px, py) => {
			if (k >= capacity) return false;
			if (k > 0 && px === outX[k - 1] && py === outY[k - 1]) return true;
			outX[k] = px; outY[k] = py; k++;
			return true;
		};
		if (!push(SPINE.at(x, n, start), SPINE.at(y, n, start))) return 0;
		for (let i = Math.ceil(start - 1e-9); i <= Math.floor(end + 1e-9); i++) {
			if (i <= start + 1e-9 || i >= end - 1e-9 || i < 0 || i >= n) continue;
			if (!push(x[i], y[i])) return 0;
		}
		if (!push(SPINE.at(x, n, end), SPINE.at(y, n, end))) return 0;
		return k >= 2 ? k : 0;
	},

	// i1 === n-1 must resolve, not read past a shore that has come out longer than its spine.
	slice(src, i0, i1, dst) {
		const s = src.spine;
		if (!s.valid || i0 < 0 || i1 <= i0 || i1 > s.n - 1) return false;
		const l1 = i1 < s.n - 1 ? s.leftPos[i1] : src.ln - 1;
		const r1 = i1 < s.n - 1 ? s.rightPos[i1] : src.rn - 1;
		if (!(l1 > s.leftPos[i0]) || !(r1 > s.rightPos[i0])) return false;
		const ln = SHORE.cutPoly(src.lx, src.ly, src.ln, s.leftPos[i0], l1, dst.nextLX, dst.nextLY, dst.nmax);
		const rn = SHORE.cutPoly(src.rx, src.ry, src.rn, s.rightPos[i0], r1, dst.nextRX, dst.nextRY, dst.nmax);
		if (ln < 2 || rn < 2 || !SHORE.resampleCandidate(dst, ln, rn) || !SHORE.validate(dst, dst.nextLN, dst.nextRN)) return false;
		SHORE.commit(dst, dst.nextLN, dst.nextRN);
		dst.q = src.q;
		return true;
	},

	// Closest qualifying contact between two shore spines, or Infinity.
	pairGap(shA, shB, out) {
		const sA = shA.spine, sB = shB.spine;
		if (!sA.valid || !sB.valid) return Infinity;
		const nA = sA.n, nB = sB.n;
		let maxA = 0, maxB = 0;
		for (let i = 0; i < nA; i++) if (sA.w[i] > maxA) maxA = sA.w[i];
		for (let i = 0; i < nB; i++) if (sB.w[i] > maxB) maxB = sB.w[i];
		const band = SHORE.opts.cutoffK * 0.5 * (maxA + maxB);
		let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity;
		let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
		for (let i = 0; i < nA; i++) {
			if (sA.x[i] < ax0) ax0 = sA.x[i];
			if (sA.x[i] > ax1) ax1 = sA.x[i];
			if (sA.y[i] < ay0) ay0 = sA.y[i];
			if (sA.y[i] > ay1) ay1 = sA.y[i];
		}
		for (let i = 0; i < nB; i++) {
			if (sB.x[i] < bx0) bx0 = sB.x[i];
			if (sB.x[i] > bx1) bx1 = sB.x[i];
			if (sB.y[i] < by0) by0 = sB.y[i];
			if (sB.y[i] > by1) by1 = sB.y[i];
		}
		if (ax1 + band < bx0 || bx1 + band < ax0 || ay1 + band < by0 || by1 + band < ay0) return Infinity;
		const k2 = 0.25 * SHORE.opts.cutoffK * SHORE.opts.cutoffK;
		let bi = 0, bj = 0, bd = Infinity;
		for (let i = 0; i < nA; i++) {
			for (let j = 0; j < nB; j++) {
				const dx = sA.x[i] - sB.x[j], dy = sA.y[i] - sB.y[j];
				const d2 = dx * dx + dy * dy;
				if (d2 >= bd) continue;
				const dw = sA.w[i] + sB.w[j];
				if (d2 < k2 * dw * dw) { bd = d2; bi = i; bj = j; }
			}
		}
		if (bd === Infinity) return Infinity;
		out.i = bi; out.j = bj;
		return Math.sqrt(bd);
	}
};

if (typeof module !== 'undefined') module.exports = SHORE;
