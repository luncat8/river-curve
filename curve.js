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
};

if (typeof module !== 'undefined') module.exports = CURVE;
