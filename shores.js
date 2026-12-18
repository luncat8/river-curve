// owns: explicit two-bank geometry seeded from a live reach
// edit for: bank sampling, off-map closure and initial correspondence

const SHORE = {
	current: null,

	exitDistance(x, y, dx, dy, nx, ny, margin) {
		let distance = Infinity;
		if (dx < -1e-12) distance = Math.min(distance, (-margin - x) / dx);
		if (dx > 1e-12) distance = Math.min(distance, (nx - 1 + margin - x) / dx);
		if (dy < -1e-12) distance = Math.min(distance, (-margin - y) / dy);
		if (dy > 1e-12) distance = Math.min(distance, (ny - 1 + margin - y) / dy);
		return Number.isFinite(distance) && distance > 0 ? distance : 0;
	},

	seed(river, map) {
		const source = river && river.reaches;
		if (!source || !source.length || !map) {
			this.current = null;
			return null;
		}
		const reaches = [];
		for (let r = 0; r < source.length; r++) {
			const samples = source[r].samples;
			const n = samples.length;
			if (n < 2) continue;
			const count = n + 2;
			const leftX = new Float64Array(count);
			const leftY = new Float64Array(count);
			const rightX = new Float64Array(count);
			const rightY = new Float64Array(count);
			let margin = 2;
			for (let i = 0; i < n; i++) {
				const s = samples[i];
				const half = Math.max(0, s.w) * 0.5;
				if (half + 2 > margin) margin = half + 2;
				leftX[i + 1] = s.x - s.nx * half;
				leftY[i + 1] = s.y - s.ny * half;
				rightX[i + 1] = s.x + s.nx * half;
				rightY[i + 1] = s.y + s.ny * half;
			}
			const first = samples[0];
			const next = samples[Math.min(1, n - 1)];
			let tx0 = first.tx;
			let ty0 = first.ty;
			let len0 = Math.hypot(tx0, ty0);
			if (!(len0 > 1e-12)) {
				tx0 = next.x - first.x;
				ty0 = next.y - first.y;
				len0 = Math.hypot(tx0, ty0);
			}
			if (len0 > 1e-12) { tx0 /= len0; ty0 /= len0; }
			const last = samples[n - 1];
			const prev = samples[Math.max(0, n - 2)];
			let tx1 = last.tx;
			let ty1 = last.ty;
			let len1 = Math.hypot(tx1, ty1);
			if (!(len1 > 1e-12)) {
				tx1 = last.x - prev.x;
				ty1 = last.y - prev.y;
				len1 = Math.hypot(tx1, ty1);
			}
			if (len1 > 1e-12) { tx1 /= len1; ty1 /= len1; }
			const back = this.exitDistance(first.x, first.y, -tx0, -ty0, map.nx, map.ny, margin);
			const forward = this.exitDistance(last.x, last.y, tx1, ty1, map.nx, map.ny, margin);
			leftX[0] = leftX[1] - tx0 * back;
			leftY[0] = leftY[1] - ty0 * back;
			rightX[0] = rightX[1] - tx0 * back;
			rightY[0] = rightY[1] - ty0 * back;
			leftX[count - 1] = leftX[n] + tx1 * forward;
			leftY[count - 1] = leftY[n] + ty1 * forward;
			rightX[count - 1] = rightX[n] + tx1 * forward;
			rightY[count - 1] = rightY[n] + ty1 * forward;
			reaches.push({ id: source[r].id, leftX, leftY, rightX, rightY, n: count });
		}
		this.current = { reaches };
		return this.current;
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
