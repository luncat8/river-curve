// owns: two-shore bank pair geometry and its flow body — seed offset, shared stations, closed caps
// edit for: seed offset rules, sink extension, pair fields, flow step

const SHORES = {
	// one pair per world; stations pair left/right by construction until live correspondence lands
	pair: null,
	// reach-shaped flow body on the paired sections: hydraulics reuse the shared section contracts
	flow: null,
	river: null,

	// banks are the wet region: offset each station by ±w/2 along the section normal,
	// then close the polygon at the source cap and at a sink cap past the bottom edge
	seed(reach, map) {
		const sm = reach && reach.samples;
		if (!sm || sm.length < 2 || !map) {
			SHORES.pair = null;
			SHORES.flow = null;
			SHORES.river = null;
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
		SHORES.seedFlow(sm, lx, ly, rx, ry, w, reach, map);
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

	// one section per station at the pair midpoint: shared seeding fills q/wRef, then bank
	// geometry overwrites the wet extent so width stays the pair's, not Manning's
	seedFlow(sm, lx, ly, rx, ry, w, reach, map) {
		const m = sm.length + 1;
		const samples = new Array(m);
		for (let i = 0; i < m; i++) {
			samples[i] = RIVER.section((lx[i] + rx[i]) * 0.5, (ly[i] + ry[i]) * 0.5);
		}
		const flow = { samples, roughness: RIVER.ROUGHNESS, discharge: reach.discharge, lastExport: 0, skipFootprints: true };
		RIVER.seedSections(map, flow);
		for (let i = 0; i < m; i++) samples[i].w = w[i];
		LAW.updateReach(flow);
		SHORES.flow = flow;
		SHORES.river = { reaches: [flow] };
	},

	setDischarge(q) {
		if (SHORES.flow) SHORES.flow.discharge = q > 0 ? q : 0;
	},

	// flow-only advance on the paired sections: shared waterline/slope/wave/advection with
	// bank-owned width; erosion and bank motion come with the shore-rate increment
	step(map, dt, opts) {
		const out = WATER.stepResult;
		out.eroded = 0;
		out.deposited = 0;
		out.exported = 0;
		out.recycled = 0;
		out.rejected = 0;
		out.moved = 0;
		const flow = SHORES.flow;
		if (!flow || !(dt > 0)) return out;
		const o = opts || WATER.defaults;
		const samples = flow.samples;
		const pair = SHORES.pair;
		RIVER.refresh(map, flow, false);
		for (let i = 0; i < samples.length; i++) samples[i].w = pair.w[i];
		if (!WATER.advectFlow(flow, dt)) LAW.updateReach(flow);
		for (let i = 0; i < samples.length; i++) samples[i].w = pair.w[i];
		LAW.updateReach(flow);
		const exported = WATER.advectReach(flow, dt);
		out.exported = exported;
		flow.lastExport = exported;
		const source = samples[0];
		const sourceCapacity = LAW.capacity(WATER.sectionLength(samples, 0), source.q);
		const sourceWant = o.recycle ? 0 : LAW.SOURCE_SEDIMENT * LAW.capacity(source.speed * dt, source.q);
		const sourceRoom = sourceCapacity - source.load;
		const input = sourceWant < sourceRoom ? sourceWant : sourceRoom;
		if (input > 0) {
			source.load += input;
			WATER.ledger.input += input;
		}
		const L = WATER.ledger;
		if (o.recycle) {
			WATER.feedSources(flow, exported, out);
			L.recycled += out.recycled;
		} else {
			L.exported += exported;
		}
		return out;
	},
};

if (typeof module !== 'undefined') module.exports = SHORES;
