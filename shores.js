// owns: two-shore bank pair geometry — seed offset from a reach, shared stations, closed caps
// edit for: seed offset rules, sink extension, pair fields

const SHORES = {
	// one pair per world; stations pair left/right by construction until live correspondence lands
	pair: null,

	// banks are the wet region: offset each station by ±w/2 along the section normal,
	// then close the polygon at the source cap and at a sink cap past the bottom edge
	seed(reach, map) {
		const sm = reach && reach.samples;
		if (!sm || sm.length < 2 || !map) {
			SHORES.pair = null;
			return null;
		}
		const n = sm.length;
		const m = n + 1;
		const lx = new Float64Array(m);
		const ly = new Float64Array(m);
		const rx = new Float64Array(m);
		const ry = new Float64Array(m);
		const w = new Float64Array(m);
		const s = new Float64Array(m);
		let arc = 0;
		for (let i = 0; i < n; i++) {
			const a = i > 0 ? sm[i - 1] : sm[i];
			const b = i < n - 1 ? sm[i + 1] : sm[i];
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const len = Math.hypot(dx, dy);
			const tx = len > 1e-12 ? dx / len : 0;
			const ty = len > 1e-12 ? dy / len : 1;
			const half = sm[i].w * 0.5;
			lx[i] = sm[i].x - ty * half;
			ly[i] = sm[i].y + tx * half;
			rx[i] = sm[i].x + ty * half;
			ry[i] = sm[i].y - tx * half;
			if (i > 0) arc += Math.hypot(sm[i].x - sm[i - 1].x, sm[i].y - sm[i - 1].y);
			s[i] = arc;
			w[i] = Math.hypot(lx[i] - rx[i], ly[i] - ry[i]);
		}
		SHORES.extendSink(lx, ly, n, map);
		SHORES.extendSink(rx, ry, n, map);
		w[n] = Math.hypot(lx[n] - rx[n], ly[n] - ry[n]);
		s[n] = arc + Math.hypot(lx[n] - lx[n - 1], ly[n] - ly[n - 1]);
		SHORES.pair = { n: m, lx, ly, rx, ry, w, s };
		return SHORES.pair;
	},

	// the sink is out of the map: continue each bank along its end tangent until it crosses the bottom edge
	extendSink(x, y, n, map) {
		const dx = x[n - 1] - x[n - 2];
		const dy = y[n - 1] - y[n - 2];
		const len = Math.hypot(dx, dy);
		let tx = len > 1e-12 ? dx / len : 0;
		let ty = len > 1e-12 ? dy / len : 1;
		if (ty < 1e-6) { tx = 0; ty = 1; }
		const t = (map.ny - y[n - 1]) / ty;
		const ex = x[n - 1] + tx * t;
		x[n] = ex < 0 ? 0 : ex > map.nx - 1 ? map.nx - 1 : ex;
		y[n] = map.ny;
	},
};

if (typeof module !== 'undefined') module.exports = SHORES;
