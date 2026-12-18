// owns: explicit two-bank geometry seeded from a live reach
// edit for: bank sampling and initial correspondence

const SHORE = {
	current: null,

	seed(river) {
		const source = river && river.reaches;
		if (!source || !source.length) {
			this.current = null;
			return null;
		}
		const reaches = [];
		for (let r = 0; r < source.length; r++) {
			const samples = source[r].samples;
			const n = samples.length;
			if (n < 2) continue;
			const leftX = new Float64Array(n);
			const leftY = new Float64Array(n);
			const rightX = new Float64Array(n);
			const rightY = new Float64Array(n);
			for (let i = 0; i < n; i++) {
				const s = samples[i];
				const half = Math.max(0, s.w) * 0.5;
				leftX[i] = s.x - s.nx * half;
				leftY[i] = s.y - s.ny * half;
				rightX[i] = s.x + s.nx * half;
				rightY[i] = s.y + s.ny * half;
			}
			reaches.push({ id: source[r].id, leftX, leftY, rightX, rightY, n });
		}
		this.current = { reaches };
		return this.current;
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
