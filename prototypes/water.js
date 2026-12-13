// owns: engine step dispatch and centerline-to-shore state conversion
// edit for: active water solver routing and step handoff

var WATER = {
	step(engine, state, load) {
		if (engine === 'centerline') {
			CURVE.step(state);
			return true;
		}
		if (engine === 'shores') return SHORE.step(state, load);
		return false;
	},

	toShores(centerline, shores) {
		const n = SHORE.fromCenterline(shores, centerline.x, centerline.y, centerline.w, centerline.n);
		if (!n) return false;
		shores.q = centerline.q;
		shores.t = centerline.t;
		shores.steps = centerline.steps;
		shores.sumEro = centerline.sumEro;
		shores.sumDep = centerline.sumDep;
		return true;
	}
};

if (typeof module !== 'undefined') module.exports = WATER;
