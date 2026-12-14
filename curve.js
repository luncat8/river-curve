// owns: one curve's section series — arc length, curvature, causal lag, bend runs, displacement smoothing, resample, advection
// edit for: arc-length grid, curvature/lag formulas, smoothing kernel
const CURVE = {
	create(ds, cap) {
		const c = {
			n: 0,
			cap: cap || 512,
			ds: ds,
			length: 0,
			x: null, y: null, w: null, wRef: null, q: null, load: null,
			kappa: null, kappaS: null, klag: null, turn: null, runLen: null, gain: null,
			slope: null, v: null,
			fx: null, fy: null,
		};
		CURVE.ensureCap(c, c.cap);
		c.n = 0;
		return c;
	},
	ensureCap(c, n) {
		if (c.x && n <= c.cap) return;
		let cap = c.cap;
		while (cap < n) cap *= 2;
		c.cap = cap;
		const names = ['x', 'y', 'w', 'wRef', 'q', 'load', 'kappa', 'kappaS', 'klag', 'turn', 'runLen', 'gain', 'slope', 'v', 'fx', 'fy'];
		for (let k = 0; k < names.length; k++) c[names[k]] = CURVE.grow(c[names[k]], cap);
	},
	grow(arr, cap) {
		const next = new Float32Array(cap);
		if (arr) next.set(arr.subarray(0, Math.min(arr.length, cap)));
		return next;
	},
	setPoint(c, i, x, y, w, q, load) {
		if (i >= c.cap) CURVE.ensureCap(c, i + 1);
		c.x[i] = x;
		c.y[i] = y;
		c.w[i] = w || 0;
		c.q[i] = q || 0;
		c.load[i] = load || 0;
	},
	arcLength(c) {
		const n = c.n, x = c.x, y = c.y;
		let len = 0;
		for (let i = 1; i < n; i++) {
			const dx = x[i] - x[i - 1], dy = y[i] - y[i - 1];
			len += Math.sqrt(dx * dx + dy * dy);
		}
		c.length = len;
		return len;
	},
	// signed turning angle per arc length from neighbours; fewer than 3 samples has no bend
	curvature(c) {
		const n = c.n, x = c.x, y = c.y, k = c.kappa;
		if (n < 3) {
			for (let i = 0; i < n; i++) k[i] = 0;
			return;
		}
		for (let i = 0; i < n; i++) {
			const a = i > 0 ? i - 1 : 0;
			const b = i < n - 1 ? i + 1 : n - 1;
			const ax = x[i] - x[a], ay = y[i] - y[a];
			const bx = x[b] - x[i], by = y[b] - y[i];
			const la = Math.sqrt(ax * ax + ay * ay);
			const lb = Math.sqrt(bx * bx + by * by);
			if (!(la > 1e-9) || !(lb > 1e-9)) {
				k[i] = 0;
				continue;
			}
			const cross = (ax * by - ay * bx) / (la * lb);
			const dot = (ax * bx + ay * by) / (la * lb);
			const theta = Math.atan2(cross, dot);
			k[i] = theta / (0.5 * (la + lb));
		}
		k[0] = 0;
		k[n - 1] = 0;
	},
	// causal downstream exponential lag; L_lag = 2.5 * w per sample
	lag(c, lagWidths) {
		const n = c.n, k = c.kappa, out = c.klag, w = c.w, ds = c.ds;
		if (n === 0) return;
		out[0] = 0;
		for (let i = 1; i < n - 1; i++) {
			const lw = w[i] > 0 ? w[i] * (lagWidths || 2.5) : 0;
			const L = lw > ds ? lw : ds;
			const alpha = ds / (L + ds);
			out[i] = out[i - 1] + (k[i] - out[i - 1]) * alpha;
		}
		if (n > 1) out[n - 1] = 0;
	},
	// same-sign bend runs: total turn and run arc length, then tight-angle gain per sample
	bendRuns(c, rule, limitRad, peakRad, smoothRadius) {
		const n = c.n, k = c.kappa, s = c.kappaS, turn = c.turn, run = c.runLen, gain = c.gain;
		const R = smoothRadius === undefined ? 2 : smoothRadius;
		for (let i = 0; i < n; i++) {
			let sum = 0, cnt = 0;
			const a = i - R < 0 ? 0 : i - R;
			const b = i + R >= n ? n - 1 : i + R;
			for (let j = a; j <= b; j++) { sum += k[j]; cnt++; }
			s[i] = cnt > 0 ? sum / cnt : 0;
		}
		const eps = 1e-6;
		const ds = c.ds;
		let i = 0;
		while (i < n) {
			const sign = s[i] > eps ? 1 : s[i] < -eps ? -1 : 0;
			if (sign === 0) {
				turn[i] = 0;
				run[i] = 0;
				gain[i] = 1;
				i++;
				continue;
			}
			let j = i + 1;
			while (j < n) {
				const sj = s[j] > eps ? 1 : s[j] < -eps ? -1 : 0;
				if (sj !== sign) break;
				j++;
			}
			let total = 0;
			for (let m = i; m < j; m++) total += k[m] * ds;
			total = Math.abs(total);
			const len = (j - i) * ds;
			for (let m = i; m < j; m++) {
				turn[m] = total;
				run[m] = len;
				gain[m] = LAW.turnGain(total, rule, limitRad, peakRad);
			}
			i = j;
		}
	},
	normals(c) {
		const n = c.n, x = c.x, y = c.y, fx = c.fx, fy = c.fy;
		for (let i = 0; i < n; i++) {
			const a = i > 0 ? i - 1 : 0;
			const b = i < n - 1 ? i + 1 : n - 1;
			let tx = x[b] - x[a], ty = y[b] - y[a];
			const l = Math.sqrt(tx * tx + ty * ty);
			if (l > 1e-9) { tx /= l; ty /= l; } else { tx = 0; ty = 1; }
			fx[i] = tx;
			fy[i] = ty;
		}
	},
	_scratch: null,
	ensureScratch(n) {
		if (CURVE._scratch && CURVE._scratch.ax.length >= n) return CURVE._scratch;
		const cap = Math.max(256, n * 2);
		CURVE._scratch = {
			ax: new Float32Array(cap),
			ay: new Float32Array(cap),
			ox: new Float32Array(cap),
			oy: new Float32Array(cap),
			out: new Float32Array(cap),
			inn: new Float32Array(cap),
		};
		return CURVE._scratch;
	},
	// convex 3-point Laplacian smoothing of a displacement field, in place
	smoothField(dx, dy, n, alpha, passes) {
		if (n < 3 || passes <= 0) return;
		const sc = CURVE.ensureScratch(n);
		const sx = sc.ax, sy = sc.ay;
		for (let p = 0; p < passes; p++) {
			sx[0] = dx[0];
			sy[0] = dy[0];
			sx[n - 1] = dx[n - 1];
			sy[n - 1] = dy[n - 1];
			for (let i = 1; i < n - 1; i++) {
				sx[i] = (1 - 2 * alpha) * dx[i] + alpha * (dx[i - 1] + dx[i + 1]);
				sy[i] = (1 - 2 * alpha) * dy[i] + alpha * (dy[i - 1] + dy[i + 1]);
			}
			for (let i = 0; i < n; i++) {
				dx[i] = sx[i];
				dy[i] = sy[i];
			}
		}
	},
	// resample src into dst at constant ds by arc length; interpolate, then rescale mass total
	resample(src, dst, ds) {
		const n = src.n;
		dst.n = 0;
		if (n === 0) {
			dst.length = 0;
			return;
		}
		if (n === 1) {
			CURVE.setPoint(dst, 0, src.x[0], src.y[0], src.w[0], src.q[0], src.load[0]);
			dst.wRef[0] = src.wRef[0];
			dst.n = 1;
			dst.length = 0;
			return;
		}
		const len = CURVE.arcLength(src);
		const count = len > 1e-9 ? Math.max(2, Math.floor(len / ds + 0.5) + 1) : 2;
		CURVE.ensureCap(dst, count);
		dst.ds = ds;
		dst.length = len;
		const sx = src.x, sy = src.y, sw = src.w, sr = src.wRef, sq = src.q, sl = src.load;
		let seg = 0, segStart = 0;
		let segLen = Math.sqrt((sx[1] - sx[0]) ** 2 + (sy[1] - sy[0]) ** 2);
		let total = 0;
		for (let j = 0; j < count; j++) {
			const s = (j / (count - 1)) * len;
			while (seg + 1 < n - 1 && segLen > 0 && s > segStart + segLen) {
				segStart += segLen;
				seg++;
				segLen = Math.sqrt((sx[seg + 1] - sx[seg]) ** 2 + (sy[seg + 1] - sy[seg]) ** 2);
			}
			const a = seg, b = seg + 1 < n ? seg + 1 : n - 1;
			const t = segLen > 1e-9 ? Math.min(1, (s - segStart) / segLen) : 0;
			CURVE.setPoint(dst, j,
				sx[a] + (sx[b] - sx[a]) * t,
				sy[a] + (sy[b] - sy[a]) * t,
				sw[a] + (sw[b] - sw[a]) * t,
				sq[a] + (sq[b] - sq[a]) * t,
				sl[a] + (sl[b] - sl[a]) * t);
			dst.wRef[j] = sr[a] + (sr[b] - sr[a]) * t;
			total += dst.load[j];
		}
		dst.n = count;
		let oldMass = 0;
		for (let i = 0; i < n; i++) oldMass += sl[i];
		if (oldMass > 1e-12 && total > 1e-12) {
			const scale = oldMass / total;
			for (let j = 0; j < count; j++) dst.load[j] *= scale;
		}
	},
	totalMass(c) {
		const n = c.n, l = c.load;
		let s = 0;
		for (let i = 0; i < n; i++) s += l[i];
		return s;
	},
	// sender-side upwind advection sub-cycled to <= 0.9 ds per substep; returns mass exported past the last section
	advect(c, dt) {
		c.exported = 0;
		const n = c.n;
		if (n < 2 || !(dt > 0)) return 0;
		const ds = c.ds, v = c.v, load = c.load;
		const sc = CURVE.ensureScratch(n);
		const out = sc.out, inn = sc.inn;
		let vmax = 0;
		for (let i = 0; i < n; i++) if (v[i] > 0 && v[i] > vmax) vmax = v[i];
		if (!(vmax > 0)) return 0;
		const sub = Math.max(1, Math.ceil((vmax * dt) / (0.9 * ds)));
		const h = dt / sub;
		for (let k = 0; k < sub; k++) {
			for (let i = 0; i < n; i++) {
				const f = v[i] > 0 ? Math.min(1, (v[i] * h) / ds) : 0;
				out[i] = load[i] * f;
				inn[i] = i > 0 ? out[i - 1] : 0;
			}
			for (let i = 0; i < n; i++) load[i] = load[i] - out[i] + inn[i];
			c.exported += out[n - 1];
		}
		return c.exported;
	},
};

if (typeof module !== 'undefined' && module.exports) module.exports = CURVE;
