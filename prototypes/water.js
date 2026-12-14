// owns: engine step dispatch and centerline-to-shore state conversion
// edit for: active water solver routing and step handoff

var WATER = {
	step(engine, state, load) {
		if (engine === 'centerline') {
			if (state && state.nodes) return NODE.step(state);
			CURVE.step(state);
			return true;
		}
		if (engine === 'shores') {
			if (state && state.verts) return FACES.step(state);
			if (state && state.shore) return RIVER.step(state);
			return SHORE.step(state, load);
		}
		if (engine === 'graph') return NODE.step(state);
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
	},

	toRiver(centerline, reach) {
		if (!WATER.toShores(centerline, reach.shore)) return false;
		return RIVER.adoptCenterline(reach, centerline);
	}
};

if (typeof module !== 'undefined') module.exports = WATER;
