// owns: one shore reach's suspended sediment — source feed, advection, ledger, retirement, slice transfer
// edit for: feed and flux form, spine-grid sediment remapping, ledger terms, graph inlet
//
// sediment lives on spine sections, in curve.js's density-sum unit:
// eroded + fed_in = deposited + exported + suspended + retired + sent. each step mutates
// sediment on the old spine, advects there, then remaps onto the committed spine
// and renormalizes the i>=2 sum, exactly as CURVE.resample does.
// a graph-bound reach (coupled) takes its inlet from pending and ignores LAW.p.supply.

var RIVER = {
	cutoffEvery: 0,
	create(nmax, q) {
		return {
			shore: SHORE.create(nmax, q),
			m: new Float64Array(nmax), mOld: new Float64Array(nmax),
			wOld: new Float64Array(nmax), flux: new Float64Array(nmax),
			arcOld: new Float64Array(nmax), arcNew: new Float64Array(nmax),
			sumIn: 0, sumOut: 0, sumRetired: 0, sumSent: 0, pending: 0, coupled: false,
			faceId: -1, inV: -1, outV: -1, loop: false,
			stat: { suspended: 0, residual: 0, drift: 0 }
		};
	},

	initLine(reach, x0, y0, x1, y1, width, seedAmp, seedWaves) {
		if (!SHORE.initLine(reach.shore, x0, y0, x1, y1, width, seedAmp, seedWaves)) return 0;
		reach.m.fill(0); reach.sumIn = 0; reach.sumOut = 0; reach.sumRetired = 0; reach.sumSent = 0; reach.pending = 0;
		reach.faceId = -1;
		RIVER.measure(reach);
		return reach.shore.n;
	},

	setQ(reach, q) {
		if (!SHORE.setQ(reach.shore, q)) return false;
		RIVER.measure(reach);
		return true;
	},

	bindFace(reach, face) {
		if (!face) { reach.faceId = -1; return false; }
		reach.faceId = face.id;
		face.reach = reach;
		if (face.q > 0 && face.q !== reach.shore.q) RIVER.setQ(reach, face.q);
		return true;
	},

	measure(reach) {
		const sh = reach.shore, n = sh.spine.n, m = reach.m, st = reach.stat;
		let sus = 0;
		for (let i = 0; i < n; i++) if (i !== 1) sus += m[i];
		const income = sh.sumEro + reach.sumIn;
		st.suspended = sus;
		st.residual = income - sh.sumDep - reach.sumOut - sus - reach.sumRetired - reach.sumSent;
		st.drift = Math.abs(st.residual) / Math.max(1e-9, income);
		return st;
	},

	// interp src onto dst arc positions, then restore the measured i>=2 sum after interpolating
	remap(dst, dstArc, dstN, src, srcArc, srcN) {
		if (srcN < 2 || dstN < 1) return;
		let oldTotal = 0;
		for (let i = 2; i < srcN; i++) oldTotal += src[i];
		const srcL = srcArc[srcN - 1];
		let j = 1;
		for (let i = 0; i < dstN; i++) {
			const s = Math.min(dstArc[i], srcL);
			while (j < srcN - 1 && srcArc[j] < s) j++;
			const span = srcArc[j] - srcArc[j - 1];
			const f = span > 0 ? Math.max(0, Math.min(1, (s - srcArc[j - 1]) / span)) : 0;
			dst[i] = src[j - 1] + (src[j] - src[j - 1]) * f;
		}
		let newTotal = 0;
		for (let i = 2; i < dstN; i++) newTotal += dst[i];
		if (newTotal <= 1e-12 && oldTotal > 0 && dstN > 2) {
			for (let i = 2; i < dstN; i++) dst[i] = oldTotal / (dstN - 2);
			return;
		}
		const scale = newTotal > 1e-12 ? oldTotal / newTotal : 1;
		for (let i = 0; i < dstN; i++) dst[i] *= scale;
	},

	// flux-form upwind, sub-cycled to transport speed; segment 1 is the source ghost cell,
	// refilled each substep so flux[1] enters the ledger as income (as in CURVE.advect)
	advect(reach, m = reach.m, w = reach.shore.spine.w, ds = reach.shore.spine.ds, n = reach.shore.spine.n) {
		if (n < 2 || !(ds > 0)) return;
		const sh = reach.shore, p = LAW.p, dt = SHORE.opts.dt;
		const d = LAW.depth(sh.q), wEq = LAW.wEq(sh.q, p.slope);
		const feed = reach.coupled ? 0 : p.supply * LAW.capacity(1) * w[1] * d;
		const vAdv = sh.q / (wEq * d);
		const nSub = Math.max(1, Math.ceil(vAdv * dt / ds / 0.9));
		const sub = dt / nSub;
		const flux = reach.flux;
		let out = 0;
		for (let k = 0; k < nSub; k++) {
			m[1] = feed;
			for (let i = 1; i < n; i++) flux[i] = Math.min(0.9, sh.q / (w[i] * d) * sub / ds) * m[i];
			reach.sumIn += flux[1];
			for (let i = n - 1; i > 1; i--) m[i] += flux[i - 1] - flux[i];
			out += flux[n - 1];
		}
		reach.sumOut += Math.max(0, out);
		m[0] = 0;
	},

	// Failed geometry still keeps the inlet, or the upstream export would vanish.
	hold(reach, amount) {
		if (!(amount > 0)) return 0;
		if (!(reach.shore.spine.n > 2)) { reach.pending += amount; return 0; }
		reach.m[2] += amount;
		reach.sumIn += amount;
		RIVER.measure(reach);
		return amount;
	},

	step(reach) {
		const pending = reach.coupled ? reach.pending || 0 : 0;
		reach.pending = 0;
		const sh = reach.shore, s = sh.spine, m = reach.m, mOld = reach.mOld;
		const ready = s.valid && s.n >= 3;
		let n0 = 0, ds0 = 0;
		if (ready) {
			n0 = s.n; ds0 = s.ds;
			for (let i = 0; i < n0; i++) { reach.wOld[i] = s.w[i]; mOld[i] = m[i]; }
			SPINE.arc(s.x, s.y, n0, reach.arcOld);
		}
		if (!SHORE.step(sh, m)) {
			if (pending > 0) RIVER.hold(reach, pending);
			return false;
		}
		for (let i = 2; i < n0; i++) mOld[i] = Math.max(0, mOld[i] + sh.eroAmt[i] - sh.depAmt[i]);
		if (pending > 0 && n0 > 2) { mOld[2] += pending; reach.sumIn += pending; }
		RIVER.advect(reach, mOld, reach.wOld, ds0, n0);
		const s1 = sh.spine;
		SPINE.arc(s1.x, s1.y, s1.n, reach.arcNew);
		RIVER.remap(m, reach.arcNew, s1.n, mOld, reach.arcOld, n0);
		m[0] = 0;
		// A graph-bound reach is cut by NODE.detach, which splits it at the throat; splicing one
		// spine would rejoin the two banks instead of letting the loop go.
		if (RIVER.cutoffEvery > 0 && !reach.coupled && sh.steps % RIVER.cutoffEvery === 0) RIVER.cutoff(reach);
		RIVER.measure(reach);
		return true;
	},

	cutoff(reach) {
		const sh = reach.shore, s = sh.spine;
		if (!SHORE.neckScan(sh)) return false;
		const i = sh.neck.i, j = sh.neck.j, n = s.n;
		if (!SHORE.cutoffCandidate(sh, i, j)) return false;
		SPINE.arc(s.x, s.y, n, reach.arcOld);
		const bridge = Math.hypot(s.x[j] - s.x[i], s.y[j] - s.y[i]);
		const removed = reach.arcOld[j] - reach.arcOld[i] - bridge;
		RIVER.retire(reach, i + 1, j - 1);
		let count = 0;
		for (let k = 0; k < n; k++) {
			if (k > i && k < j) continue;
			reach.mOld[count] = reach.m[k];
			reach.arcOld[count++] = reach.arcOld[k] - (k >= j ? removed : 0);
		}
		SHORE.commit(sh, sh.nextLN, sh.nextRN);
		SPINE.arc(sh.spine.x, sh.spine.y, sh.spine.n, reach.arcNew);
		RIVER.remap(reach.m, reach.arcNew, sh.spine.n, reach.mOld, reach.arcOld, count);
		reach.m[0] = 0;
		RIVER.measure(reach);
		return true;
	},

	// shore geometry was already converted and sumEro/sumDep copied (WATER.toShores);
	// this adopts the centerline's suspended sediment and remaining ledger terms
	adoptCenterline(reach, ch) {
		const sh = reach.shore;
		if (!sh.spine.valid || ch.n < 2 || ch.n > reach.m.length) return false;
		if (sh.q !== ch.q || sh.steps !== ch.steps) return false;
		for (let i = 0; i < ch.n; i++) reach.mOld[i] = ch.m[i];
		SPINE.arc(ch.x, ch.y, ch.n, reach.arcOld);
		SPINE.arc(sh.spine.x, sh.spine.y, sh.spine.n, reach.arcNew);
		RIVER.remap(reach.m, reach.arcNew, sh.spine.n, reach.mOld, reach.arcOld, ch.n);
		reach.m[0] = 0;
		reach.sumIn = ch.sumIn; reach.sumOut = ch.sumOut; reach.sumRetired = ch.sumRetired;
		RIVER.measure(reach);
		return true;
	},

	// Fold samples that land on the ghost cells into section 2, then restore `total`.
	lay(dst, dstArc, dstN, src, srcArc, srcN, total) {
		if (!(total > 0)) return true;
		if (dstN < 3) return false;
		if (srcN < 2 || !(dstArc[dstN - 1] > 0)) {
			for (let i = 2; i < dstN; i++) dst[i] = total / (dstN - 2);
			dst[0] = 0; dst[1] = 0;
			return true;
		}
		const srcL = srcArc[srcN - 1];
		let j = 1;
		for (let i = 0; i < dstN; i++) {
			const s = srcL > 0 ? Math.min(dstArc[i], srcL) : 0;
			while (j < srcN - 1 && srcArc[j] < s) j++;
			const span = srcArc[j] - srcArc[j - 1];
			const f = span > 0 ? Math.max(0, Math.min(1, (s - srcArc[j - 1]) / span)) : 0;
			dst[i] = src[j - 1] + (src[j] - src[j - 1]) * f;
		}
		// The renormalization below already lands `total` on i>=2, so folding the ghost samples into
		// section 2 would add the first interior section a second time.
		dst[0] = 0; dst[1] = 0;
		let sum = 0;
		for (let i = 2; i < dstN; i++) sum += dst[i];
		if (sum <= 1e-12) {
			for (let i = 2; i < dstN; i++) dst[i] = total / (dstN - 2);
			return true;
		}
		const scale = total / sum;
		for (let i = 2; i < dstN; i++) dst[i] *= scale;
		return true;
	},

	geometry(reach) {
		const sh = reach.shore, s = sh.spine;
		if (!s.valid || s.n < 2 || !(s.L > 0)) return null;
		let w = 0;
		for (let i = 0; i < s.n; i++) w += s.w[i];
		w /= s.n;
		const slope = reach.slope === undefined ? LAW.p.slope : reach.slope;
		const depth = LAW.depth(sh.q);
		if (!(w > 0) || !(depth > 0) || !Number.isFinite(slope)) return null;
		return { width: w, depth, slope, length: s.L };
	},

	copySlice(dst, src, i0, i1) {
		if (!SHORE.slice(src.shore, i0, i1, dst.shore)) return false;
		dst.shore.sumEro = 0; dst.shore.sumDep = 0;
		dst.sumIn = 0; dst.sumOut = 0; dst.sumRetired = 0; dst.sumSent = 0; dst.pending = 0;
		dst.m.fill(0);
		return true;
	},

	// Returns -1 without touching dst. The caller decides what a refused span means.
	place(dst, src, i0, i1, sedLo, sedHi) {
		const count = i1 - i0 + 1;
		if (count < 2 || !dst.shore.spine.valid) return -1;
		const tmpM = new Float64Array(count), tmpArc = new Float64Array(count);
		SPINE.arc(src.shore.spine.x, src.shore.spine.y, src.shore.spine.n, src.arcOld);
		const a0 = src.arcOld[i0];
		let total = 0;
		for (let i = 0; i < count; i++) {
			const si = i0 + i;
			tmpArc[i] = src.arcOld[si] - a0;
			const take = si >= 2 && si >= sedLo && si <= sedHi ? src.m[si] : 0;
			tmpM[i] = take;
			total += take;
		}
		SPINE.arc(dst.shore.spine.x, dst.shore.spine.y, dst.shore.spine.n, dst.arcNew);
		const old = dst.m.slice();
		if (!RIVER.lay(dst.m, dst.arcNew, dst.shore.spine.n, tmpM, tmpArc, count, total)) { dst.m.set(old); return -1; }
		dst.sumIn += total;
		dst.m[0] = 0;
		RIVER.measure(dst);
		return total;
	},

	take(reach, lo, hi) {
		const n = reach.shore.spine.n, m = reach.m;
		const a = Math.max(2, lo), b = Math.min(n - 1, hi);
		let sum = 0;
		if (a <= b) for (let k = a; k <= b; k++) { sum += m[k]; m[k] = 0; }
		reach.sumSent += sum;
		RIVER.measure(reach);
		return sum;
	},

	retire(reach, i, j) {
		const n = reach.shore.spine.n, m = reach.m;
		const lo = Math.max(2, Math.floor(i)), hi = Math.min(n - 1, Math.floor(j));
		let sum = 0;
		for (let k = lo; k <= hi; k++) { sum += m[k]; m[k] = 0; }
		reach.sumRetired += sum;
		RIVER.measure(reach);
		return sum;
	},

	splitAt(reach, at) {
		const s = reach.shore.spine;
		if (!s.valid || at < 1 || at > s.n - 2) return null;
		const up = RIVER.create(reach.shore.nmax, reach.shore.q);
		const down = RIVER.create(reach.shore.nmax, reach.shore.q);
		up.slope = reach.slope; down.slope = reach.slope;
		if (!RIVER.copySlice(up, reach, 0, at) || !RIVER.copySlice(down, reach, at, s.n - 1)) return null;
		const upIn = RIVER.place(up, reach, 0, at, 2, at - 1);
		const downIn = RIVER.place(down, reach, at, s.n - 1, Math.max(2, at), s.n - 1);
		if (upIn < 0 || downIn < 0) return null;
		RIVER.measure(reach);
		if (Math.abs(upIn + downIn - reach.stat.suspended) > 1e-6) return null;
		return { up, down };
	},

	cutAt(reach, i, j) {
		const s = reach.shore.spine, n = s.n;
		if (!s.valid || !(i >= 0) || !(j > i) || j >= n) return null;
		if (i < SHORE.opts.neckEndMargin && j > n - 1 - SHORE.opts.neckEndMargin) return null;
		const up = RIVER.create(reach.shore.nmax, reach.shore.q);
		const loop = RIVER.create(reach.shore.nmax, reach.shore.q);
		const down = RIVER.create(reach.shore.nmax, reach.shore.q);
		if (!RIVER.copySlice(up, reach, 0, i) || !RIVER.copySlice(loop, reach, i, j) || !RIVER.copySlice(down, reach, j, n - 1)) return null;
		const upIn = RIVER.place(up, reach, 0, i, 2, i - 1);
		const loopIn = RIVER.place(loop, reach, i, j, i, j - 1);
		const downIn = RIVER.place(down, reach, j, n - 1, Math.max(2, j), n - 1);
		if (upIn < 0 || loopIn < 0 || downIn < 0) return null;
		RIVER.measure(reach);
		if (Math.abs(upIn + loopIn + downIn - reach.stat.suspended) > 1e-6) return null;
		const slope = reach.slope === undefined ? LAW.p.slope : reach.slope;
		up.slope = slope; down.slope = slope; loop.slope = 0; loop.loop = true;
		return { up, loop, down };
	}
};

if (typeof module !== 'undefined') module.exports = RIVER;
