// owns: arc-length reach samples and signed centerline curvature
// edit for: sampling, geometry measurements, curve resampling

const CURVE = {
	// The open outlet uses the last interval; isolated samples have no transport length.
	measureSpacing(samples) {
		let s = 0;
		for (let i = 0; i < samples.length; i++) {
			const a = samples[i];
			const b = samples[i + 1];
			a.s = s;
			a.ds = b ? Math.hypot(b.x - a.x, b.y - a.y) : i ? samples[i - 1].ds : 0;
			s += a.ds;
		}
	},

	// Unit tangents and left normals from central differences; a 1-2 sample curve has no bend but still a heading.
	updateNormals(samples) {
		const n = samples.length;
		for (let i = 0; i < n; i++) {
			const a = samples[i > 0 ? i - 1 : 0];
			const b = samples[i < n - 1 ? i + 1 : n - 1];
			let tx = b.x - a.x;
			let ty = b.y - a.y;
			const len = Math.hypot(tx, ty);
			if (len > 1e-12) {
				tx /= len;
				ty /= len;
			} else if (i > 0) {
				tx = samples[i - 1].tx;
				ty = samples[i - 1].ty;
			} else {
				tx = 0;
				ty = 1;
			}
			samples[i].tx = tx;
			samples[i].ty = ty;
			samples[i].nx = -ty;
			samples[i].ny = tx;
		}
		return samples;
	},

	// Three-point circumcircle curvature is signed and scales in inverse cell units.
	updateCurvature(samples) {
		const n = samples.length;
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			if (i === 0 || i === n - 1) {
				sample.kappa = 0;
				continue;
			}
			const a = samples[i - 1];
			const b = sample;
			const c = samples[i + 1];
			const abx = b.x - a.x;
			const aby = b.y - a.y;
			const bcx = c.x - b.x;
			const bcy = c.y - b.y;
			const acx = c.x - a.x;
			const acy = c.y - a.y;
			const ab = Math.hypot(abx, aby);
			const bc = Math.hypot(bcx, bcy);
			const ac = Math.hypot(acx, acy);
			const denominator = ab * bc * ac;
			sample.kappa = denominator > 1e-12 ? 2 * (abx * bcy - aby * bcx) / denominator : 0;
		}
		return samples;
	},

	// Causal downstream curvature lag: the peak bank cut lands just downstream of the apex, which
	// translates bends instead of growing them in place; alpha = ds / (2.5 w).
	lagCurvature(samples) {
		const n = samples.length;
		let lag = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			const width = s.w > 0 ? s.w : 1;
			const alpha = s.ds > 0 ? Math.min(1, s.ds / (2.5 * width)) : 1;
			lag += (s.kappa - lag) * alpha;
			s.kappaLag = lag;
		}
		return samples;
	},

	// Elastic banks: total signed turn over each same-sign run tapers the drive with (1-u)^2,
	// clamped to zero at the limit so it never recovers past its reference; straight runs keep gain 1.
	// 200° lets a natural bend grow to a horseshoe (a bed path's own S already turns 90-118°, which 100° stonewalled)
	TURN_MAX: 200 * Math.PI / 180,
	bendGains(samples, out) {
		const n = samples.length;
		let gains = out;
		if (!gains || gains.length < n) gains = new Float32Array(Math.max(n, 16));
		let runStart = 0;
		let runTurn = 0;
		let sign = 0;
		for (let i = 0; i <= n; i++) {
			const ds = i < n && samples[i].ds > 0 ? samples[i].ds : 0;
			const turn = i < n ? samples[i].kappa * ds : 0;
			const s = turn > 0 ? 1 : turn < 0 ? -1 : sign;
			if (i === n || (sign !== 0 && s !== sign)) {
				const u = Math.abs(runTurn) / CURVE.TURN_MAX;
				const gain = u < 1 ? (1 - u) * (1 - u) : 0;
				for (let k = runStart; k < i; k++) gains[k] = gain;
				runStart = i;
				runTurn = 0;
				sign = 0;
			}
			if (!sign && s) sign = s;
			if (s === sign) runTurn += turn;
		}
		return gains;
	},
};

if (typeof module !== 'undefined') module.exports = CURVE;
