// owns: central-line reach geometry and sample initialization
// edit for: reach seeds, arc-length spacing, section footprints

const RIVER = {
	SAMPLE_SPACING: 4,
	WIDTH: 8,
	DEPTH: 0.05,
	DISCHARGE: 0.02,

	create(map) {
		const count = Math.floor((map.ny - 1) / RIVER.SAMPLE_SPACING) + 1;
		const samples = new Array(count);
		for (let i = 0; i < count; i++) {
			const y = i * (map.ny - 1) / (count - 1);
			const phase = y / map.ny * Math.PI * 3;
			const x = map.nx * 0.5 + Math.sin(phase) * map.nx * 0.08;
			samples[i] = {
				x,
				y,
				w: RIVER.WIDTH,
				d: RIVER.DEPTH,
				q: RIVER.DISCHARGE,
				s: 0,
				ds: 0,
				load: 0,
				speed: 0,
				kappa: 0,
			};
		}
		const reach = { samples };
		const river = { reaches: [reach] };
		CURVE.measureSpacing(samples);
		CURVE.updateCurvature(samples);
		LAW.updateReach(reach);
		return river;
	},
};

if (typeof module !== 'undefined') module.exports = RIVER;
