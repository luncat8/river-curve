// owns: central-line reach seeding, live section metrics, bank footprints and topology cuts
// edit for: reach seeds, sample spacing, section footprints, width seeding, crossing resolution

const RIVER = {
	SAMPLE_SPACING: 2,
	DISCHARGE: 0.02,
	DEPTH: 0.05,
	ROUGHNESS: 0.04,
	DEFAULT_WIDTH: 8,
	SMOOTH_PASSES: 3,
	// the cut strip is the curve-adjacent half-cell per side; the fill strip sits one cell farther out
	STRIP_DEPTH: 0.5,
	// a reach with zero curvature can never erode: the seed gives the migration feedback one
	// long-wave bend. One cell, so the sampled centreline stays inside the dug trench disc
	// (bed.js WIDTH + banks): any wider and the waterline reads natural ground beside it
	SEED_AMPLITUDE: 1,
	SEED_WAVELENGTH: 96,
	FP_CAP: 64,
	MIGRATION_SMOOTH_PASSES: 2,
	// junction conductance prices every radian of turn in channel-widths of extra length:
	// form loss makes a curly branch resist more than a straight one of the same arc
	BEND_LOSS: 0.5,
	// reused so footprint rebuilds allocate nothing
	poly: new Float64Array(16),
	edge: new Float64Array(16),

	create(map, path) {
		RIVER.MAP_NX = map.nx;
		RIVER.MAP_NY = map.ny;
		RIVER.WRAP_X = !!map.wrapX;
		RIVER.WRAP_Y = !!map.wrapY;
		if (!path) path = RIVER.straightPath(map);
		const samples = RIVER.samplePath(map, path);
		const reach = { samples, path, roughness: RIVER.ROUGHNESS, discharge: RIVER.DISCHARGE, inletAt: 0 };
		if (samples.length) samples[0].inlet = true;
		RIVER.seedSections(map, reach);
		CURVE.updateCurvature(samples);
		LAW.updateReach(reach);
		return { reaches: [reach] };
	},

	clamp(value, max) {
		return value < 0 ? 0 : value > max ? max : value;
	},

	// live stations stay unwrapped on a wrapped axis and cross to the other side; the other axis keeps the border
	boundX(value) {
		return RIVER.WRAP_X ? value : RIVER.clamp(value, RIVER.MAP_NX - 1);
	},

	boundY(value) {
		return RIVER.WRAP_Y ? value : RIVER.clamp(value, RIVER.MAP_NY - 1);
	},

	straightPath(map) {
		const x = map.nx >> 1;
		const cells = new Int32Array(map.ny);
		for (let y = 0; y < map.ny; y++) cells[y] = x + y * map.nx;
		return cells;
	},

	// fixed arc spacing with pinned source/outlet; a few convex passes remove the cell staircase,
	// then the smoothed polyline is resampled so spacing stays uniform where smoothing pulled the corner in
	samplePath(map, path, meander = true) {
		const count = path.length;
		const px = new Float64Array(count);
		const py = new Float64Array(count);
		for (let k = 0; k < count; k++) {
			px[k] = path[k] % map.nx;
			py[k] = (path[k] / map.nx) | 0;
		}
		if (map.wrapX) for (let k = 1; k < count; k++) px[k] -= map.nx * Math.round((px[k] - px[k - 1]) / map.nx);
		if (map.wrapY) for (let k = 1; k < count; k++) py[k] -= map.ny * Math.round((py[k] - py[k - 1]) / map.ny);
		const raw = RIVER.resample(px, py, count);
		for (let pass = 0; pass < RIVER.SMOOTH_PASSES; pass++) {
			RIVER.smoothArray(raw.x);
			RIVER.smoothArray(raw.y);
		}
		const fixed = RIVER.resample(raw.x, raw.y, raw.n);
		const seeded = meander ? RIVER.seedMeander(fixed) : fixed;
		const samples = new Array(seeded.n);
		for (let i = 0; i < seeded.n; i++) samples[i] = RIVER.section(seeded.x[i], seeded.y[i]);
		return samples;
	},

	// normal offset on the polyline, then resampled again so the arc spacing stays uniform: setup only
	seedMeander(poly) {
		const n = poly.n;
		const x = new Float64Array(n);
		const y = new Float64Array(n);
		let arc = 0;
		for (let i = 0; i < n; i++) {
			if (i > 0) arc += Math.hypot(poly.x[i] - poly.x[i - 1], poly.y[i] - poly.y[i - 1]);
			const a = i > 0 ? i - 1 : 0;
			const b = i < n - 1 ? i + 1 : n - 1;
			const len = Math.hypot(poly.x[b] - poly.x[a], poly.y[b] - poly.y[a]);
			const tx = len > 1e-12 ? (poly.x[b] - poly.x[a]) / len : 0;
			const ty = len > 1e-12 ? (poly.y[b] - poly.y[a]) / len : 1;
			const offset = RIVER.SEED_AMPLITUDE * Math.sin(2 * Math.PI * arc / RIVER.SEED_WAVELENGTH);
			x[i] = RIVER.boundX(poly.x[i] - ty * offset);
			y[i] = RIVER.boundY(poly.y[i] + tx * offset);
		}
		return RIVER.resample(x, y, n);
	},

	resample(px, py, count) {
		const arc = new Float64Array(count);
		for (let k = 1; k < count; k++) arc[k] = arc[k - 1] + Math.hypot(px[k] - px[k - 1], py[k] - py[k - 1]);
		const length = arc[count - 1];
		const n = Math.max(2, Math.round(length / RIVER.SAMPLE_SPACING) + 1);
		const x = new Float64Array(n);
		const y = new Float64Array(n);
		let j = 0;
		for (let s = 0; s < n; s++) {
			const target = length * s / (n - 1);
			while (j < count - 2 && arc[j + 1] < target) j++;
			const j1 = j + 1 < count ? j + 1 : j;
			const span = arc[j1] - arc[j];
			const t = span > 0 ? (target - arc[j]) / span : 0;
			x[s] = px[j] + (px[j1] - px[j]) * t;
			y[s] = py[j] + (py[j1] - py[j]) * t;
		}
		return { x, y, n };
	},

	smoothArray(values) {
		const n = values.length;
		if (n < 3) return values;
		const copy = RIVER.scratch && RIVER.scratch.length >= n ? RIVER.scratch : (RIVER.scratch = new Float64Array(n));
		copy.set(values.subarray(0, n));
		for (let i = 1; i < n - 1; i++) {
			values[i] = (copy[i - 1] + 2 * copy[i] + copy[i + 1]) * 0.25;
		}
		return values;
	},

	// Share of its junction's outflow a station draws, from FLOWGRAPH's solved proportions;
	// -1 means the station is no junction and draws at its own conveyance. The array lives on
	// the reach, not on the station, because a junction station is shared by every arm at it.
	TAKE_SLACK: 8,
	takeAt(reach, i) {
		const take = reach.take;
		return take && i < take.length ? take[i] : -1;
	},

	setTake(reach, i, share) {
		let take = reach.take;
		if (!take || take.length < reach.samples.length) {
			take = reach.take = new Float64Array(reach.samples.length + RIVER.TAKE_SLACK);
			take.fill(-1);
		}
		take[i] = share;
	},

	// one sample owns the two half-cell strips at ±n; inner and outer are roles on the same pair
	section(x, y) {
		const sample = {
			x,
			y,
			s: 0,
			ds: 0,
			w: 0,
			d: RIVER.DEPTH,
			// stored water amount in this section (w·d·ds at the seed width); q is derived from it
			vol: 0,
			volLive: false,
			q: RIVER.DISCHARGE,
			qBase: RIVER.DISCHARGE,
			qRef: -1,
			load: 0,
			speed: 0,
			kappa: 0,
			kappaEff: 0,
			wl: 0,
			slope: 0,
			slopeRef: 0,
			wRef: 0,
			wExcess: 0,
			dnL: 0,
			dnR: 0,
			dwL: 0,
			dwR: 0,
			tx: 0,
			ty: 0,
			nx: 0,
			ny: 0,
			fpOutL: null,
			fpOutR: null,
			fpInL: null,
			fpInR: null,
			inlet: false,
			joint: false,
			bond: undefined,
			jKeep: 0,
			// carved width, bare ground, and what the junction solve left here
			bed: 0,
			ground: NaN,
			// how far running water has cut its bed below higher ground it wandered onto
			cut: 0,
			flow: 0,
			settled: 0,
			level: -Infinity,
			pin: false,
			back: false,
			shut: false,
			// whole-lap drop below the stored tile at this station's unwrapped row (Y-wrap)
			shift: 0,
			// per-step seam scan: live stamp, and the reach/index a link partner resolves at
			fuseMark: 0,
			fuseR: 0,
			fuseI: 0,
			// seam slot assigned while the fusion pass collects its members
			fuseTag: -1,
			// stamp of the last sum over stations that counted this one
			tally: 0,
		};
		sample.fpOutL = RIVER.footprint();
		sample.fpOutR = RIVER.footprint();
		sample.fpInL = RIVER.footprint();
		sample.fpInR = RIVER.footprint();
		return sample;
	},

	footprint() {
		return { cells: new Int32Array(RIVER.FP_CAP), cov: new Float32Array(RIVER.FP_CAP), n: 0 };
	},

	// arc length owned by station i: half the neighbouring spacing at the ends (WATER.sectionLength's twin).
	// Floored at WATER.MIN_SPAN like transport's effective span: bunched joint visits own almost
	// no arc, and deriving q/w from the raw span would blow both up at a junction mouth.
	sectionSpan(samples, i) {
		const n = samples.length;
		if (n < 2) return 0;
		let span;
		if (i === 0) span = samples[0].ds * 0.5;
		else if (i === n - 1) span = samples[i - 1].ds * 0.5;
		else span = (samples[i - 1].ds + samples[i].ds) * 0.5;
		const floor = (typeof WATER !== 'undefined' && WATER.MIN_SPAN) || 0.25;
		return span < floor ? floor : span;
	},

	// waterline from live ground, Manning reference width from the local slope; Q needs outlet head
	seedSections(map, reach) {
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		const n = samples.length;
		const q = n > 1 && samples[0].wl > samples[n - 1].wl ? reach.discharge : 0;
		const sReach = RIVER.reachSlope(samples);
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			// the seed width answers to the anchored slope, not the station's own pooled
			// waterline step: a flat or pooled stretch keeps the reach's grade instead of
			// dividing the width by a near-zero local slope and birthing a wide spot
			const ref = LAW.referenceWidth(q, sample.d, RIVER.sampleSlopeRef(sample, q, reach.roughness, sReach), reach.roughness);
			sample.q = q;
			sample.qBase = q;
			sample.qRef = q;
			sample.slopeRef = sample.slope > LAW.MIN_SLOPE ? sample.slope : 0;
			// the seeded channel stands full of its seed discharge: that water is stored
			// amount and drains downstream by transport, it is not a standing prescription
			const span = RIVER.sectionSpan(samples, i);
			const sRef = RIVER.sampleSlopeRef(sample, q, reach.roughness, sReach);
			const c = LAW.celerity(sample.d, sRef, reach.roughness);
			sample.vol = q > 0 && c > 0 && span > 0 ? q / c * span : 0;
			sample.volLive = true;
			// bed, width and excess must agree on ONE width: a bed left a rounding step
			// above the standing width makes the next refresh snap the width up and
			// read as a change before any water moved
			sample.w = sample.vol > 0 && sample.d > 0 && span > 0 ? (5 / 3) * sample.vol / (sample.d * span) : (ref > 0 ? ref : RIVER.DEFAULT_WIDTH);
			sample.wRef = ref;
			sample.bed = sample.w;
			sample.wExcess = sample.bed - sample.wRef;
		}
		reach.qSeeded = true;
		RIVER.buildFootprints(map, reach);
	},

	MAP_NX: MAP.NX,
	MAP_NY: MAP.NY,
	WRAP_X: false,
	WRAP_Y: false,
	// One bounded c52-style pass keeps every span inside [0.5, 1.5] x SAMPLE_SPACING: a long
	// span gains a station at a bounded cubic midpoint, a short span folds one away. Neither
	// operation moves any other station, so bends are never re-interpolated and no feature is
	// sampled away; a fold that would leave an over-long span waits for the split instead of
	// the two chasing each other inside one pass.
	remesh(samples) {
		if (samples.length < 2) return samples;
		const lo = RIVER.SAMPLE_SPACING * 0.5;
		const hi = RIVER.SAMPLE_SPACING * 1.5;
		const cap = samples.length * 4 + 64;
		let ops = 0;
		let i = 0;
		while (i + 1 < samples.length && ops < cap) {
			const a = samples[i];
			const b = samples[i + 1];
			// a non-finite ds fails both comparisons and moves on instead of spinning
			const ds = Math.hypot(b.x - a.x, b.y - a.y);
			if (ds > hi) {
				// joint gaps split like any other: splitting only adds interior stations,
				// the joint itself never moves
				RIVER.splitSpan(samples, i);
				ops++;
			} else if (ds < lo && RIVER.foldSpan(samples, i)) {
				// the pair before the fold changed with it, so step back and re-check
				ops++;
				i = i > 0 ? i - 1 : 0;
			} else i++;
		}
		return samples;
	},

	// |turn| at station j, or -1 when j may not be folded: an endpoint or an anchored joint
	foldable(samples, j) {
		const n = samples.length;
		if (j <= 0 || j >= n - 1 || samples[j].joint || samples[j].inlet) return -1;
		const a = samples[j - 1];
		const b = samples[j];
		const c = samples[j + 1];
		let d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
		while (d > Math.PI) d -= 2 * Math.PI;
		while (d < -Math.PI) d += 2 * Math.PI;
		return Math.abs(d);
	},

	// Remove interior station `drop`, transferring its suspended load to its two survivors in
	// the arc ratio they keep (the exact overlap of the removed midpoint cell).
	dropStation(samples, drop) {
		const prev = samples[drop - 1];
		const gone = samples[drop];
		const next = samples[drop + 1];
		const l1 = Math.hypot(gone.x - prev.x, gone.y - prev.y);
		const l2 = Math.hypot(next.x - gone.x, next.y - gone.y);
		const merged = l1 + l2;
		if (merged > 0) {
			prev.load += gone.load * (l2 / merged);
			next.load += gone.load * (l1 / merged);
			prev.vol += gone.vol * (l2 / merged);
			next.vol += gone.vol * (l1 / merged);
		} else {
			prev.load += gone.load * 0.5;
			next.load += gone.load * 0.5;
			prev.vol += gone.vol * 0.5;
			next.vol += gone.vol * 0.5;
		}
		samples.splice(drop, 1);
		return true;
	},

	// Fold one station of a short span away: never an endpoint, never an anchored joint, and
	// never when the merge would leave an over-long span (split and fold would then chase each
	// other inside one pass). Of the two candidates the gentler merge wins — it keeps a corner
	// vertex instead of cutting across it.
	foldSpan(samples, i) {
		const n = samples.length;
		if (n < 3 || i + 1 >= n) return false;
		const hi = RIVER.SAMPLE_SPACING * 1.5;
		let drop = -1;
		let bestMerged = Infinity;
		let bestTurn = Infinity;
		for (let k = i; k <= i + 1; k++) {
			const turn = RIVER.foldable(samples, k);
			if (turn < 0) continue;
			const merged = Math.hypot(samples[k + 1].x - samples[k - 1].x, samples[k + 1].y - samples[k - 1].y);
			if (!(merged >= 0) || merged > hi) continue;
			if (merged < bestMerged - 1e-9 || (merged <= bestMerged + 1e-9 && turn < bestTurn)) {
				drop = k;
				bestMerged = merged;
				bestTurn = turn;
			}
		}
		if (drop < 0) return false;
		return RIVER.dropStation(samples, drop);
	},

	loopStat: { len: 0, cx: 0, cy: 0, maxR: 0 },

	loopBounds(samples) {
		const n = samples.length;
		const st = RIVER.loopStat;
		let len = 0;
		let cx = 0;
		let cy = 0;
		for (let i = 0; i < n; i++) {
			cx += samples[i].x;
			cy += samples[i].y;
			if (i > 0) len += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
		}
		if (n > 0) { cx /= n; cy /= n; }
		let maxR = 0;
		for (let i = 0; i < n; i++) {
			const d = Math.hypot(samples[i].x - cx, samples[i].y - cy);
			if (d > maxR) maxR = d;
		}
		st.len = len;
		st.cx = cx;
		st.cy = cy;
		st.maxR = maxR;
		return st;
	},

	// A small closed circuit (under COLLAPSE_LEN and, when set, COLLAPSE_RADIUS) is pulled
	// toward its own centre: interior stations only (the mouths stay pinned on the channel),
	// rate proportional to remaining distance, capped at SHRINK_MAX. When SHRINK_DRY_ONLY is
	// enabled, loops still carrying routed water are left alone.
	shrinkSmall(map, river, dt) {
		if (!(RIVER.COLLAPSE_LEN > 0) || !(RIVER.SHRINK_RATE > 0)) return river;
		const dtScale = RIVER.SHRINK_BY_DT && dt > 0 ? dt : 1;
		const rate = RIVER.SHRINK_RATE * dtScale;
		const maxStep = RIVER.SHRINK_MAX;
		const maxRad = RIVER.COLLAPSE_RADIUS;
		const dryOnly = RIVER.SHRINK_DRY_ONLY;
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			if (!reach.closed || RIVER.isLink(river, reach)) continue;
			if (dryOnly && reach.routeQ > 0) continue;
			const samples = reach.samples;
			const n = samples.length;
			if (n < 4) continue;
			const st = RIVER.loopBounds(samples);
			if (st.len >= RIVER.COLLAPSE_LEN) continue;
			if (maxRad > 0 && st.maxR > maxRad) continue;
			const cx = st.cx;
			const cy = st.cy;
			let moved = false;
			for (let i = 1; i < n - 1; i++) {
				const s = samples[i];
				const dx = cx - s.x;
				const dy = cy - s.y;
				const d = Math.hypot(dx, dy);
				if (!(d > 0)) continue;
				let step = d * rate;
				if (step > maxStep) step = maxStep;
				s.x += dx / d * step;
				s.y += dy / d * step;
				moved = true;
			}
			if (moved) {
				RIVER.remesh(samples);
				RIVER.refresh(map, reach);
			}
		}
		return river;
	},

	// A leftover inside COLLAPSE_LEN (and COLLAPSE_RADIUS when set) lingers and shrinks, then
	// merges back into the channel it was cut from: its geometry is preserved as a remnant
	// and its load returns to the junction. Real reaches and larger/flowing leftovers survive.
	collapseSmall(river) {
		const tick = (river.collapseTick || 0) + 1;
		river.collapseTick = tick;
		if (tick % RIVER.COLLAPSE_PERIOD !== 0) return river;
		if (!(RIVER.COLLAPSE_LEN > 0)) return river;
		const maxRad = RIVER.COLLAPSE_RADIUS;
		const dryOnly = RIVER.SHRINK_DRY_ONLY;
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			if (!reach.closed) continue;
			if ((dryOnly && reach.routeQ > 0) || RIVER.isLink(river, reach)) {
				reach.smallTick = 0;
				continue;
			}
			const samples = reach.samples;
			const st = RIVER.loopBounds(samples);
			const len = st.len;
			if (len >= RIVER.COLLAPSE_LEN || (maxRad > 0 && st.maxR > maxRad)) {
				reach.smallTick = 0;
				continue;
			}
			reach.smallTick = (reach.smallTick || 0) + 1;
			// merge as soon as the shrink has collapsed it to absorb size; the linger is
			// only the timeout for a circuit the shrink cannot finish. A recaptured remnant
			// that is still docked gets a full linger window unless it collapsed to a stub.
			const tinyStub = samples.length <= RIVER.ABSORB_MAX && len <= RIVER.WELD * 2;
			const absorbSize = tinyStub || (!reach.recaptured && (samples.length <= RIVER.ABSORB_MAX || len <= RIVER.COLLAPSE_MERGE));
			if (!absorbSize && reach.smallTick < RIVER.COLLAPSE_LINGER) continue;
			// a docked leftover returns to the junction it was cut from; a detached one
			// has no partner, so it goes back to the channel itself — same fallback as
			// the junction rule. Its geometry is preserved either way.
			const dock = reach.dock;
			const to = dock && dock.to >= 0 && dock.to < river.reaches.length && river.reaches[dock.to] !== reach
				? dock.to : (r > 0 ? 0 : -1);
			if (to >= 0 && to !== r && RIVER.absorbReach(river, r, to)) {
				RIVER.topoStats.absorb++;
				r--;
			}
		}
		return river;
	},

	// The bounded four-point midpoint matches c52; junctions and endpoints use a straight tangent.
	splitSpan(samples, i) {
		const n = samples.length;
		const a = samples[i];
		const b = samples[i + 1];
		const bx = b.x - a.x;
		const by = b.y - a.y;
		const prev = i > 0 && !a.joint ? samples[i - 1] : null;
		const next = i + 2 < n && !b.joint ? samples[i + 2] : null;
		let ox = ((prev ? a.x - prev.x : bx) + (next ? b.x - next.x : -bx)) / 16;
		let oy = ((prev ? a.y - prev.y : by) + (next ? b.y - next.y : -by)) / 16;
		const offset = Math.hypot(ox, oy);
		const limit = 0.2 * Math.hypot(bx, by);
		if (offset > limit) {
			ox *= limit / offset;
			oy *= limit / offset;
		}
		const mx = RIVER.boundX((a.x + b.x) * 0.5 + ox);
		const my = RIVER.boundY((a.y + b.y) * 0.5 + oy);
		const v = RIVER.section(mx, my);
		v.w = (a.w + b.w) * 0.5;
		v.wRef = (a.wRef + b.wRef) * 0.5;
		v.wExcess = v.w - v.wRef;
		v.d = (a.d + b.d) * 0.5;
		v.q = (a.q + b.q) * 0.5;
		v.qBase = ((a.qBase >= 0 ? a.qBase : a.q) + (b.qBase >= 0 ? b.qBase : b.q)) * 0.5;
		v.qRef = a.qRef >= 0 && b.qRef >= 0
			? (a.qRef + b.qRef) * 0.5
			: (a.qRef >= 0 ? a.qRef : (b.qRef >= 0 ? b.qRef : v.q));
		v.slopeRef = a.slopeRef > 0 && b.slopeRef > 0
			? (a.slopeRef + b.slopeRef) * 0.5
			: (a.slopeRef > 0 ? a.slopeRef : b.slopeRef);
		v.wl = (a.wl + b.wl) * 0.5;
		v.bed = (a.bed + b.bed) * 0.5;
		v.cut = (a.cut + b.cut) * 0.5;
		v.flow = a.flow;
		v.settled = (a.settled + b.settled) * 0.5;
		v.slope = (a.slope + b.slope) * 0.5;
		v.shift = Math.abs(my - a.y) <= Math.abs(b.y - my) ? (a.shift || 0) : (b.shift || 0);
		v.joint = false;
		v.bond = undefined;
		const dMid = Math.hypot(mx - a.x, my - a.y);
		const dNext = Math.hypot(b.x - mx, b.y - my);
		const dPrev = i > 0 ? Math.hypot(a.x - samples[i - 1].x, a.y - samples[i - 1].y) : 0;
		const dAfter = i + 2 < n ? Math.hypot(samples[i + 2].x - b.x, samples[i + 2].y - b.y) : 0;
		const oldHiA = (dMid + dNext) * 0.5;
		const cellA = i > 0 ? oldHiA + dPrev * 0.5 : oldHiA;
		const cellB = oldHiA + dAfter * 0.5;
		const takeA = cellA > 0 ? (dNext * 0.5) / cellA : 0;
		const takeB = cellB > 0 ? (dMid * 0.5) / cellB : 0;
		v.load = a.load * takeA + b.load * takeB;
		a.load -= a.load * takeA;
		b.load -= b.load * takeB;
		v.vol = a.vol * takeA + b.vol * takeB;
		a.vol -= a.vol * takeA;
		b.vol -= b.vol * takeB;
		v.volLive = !!(a.volLive || b.volLive);
		a.ds = dMid;
		v.ds = dNext;
		samples.splice(i + 1, 0, v);
	},

	massOf(samples) {
		let sum = 0;
		for (let i = 0; i < samples.length; i++) sum += samples[i].load;
		return sum;
	},

	// live geometry/terrain/tilt refresh: spacing, normals, monotone waterline, slopes, footprints.

	// Mean positive slope across the whole reach, floored at MIN_SLOPE so isolated flat
	// pool lips cannot inflate Q/roughness/tilt width deltas via 1/sqrt(MIN_SLOPE).
	reachSlope(samples) {
		const n = samples.length;
		if (n < 2) return LAW.MIN_SLOPE;
		const head = samples[0].wl - samples[n - 1].wl;
		const len = samples[n - 1].s - samples[0].s;
		const s = head > 0 && len > 0 ? head / len : 0;
		return s > LAW.MIN_SLOPE ? s : LAW.MIN_SLOPE;
	},

	// Anchored reference slope used for Q/roughness width deltas at one station. Recovering it
	// lazily from (q, n, wRef) matches legacy/manually-seeded stations with zero jump; flooring
	// by sReach bounds delta when a station was seeded on a local flat.
	sampleSlopeRef(s, q, n, sReach) {
		if (!(s.slopeRef > 0)) {
			if (s.wRef > 0 && q > 0 && s.d > 0 && n > 0) {
				const k = q * n / (Math.pow(s.d, 5 / 3) * s.wRef);
				s.slopeRef = k * k;
			} else {
				s.slopeRef = s.slope > sReach ? s.slope : sReach;
			}
		}
		return s.slopeRef > sReach ? s.slopeRef : sReach;
	},

			// Derive discharge, wet width and speed from the stored amount: q = c·A at the anchored
	// slope (c = 5/3·v0), wet width is the normal width of that discharge, (5/3)·A/d, so speed
	// reads back as the parcel velocity v0 while the front travels at c. Dry stations draw the
	// carved bed width and no water. A hand-seeded discharge converts to stored amount once.
	applyReachFlow(reach) {
		const samples = reach.samples;
		const n = samples.length;
		if (!n) return;
		CURVE.measureSpacing(samples);
		const sReach = RIVER.reachSlope(samples);
		const rough = reach.roughness;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			const span = RIVER.sectionSpan(samples, i);
			if (!(s.vol >= 0)) s.vol = 0;
			if (!s.volLive && !(s.vol > 0) && s.qBase > 0 && span > 0) {
				const sRef0 = RIVER.sampleSlopeRef(s, s.qBase, rough, sReach);
				const c0 = LAW.celerity(s.d, sRef0, rough);
				if (c0 > 0) s.vol = s.qBase / c0 * span;
			}
			s.volLive = true;
			const sRef = RIVER.sampleSlopeRef(s, s.qRef > 0 ? s.qRef : (s.q > 0 ? s.q : 0), rough, sReach);
			const c = LAW.celerity(s.d, sRef, rough);
			const q = s.vol > 0 && span > 0 && c > 0 ? c * s.vol / span : 0;
			s.q = q;
			s.qBase = q;
			if (q > 0) {
				s.qRef = q;
				const ref = LAW.referenceWidth(q, s.d, sRef, rough);
				if (ref > 0) s.wRef = ref;
			} else if (!(s.qRef >= 0)) s.qRef = 0;
			// the section width is the carved channel with the water standing in it: the bed is
			// terrain the water answers to, never the other way round, so a pulse widens the
			// water above bankful and a recession returns it to the channel it carved
			const dryW = s.bed > 0 ? s.bed : (s.wRef > 0 ? s.wRef : RIVER.DEFAULT_WIDTH);
			const wetW = s.vol > 0 && span > 0 && s.d > 0 ? (5 / 3) * s.vol / (s.d * span) : 0;
			s.w = wetW > dryW ? wetW : dryW;
			s.wExcess = s.bed - s.wRef;
			s.speed = LAW.speed(q, s.w, s.d);
		}
	},

	// Update geometry, waterline, slopes, then derive discharge from the stored amount.
	// Sources inject amount in WATER.stepRiver; junctions split arriving amount there too.
	// Nothing here writes a discharge downstream: a settled share is a proportion for the
	// split, never a value imposed on stations the wave has not reached.
	refresh(map, reach, respond) {
		if (map && map.nx > 0 && map.ny > 0) {
			RIVER.MAP_NX = map.nx;
			RIVER.MAP_NY = map.ny;
			RIVER.WRAP_X = !!map.wrapX;
			RIVER.WRAP_Y = !!map.wrapY;
		}
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		RIVER.applyReachFlow(reach);
		if (samples.length > 0 && samples[0].fpOutL) RIVER.buildFootprints(map, reach);
		return reach;
	},

	// Source Q is an injection rate: WATER.stepRiver adds Q·dt to the head station's amount
	// each step, and switching it off stops the inflow while the stored water flows on.
	setReachQ(map, reach, q) {
		if (!reach || !FLOWGRAPH.isSpring(reach)) return reach;
		reach.discharge = q > 0 ? q : 0;
		RIVER.refresh(map, reach, false);
		return reach;
	},

	setRoughness(map, reach, n) {
		reach.roughness = n;
		RIVER.refresh(map, reach, false);
		return reach;
	},

	// A tilt change moves the ground and the celerity floor; the stored amount and the
	// carved bed widths are untouched, so no water is created or dumped by the edit.
	setTilt(map, reach, tilt) {
		map.tilt = tilt;
		RIVER.refresh(map, reach, false);
		return reach;
	},

	// seed meander can nudge a pinned end by SEED_AMPLITUDE; the band still counts as the border
	WRAP_BAND: 3,
	// dry channel stations kept ahead of the wet front: the water orders the next dig
	WRAP_LEAD: 4,
	// path cells dug and appended per extension
	WRAP_CHUNK: 4,
	// discharge that counts as water present at a station
	WRAP_FRONT: 1e-6,
	// One lap is the whole tile: a chain that winds further retraces the same stored cells
	// at one more lift, so growth stops after one lap beyond the head and the tail settles
	// or closes the ring there. Not a tuning knob — a representation invariant.
	WRAP_SPAN: 1,

	// one cross-section that meets itself: `closed` says so explicitly, and growth creates
	// one when its tail lands back on its head. The fold confirms the ends meet on the tile
	// and that the raw distance is the lift (whole tiles), never two mouths merely near each
	// other at one elevation — that meeting is a junction, not a ring.
	RING_TOL: 0.05,
	isPeriodicLoop(map, reach) {
		const s = reach && reach.samples;
		if (!map || !s || s.length < 3 || (!map.wrapX && !map.wrapY)) return false;
		const a = s[0];
		const b = s[s.length - 1];
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const liftX = map.wrapX && Math.abs(dx) >= map.nx * 0.5;
		const liftY = map.wrapY && Math.abs(dy) >= map.ny * 0.5;
		if (!liftX && !liftY) return false;
		// a ring is one lap: a chain that has wound further lands its tail more than one
		// lap down, and handing that water to its head would run it back uphill
		if (liftY && MAP.lapOf(map, b.y) - MAP.lapOf(map, a.y) !== 1) return false;
		const tol2 = RIVER.RING_TOL * RIVER.RING_TOL;
		return MAP.deltaX(map, dx) ** 2 + MAP.deltaY(map, dy) ** 2 <= tol2;
	},

	isRing(map, reach) {
		return !!reach && (!!reach.ringAt || reach.closed || RIVER.isPeriodicLoop(map, reach));
	},

	// scratch record of endFacts: read it before the next call
	endScratch: { at: -1, station: null, kind: 'missing', flux: 0, wet: false, drop: 0, seam: false, level: 0, beyond: 0 },

	// outward discharge at one end: the water moving along the edge that touches it,
	// counted only when the solved direction (station.back) carries it out of the reach;
	// before any solve the seeded order carries it out at the last end only
	endFlux(reach, last) {
		const samples = reach && reach.samples;
		if (!samples || !samples.length) return 0;
		const n = samples.length;
		const at = last ? n - 1 : 0;
		const inner = samples[last ? Math.max(0, n - 2) : Math.min(1, n - 1)];
		const own = inner.qBase >= 0 ? inner.qBase : inner.q;
		let mag = own > 0 ? own : 0;
		const routed = reach.routeQ > 0 ? reach.routeQ : 0;
		if (routed > mag) mag = routed;
		if (reach.discharge > 0 && typeof FLOWGRAPH !== 'undefined' && FLOWGRAPH.isSpring(reach) && RIVER.sourceIndex(reach) !== at) {
			if (reach.discharge > mag) mag = reach.discharge;
		}
		// the direction at an end is the reach's own: the station there may be a junction the
		// other arms also write to
		if ((last ? reach.backLast === true : reach.backFirst !== true)) return 0;
		return mag;
	},

	// Whether the water at a station runs out of the reach there: the sign of travel at an end
	// is the reach's own, since the station may be a junction every arm at it also holds.
	flowsOut(reach, at) {
		if (at === reach.samples.length - 1) return reach.backLast !== true;
		return at === 0 ? reach.backFirst === true : !!reach.samples[at].back;
	},

	// What one end of a reach is, from the same facts at either end: the kind, the outward
	// flux through it, and the live ground just beyond it. Direction of travel is never read
	// from station order; the reach's backFirst/backLast carry the solved sign. A caller that
	// needs the receiving station resolves it (WATER.endTarget).
	// ring    the reach closes on itself one lift apart: either end feeds the other
	// link    the end hands its water to a station of another reach (dock, cut joint, loop)
	// exit    a plain map end on the downhill edge row: the only water that leaves
	// missing a cut/closed end whose hand-off died: no target, the amount ledger counts it
	// pool    any other free end: dry, holding, growing, or pooling
	endFacts(map, reach, last) {
		const f = RIVER.endScratch;
		const samples = reach && reach.samples;
		f.at = -1;
		f.station = null;
		f.kind = 'missing';
		f.flux = 0;
		f.wet = false;
		f.drop = 0;
		f.seam = false;
		f.level = 0;
		f.beyond = 0;
		if (!samples || !samples.length) return f;
		const n = samples.length;
		const at = last ? n - 1 : 0;
		const s = samples[at];
		f.at = at;
		f.station = s;
		if (RIVER.isRing(map, reach)) f.kind = 'ring';
		else {
			const dock = reach.dock;
			const host = dock ? (last ? RIVER.dockLast(dock) : RIVER.dockFirst(dock)) : -1;
			if (host >= 0) f.kind = 'link';
			else if (reach.closed || (last ? reach.cutLast : reach.cutFirst)) f.kind = 'missing';
			else if (!map || map.wrapY) f.kind = 'pool';
			else {
				const row = MAP.mod(s.y, map.ny);
				const edge = MAP.seamRow(map);
				const band = MAP.lapSign(map) > 0 ? row >= edge - RIVER.WRAP_BAND : row <= edge + RIVER.WRAP_BAND;
				const gst = reach[last ? 'growLast' : 'growFirst'];
				const growing = !!(gst && (gst.fed || gst.stalled));
				f.kind = band && !growing ? 'exit' : 'pool';
			}
		}
		f.flux = RIVER.endFlux(reach, last);
		f.wet = s.vol > 0 || f.flux > RIVER.WRAP_FRONT;
		f.level = s.level > -Infinity ? s.level : s.wl;
		if (!map) {
			f.beyond = s.ground;
			f.drop = f.level - f.beyond;
			return f;
		}
		const inner = samples[last ? Math.max(0, n - 2) : Math.min(1, n - 1)];
		let ox = s.tx;
		let oy = s.ty;
		if (ox * ox + oy * oy > 0) {
			if (!last) { ox = -ox; oy = -oy; }
		} else {
			ox = s.x - inner.x;
			oy = s.y - inner.y;
		}
		const len = Math.hypot(ox, oy);
		if (len > 0) { ox /= len; oy /= len; }
		else { ox = 0; oy = MAP.lapSign(map); }
		const px = s.x + ox;
		const py = s.y + oy;
		const drop = map.wrapY ? MAP.lapDrop(map) : 0;
		f.beyond = MAP.flowGround(map, px, py, drop ? MAP.lapOf(map, py) * drop : 0, drop);
		f.drop = f.level - f.beyond;
		if (map.wrapY && f.kind === 'pool' && n >= 2) {
			const row = MAP.mod(s.y, map.ny);
			const edge = MAP.seamRow(map);
			f.seam = MAP.lapSign(map) > 0 ? row >= edge - RIVER.WRAP_BAND : row <= edge + RIVER.WRAP_BAND;
		}
		return f;
	},

	// the spring is a station (reach.inletAt, stamped inlet on the station itself):
	// inserting stations ahead of it moves the index, never the source; the stamp is
	// the identity and the cached index self-heals from it after remote edits
	sourceIndex(reach) {
		const samples = reach && reach.samples;
		if (!samples || !samples.length) return 0;
		let i = reach.inletAt || 0;
		if (i >= 0 && i < samples.length && samples[i].inlet) return i;
		for (let k = 0; k < samples.length; k++) {
			if (samples[k].inlet) { reach.inletAt = k; return k; }
		}
		return i >= 0 && i < samples.length ? i : 0;
	},

	// continuation state of one end, created on first use: the route, its consumption
	// and its settle snapshot, all per end — both ends grow by the same pipeline
	growState(reach, last) {
		const key = last ? 'growLast' : 'growFirst';
		let st = reach[key];
		if (!st) {
			st = reach[key] = {
				fed: false, done: false, path: null, at: 0, join: 0, host: -1, hostReach: null,
				stalled: false, lap: 0, seam: true, entry: 0, ux: 0, cx: 0, wRef: 0, bed: 0, q: 0,
				dig: false, sign: 1, mouth: null,
				settleX: undefined, settleY: undefined, settleQ: 0, settleDig: false, settleSign: 1, settleLap: 0,
			};
		}
		return st;
	},

	// route consumption forgotten: the end starts unstaged, as if never traced
	resetGrow(st) {
		st.fed = false;
		st.done = false;
		st.path = null;
		st.seam = false;
		st.host = -1;
		st.hostReach = null;
		st.stalled = false;
		st.lap = 0;
		st.at = 0;
		st.join = 0;
		st.entry = 0;
		st.ux = 0;
		st.cx = 0;
		return st;
	},

	// any open end with outward water grows downhill along the heightmap: the route traces
	// the stored tile from the end's own cell and stops where it reaches a channel already
	// on the tile. An end on the downhill band of a wrapping map instead re-enters at the
	// top of the lap below, extrapolated along its own direction across the seam. Drawing
	// the continuation through a local minimum handled by the monotone dig continues
	// gradually; growth stays a chunk ahead of the wet front.
	growFrom(map, river, reach, last) {
		const samples = reach.samples;
		const mouth = samples[last ? samples.length - 1 : 0];
		const other = samples[last ? 0 : samples.length - 1];
		const st = RIVER.growState(reach, last);
		// the spring station is an inflow boundary: water enters there and flows inward,
		// so this end never continues outward — growth there would move the source. An
		// unstamped reach has no station to read, so its fed source index is the spring
		let springEnd = !!(mouth && mouth.inlet);
		if (!springEnd && reach.discharge > 0) {
			let stamped = false;
			for (let i = 0; i < samples.length; i++) {
				if (samples[i].inlet) { stamped = true; break; }
			}
			if (!stamped && RIVER.sourceIndex(reach) === (last ? samples.length - 1 : 0)) springEnd = true;
		}
		if (springEnd) {
			RIVER.wrapSettle(reach, last);
			return reach;
		}
		const nx = map.nx;
		const ny = map.ny;
		st.mouth = mouth;
		const lap = MAP.lapOf(map, mouth.y);
		const sign = MAP.lapSign(map);
		let entryX = mouth.x;
		let entryCy = MAP.mod(Math.round(mouth.y), ny);
		let seam = false;
		if (RIVER.endFacts(map, reach, last).seam) {
			if (lap + 1 - MAP.lapOf(map, other.y) > RIVER.WRAP_SPAN) {
				RIVER.wrapSettle(reach, last);
				return reach;
			}
			// the mouth is heading down the ramp across the edge: carry its heading over
			const seamY = MAP.lapRow(map, lap + 1, MAP.entryRow(map));
			const ahead = (seamY - mouth.y) * sign;
			const ox = last ? mouth.tx : -mouth.tx;
			const oy = last ? mouth.ty : -mouth.ty;
			if (oy * sign > 0.2 && ahead > 0) entryX += ox / oy * (seamY - mouth.y);
			entryCy = MAP.entryRow(map);
			seam = true;
		}
		const entryCx = Math.round(entryX);
		const entryCellX = map.wrapX ? MAP.mod(entryCx, nx) : (entryCx < 0 ? 0 : entryCx > nx - 1 ? nx - 1 : entryCx);
		this.wrapRoute(map, river, reach, last, entryX, seam ? lap + 1 : lap, entryCellX, entryCy);
		// growWrap bridges a seam point only while seam is false; an in-frame route
		// starts at the mouth itself, so there is no seam to bridge
		st.seam = !seam;
		// a one-cell trace has nowhere downhill to go (the end sits at the sink row
		// of a non-wrapping map): settling here digs nothing and appends nothing
		if (!st.path || st.path.length <= 1) {
			RIVER.wrapSettle(reach, last);
			return reach;
		}
		// a very short piece beside a channel is a leftover, not a young river: the
		// fold/absorb measures own it, and growing a stub to the host only feeds the
		// cut-and-regrow cycle. Its water waits at the pooled tip meanwhile.
		if (st.hostReach && st.join <= RIVER.COLLAPSE_MERGE) {
			let arc = 0;
			for (let i = 1; i < samples.length; i++) arc += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
			if (arc <= RIVER.COLLAPSE_MERGE) {
				RIVER.wrapSettle(reach, last);
				return reach;
			}
		}
		return reach;
	},

	// store one lap of continuation route for a lap, tracing the stored tile from the
	// seam entry at the lap below the mouth. The route stops where it reaches a channel
	// already on the tile — another reach's, or the own body's copy one lap down, which
	// is the channel the water re-enters; an unclaimed lap keeps the whole trace, so the
	// continuation wraps again. The host is kept as the reach object: topology cuts
	// renumber the array while the route is still growing.
	wrapRoute(map, river, reach, last, entryX, lap, entryCellX, entryCellY) {
		const st = RIVER.growState(reach, last);
		const nx = map.nx;
		const ny = map.ny;
		const cells = BED.trace(map, entryCellX, entryCellY, BED.digToLower);
		st.stalled = BED.stalled;
		const occupied = new Int32Array(nx * ny).fill(-1);
		// occupancy is in the 2D rendered tile frame: any channel on the tile blocks the
		// continuation so a lap-1+ walk never plows across an existing curve
		const markCell = (px, py, r) => {
			if (!map.wrapX && (px < 0 || px >= nx)) return;
			if (!map.wrapY && (py < 0 || py >= ny)) return;
			const cx = map.wrapX ? MAP.mod(Math.round(px), nx) : Math.max(0, Math.min(nx - 1, Math.round(px)));
			const cy = map.wrapY ? MAP.mod(Math.round(py), ny) : Math.max(0, Math.min(ny - 1, Math.round(py)));
			const c = cx + cy * nx;
			if (occupied[c] < 0) occupied[c] = r;
		};
		const reaches = river.reaches;
		const mouth = reach.samples[last ? reach.samples.length - 1 : 0];
		const ownIdx = river.reaches.indexOf(reach);
		// an in-frame trace may step onto the marks of the mouth's own incoming segment
		// (a sparse span marks every half cell): those cells are where growth begins, not a meeting
		const sameLap = lap === MAP.lapOf(map, mouth.y);
		const tailCells = sameLap && ownIdx >= 0 ? new Set() : null;
		for (let r = 0; r < reaches.length; r++) {
			const rs = reaches[r].samples;
			for (let i = 0; i < rs.length; i++) {
				markCell(rs[i].x, rs[i].y, r);
				if (i + 1 >= rs.length) continue;
				const a = rs[i];
				const bx = a.x + MAP.deltaX(map, rs[i + 1].x - a.x);
				const by = rs[i + 1].y;
				const steps = Math.ceil(Math.hypot(bx - a.x, by - a.y) * 2);
				for (let k = 1; k <= steps; k++) {
					const px = a.x + (bx - a.x) * k / steps;
					const py = a.y + (by - a.y) * k / steps;
					markCell(px, py, r);
					if (tailCells && r === ownIdx && i === (last ? rs.length - 2 : 0)) tailCells.add(MAP.mod(Math.round(px), nx) + MAP.mod(Math.round(py), ny) * nx);
				}
			}
		}
		const tailCell = MAP.mod(Math.round(mouth.x), nx) + MAP.mod(Math.round(mouth.y), ny) * nx;
		// an in-frame route starts on the mouth's own cell, marked occupied by the mouth
		// itself: that cell is where growth begins, not a meeting
		const k0 = sameLap && cells.length && cells[0] === tailCell && occupied[tailCell] === ownIdx ? 1 : 0;
		let join = cells.length;
		let host = -1;
		for (let k = k0; k < cells.length; k++) {
			if (tailCells && tailCells.has(cells[k])) continue;
			const h = occupied[cells[k]];
			if (h >= 0) {
				join = k + 1; // the continuation grows through the occupied cell
				host = h;
				break;
			}
		}
		st.path = cells;
		st.at = 0;
		st.join = join;
		st.host = host;
		st.hostReach = host >= 0 ? reaches[host] : null;
		st.lap = lap;
		st.entry = entryX;
		st.ux = entryX;
		st.cx = entryCellX;
		if (mouth.wRef > 0) st.wRef = mouth.wRef;
		else if (mouth.w > 0) st.wRef = mouth.w;
		else if (!(st.wRef > 0)) st.wRef = 1;
		if (mouth.bed > 0) st.bed = mouth.bed;
		if (mouth.qBase >= 0) st.q = mouth.qBase;
		else if (mouth.q > 0) st.q = mouth.q;
		else if (!(st.q >= 0)) st.q = 0;
		// the rule and the ramp this route was walked under: both are read once per trace,
		// and either one moving makes the stored route stale (growWrap re-traces it)
		st.dig = typeof BED !== 'undefined' ? !!BED.digToLower : false;
		st.sign = MAP.lapSign(map);
		st.fed = true;
		return reach;
	},

	// first station carrying water when read from this end; without any, the dig waits —
	// nothing orders a channel where no current flows
	wrapFront(reach, last) {
		const samples = reach.samples;
		if (last) {
			for (let i = samples.length - 1; i >= 0; i--) {
				const s = samples[i];
				if (s.vol > 0 || s.qBase > RIVER.WRAP_FRONT || s.q > RIVER.WRAP_FRONT) return i;
			}
		} else {
			for (let i = 0; i < samples.length; i++) {
				const s = samples[i];
				if (s.vol > 0 || s.qBase > RIVER.WRAP_FRONT || s.q > RIVER.WRAP_FRONT) return i;
			}
		}
		return -1;
	},

	// scratch result of segCross: params along the first and second segment
	crossHit: { u: 0, t: 0, ok: false },

	// proper, endpoint and collinear-overlap intersection of ab with cd; scratch result
	segCross(ax, ay, bx, by, cx, cy, dx, dy) {
		const hit = RIVER.crossHit;
		hit.ok = false;
		const rx = bx - ax;
		const ry = by - ay;
		const sx = dx - cx;
		const sy = dy - cy;
		const ex = cx - ax;
		const ey = cy - ay;
		const den = rx * sy - ry * sx;
		const r2 = rx * rx + ry * ry;
		const s2 = sx * sx + sy * sy;
		if (!(r2 > 0) || !(s2 > 0)) return hit;
		if (Math.abs(den) > 1e-12) {
			const u = (ex * sy - ey * sx) / den;
			const t = (ex * ry - ey * rx) / den;
			if (u < -1e-9 || u > 1 + 1e-9 || t < -1e-9 || t > 1 + 1e-9) return hit;
			hit.u = u < 0 ? 0 : u > 1 ? 1 : u;
			hit.t = t < 0 ? 0 : t > 1 ? 1 : t;
			hit.ok = true;
			return hit;
		}
		if (Math.abs(ex * ry - ey * rx) > 1e-7 * Math.sqrt(r2)) return hit;
		const u0 = (ex * rx + ey * ry) / r2;
		const u1 = u0 + ((dx - cx) * rx + (dy - cy) * ry) / r2;
		const lo = Math.max(0, Math.min(u0, u1));
		const hi = Math.min(1, Math.max(u0, u1));
		if (lo > hi) return hit;
		hit.u = lo;
		const px = ax + rx * lo;
		const py = ay + ry * lo;
		hit.t = ((px - cx) * sx + (py - cy) * sy) / s2;
		hit.t = hit.t < 0 ? 0 : hit.t > 1 ? 1 : hit.t;
		hit.ok = true;
		return hit;
	},

	// scratch result of wrapScan: the reached reach, the continuation segment and point,
	// the host segment, its param and the lap offset it was read at
	firstHit: { host: null, j: 0, u: 0, x: 0, y: 0, i: 0, t: 0, ox: 0, oy: 0 },

	// earliest true crossing of the continuation segments from `fromSeg` on with any
	// reach's line, the other line read in the continuation segment's lap frame. A host
	// that migrated or was born while the route grew is met here, at the moment the
	// segments actually cross — the stored route's host is only a prediction.
	wrapScan(map, river, reach, fromSeg, toSeg) {
		const hit = RIVER.firstHit;
		hit.host = null;
		const samples = reach.samples;
		const nx = map.nx;
		const ny = map.ny;
		const lastSeg = toSeg === undefined ? samples.length - 2 : toSeg;
		for (let j = fromSeg; j <= lastSeg && j + 1 < samples.length; j++) {
			const a = samples[j];
			const b = samples[j + 1];
			const mx = (a.x + b.x) * 0.5;
			const my = (a.y + b.y) * 0.5;
			let bestU = Infinity;
			let bestHost = null;
			let bestI = 0;
			let bestT = 0;
			let bestOx = 0;
			let bestOy = 0;
			const selfIdx = river.reaches.indexOf(reach);
			for (let r = 0; r < river.reaches.length; r++) {
				const host = river.reaches[r];
				const hs = host.samples;
				if (!hs || hs.length < 2) continue;
				const self = host === reach;
				const skipFirst = !self && selfIdx >= 0 && host.dock && RIVER.dockFirst(host.dock) === selfIdx;
				const skipLast = !self && selfIdx >= 0 && host.dock && RIVER.dockLast(host.dock) === selfIdx;
				for (let i = 0; i + 1 < hs.length; i++) {
					if (self && (i === j - 1 || i === j || i === j + 1)) continue;
					// a mouth already docked onto this reach sits on its body by construction
					// and must not truncate the host's own continuation downstream of the join
					if (skipFirst && i === 0) continue;
					if (skipLast && i === hs.length - 2) continue;
					const c0 = hs[i];
					const d0 = hs[i + 1];
					const ox = map.wrapX ? Math.round((mx - (c0.x + d0.x) * 0.5) / nx) * nx : 0;
					const oy = map.wrapY ? Math.round((my - (c0.y + d0.y) * 0.5) / ny) * ny : 0;
					const cx = c0.x + ox;
					const cy = c0.y + oy;
					const dx = d0.x + ox;
					const dy = d0.y + oy;
					if (Math.max(cx, dx) < Math.min(a.x, b.x) || Math.min(cx, dx) > Math.max(a.x, b.x)) continue;
					if (Math.max(cy, dy) < Math.min(a.y, b.y) || Math.min(cy, dy) > Math.max(a.y, b.y)) continue;
					const cross = RIVER.segCross(a.x, a.y, b.x, b.y, cx, cy, dx, dy);
					if (!cross.ok || cross.u >= bestU) continue;
					bestU = cross.u;
					bestHost = host;
					bestI = i;
					bestT = cross.t;
					bestOx = ox;
					bestOy = oy;
				}
			}
			if (bestHost) {
				hit.host = bestHost;
				hit.j = j;
				hit.u = bestU;
				hit.x = a.x + (b.x - a.x) * bestU;
				hit.y = a.y + (b.y - a.y) * bestU;
				hit.i = bestI;
				hit.t = bestT;
				hit.ox = bestOx;
				hit.oy = bestOy;
				return hit;
			}
		}
		return hit;
	},

	// water of the stations a fold removes; a station another reach also holds keeps its
	// water with that reach — one vertex, one booking
	folded: { load: 0, vol: 0 },
	foldWater(river, samples, from, to) {
		const stamp = river ? RIVER.markShared(river) : 0;
		const out = RIVER.folded;
		out.load = 0;
		out.vol = 0;
		for (let k = from; k < to; k++) {
			const s = samples[k];
			if (s.sharedTwin === stamp) continue;
			out.load += s.load || 0;
			out.vol += s.vol || 0;
		}
		return out;
	},

	// end the continuation at its crossing point: stations past it fold their load into
	// the crossing station, which takes the point itself
	wrapTruncate(river, reach, last, j, u, x, y) {
		const samples = reach.samples;
		if (!last) {
			if (u >= 1 - 1e-9) {
				const keep = samples[j + 1];
				const f = RIVER.foldWater(river, samples, 0, j + 1);
				keep.load += f.load;
				keep.vol += f.vol;
				samples.splice(0, j + 1);
				return keep;
			}
			const keep = samples[j];
			keep.x = x;
			keep.y = y;
			const f = RIVER.foldWater(river, samples, 0, j);
			keep.load += f.load;
			keep.vol += f.vol;
			samples.splice(0, j);
			return keep;
		}
		if (u <= 1e-9) {
			const keep = samples[j];
			const f = RIVER.foldWater(river, samples, j + 1, samples.length);
			keep.load += f.load;
			keep.vol += f.vol;
			samples.length = j + 1;
			return keep;
		}
		const keep = samples[j + 1];
		keep.x = x;
		keep.y = y;
		const f = RIVER.foldWater(river, samples, j + 2, samples.length);
		keep.load += f.load;
		keep.vol += f.vol;
		samples.length = j + 2;
		return keep;
	},

	// a grown segment met a curve (wrapScan hit): the tail is cut at the crossing and
	// docked onto the host there — the own body included, same path, no split
	wrapHit(map, river, reach, hit, last) {
		if (hit.host === reach) {
			const jn = RIVER.selfJoin;
			if (hit.j > hit.i) {
				jn.bodySeg = hit.i;
				jn.bodyT = hit.t;
				jn.bodyX = hit.x - hit.ox;
				jn.bodyY = hit.y - hit.oy;
				jn.tailSeg = hit.j;
				jn.tailU = hit.u;
				jn.tailX = hit.x;
				jn.tailY = hit.y;
			} else {
				jn.bodySeg = hit.j;
				jn.bodyT = hit.u;
				jn.bodyX = hit.x;
				jn.bodyY = hit.y;
				jn.tailSeg = hit.i;
				jn.tailU = hit.t;
				jn.tailX = hit.x - hit.ox;
				jn.tailY = hit.y - hit.oy;
			}
			return RIVER.wrapSelfDock(map, river, reach, last);
		}
		RIVER.wrapTruncate(river, reach, last, hit.j, hit.u, hit.x, hit.y);
		// anchor the contact on the host with a bonded joint visit and keep its identity
		// so the docked tail tracks that exact vertex with zero gap
		const s0 = hit.host.samples[hit.i];
		const d0 = hit.host.samples[hit.i + 1];
		const vx = s0.x + (d0.x - s0.x) * hit.t;
		const vy = s0.y + (d0.y - s0.y) * hit.t;
		const dStart = Math.hypot(vx - s0.x, vy - s0.y);
		const dEnd = Math.hypot(vx - d0.x, vy - d0.y);
		const visit = dStart <= 1e-5 ? (s0.joint = true, s0)
			: dEnd <= 1e-5 ? (d0.joint = true, d0)
				: RIVER.insertVisit(hit.host.samples, hit.i + 1, hit.t, vx, vy, true);
		RIVER.dockEnd(map, river, reach, last, river.reaches.indexOf(hit.host), visit);
		return RIVER.wrapMeet(map, river, reach, hit.host, last);
	},

	// a grown arc no longer than COLLAPSE_MERGE ending on another reach is a leftover nub
	// hugging the host channel: fold its stations into the contact station (the tail,
	// already on the crossing) instead of docking a stub onto the host, the same fold a
	// short self-meeting loop gets. Anchored joints inside the span keep the docked stub
	// instead — folding would pull their anchors out from under the reaches docked there.
	foldNub(river, reach, last) {
		const samples = reach.samples;
		const st = RIVER.growState(reach, last);
		const mouthIdx = st.mouth ? samples.indexOf(st.mouth) : -1;
		if (!last) {
			if (mouthIdx < 1 || mouthIdx > samples.length - 1) return false;
			let arc = 0;
			for (let k = mouthIdx; k > 0; k--) {
				if (samples[k].joint) return false;
				arc += Math.hypot(samples[k].x - samples[k - 1].x, samples[k].y - samples[k - 1].y);
			}
			if (arc > RIVER.COLLAPSE_MERGE) return false;
			RIVER.preserveChannel(river, samples, 0, mouthIdx);
			const head = samples[mouthIdx];
			const f = RIVER.foldWater(river, samples, 0, mouthIdx);
			samples.splice(0, mouthIdx);
			head.load += f.load;
			head.vol += f.vol;
			head.joint = true;
			RIVER.remesh(samples);
			return true;
		}
		if (mouthIdx < 1 || mouthIdx >= samples.length - 1) return false;
		let arc = 0;
		for (let k = mouthIdx; k + 1 < samples.length; k++) {
			if (samples[k].joint) return false;
			arc += Math.hypot(samples[k + 1].x - samples[k].x, samples[k + 1].y - samples[k].y);
		}
		if (arc > RIVER.COLLAPSE_MERGE) return false;
		RIVER.preserveChannel(river, samples, mouthIdx, samples.length - 1);
		const tail = samples[samples.length - 1];
		const f = RIVER.foldWater(river, samples, mouthIdx, samples.length - 1);
		samples.splice(mouthIdx, samples.length - 1 - mouthIdx);
		tail.load += f.load;
		tail.vol += f.vol;
		tail.joint = true;
		RIVER.remesh(samples);
		return true;
	},

	// the continuation met a curve at the crossing: another reach takes the water through a
	// dock on the host as it stands now
	wrapMeet(map, river, reach, host, last) {
		const tail = reach.samples[last ? reach.samples.length - 1 : 0];
		const idx = river.reaches.indexOf(host);
		const selfIdx = river.reaches.indexOf(reach);
		if (idx >= 0 && selfIdx >= 0) {
			RIVER.foldNub(river, reach, last);
			if (last) RIVER.setDock(reach, -1, idx, river.reaches, selfIdx);
			else RIVER.setDock(reach, idx, -1, river.reaches, selfIdx);
			if (reach.dock && (last ? RIVER.dockLast(reach.dock) === idx : RIVER.dockFirst(reach.dock) === idx)) tail.joint = true;
		}
		return RIVER.wrapSettle(reach, last);
	},

	// the route ended beside the predicted host without crossing it: meet at the nearest
	// approach of the tail segment — tail cut onto the host line there, a bonded visit
	// anchored on the host at the same point, then the same dock as a crossing. False
	// when the host line is out of touch of the tail segment: the route missed its aim.
	wrapTouch(map, river, reach, host, last) {
		const samples = reach.samples;
		const j = last ? samples.length - 2 : 0;
		if (j < 0 || j + 1 >= samples.length) return false;
		const near = RIVER.dockNear(map, samples[j], samples[j + 1], host.samples, -1);
		if (near.i < 0 || near.d > RIVER.DOCK_R) return false;
		const c0 = host.samples[near.i];
		const d0 = host.samples[near.i + 1];
		const hx = c0.x + (d0.x - c0.x) * near.t;
		const hy = c0.y + (d0.y - c0.y) * near.t;
		RIVER.insertVisit(host.samples, near.i + 1, near.t, hx, hy, true);
		RIVER.wrapTruncate(river, reach, last, j, near.s, hx + near.ox, hy + near.oy);
		RIVER.wrapMeet(map, river, reach, host, last);
		return true;
	},

	// the continuation stops growing and keeps the water it carries as a free end; a settled
	// end is never restarted from the bottom band
	wrapSettle(reach, last) {
		const st = RIVER.growState(reach, last);
		st.fed = false;
		st.done = true;
		st.hostReach = null;
		// where and with how much water the end settled: re-arming compares against
		// this point, so an end that gains water or moves grows again wherever it is
		const samples = reach.samples;
		const tail = samples && samples.length ? samples[last ? samples.length - 1 : 0] : null;
		st.settleX = tail ? tail.x : undefined;
		st.settleY = tail ? tail.y : undefined;
		st.settleQ = RIVER.endFlux(reach, last);
		st.settleDig = typeof BED !== 'undefined' ? !!BED.digToLower : false;
		st.settleSign = st.sign || 1;
		// the lap the route belonged to when it settled: an end settled in-frame (never
		// seam-grown) may still re-enter when Y-wrap comes on; a seam-settled end may not
		st.settleLap = st.lap || 0;
		return reach;
	},

	// scratch join descriptor: the body segment and point where the continuation meets the
	// own body, and the tail segment cut at that same point (body point in the body segment's
	// lap frame, tail point in the tail segment's)
	selfJoin: { bodySeg: 0, bodyT: 0, bodyX: 0, bodyY: 0, tailSeg: 0, tailU: 0, tailX: 0, tailY: 0 },

	// scratch result of dockNear: the closest host segment to a grown segment, read in
	// the grown segment's lap frame (ox/oy is the offset the host copy was read at)
	nearHit: { d: 0, i: -1, s: 0, t: 0, ox: 0, oy: 0 },

	// closest pair of segment ab with a host polyline's segments, the host read in ab's
	// lap frame. skipJ >= 0 also skips the host segments adjacent to ab's own index (a
	// tail segment measured against its own body).
	dockNear(map, a, b, hs, skipJ) {
		const hit = RIVER.nearHit;
		hit.d = Infinity;
		hit.i = -1;
		const mx = (a.x + b.x) * 0.5;
		const my = (a.y + b.y) * 0.5;
		for (let i = 0; i + 1 < hs.length; i++) {
			if (skipJ >= 0 && (i === skipJ - 1 || i === skipJ || i === skipJ + 1)) continue;
			const c0 = hs[i];
			const d0 = hs[i + 1];
			const ox = map.wrapX ? Math.round((mx - (c0.x + d0.x) * 0.5) / map.nx) * map.nx : 0;
			const oy = map.wrapY ? Math.round((my - (c0.y + d0.y) * 0.5) / map.ny) * map.ny : 0;
			const near = RIVER.segNear(a.x, a.y, b.x, b.y, c0.x + ox, c0.y + oy, d0.x + ox, d0.y + oy);
			if (near.d >= hit.d) continue;
			hit.d = near.d;
			hit.i = i;
			hit.s = near.s;
			hit.t = near.t;
			hit.ox = ox;
			hit.oy = oy;
		}
		return hit;
	},

	// the continuation ended within touch of the own body without crossing it (the route
	// grazed along the channel one lap down): the same meeting as a crossing, at the
	// closest pair of the tail segment and a non-adjacent body segment, in the lap frame
	wrapSelfGraze(map, reach, last) {
		const samples = reach.samples;
		const n = samples.length;
		if (n < 4) return false;
		const jn = RIVER.selfJoin;
		const j = last ? n - 2 : 0;
		const near = RIVER.dockNear(map, samples[j], samples[j + 1], samples, j);
		if (near.i < 0 || near.d > RIVER.DOCK_R) return false;
		const c0 = samples[near.i];
		const d0 = samples[near.i + 1];
		jn.bodySeg = near.i;
		jn.bodyT = near.t;
		jn.bodyX = c0.x + (d0.x - c0.x) * near.t;
		jn.bodyY = c0.y + (d0.y - c0.y) * near.t;
		jn.tailSeg = j;
		jn.tailU = near.s;
		jn.tailX = samples[j].x + (samples[j + 1].x - samples[j].x) * near.s;
		jn.tailY = samples[j].y + (samples[j + 1].y - samples[j].y) * near.s;
		return true;
	},

	// the continuation met the own body at the contact (selfJoin): split the reach at the
	// contact like any cross-reach cut. Both pieces share one junction station by identity
	// (`ringAt`): the loop piece's tail feeds the upstream contact and the upstream piece's
	// tail feeds the loop's head, so water and sediment cross the ring without a hand-off
	// to another reach object. A loop no longer than COLLAPSE_MERGE is a leftover hugging
	// the channel: fold its stations into the contact station and end the reach there.
	wrapSelfDock(map, river, reach, last) {
		const jn = RIVER.selfJoin;
		RIVER.wrapTruncate(river, reach, last, jn.tailSeg, jn.tailU, jn.tailX, jn.tailY);
		const samples = reach.samples;
		const visit = RIVER.insertVisit(samples, jn.bodySeg + 1, jn.bodyT, jn.bodyX, jn.bodyY);
		const at = samples.indexOf(visit);
		if (!last) {
			let arc = 0;
			for (let k = 0; k < at; k++) arc += Math.hypot(samples[k + 1].x - samples[k].x, samples[k + 1].y - samples[k].y);
			if (arc <= RIVER.COLLAPSE_MERGE) {
				RIVER.preserveChannel(river, samples, 0, at);
				const f = RIVER.foldWater(river, samples, 0, at);
				samples.splice(0, at);
				samples[0].load += f.load;
				samples[0].vol += f.vol;
				RIVER.remesh(samples);
				return RIVER.wrapSettle(reach, false);
			}
			const idxF = river.reaches.indexOf(reach);
			if (river.reaches.length >= RIVER.REACH_CAP) {
				RIVER.setDock(reach, idxF, RIVER.dockLast(reach.dock), river.reaches, idxF);
				if (reach.dock && RIVER.dockFirst(reach.dock) === idxF) samples[0].joint = true;
				return RIVER.wrapSettle(reach, false);
			}
			const partExtra = samples.slice(0, at + 1);
			const partKeep = samples.slice(at);
			partExtra[at] = RIVER.cloneStation(visit);
			const keep = RIVER.cutPiece(reach, partKeep, true, reach.closed || reach.cutLast);
			const extra = RIVER.cutPiece(reach, partExtra, reach.closed || reach.cutFirst, true);
			if (reach.recaptured) {
				keep.recaptured = true;
				extra.recaptured = true;
			}
			river.reaches[idxF] = keep;
			river.reaches.push(extra);
			RIVER.setDock(extra, -1, idxF, river.reaches, river.reaches.length - 1);
			keep.samples[0].joint = true;
			extra.samples[extra.samples.length - 1].joint = true;
			extra.ringAt = keep.samples[0];
			keep.ringAt = extra.samples[extra.samples.length - 1];
			RIVER.wrapSettle(keep, true);
			RIVER.wrapSettle(keep, false);
			RIVER.wrapSettle(extra, true);
			RIVER.wrapSettle(extra, false);
			RIVER.wrapSettle(reach, true);
			RIVER.wrapSettle(reach, false);
			const bothF = [keep, extra];
			for (let i = 0; i < 2; i++) {
				RIVER.refresh(map, bothF[i]);
				LAW.updateReach(bothF[i]);
				RIVER.remesh(bothF[i].samples);
			}
			return keep;
		}
		let arc = 0;
		for (let k = at; k + 1 < samples.length; k++) arc += Math.hypot(samples[k + 1].x - samples[k].x, samples[k + 1].y - samples[k].y);
		if (arc <= RIVER.COLLAPSE_MERGE) {
			RIVER.cleanCut(river, reach, at, samples.length - 1);
			RIVER.remesh(samples);
			return RIVER.wrapSettle(reach, true);
		}
		const idx = river.reaches.indexOf(reach);
		if (river.reaches.length >= RIVER.REACH_CAP) {
			// at the cap the pin is the only room left: the self-dock as a fallback
			RIVER.setDock(reach, RIVER.dockFirst(reach.dock), idx, river.reaches, idx);
			if (reach.dock && RIVER.dockLast(reach.dock) === idx) samples[samples.length - 1].joint = true;
			return RIVER.wrapSettle(reach, true);
		}
		const partA = samples.slice(0, at + 1);
		const partB = samples.slice(at);
		partB[0] = RIVER.cloneStation(visit);
		const keep = RIVER.cutPiece(reach, partA, reach.closed || reach.cutFirst, true);
		const extra = RIVER.cutPiece(reach, partB, true, reach.closed || reach.cutLast);
		if (reach.recaptured) {
			keep.recaptured = true;
			extra.recaptured = true;
		}
		river.reaches[idx] = keep;
		river.reaches.push(extra);
		RIVER.setDock(extra, idx, -1, river.reaches, river.reaches.length - 1);
		keep.samples[keep.samples.length - 1].joint = true;
		extra.samples[0].joint = true;
		// one station per end: each piece's tail feeds the contact station on the other side
		extra.ringAt = keep.samples[keep.samples.length - 1];
		keep.ringAt = extra.samples[0];
		RIVER.wrapSettle(keep, true);
		RIVER.wrapSettle(keep, false);
		RIVER.wrapSettle(extra, true);
		RIVER.wrapSettle(extra, false);
		// the original object is retired by the split; captured references read finished
		RIVER.wrapSettle(reach, true);
		RIVER.wrapSettle(reach, false);
		const both = [keep, extra];
		for (let i = 0; i < 2; i++) {
			RIVER.refresh(map, both[i]);
			LAW.updateReach(both[i]);
			RIVER.remesh(both[i].samples);
		}
		return keep;
	},

	// the stored route ran out with no crossing on the grown segments: meet the curve the
	// route aimed at where the tail ended (a cell touch the segments only grazed), or
	// re-enter the next lap — unless two laps already ran with no meeting, which settles
	// the tail instead of growing ghost laps forever
	wrapFinish(map, river, reach, last, otherLap) {
		const samples = reach.samples;
		const st = RIVER.growState(reach, last);
		// only grown segments can have met something new: from the mouth the route
		// started at, or (seam routes, whose mouth may have folded away) from the first
		// station past the other end's lap. Scanning the whole body would re-meet junctions
		// the body already carries and cut the reach at one of them.
		let fromSeg = 0;
		let toSeg = samples.length - 2;
		const mouthIdx = st.mouth ? samples.indexOf(st.mouth) : -1;
		if (last) {
			if (mouthIdx >= 0) fromSeg = mouthIdx;
			else {
				fromSeg = -1;
				for (let i = 0; i < samples.length; i++) {
					if (MAP.lapOf(map, samples[i].y) > otherLap) { fromSeg = Math.max(0, i - 1); break; }
				}
				if (fromSeg < 0) fromSeg = Math.max(0, samples.length - 2);
			}
		} else {
			if (mouthIdx >= 0) toSeg = Math.min(mouthIdx, samples.length - 2);
			else {
				toSeg = -1;
				for (let i = samples.length - 1; i >= 0; i--) {
					if (MAP.lapOf(map, samples[i].y) > otherLap) { toSeg = Math.min(i, samples.length - 2); break; }
				}
				if (toSeg < 0) toSeg = samples.length - 2;
			}
		}
		const hit = RIVER.wrapScan(map, river, reach, fromSeg, toSeg);
		if (hit.host) return RIVER.wrapHit(map, river, reach, hit, last);
		const host = st.hostReach;
		if (host && river.reaches.indexOf(host) >= 0) {
			if (host !== reach && RIVER.wrapTouch(map, river, reach, host, last)) return reach;
			// the route grazed the own body without crossing it: the same meeting as a
			// crossing, docked at the touch instead of wrapping another lap
			if (host === reach && RIVER.wrapSelfGraze(map, reach, last)) return RIVER.wrapSelfDock(map, river, reach, last);
		}
		// no crossing and no predicted host: the tail may still have ended within
		// touch of some channel (its own body included) — meet at the nearest approach
		if (samples.length >= 2) {
			const j = last ? samples.length - 2 : 0;
			let bestHost = null;
			let bestD = Infinity;
			let bI = -1;
			let bS = 0;
			let bT = 0;
			let bOx = 0;
			let bOy = 0;
			for (let r = 0; r < river.reaches.length; r++) {
				const host = river.reaches[r];
				const hs = host.samples;
				if (!hs || hs.length < 2) continue;
				const near = RIVER.dockNear(map, samples[j], samples[j + 1], hs, host === reach ? j : -1);
				if (near.i < 0 || near.d >= bestD) continue;
				bestD = near.d;
				bestHost = host;
				bI = near.i;
				bS = near.s;
				bT = near.t;
				bOx = near.ox;
				bOy = near.oy;
			}
			if (bestHost && bestD <= RIVER.DOCK_R) {
				const hs = bestHost.samples;
				const c0 = hs[bI];
				const d0 = hs[bI + 1];
				const hx = c0.x + (d0.x - c0.x) * bT;
				const hy = c0.y + (d0.y - c0.y) * bT;
				if (bestHost === reach) {
					const jn = RIVER.selfJoin;
					jn.bodySeg = bI;
					jn.bodyT = bT;
					jn.bodyX = hx;
					jn.bodyY = hy;
					jn.tailSeg = j;
					jn.tailU = bS;
					jn.tailX = samples[j].x + (samples[j + 1].x - samples[j].x) * bS;
					jn.tailY = samples[j].y + (samples[j + 1].y - samples[j].y) * bS;
					return RIVER.wrapSelfDock(map, river, reach, last);
				}
				RIVER.insertVisit(hs, bI + 1, bT, hx, hy, true);
				RIVER.wrapTruncate(river, reach, last, j, bS, hx + bOx, hy + bOy);
				return RIVER.wrapMeet(map, river, reach, bestHost, last);
			}
		}
		if (st.lap - otherLap >= RIVER.WRAP_SPAN) return RIVER.wrapSettle(reach, last);
		RIVER.wrapAgain(map, river, reach, last);
		return reach;
	},

	// keep wrapping: the route ended without meeting another curve, so the continuation
	// re-enters the next lap at the bottom of the lap it just laid and keeps going. The
	// stored tile is periodic, so this is the same trace shifted by one lap.
	wrapAgain(map, river, reach, last) {
		// without Y-wrap there is no next lap to re-enter: the end settles where it ended
		if (!map || !map.wrapY) return RIVER.wrapSettle(reach, last);
		const samples = reach.samples;
		const endS = samples[last ? samples.length - 1 : 0];
		const st = RIVER.growState(reach, last);
		const lap = st.lap + 1;
		const entryX = endS.x;
		const entryCx = Math.round(entryX);
		const entryCellX = map.wrapX ? MAP.mod(entryCx, map.nx) : (entryCx < 0 ? 0 : entryCx > map.nx - 1 ? map.nx - 1 : entryCx);
		this.wrapRoute(map, river, reach, last, entryX, lap, entryCellX, MAP.entryRow(map));
		st.seam = false;
		return reach;
	},

	// dig and append the next chunk of the stored route, a lead ahead of the wet front:
	// the channel visibly extends downhill, through pits, only as fast as the current can
	// follow. Stations are born at the mouth's reference width with no water in them;
	// the arriving wave syncs width to its own flow as it passes.
	// force consumes the route regardless of the water (fixtures).
	growWrap(map, river, reach, last, force) {
		const st = RIVER.growState(reach, last);
		if (!st.fed || (reach.dock && (last ? RIVER.dockLast(reach.dock) >= 0 : RIVER.dockFirst(reach.dock) >= 0))) return reach;
		if (!st.path) return reach;
		// the stored route was walked under the rule in force when it was traced: once the
		// checkbox moves, the rest of it is not the walk the user asked for, so the mouth
		// re-traces from where it stands
		if (!!st.dig !== (typeof BED !== 'undefined' ? !!BED.digToLower : false) || (st.sign || 1) !== MAP.lapSign(map)) {
			st.fed = false;
			st.path = null;
			RIVER.growFrom(map, river, reach, last);
			return st.fed ? RIVER.growWrap(map, river, reach, last, force) : reach;
		}
		// with artificial digging off there is no bed to continue: the mouth settles where it is
		// and pools, instead of extending a channel the switch forbids
		if (typeof BED !== 'undefined' && !BED.digToLower) {
			RIVER.wrapSettle(reach, last);
			return reach;
		}
		if (map) {
			RIVER.MAP_NX = map.nx;
			RIVER.MAP_NY = map.ny;
			RIVER.WRAP_X = !!map.wrapX;
			RIVER.WRAP_Y = !!map.wrapY;
		}
		const samples = reach.samples;
		const front = force ? (last ? samples.length - 1 : 0) : RIVER.wrapFront(reach, last);
		if (front < 0) return reach;
		const lead = last ? samples.length - 1 - front : front;
		if (!force && lead >= RIVER.WRAP_LEAD) return reach;
		const path = st.path;
		const nx = map.nx;
		const ny = map.ny;
		const end = Math.min(st.join, st.at + RIVER.WRAP_CHUNK);
		const seam = !st.seam;
		// the chunk starts at the mouth's own cell, so the envelope re-anchors at the carved
		// ground the mouth stands in and the trench continues its own gradient; re-digging a
		// longer overlap would pull already dug cells toward this chunk's shallower ramp
		const digFrom = Math.max(0, st.at - 1);
		const digCells = path.subarray(digFrom, end);
		// a seam chunk starts on the entry row, one lap from the mouth: its trench continues
		// the mouth's carved level across the rim, never the entry cell's stored ground
		const mouthS = samples[last ? samples.length - 1 : 0];
		const seamLevel = seam
			? MAP.ground(map, MAP.mod(Math.round(mouthS.x), nx) + MAP.mod(Math.round(mouthS.y), ny) * nx)
			: undefined;
		if (digCells.length) BED.dig(map, digCells, seamLevel);
		const dug = BED.dug || 0;
		const px = [];
		const py = [];
		if (seam) {
			px.push(mouthS.x, st.entry);
			py.push(mouthS.y, MAP.lapRow(map, st.lap, MAP.entryRow(map)));
		} else {
			px.push(mouthS.x);
			py.push(mouthS.y);
		}
		let ux = st.ux;
		let prevCx = st.cx;
		for (let k = st.at; k < end; k++) {
			const cx = path[k] % nx;
			ux += MAP.deltaX(map, cx - prevCx);
			prevCx = cx;
			px.push(ux);
			py.push(MAP.lapRow(map, st.lap, (path[k] / nx) | 0));
		}
		// the appended chunk gets the smoothing a seeded path gets: the monotone trace walks
		// cell centres, and resampled without these passes every turn of the trace stays in
		// the stations as a hard 45-degree corner the elastic pass may not touch (joints aside)
		const gx = Float64Array.from(px);
		const gy = Float64Array.from(py);
		for (let pass = 0; pass < RIVER.SMOOTH_PASSES; pass++) {
			RIVER.smoothArray(gx);
			RIVER.smoothArray(gy);
		}
		const raw = RIVER.resample(gx, gy, px.length);
		// new stations take the reference width and discharge the mouth carries now, not
		// the snapshot from when the route was stored: the arriving wave syncs from there.
		// The bed comes from the mouth too: the dig continues the trench the mouth already
		// has, so a pulse running while the tail grows never writes wide children
		const otherLap = MAP.lapOf(map, samples[last ? 0 : samples.length - 1].y);
		let mouthSlopeRef = 0;
		for (let i = last ? samples.length - 1 : 0; i >= 0 && i < samples.length; i += last ? -1 : 1) {
			if (MAP.lapOf(map, samples[i].y) > otherLap) continue;
			const mouth = samples[i];
			if (mouth.wRef > 0) st.wRef = mouth.wRef;
			else if (mouth.w > 0) st.wRef = mouth.w;
			if (mouth.bed > 0) st.bed = mouth.bed;
			if (mouth.qBase >= 0) st.q = mouth.qBase;
			else if (mouth.q > 0) st.q = mouth.q;
			mouthSlopeRef = mouth.slopeRef || 0;
			break;
		}
		const wNew = st.wRef > 0 ? st.wRef : 1;
		const bedNew = st.bed > 0 ? st.bed : wNew;
		const qNew = st.q >= 0 ? st.q : 0;
		const made = [];
		for (let i = 1; i < raw.n; i++) {
			const s = RIVER.section(raw.x[i], raw.y[i]);
			s.w = bedNew;
			s.wRef = wNew;
			s.bed = bedNew;
			s.slopeRef = mouthSlopeRef;
			s.wExcess = bedNew - wNew;
			s.q = 0;
			s.qBase = 0;
			s.qRef = qNew;
			made.push(s);
		}
		const rawStart = samples.length;
		if (last) {
			for (let i = 0; i < made.length; i++) samples.push(made[i]);
		} else {
			made.reverse();
			for (let i = made.length - 1; i >= 0; i--) samples.unshift(made[i]);
			if (samples.length > rawStart) reach.inletAt = RIVER.sourceIndex(reach);
		}
		st.seam = true;
		st.at = end;
		st.ux = ux;
		st.cx = prevCx;
		// dug terrain becomes suspended load in the new stations — credited whether or
		// not the water ledger is visible from here, or the dig would vanish from closure
		if (dug > 0) {
			const share = dug / Math.max(1, samples.length - rawStart);
			if (last) {
				for (let i = rawStart; i < samples.length; i++) samples[i].load += share;
			} else {
				for (let i = 0; i < samples.length - rawStart; i++) samples[i].load += share;
			}
			if (typeof WATER !== 'undefined' && WATER.ledger) WATER.ledger.eroded += dug;
		}
		// a curve the route did not predict — migrated, cut, or born since the route was
		// stored — is met the moment the grown segments actually cross it, in the lap
		// frame the topology grid cannot see; the end segment is cut at the crossing
		const hit = last
			? RIVER.wrapScan(map, river, reach, Math.max(0, rawStart - 1))
			: RIVER.wrapScan(map, river, reach, 0, Math.max(0, samples.length - rawStart - 1));
		if (hit.host) {
			RIVER.wrapHit(map, river, reach, hit, last);
			return reach;
		}
		if (st.at >= st.join) {
			if (st.stalled) RIVER.wrapSettle(reach, last);
			else RIVER.wrapFinish(map, river, reach, last, otherLap);
		}
		return reach;
	},

	// consume the stored route at once: geometry fixtures build the continuation
	// without waiting for the water. Geometry is eager and stops at the lap boundary;
	// keep-wrapping and subsequent laps are driven by the wet front, not this pass.
	buildWrap(map, river, reach, last) {
		const end = last === undefined ? true : last;
		const st = RIVER.growState(reach, end);
		const lap0 = st.lap;
		let guard = 0;
		while (st.fed && st.lap === lap0 && guard++ < 1000) {
			RIVER.growWrap(map, river, reach, end, true);
		}
		return reach;
	},

	// turning Y-wrap off cuts the continuations at the seam: their suspended load returns
	// to the mouth station that fed them, so the ledger keeps every grain
	stripWrap(map, river) {
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			const samples = reach.samples;
			if (!samples || !samples.length || !map || !(map.ny > 0)) continue;
			// continuation stations live in laps above the stored tile: the lap-zero span
			// is the body, and the lap>0 runs at either end are seam growth from that end
			let firstBody = -1;
			let lastBody = -1;
			for (let i = 0; i < samples.length; i++) {
				if (MAP.lapOf(map, samples[i].y) === 0) {
					if (firstBody < 0) firstBody = i;
					lastBody = i;
				}
			}
			const stF = reach.growFirst;
			const stL = reach.growLast;
			// a stored route aimed at a lap below the stored tile is seam growth even
			// before its first station is dug: turning wrap off abandons it with the
			// stations. In-frame routes keep their state untouched.
			const dropFirst = firstBody > 0 || !!(stF && stF.fed && stF.lap > 0);
			const dropLast = (lastBody >= 0 && lastBody < samples.length - 1) || !!(stL && stL.fed && stL.lap > 0);
			if (!dropFirst && !dropLast && firstBody >= 0) continue;
			let removedFirst = 0;
			let removedLast = 0;
			let loadFirst = 0;
			let volFirst = 0;
			let loadLast = 0;
			let volLast = 0;
			if (firstBody < 0) {
				removedFirst = samples.length;
				for (let i = 0; i < samples.length; i++) { loadFirst += samples[i].load || 0; volFirst += samples[i].vol || 0; }
				samples.length = 0;
			} else {
				if (firstBody > 0) {
					removedFirst = firstBody;
					for (let i = 0; i < firstBody; i++) { loadFirst += samples[i].load || 0; volFirst += samples[i].vol || 0; }
				}
				if (lastBody < samples.length - 1) {
					removedLast = samples.length - 1 - lastBody;
					for (let i = lastBody + 1; i < samples.length; i++) { loadLast += samples[i].load || 0; volLast += samples[i].vol || 0; }
				}
				if (removedLast > 0) samples.length = lastBody + 1;
				if (removedFirst > 0) samples.splice(0, removedFirst);
				if (samples.length) {
					samples[0].load += loadFirst;
					samples[0].vol += volFirst;
					samples[samples.length - 1].load += loadLast;
					samples[samples.length - 1].vol += volLast;
				}
			}
			if (!samples.length) {
				// a whole continuation piece strips away: its load returns to the
				// junction station it closed on
				const load = loadFirst + loadLast;
				const vol = volFirst + volLast;
				if (load > 0 && reach.ringAt) {
					let home = false;
					for (let h = 0; h < river.reaches.length && !home; h++) {
						const at = river.reaches[h].samples.indexOf(reach.ringAt);
						if (at >= 0) {
							river.reaches[h].samples[at].load += load;
							river.reaches[h].samples[at].vol += vol;
							home = true;
						}
					}
					if (!home && typeof WATER !== 'undefined' && WATER.ledger) WATER.ledger.pending += load;
					if (!home && vol > 0 && typeof WATER !== 'undefined' && WATER.amount) WATER.amount.pooled += vol;
				} else if (vol > 0 && typeof WATER !== 'undefined' && WATER.amount) WATER.amount.pooled += vol;
			}
			if (removedLast > 0 && reach.dock && RIVER.dockLast(reach.dock) >= 0) {
				reach.dock.last = false;
				reach.dock.toLast = -1;
				if (RIVER.dockFirst(reach.dock) < 0) reach.dock = null;
			}
			if (removedFirst > 0 && reach.dock && RIVER.dockFirst(reach.dock) >= 0) {
				reach.dock.first = false;
				reach.dock.toFirst = -1;
				if (RIVER.dockLast(reach.dock) < 0) reach.dock = null;
			}
			if (removedFirst > 0 || removedLast > 0) reach.ringAt = null;
			if (dropFirst && stF) RIVER.resetGrow(stF);
			if (dropLast && stL) RIVER.resetGrow(stL);
		}
		return river;
	},

	ensureWrap(map, river, metrics) {
		if (!river || !river.reaches || !map) return river;
		// turning Y-wrap off cuts any lap-down stations at the seam; growth with no seam
		// stations (in-frame routes) is left running
		if (!map.wrapY) RIVER.stripWrap(map, river);
		const reaches = river.reaches;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const samples = reach.samples;
			if (!samples || samples.length < 2) continue;
			// each end is its own continuation: a settled end re-arms when it has moved
			// or gained water since it settled, or when Y-wrap newly applies at the
			// downhill band; until then it is an ordinary free end and does not
			// re-trace the same route every step
			for (let e = 0; e < 2; e++) {
				const last = e === 1;
				const st = RIVER.growState(reach, last);
				const end = RIVER.endFacts(map, reach, last);
				const open = end.kind === 'pool';
				if (!st.fed && st.done && open && end.wet) {
					const endS = samples[last ? samples.length - 1 : 0];
					const moved = st.settleX === undefined || Math.hypot(MAP.deltaX(map, endS.x - st.settleX), endS.y - st.settleY) > RIVER.WRAP_BAND;
					const grew = end.flux > (st.settleQ || 0) + RIVER.WRAP_FRONT;
					const otherS = samples[last ? 0 : samples.length - 1];
					const seam = map.wrapY && (st.settleLap || 0) <= MAP.lapOf(map, otherS.y) && end.seam;
					const digChanged = (typeof BED !== 'undefined' ? !!BED.digToLower : false) !== !!st.settleDig;
					// an end settled on one ramp continues the other way round once the ramp turns
					const signChanged = (st.settleSign || 1) !== MAP.lapSign(map);
					if (moved || grew || seam || digChanged || signChanged) st.done = false;
				}
				if (!st.fed && !st.done && open && end.wet) RIVER.growFrom(map, river, reach, last);
				// the step start grows the route; the post-topology pass only refreshes metrics,
				// so one step never digs two chunks
				if (st.fed && !metrics) RIVER.growWrap(map, river, reach, last);
			}
			if (metrics && samples && samples.length) RIVER.refreshWrapMetrics(map, reach);
		}
		return river;
	},

	// waterline follows the ground, pooled at the upstream level where ground rises: no uphill flow.
	// A station's lap comes from its unwrapped row, so continuation stations past the seam
	// read the same tile one lapDrop lower and the pooled line keeps falling across the seam.
	updateWaterline(map, samples) {
		const drop = map && map.wrapY ? MAP.lapDrop(map) : 0;
		let top = Infinity;
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			s.shift = drop ? MAP.lapOf(map, s.y) * drop : 0;
			const raw = MAP.flowGround(map, s.x, s.y, s.shift, drop);
			s.ground = raw;
			if (raw < top) top = raw;
			s.wl = top;
		}
		return samples;
	},

	refreshWrapMetrics(map, reach) {
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		if (samples[0] && samples[0].fpOutL) RIVER.buildFootprints(map, reach);
		return reach;
	},

	// central difference of neighbouring waterlines over arc length; one-sided at the open ends
	updateSlopes(samples) {
		const n = samples.length;
		for (let i = 0; i < n; i++) {
			const a = samples[i > 0 ? i - 1 : 0];
			const b = samples[i < n - 1 ? i + 1 : n - 1];
			const span = b.s - a.s;
			samples[i].slope = span > 0 ? (a.wl - b.wl) / span : 0;
		}
		return samples;
	},

	// Shores are the pixels adjacent to the curve: outer strips tile the one-cell band centred on it
	// and deposit strips sit one cell farther out, so hydraulic width never positions a terrain edit.
	// A deposit strip skips every cell an outer strip owns, so no cell is cut and filled in one step.
	mark: null,
	stamp: 0,
	buildFootprints(map, reach) {
		const samples = reach.samples;
		const size = map.nx * map.ny;
		let mark = RIVER.mark;
		if (!mark || mark.length !== size) mark = RIVER.mark = new Uint32Array(size);
		RIVER.stamp++;
		if (RIVER.stamp > 0xfffffffe) {
			mark.fill(0);
			RIVER.stamp = 1;
		}
		const stamp = RIVER.stamp;
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			RIVER.buildStrip(map, s, 1, 0, s.fpOutL, false);
			RIVER.buildStrip(map, s, -1, 0, s.fpOutR, false);
		}
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			for (let k = 0; k < s.fpOutL.n; k++) mark[s.fpOutL.cells[k]] = stamp;
			for (let k = 0; k < s.fpOutR.n; k++) mark[s.fpOutR.cells[k]] = stamp;
		}
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			const fill = RIVER.STRIP_DEPTH * 2;
			RIVER.buildStrip(map, s, 1, fill, s.fpInL, true);
			RIVER.buildStrip(map, s, -1, fill, s.fpInR, true);
		}
	},

	// strip along one bank: side +1/-1 picks +n/-n, start offsets the strip base outward from the centreline
	buildStrip(map, sample, side, start, fp, skipMarked) {
		fp.n = 0;
		if (!(sample.ds > 0) || !(sample.w > 0) || (!sample.tx && !sample.ty)) return fp;
		const tx = sample.tx;
		const ty = sample.ty;
		const ux = sample.nx * side;
		const uy = sample.ny * side;
		const bx = sample.x + ux * start;
		const by = sample.y + uy * start;
		const h = sample.ds * 0.5;
		const depth = RIVER.STRIP_DEPTH;
		let minX = Infinity;
		let maxX = -Infinity;
		let minY = Infinity;
		let maxY = -Infinity;
		for (let c = 0; c < 4; c++) {
			const l = c & 1 ? h : -h;
			const m = c & 2 ? depth : 0;
			const px = bx + tx * l + ux * m;
			const py = by + ty * l + uy * m;
			if (px < minX) minX = px;
			if (px > maxX) maxX = px;
			if (py < minY) minY = py;
			if (py > maxY) maxY = py;
		}
		const x0 = Math.floor(minX - 0.5);
		const x1 = Math.ceil(maxX + 0.5);
		const y0 = Math.floor(minY - 0.5);
		const y1 = Math.ceil(maxY + 0.5);
		const mark = RIVER.mark;
		const stamp = RIVER.stamp;
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const px = x - bx;
				const py = y - by;
				const l = px * tx + py * ty;
				const m = px * ux + py * uy;
				if (l < -h - 0.75 || l > h + 0.75 || m < -0.75 || m > depth + 0.75) continue;
				const area = RIVER.overlapArea(x, y, bx, by, tx, ty, ux, uy, h, depth);
				if (!(area > 1e-5)) continue;
				const cell = MAP.cellAt(map, x, y);
				if (cell < 0) continue;
				if (skipMarked && mark && mark[cell] === stamp) continue;
				if (fp.n >= RIVER.FP_CAP) return fp;
				fp.cells[fp.n] = cell;
				fp.cov[fp.n] = area;
				fp.n++;
			}
		}
		return fp;
	},

	// area of the unit cell square clipped to the strip rectangle, in the strip's local frame
	overlapArea(cx, cy, bx, by, tx, ty, ux, uy, h, depth) {
		const poly = RIVER.poly;
		let k = 0;
		for (let c = 0; c < 4; c++) {
			const dx = c === 1 || c === 2 ? 0.5 : -0.5;
			const dy = c >= 2 ? 0.5 : -0.5;
			const px = cx + dx - bx;
			const py = cy + dy - by;
			poly[k++] = px * tx + py * ty;
			poly[k++] = px * ux + py * uy;
		}
		let count = 4;
		count = RIVER.clipEdge(poly, count, 0, -h, 1);
		if (!count) return 0;
		count = RIVER.clipEdge(poly, count, 0, h, -1);
		if (!count) return 0;
		count = RIVER.clipEdge(poly, count, 1, 0, 1);
		if (!count) return 0;
		count = RIVER.clipEdge(poly, count, 1, depth, -1);
		if (!count) return 0;
		let area = 0;
		for (let i = 0; i < count; i++) {
			const a = i * 2;
			const b = ((i + 1) % count) * 2;
			area += poly[a] * poly[b + 1] - poly[b] * poly[a + 1];
		}
		return Math.abs(area) * 0.5;
	},

	// Sutherland-Hodgman against axis >= bound (keep=1) or axis <= bound (keep=-1); writes back in place
	clipEdge(poly, count, axis, bound, keep) {
		const edge = RIVER.edge;
		let out = 0;
		let ax = poly[(count - 1) * 2 + axis];
		let inA = keep > 0 ? ax >= bound : ax <= bound;
		for (let i = 0; i < count; i++) {
			const bx = poly[i * 2 + axis];
			const inB = keep > 0 ? bx >= bound : bx <= bound;
			if (inB !== inA) {
				const t = (bound - ax) / (bx - ax);
				edge[out * 2 + axis] = bound;
				edge[out * 2 + 1 - axis] = poly[((i - 1 + count) % count) * 2 + 1 - axis] +
					(poly[i * 2 + 1 - axis] - poly[((i - 1 + count) % count) * 2 + 1 - axis]) * t;
				out++;
			}
			if (inB) {
				edge[out * 2] = poly[i * 2];
				edge[out * 2 + 1] = poly[i * 2 + 1];
				out++;
			}
			ax = bx;
			inA = inB;
		}
		for (let i = 0; i < out * 2; i++) poly[i] = edge[i];
		return out;
	},

	// ---------------------------------------------------------------- topology
	// c52's collide -> resolveCrossings -> remesh order adapted to the centreline array.
	// A neck that closes is welded before the legs can cross (both legs split at their
	// closest points, migration moves <= 1 cell/step so WELD always fires first); the loop
	// between the visits detaches as a closed leftover reach and leftovers of at most
	// CLEAN_MAX stations are absorbed into the through channel instead. Junction stations
	// are inserted with zero load and their state lerped, so a cut only moves mass between
	// reaches. A crossing that slipped past the weld still junctionizes (both visits share
	// the intersection), and a crossing between reaches docks the split side onto points
	// +-WELD along the through line, so no cut ever draws an X.
	TOPO_CELL: 4,      // pair-query grid cell in cells; segments span <= 1.5 spacing
	TOPO_EXPAND: 1,    // bucket expansion so pairs within WELD share a bucket
	WELD: Math.SQRT2,  // neck gap in cells (one heightmap-cell diagonal) that triggers a cut
	TOUCH: 0.75,       // a crossing this close to either endpoint lands on it, not across it
	TOUCH_SPAN: 6,     // stations either side of a touch looked at when testing the other line
	JOINT_R: 0.25,     // a cut candidate this close to an existing joint is already cut; also
	                   // the reach a joint must sit at to read as a touch on the other line
	CLEAN_MAX: 3,      // a leftover with at most this many stations is absorbed, not detached
	CLEAN_R: 2,        // a crossing loop within this radius of the intersection is a fold artifact
	ABSORB_MAX: 6,     // a leftover the channel cut down to this size folds into the channel
	BOND_R: 1.5,       // bonded junction visits closer than this snap back together each step
	BOND_ID: 0,        // counter for junction visit pairs that must move as one
	TOPO_PASS_CAP: 64, // ops per step before giving up (pathological geometry guard)
	REACH_CAP: 256,    // leftover-count ceiling: beyond this, stop cutting (explosion guard)
	REMNANT_CAP: 256,  // retired-remnant ceiling (FIFO eviction; bounds memory & report size)
	REMNANT_DEDUP_R: 0.5, // cells; skip archiving a remnant that matches an existing one within this
	COLLAPSE_LEN: 18,  // closed leftover arc ceiling (cells; ~r=3 circle, 0 disables)
	COLLAPSE_MERGE: 8, // arc a shrunken small circuit must reach before it merges away
	COLLAPSE_RADIUS: 3.5, // max distance from centroid (cells; 0 = arc-only)
	SHRINK_DRY_ONLY: true, // leave closed loops alone while carrying routed water (routeQ > 0)
	SHRINK_BY_DT: true,    // scale SHRINK_RATE by dt instead of raw step count
	COLLAPSE_PERIOD: 200, // steps between collapse ticks, so the merge happens over time
	COLLAPSE_LINGER: 12,  // ticks a small leftover lingers before it is merged away
	SHRINK_RATE: 0.001,   // fraction of distance to centroid covered per dt (or per step)
	SHRINK_MAX: 0.03,     // cells per step a shrink may move one station
	topoStats: { weld: 0, cross: 0, crossReach: 0, clean: 0, detach: 0, absorb: 0, reconnect: 0, cap: 0, skip: 0 },
	topoStamp: 0,      // bumped per topology resolve: a piece cut loose this pass is channel
	topoHit: { kind: 0, straddle: 0, rA: 0, iA: 0, rB: 0, iB: 0, tA: 0, tB: 0, ax: 0, ay: 0, bx: 0, by: 0 },
	topo: null,        // persistent segment grid (no per-step allocation)
	near: { s: 0, t: 0, d: 0 },

	// CSR-style grid over every reach's segments in the 2D rendered tile frame [0, nx) x [0, ny).
	// Wrapped segments are folded home and duplicated across any seam they straddle (storing
	// their unwrapped offset ox/oy), so any pair whose drawn lines meet shares a grid cell.
	buildTopoGrid(map, river) {
		const G = RIVER.TOPO_CELL;
		const nx = map.nx;
		const ny = map.ny;
		const wrapX = !!map.wrapX;
		const wrapY = !!map.wrapY;
		const cols = Math.ceil(nx / G);
		const rows = Math.ceil(ny / G);
		const nc = cols * rows;
		const W = RIVER.WELD;
		// upper bound: segments crossing both seams emit up to 4 copies
		let est = 0;
		for (let r = 0; r < river.reaches.length; r++) {
			const n = river.reaches[r].samples.length;
			if (n > 1) est += (n - 1) * ((wrapX ? 2 : 1) * (wrapY ? 2 : 1));
		}
		let t = RIVER.topo;
		if (!t || t.nc !== nc || t.cap < est || !t.ox) {
			const cap = Math.max(64, est * 2);
			t = RIVER.topo = {
				nc, cols, rows, cap, nseg: 0, nx, ny, wrapX, wrapY,
				start: new Int32Array(nc + 1),
				cur: new Int32Array(nc + 1),
				items: new Int32Array(cap * 16),
				code: new Int32Array(cap),
				box: new Float64Array(cap * 4),
				ox: new Float64Array(cap),
				oy: new Float64Array(cap),
			};
		}
		t.cols = cols;
		t.rows = rows;
		t.nc = nc;
		t.nx = nx;
		t.ny = ny;
		t.wrapX = wrapX;
		t.wrapY = wrapY;
		const code = t.code;
		const box = t.box;
		const oxArr = t.ox;
		const oyArr = t.oy;
		let id = 0;
		const pushCopy = (r, i, ax, ay, bx, by, ox, oy) => {
			if (id >= t.cap) return;
			code[id] = (r << 16) | i;
			box[id * 4] = ax;
			box[id * 4 + 1] = ay;
			box[id * 4 + 2] = bx;
			box[id * 4 + 3] = by;
			oxArr[id] = ox;
			oyArr[id] = oy;
			id++;
		};
		for (let r = 0; r < river.reaches.length; r++) {
			const s = river.reaches[r].samples;
			for (let i = 0; i + 1 < s.length; i++) {
				const rawAx = s[i].x;
				const rawAy = s[i].y;
				const rawBx = s[i + 1].x;
				const rawBy = s[i + 1].y;
				const ox0 = wrapX ? Math.floor((rawAx + rawBx) * 0.5 / nx) * nx : 0;
				const oy0 = wrapY ? Math.floor((rawAy + rawBy) * 0.5 / ny) * ny : 0;
				const ax = rawAx - ox0;
				const ay = rawAy - oy0;
				const bx = rawBx - ox0;
				const by = rawBy - oy0;
				const minX = Math.min(ax, bx) - W;
				const maxX = Math.max(ax, bx) + W;
				const minY = Math.min(ay, by) - W;
				const maxY = Math.max(ay, by) + W;
				const xs0 = wrapX && minX < 0 ? 1 : 0;
				const xs1 = wrapX && maxX >= nx ? -1 : 0;
				const ys0 = wrapY && minY < 0 ? 1 : 0;
				const ys1 = wrapY && maxY >= ny ? -1 : 0;
				pushCopy(r, i, ax, ay, bx, by, ox0, oy0);
				if (xs0) pushCopy(r, i, ax + nx, ay, bx + nx, by, ox0 - nx, oy0);
				if (xs1) pushCopy(r, i, ax - nx, ay, bx - nx, by, ox0 + nx, oy0);
				if (ys0) pushCopy(r, i, ax, ay + ny, bx, by + ny, ox0, oy0 - ny);
				if (ys1) pushCopy(r, i, ax, ay - ny, bx, by - ny, ox0, oy0 + ny);
				if (xs0 && ys0) pushCopy(r, i, ax + nx, ay + ny, bx + nx, by + ny, ox0 - nx, oy0 - ny);
				if (xs0 && ys1) pushCopy(r, i, ax + nx, ay - ny, bx + nx, by - ny, ox0 - nx, oy0 + ny);
				if (xs1 && ys0) pushCopy(r, i, ax - nx, ay + ny, bx - nx, by + ny, ox0 + nx, oy0 - ny);
				if (xs1 && ys1) pushCopy(r, i, ax - nx, ay - ny, bx - nx, by - ny, ox0 + nx, oy0 + ny);
			}
		}
		t.nseg = id;
		const start = t.start;
		start.fill(0, 0, nc + 1);
		const lim = RIVER.TOPO_EXPAND;
		for (let k = 0; k < id; k++) {
			const c0 = Math.max(0, Math.floor(Math.min(box[k * 4], box[k * 4 + 2]) / G) - lim);
			const c1 = Math.min(cols - 1, Math.floor(Math.max(box[k * 4], box[k * 4 + 2]) / G) + lim);
			const r0 = Math.max(0, Math.floor(Math.min(box[k * 4 + 1], box[k * 4 + 3]) / G) - lim);
			const r1 = Math.min(rows - 1, Math.floor(Math.max(box[k * 4 + 1], box[k * 4 + 3]) / G) + lim);
			for (let rr = r0; rr <= r1; rr++) {
				for (let cc = c0; cc <= c1; cc++) start[rr * cols + cc + 1]++;
			}
		}
		for (let c = 0; c < nc; c++) start[c + 1] += start[c];
		const totalItems = start[nc];
		if (t.items.length < totalItems) t.items = new Int32Array(Math.max(totalItems * 2, 1024));
		t.cur.set(start.subarray(0, nc + 1));
		const cur = t.cur;
		const items = t.items;
		for (let k = 0; k < id; k++) {
			const c0 = Math.max(0, Math.floor(Math.min(box[k * 4], box[k * 4 + 2]) / G) - lim);
			const c1 = Math.min(cols - 1, Math.floor(Math.max(box[k * 4], box[k * 4 + 2]) / G) + lim);
			const r0 = Math.max(0, Math.floor(Math.min(box[k * 4 + 1], box[k * 4 + 3]) / G) - lim);
			const r1 = Math.min(rows - 1, Math.floor(Math.max(box[k * 4 + 1], box[k * 4 + 3]) / G) + lim);
			for (let rr = r0; rr <= r1; rr++) {
				for (let cc = c0; cc <= c1; cc++) {
					items[cur[rr * cols + cc]++] = k;
				}
			}
		}
		return t;
	},

	// true when a joint station in [lo, hi] sits within r of (x, y) — bounded so a dense
	// junction field cannot turn the candidate scan quadratic
	jointNear(reach, x, y, r, lo, hi) {
		const s = reach.samples;
		const r2 = r * r;
		const from = Math.max(0, lo - 1);
		const to = Math.min(s.length - 1, hi + 2);
		for (let i = from; i <= to; i++) {
			if (!s[i].joint) continue;
			const dx = s[i].x - x;
			const dy = s[i].y - y;
			if (dx * dx + dy * dy <= r2) return true;
		}
		return false;
	},

	// clamped closest points between two segments: near.s/near.t are the params, near.d the gap
	segNear(ax, ay, bx, by, cx, cy, dx, dy) {
		const near = RIVER.near;
		const ux = bx - ax;
		const uy = by - ay;
		const vx = dx - cx;
		const vy = dy - cy;
		const wx = ax - cx;
		const wy = ay - cy;
		const a = ux * ux + uy * uy;
		const b = ux * vx + uy * vy;
		const c = vx * vx + vy * vy;
		const d = ux * wx + uy * wy;
		const e = vx * wx + vy * wy;
		const eps = 1e-12;
		let s = 0;
		let t = 0;
		if (a <= eps && c <= eps) {
			s = 0;
			t = 0;
		} else if (a <= eps) {
			t = c > 0 ? e / c : 0;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
		} else if (c <= eps) {
			s = -d / a;
			if (s < 0) s = 0;
			else if (s > 1) s = 1;
		} else {
			const denom = a * c - b * b;
			s = denom > eps ? (b * e - c * d) / denom : 0;
			if (s < 0) s = 0;
			else if (s > 1) s = 1;
			t = (b * s + e) / c;
			if (t < 0) {
				t = 0;
				s = -d / a;
				if (s < 0) s = 0;
				else if (s > 1) s = 1;
			} else if (t > 1) {
				t = 1;
				s = (b - d) / a;
				if (s < 0) s = 0;
				else if (s > 1) s = 1;
			}
		}
		const p1x = ax + ux * s;
		const p1y = ay + uy * s;
		const p2x = cx + vx * t;
		const p2y = cy + vy * t;
		near.s = s;
		near.t = t;
		near.d = Math.hypot(p1x - p2x, p1y - p2y);
		return near;
	},

	// first within-reach pair of non-adjacent segments closer than WELD (a crossing has
	// distance 0 and is caught here too, at the intersection itself)
	findTopoWeld(river) {
		const t = RIVER.topo;
		if (!t) return null;
		const hit = RIVER.topoHit;
		const G = RIVER.TOPO_CELL;
		const cols = t.cols;
		const rows = t.rows;
		const start = t.start;
		const items = t.items;
		const code = t.code;
		const box = t.box;
		const oxArr = t.ox;
		const oyArr = t.oy;
		const W = RIVER.WELD;
		for (let k = 0; k < t.nseg; k++) {
			const ax = box[k * 4];
			const ay = box[k * 4 + 1];
			const bx = box[k * 4 + 2];
			const by = box[k * 4 + 3];
			const c0 = Math.max(0, Math.floor(Math.min(ax, bx) / G));
			const c1 = Math.min(cols - 1, Math.floor(Math.max(ax, bx) / G));
			const r0 = Math.max(0, Math.floor(Math.min(ay, by) / G));
			const r1 = Math.min(rows - 1, Math.floor(Math.max(ay, by) / G));
			for (let rr = r0; rr <= r1; rr++) {
				for (let cc = c0; cc <= c1; cc++) {
					const cell = rr * cols + cc;
					for (let m = start[cell]; m < start[cell + 1]; m++) {
						const l = items[m];
						if (l <= k || l >= t.nseg) continue;
						const ck = code[k];
						const cl = code[l];
						if (ck === cl) continue;
						const rA = ck >>> 16;
						if (rA !== (cl >>> 16)) continue;
						const i1 = ck & 0xffff;
						const i2 = cl & 0xffff;
						const flip = i2 < i1;
						const iA = flip ? i2 : i1;
						const iB = flip ? i1 : i2;
						const kk = flip ? l : k;
						const ll = flip ? k : l;
						const sameCopy = Math.abs(oxArr[kk] - oxArr[ll]) < 1e-6 && Math.abs(oyArr[kk] - oyArr[ll]) < 1e-6;
						if (!sameCopy || iB < iA + 2) continue;
						const reach = river.reaches[rA];
						if (sameCopy && iB === iA + 2) {
							// one segment between: skip only when both stations are anchored
							// joints (a fresh breach connector) — a plain fold tip is a neck
							const mid = reach.samples[iA + 1];
							const mid2 = reach.samples[iA + 2];
							if (mid.joint && mid2.joint) continue;
						}
						const p1x = box[kk * 4];
						const p1y = box[kk * 4 + 1];
						const p2x = box[kk * 4 + 2];
						const p2y = box[kk * 4 + 3];
						const cx = box[ll * 4];
						const cy = box[ll * 4 + 1];
						const dx = box[ll * 4 + 2];
						const dy = box[ll * 4 + 3];
						if (Math.min(p1x, p2x) - W > Math.max(cx, dx)) continue;
						if (Math.min(cx, dx) - W > Math.max(p1x, p2x)) continue;
						if (Math.min(p1y, p2y) - W > Math.max(cy, dy)) continue;
						if (Math.min(cy, dy) - W > Math.max(p1y, p2y)) continue;
						const near = RIVER.segNear(p1x, p1y, p2x, p2y, cx, cy, dx, dy);
						if (near.d > W) continue;
						// legs that already straddle each other are a crossing, not a neck:
						// both visits land on the intersection and the arms between them are
						// cut loose as the loop (never absorbed — they are channel, not pinch)
						const g1 = (p2x - p1x) * (cy - p1y) - (p2y - p1y) * (cx - p1x);
						const g2 = (p2x - p1x) * (dy - p1y) - (p2y - p1y) * (dx - p1x);
						const g3 = (dx - cx) * (p1y - cy) - (dy - cy) * (p1x - cx);
						const g4 = (dx - cx) * (p2y - cy) - (dy - cy) * (p2x - cx);
						const straddle = g1 * g2 < 0 && g3 * g4 < 0;
						if (sameCopy && iB === iA + 2 && !straddle && near.s >= 1 - 1e-6 && near.t <= 1e-6) {
							// A short, non-reversing connector belongs to remesh. A reversing
							// pair is a real neck and must still be welded before it crosses.
							if ((p2x - p1x) * (dx - cx) + (p2y - p1y) * (dy - cy) > 0) continue;
						}
						// a periodic reach whose head and tail coincide modulo wrap touches cleanly
						if (!sameCopy && !straddle && near.d < 1e-6 && iA === 0 && iB === reach.samples.length - 2) continue;
						hit.kind = 1;
						hit.straddle = straddle ? 1 : 0;
						hit.rA = rA;
						hit.iA = iA;
						hit.rB = rA;
						hit.iB = iB;
						if (straddle) {
							const tA = g3 / (g3 - g4);
							const tB = g1 / (g1 - g2);
							const px = p1x + (p2x - p1x) * tA;
							const py = p1y + (p2y - p1y) * tA;
							hit.tA = tA;
							hit.tB = tB;
							hit.ax = px + oxArr[kk];
							hit.ay = py + oyArr[kk];
							hit.bx = px + oxArr[ll];
							hit.by = py + oyArr[ll];
						} else {
							// segments whose closest points coincide at a vertex are already
							// touching (a ring mouth, a T) — cutting there would insert a
							// duplicate visit at an existing point
							if (near.d < 1e-6) continue;
							hit.tA = near.s;
							hit.tB = near.t;
							hit.ax = p1x + (p2x - p1x) * near.s + oxArr[kk];
							hit.ay = p1y + (p2y - p1y) * near.s + oyArr[kk];
							hit.bx = cx + (dx - cx) * near.t + oxArr[ll];
							hit.by = cy + (dy - cy) * near.t + oyArr[ll];
						}
						// a candidate landing on a joint is a neck this code already cut —
						// re-cutting a breach churns the same waist into fresh reaches
						if (RIVER.jointNear(reach, hit.ax, hit.ay, RIVER.JOINT_R, iA, iB)) continue;
						if (hit.bx !== hit.ax || hit.by !== hit.ay) {
							if (RIVER.jointNear(reach, hit.bx, hit.by, RIVER.JOINT_R, iA, iB)) continue;
						}
						// on a closed loop, its own two mouth segments / endpoints within DOCK_R of
						// s[0] and s[last] form the existing mouth pair: non-straddling detach +
						// cap-absorb + dockJoin would snap the ring right back and churn 64×/step
						if (reach.closed && !straddle) {
							const lastIdx = reach.samples.length - 1;
							const first = reach.samples[0];
							const last = reach.samples[lastIdx];
							const dr2 = RIVER.DOCK_R * RIVER.DOCK_R;
							let dFx = hit.ax - first.x;
							let dFy = hit.ay - first.y;
							let dLx = hit.bx - last.x;
							let dLy = hit.by - last.y;
							if (t.wrapX) { dFx -= t.nx * Math.round(dFx / t.nx); dLx -= t.nx * Math.round(dLx / t.nx); }
							if (t.wrapY) { dFy -= t.ny * Math.round(dFy / t.ny); dLy -= t.ny * Math.round(dLy / t.ny); }
							const atF = iA === 0 || dFx * dFx + dFy * dFy <= dr2;
							const atL = iB >= lastIdx - 1 || dLx * dLx + dLy * dLy <= dr2;
							if (atF && atL) continue;
						}
						return hit;
					}
				}
			}
		}
		return null;
	},

	// first proper segment crossing: crossReach=false stays inside one reach (weld safety
	// net), crossReach=true pairs different reaches (through side rA, split side rB)
	findTopoCross(river, crossReach) {
		const t = RIVER.topo;
		if (!t) return null;
		const hit = RIVER.topoHit;
		const G = RIVER.TOPO_CELL;
		const cols = t.cols;
		const rows = t.rows;
		const start = t.start;
		const items = t.items;
		const code = t.code;
		const box = t.box;
		const oxArr = t.ox;
		const oyArr = t.oy;
		for (let k = 0; k < t.nseg; k++) {
			const ax = box[k * 4];
			const ay = box[k * 4 + 1];
			const bx = box[k * 4 + 2];
			const by = box[k * 4 + 3];
			const c0 = Math.max(0, Math.floor(Math.min(ax, bx) / G));
			const c1 = Math.min(cols - 1, Math.floor(Math.max(ax, bx) / G));
			const r0 = Math.max(0, Math.floor(Math.min(ay, by) / G));
			const r1 = Math.min(rows - 1, Math.floor(Math.max(ay, by) / G));
			for (let rr = r0; rr <= r1; rr++) {
				for (let cc = c0; cc <= c1; cc++) {
					const cell = rr * cols + cc;
					for (let m = start[cell]; m < start[cell + 1]; m++) {
						const l = items[m];
						if (l <= k || l >= t.nseg) continue;
						const ck = code[k];
						const cl = code[l];
						if (ck === cl) continue;
						const r1r = ck >>> 16;
						const r2r = cl >>> 16;
						if (crossReach ? r1r === r2r : r1r !== r2r) continue;
						const i1 = ck & 0xffff;
						const i2 = cl & 0xffff;
						if (!crossReach) {
							const sameCopy = Math.abs(oxArr[k] - oxArr[l]) < 1e-6 && Math.abs(oyArr[k] - oyArr[l]) < 1e-6;
							if (sameCopy && Math.abs(i2 - i1) < 2) continue;
							if (!sameCopy && i2 === i1) continue;
						}
						const cx = box[l * 4];
						const cy = box[l * 4 + 1];
						const dx = box[l * 4 + 2];
						const dy = box[l * 4 + 3];
						if (Math.min(ax, bx) > Math.max(cx, dx)) continue;
						if (Math.min(cx, dx) > Math.max(ax, bx)) continue;
						if (Math.min(ay, by) > Math.max(cy, dy)) continue;
						if (Math.min(cy, dy) > Math.max(ay, by)) continue;
						const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
						const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
						if (d1 * d2 >= 0) continue;
						const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
						const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
						if (d3 * d4 >= 0) continue;
						// ignore only pure floating-point grazing right at a shared vertex;
						// any real overshoot past a host segment must still be snapped/split
						const eps = 1e-9;
						if (Math.abs(d1) < eps || Math.abs(d2) < eps || Math.abs(d3) < eps || Math.abs(d4) < eps) continue;
						const tA = d3 / (d3 - d4);
						const tB = d1 / (d1 - d2);
						const lenA = Math.hypot(bx - ax, by - ay);
						const lenB = Math.hypot(dx - cx, dy - cy);
						const px = ax + (bx - ax) * tA;
						const py = ay + (by - ay) * tA;
						// a constructed T/X vertex shares the point to float precision (1e-5), and a
						// junction worked over by inserts piles coincident joint stations whose
						// crossings land just past the vertex: within JOINT_R of a joint endpoint
						// the touch is already cut (findTopoWeld's rule), so skip it there too;
						// a genuine interior crossing farther along the segment still reports
						const vEps = RIVER.JOINT_R;
						const atEndA = tA * lenA < vEps || (1 - tA) * lenA < vEps;
						const atEndB = tB * lenB < vEps || (1 - tB) * lenB < vEps;
						if (atEndA || atEndB) {
							const reachA = river.reaches[r1r];
							const reachB = river.reaches[r2r];
							const isJoint = (reach, i, at0, at1) => (at0 && reach.samples[i].joint) || (at1 && reach.samples[i + 1].joint);
							if (isJoint(reachA, i1, tA * lenA < vEps, (1 - tA) * lenA < vEps) ||
								isJoint(reachB, i2, tB * lenB < vEps, (1 - tB) * lenB < vEps)) continue;
						}
						if (crossReach) {
							const flip = r1r > r2r;
							hit.rA = flip ? r2r : r1r;
							hit.iA = flip ? i2 : i1;
							hit.rB = flip ? r1r : r2r;
							hit.iB = flip ? i1 : i2;
							hit.tA = flip ? tB : tA;
							hit.tB = flip ? tA : tB;
							hit.ax = px + (flip ? oxArr[l] : oxArr[k]);
							hit.ay = py + (flip ? oyArr[l] : oyArr[k]);
							hit.bx = px + (flip ? oxArr[k] : oxArr[l]);
							hit.by = py + (flip ? oyArr[k] : oyArr[l]);
						} else {
							const flip = i1 > i2;
							hit.rA = r1r;
							hit.iA = flip ? i2 : i1;
							hit.rB = r1r;
							hit.iB = flip ? i1 : i2;
							hit.tA = flip ? tB : tA;
							hit.tB = flip ? tA : tB;
							hit.ax = px + (flip ? oxArr[l] : oxArr[k]);
							hit.ay = py + (flip ? oyArr[l] : oyArr[k]);
							hit.bx = px + (flip ? oxArr[k] : oxArr[l]);
							hit.by = py + (flip ? oyArr[k] : oyArr[l]);
						}
						hit.kind = crossReach ? 3 : 2;
						return hit;
					}
				}
			}
		}
		return null;
	},

	// First pair of segments from different reaches (at least one closed) within WELD, away
	// from any already-docked mouth connecting the two. Catches a leftover whose interior
	// grazes an active channel before it strictly crosses it.
	findCrossReachWeld(river) {
		const t = RIVER.topo;
		if (!t || river.reaches.length < 2) return null;
		const hit = RIVER.topoHit;
		const G = RIVER.TOPO_CELL;
		const oxArr = t.ox;
		const oyArr = t.oy;
		const W = RIVER.WELD;
		const clearR2 = (RIVER.DOCK_R * 2) * (RIVER.DOCK_R * 2);
		const cols = t.cols;
		const rows = t.rows;
		const start = t.start;
		const items = t.items;
		const code = t.code;
		const box = t.box;
		const reaches = river.reaches;
		for (let k = 0; k < t.nseg; k++) {
			const ax = box[k * 4];
			const ay = box[k * 4 + 1];
			const bx = box[k * 4 + 2];
			const by = box[k * 4 + 3];
			const c0 = Math.max(0, Math.floor(Math.min(ax, bx) / G));
			const c1 = Math.min(cols - 1, Math.floor(Math.max(ax, bx) / G));
			const r0 = Math.max(0, Math.floor(Math.min(ay, by) / G));
			const r1 = Math.min(rows - 1, Math.floor(Math.max(ay, by) / G));
			for (let rr = r0; rr <= r1; rr++) {
				for (let cc = c0; cc <= c1; cc++) {
					const cell = rr * cols + cc;
					for (let m = start[cell]; m < start[cell + 1]; m++) {
						const l = items[m];
						if (l <= k || l >= t.nseg) continue;
						const ck = code[k];
						const cl = code[l];
						if (ck === cl) continue;
						const r1r = ck >>> 16;
						const r2r = cl >>> 16;
						if (r1r === r2r) continue;
						const rA = r1r < r2r ? r1r : r2r;
						const rB = r1r < r2r ? r2r : r1r;
						const reachA = reaches[rA];
						const reachB = reaches[rB];
						if (!reachB.closed && !reachA.closed) continue;
						const cx = box[l * 4];
						const cy = box[l * 4 + 1];
						const dx = box[l * 4 + 2];
						const dy = box[l * 4 + 3];
						if (Math.min(ax, bx) - W > Math.max(cx, dx)) continue;
						if (Math.min(cx, dx) - W > Math.max(ax, bx)) continue;
						if (Math.min(ay, by) - W > Math.max(cy, dy)) continue;
						if (Math.min(cy, dy) - W > Math.max(ay, by)) continue;
						const near = RIVER.segNear(ax, ay, bx, by, cx, cy, dx, dy);
						if (!(near.d <= W)) continue;
						const flipped = r2r < r1r;
						const kk = flipped ? l : k;
						const ll = flipped ? k : l;
						const iA = flipped ? (cl & 0xffff) : (ck & 0xffff);
						const iB = flipped ? (ck & 0xffff) : (cl & 0xffff);
						const tA = flipped ? near.t : near.s;
						const tB = flipped ? near.s : near.t;
						const sa = reachA.samples;
						const sb = reachB.samples;
						const tx0 = box[kk * 4], ty0 = box[kk * 4 + 1], tx1 = box[kk * 4 + 2], ty1 = box[kk * 4 + 3];
						const sx0 = box[ll * 4], sy0 = box[ll * 4 + 1], sx1 = box[ll * 4 + 2], sy1 = box[ll * 4 + 3];
						const px = tx0 + (tx1 - tx0) * tA;
						const py = ty0 + (ty1 - ty0) * tA;
						const qx = sx0 + (sx1 - sx0) * tB;
						const qy = sy0 + (sy1 - sy0) * tB;
						const distW = (x0, y0, x1, y1) => {
							let ddx = x1 - x0, ddy = y1 - y0;
							if (t.wrapX) ddx -= t.nx * Math.round(ddx / t.nx);
							if (t.wrapY) ddy -= t.ny * Math.round(ddy / t.ny);
							return ddx * ddx + ddy * ddy;
						};
						// endpoints and their immediate neighbor segment (within 2 * DOCK_R) belong
						// to dockJoin (or findTopoCross if strictly crossing), not proximity splitting:
						// splitting at iB=0/1 or iB=lastB-2/lastB-1 shaves 2-station stubs off acute-angle
						// mouths and penultimate vertices (including on dual-end bridges)
						const lastA = sa.length - 1;
						const lastB = sb.length - 1;
						const tfB = RIVER.dockFirst(reachB.dock);
						const tlB = RIVER.dockLast(reachB.dock);
						if (reachB.closed || reachB.dock) {
							if (distW(qx + oxArr[ll], qy + oyArr[ll], sb[0].x, sb[0].y) <= clearR2 ||
								distW(qx + oxArr[ll], qy + oyArr[ll], sb[lastB].x, sb[lastB].y) <= clearR2) continue;
							if ((tfB >= 0 && iB === 0) || (tlB >= 0 && iB + 1 === lastB)) continue;
						}
						if (reachA.closed || reachA.dock) {
							const tfA = RIVER.dockFirst(reachA.dock);
							const tlA = RIVER.dockLast(reachA.dock);
							if (tfA >= 0 && distW(px + oxArr[kk], py + oyArr[kk], sa[0].x, sa[0].y) <= clearR2) continue;
							if (tlA >= 0 && distW(px + oxArr[kk], py + oyArr[kk], sa[lastA].x, sa[lastA].y) <= clearR2) continue;
						}
						hit.kind = 3;
						hit.straddle = 0;
						hit.rA = rA;
						hit.iA = iA;
						hit.rB = rB;
						hit.iB = iB;
						hit.tA = tA;
						hit.tB = tB;
						hit.ax = px + oxArr[kk];
						hit.ay = py + oyArr[kk];
						hit.bx = px + oxArr[ll];
						hit.by = py + oyArr[ll];
						return hit;
					}
				}
			}
		}
		return null;
	},

	// splice a load-free station between index-1 and index, lerping the section state.
	// The visit is a joint: remap anchors it so the junction point never slides away.
	// A shared bond id ties the two visits of one crossing so migration cannot pull them apart.
	insertVisit(samples, index, t, x, y, bond) {
		const a = samples[index - 1];
		const b = samples[index];
		const v = RIVER.section(x, y);
		v.joint = true;
		if (bond) v.bond = bond;
		if (a && b) {
			v.w = a.w + (b.w - a.w) * t;
			v.d = a.d + (b.d - a.d) * t;
			v.wl = a.wl + (b.wl - a.wl) * t;
			v.bed = a.bed + (b.bed - a.bed) * t;
			v.cut = a.cut + (b.cut - a.cut) * t;
			v.flow = a.flow;
			v.settled = a.settled + (b.settled - a.settled) * t;
			v.wRef = a.wRef + (b.wRef - a.wRef) * t;
			v.slope = a.slope + (b.slope - a.slope) * t;
		v.slopeRef = a.slopeRef > 0 && b.slopeRef > 0
			? a.slopeRef + (b.slopeRef - a.slopeRef) * t
			: (a.slopeRef > 0 ? a.slopeRef : b.slopeRef);
			v.shift = t < 0.5 ? (a.shift || 0) : (b.shift || 0);
		v.wExcess = v.w - v.wRef;
			const aq = a.qBase >= 0 ? a.qBase : a.q;
			const bq = b.qBase >= 0 ? b.qBase : b.q;
			v.qBase = aq + (bq - aq) * t;
			v.q = a.q + (b.q - a.q) * t;
			v.qRef = a.qRef >= 0 && b.qRef >= 0
				? a.qRef + (b.qRef - a.qRef) * t
				: (a.qRef >= 0 ? a.qRef : (b.qRef >= 0 ? b.qRef : v.q));
			// load-free like its neighbours' load: transport fills the visit's cell next step
			v.volLive = !!(a.volLive || b.volLive);
		}
		samples.splice(index, 0, v);
		return v;
	},

	cloneStation(p) {
		const v = RIVER.section(p.x, p.y);
		v.w = p.w;
		v.d = p.d;
		v.wl = p.wl;
		v.bed = p.bed;
		v.cut = p.cut;
		v.flow = p.flow;
		v.settled = p.settled;
		v.level = p.level;
		v.wRef = p.wRef;
		v.slope = p.slope;
		v.slopeRef = p.slopeRef > 0 ? p.slopeRef : 0;
		v.wExcess = p.wExcess;
		v.q = p.q;
		v.qBase = p.qBase >= 0 ? p.qBase : p.q;
		v.qRef = p.qRef >= 0 ? p.qRef : -1;
		// a clone is a second mouth on the same point: it carries no copy of the amount
		v.volLive = true;
		v.joint = p.joint;
		v.shift = p.shift || 0;
		return v;
	},

	// absorb a pinched leftover of CLEAN_MAX stations or fewer into the through channel;
	// its load moves onto the kept visit, its carved channel stays in the terrain
	cleanCut(river, reach, a, b) {
		RIVER.preserveChannel(river, reach.samples, a, b);
		const samples = reach.samples;
		const stamp = RIVER.markShared(river);
		let load = 0;
		let vol = 0;
		// a station another reach also holds is one cross-section: folding it would carry
		// the vertex's water twice
		for (let k = a + 1; k <= b; k++) {
			const s = samples[k];
			if (s.sharedTwin === stamp) continue;
			load += s.load;
			vol += s.vol || 0;
		}
		samples[a].load += load;
		samples[a].vol += vol;
		samples.splice(a + 1, b - a);
		return true;
	},

	// Every pass that sums or folds stations asks which ones two reaches both hold: a dock
	// shares the station object, so a sum over one reach's list would count the vertex twice.
	sharedStamp: 0,
	markShared(river) {
		const stamp = ++RIVER.sharedStamp;
		if (stamp > 0x7ffffff0) {
			for (let r = 0; r < river.reaches.length; r++) {
				const s = river.reaches[r].samples;
				for (let i = 0; i < s.length; i++) s[i].sharedMark = 0;
			}
			RIVER.sharedStamp = 1;
			return 1;
		}
		for (let r = 0; r < river.reaches.length; r++) {
			const s = river.reaches[r].samples;
			for (let i = 0; i < s.length; i++) {
				const p = s[i];
				if (p.sharedMark === stamp) p.sharedTwin = stamp;
				else p.sharedMark = stamp;
			}
		}
		return stamp;
	},

	// cut the loop loose: both junction visits stay on the through channel (their connector
	// is the breach), the stations between them become a closed leftover reach at Q = 0.
	// The mouth docks to the reach it was cut from so a migrating channel never re-crosses it.
	detachCut(map, river, reach, a, b) {
		const samples = reach.samples;
		const pa = samples[a];
		const pb = samples[b];
		const ringStations = [RIVER.cloneStation(pa)];
		for (let k = a + 1; k < b; k++) ringStations.push(samples[k]);
		ringStations.push(RIVER.cloneStation(pb));
		// both mouths stay where the loop was attached: the ring is a parallel path from pa
		// to pb, so the junction node has two points to split flow between and the through
		// channel keeps only what the loop does not take. The mouths are anchored joints on
		// the target's own vertices, so the pair still reads as a touch, not a crossing.
		samples.splice(a + 1, b - a - 1);
		const ring = { samples: ringStations, path: null, roughness: reach.roughness, discharge: 0, closed: true };
		ring.dock = { to: river.reaches.indexOf(reach), first: true, last: true };
		// cut loose in this pass: folding it straight back would rebuild the neck it came
		// from, so the shaving rule waits for the next resolve
		ring.cutStamp = RIVER.topoStamp;
		RIVER.refresh(map, ring);
		LAW.updateReach(ring);
		RIVER.remesh(ring.samples);
		river.reaches.push(ring);
		return true;
	},

	// kind 1 (weld): insert both closest-point visits, then detach the loop between them
	// or absorb it when the loop is a pinched leftover
	applyCut(map, river, hit) {
		const reach = river.reaches[hit.rA];
		// a leftover too small to cut: fold it into the reach it was cut from instead of
		// fragmenting it into tinier pieces that then weld against each other
		if (reach.closed && reach.samples.length <= RIVER.ABSORB_MAX && river.reaches.length > 1 && !RIVER.isLink(river, reach)) {
			const to = reach.dock && reach.dock.to >= 0 && reach.dock.to < river.reaches.length && river.reaches[reach.dock.to] !== reach
				? reach.dock.to : 0;
			if (to !== hit.rA) {
				RIVER.absorbReach(river, hit.rA, to);
				RIVER.topoStats.absorb++;
				return true;
			}
		}
		const samples = reach.samples;
		const real = hit.iB - hit.iA;
		// the loop between the visits, in original station indices [iA+1 .. iB]: a junction
		// inside it must not be absorbed, and a crossing loop is channel unless every one of
		// its stations hugs the intersection (a sub-cell fold artifact, not a detour)
		let jointInSpan = false;
		let smallLoop = true;
		for (let i = hit.iA + 1; i <= hit.iB; i++) {
			if (samples[i].joint) jointInSpan = true;
			if (hit.straddle) {
				const d = Math.hypot(samples[i].x - hit.ax, samples[i].y - hit.ay);
				if (d > RIVER.CLEAN_R) smallLoop = false;
			}
		}
		const willDetach = hit.straddle ? (!smallLoop || jointInSpan) : (real > RIVER.CLEAN_MAX || jointInSpan);
		if (willDetach && river.reaches.length >= RIVER.REACH_CAP) {
			RIVER.topoStats.skip++;
			return false;
		}
		const pb = RIVER.insertVisit(samples, hit.iB + 1, hit.tB, hit.bx, hit.by);
		const pa = RIVER.insertVisit(samples, hit.iA + 1, hit.tA, hit.ax, hit.ay);
		const a = samples.indexOf(pa);
		const b = samples.indexOf(pb);
		if (!willDetach) {
			RIVER.cleanCut(river, reach, a, b);
			RIVER.topoStats.clean++;
		} else {
			RIVER.detachCut(map, river, reach, a, b);
			RIVER.topoStats.detach++;
			if (hit.straddle) {
				// both visits sat on the same intersection: the through channel needs only
				// one of them (detach already moved the loop out, pb now sits at a + 1)
				samples.splice(a + 1, 1);
			}
			// if cutting a closed loop left only a tiny mouth cap, absorb it immediately
			// so the detached body re-docks straight onto the cap's parent instead of a stub
			if (reach.closed && samples.length <= RIVER.ABSORB_MAX && river.reaches.length > 1 && !RIVER.isLink(river, reach)) {
				const rIdx = river.reaches.indexOf(reach);
				const to = reach.dock && reach.dock.to >= 0 && reach.dock.to < river.reaches.length && river.reaches[reach.dock.to] !== reach
					? reach.dock.to : (rIdx > 0 ? 0 : -1);
				if (to >= 0 && to !== rIdx) {
					RIVER.absorbReach(river, rIdx, to);
					RIVER.topoStats.absorb++;
					return true;
				}
			}
		}
		RIVER.remesh(samples);
		return true;
	},

	// kind 2 (crossing safety net): both legs pass through one shared visit — the crossing
	// becomes a junction node. Nothing is spliced: the arms between the visits are the
	// channel itself, not a loop to cut away.
	applyJunction(map, river, hit) {
		const reach = river.reaches[hit.rA];
		// same tiny-leftover rule as a cut: folding beats fragmenting
		if (reach.closed && reach.samples.length <= RIVER.ABSORB_MAX && river.reaches.length > 1 && !RIVER.isLink(river, reach)) {
			const to = reach.dock && reach.dock.to >= 0 && reach.dock.to < river.reaches.length && river.reaches[reach.dock.to] !== reach
				? reach.dock.to : 0;
			if (to !== hit.rA) {
				RIVER.absorbReach(river, hit.rA, to);
				RIVER.topoStats.absorb++;
				return true;
			}
		}
		const samples = reach.samples;
		const bond = ++RIVER.BOND_ID;
		RIVER.insertVisit(samples, hit.iB + 1, hit.tB, hit.bx, hit.by, bond);
		RIVER.insertVisit(samples, hit.iA + 1, hit.tA, hit.ax, hit.ay, bond);
		RIVER.remesh(samples);
		return true;
	},

	// kind 3: the through reach gets an exact joint vertex vA at the crossing; the split
	// reach splits into two halves that both terminate at that same vertex (zero gap, no
	// ±WELD offset). Both halves end *at* vA - one station, one cross-section, a degree-4
	// vertex by identity rather than a pair of mouths pinned onto it.
	// A leftover cut down to ABSORB_MAX stations is folded into the through channel instead.
	applyCrossReachCut(map, river, hit) {
		if (river.reaches.length >= RIVER.REACH_CAP) {
			RIVER.topoStats.skip++;
			return false;
		}
		const through = river.reaches[hit.rA];
		const split = river.reaches[hit.rB];
		if (split.closed && split !== through && split.samples.length <= RIVER.ABSORB_MAX && !RIVER.isLink(river, split)) {
			RIVER.absorbReach(river, hit.rB, hit.rA);
			RIVER.topoStats.absorb++;
			return true;
		}
		const tList = through.samples;
		const ts = tList[hit.iA];
		const te = tList[hit.iA + 1];
		if (!ts || !te) return false;
		const dx = te.x - ts.x;
		const dy = te.y - ts.y;
		if (!(dx * dx + dy * dy > 0)) return false;
		const list = split.samples;
		const lastIdx = list.length - 1;
		const oldTf = RIVER.dockFirst(split.dock);
		const oldTl = RIVER.dockLast(split.dock);
		const canDockA = hit.rA !== hit.rB;
		const anchorHost = () => {
			const d0 = Math.hypot(hit.ax - ts.x, hit.ay - ts.y);
			const d1 = Math.hypot(hit.ax - te.x, hit.ay - te.y);
			if (d0 <= 1e-5) { ts.joint = true; return ts; }
			if (d1 <= 1e-5) { te.joint = true; return te; }
			return RIVER.insertVisit(tList, hit.iA + 1, hit.tA, hit.ax, hit.ay);
		};
		// an endpoint crossing/touch (within TOUCH of a mouth) is a T-junction, not an
		// interior X-cut: snap and dock that mouth directly onto the host vertex vA
		if ((split.closed || split.dock) && canDockA) {
			const touch2 = RIVER.TOUCH * RIVER.TOUCH;
			const dF2 = hit.iB === 0 ? (list[0].x - hit.bx) ** 2 + (list[0].y - hit.by) ** 2 : Infinity;
			const dL2 = hit.iB + 1 === lastIdx ? (list[lastIdx].x - hit.bx) ** 2 + (list[lastIdx].y - hit.by) ** 2 : Infinity;
			const srcI = RIVER.sourceIndex(split);
			const sN = split.samples.length;
			const sprungFirst = FLOWGRAPH.fed(split) && !split.closed && srcI === 0;
			const sprungLast = FLOWGRAPH.fed(split) && !split.closed && srcI === sN - 1;
			const outletFirst = !split.closed && !split.cutFirst && srcI === sN - 1 && sN > 1;
			const outletLast = !split.closed && !split.cutLast && srcI !== sN - 1;
			const nearF = dF2 <= touch2 && !sprungFirst && !outletFirst;
			const nearL = dL2 <= touch2 && !outletLast && !sprungLast;
			if (nearF || nearL) {
				let changed = false;
				const vA = anchorHost();
				if (nearF && (dF2 > 1e-12 || oldTf !== hit.rA || list[0] !== vA || !list[0].joint)) {
					list[0].x = hit.bx;
					list[0].y = hit.by;
					list[0].joint = true;
					RIVER.dockEnd(map, river, split, false, hit.rA, vA);
					changed = true;
				}
				if (nearL && (dL2 > 1e-12 || oldTl !== hit.rA || list[lastIdx] !== vA || !list[lastIdx].joint)) {
					list[lastIdx].x = hit.bx;
					list[lastIdx].y = hit.by;
					list[lastIdx].joint = true;
					RIVER.dockEnd(map, river, split, true, hit.rA, vA);
					changed = true;
				}
				if (!changed) return false;
				RIVER.setDock(split, nearF ? hit.rA : oldTf, nearL ? hit.rA : oldTl, river.reaches, hit.rB);
				RIVER.refresh(map, split);
				LAW.updateReach(split);
				RIVER.remesh(list);
				RIVER.remesh(tList);
				return true;
			}
		}
		const vA = anchorHost();
		const v = RIVER.insertVisit(list, hit.iB + 1, hit.tB, hit.bx, hit.by);
		const idx = list.indexOf(v);
		if (idx < 1 || idx > list.length - 2) return false;
		const partA = list.slice(0, idx + 1);
		const partB = list.slice(idx);
		partB[0] = RIVER.cloneStation(v);
		partA[idx].joint = true;
		partB[0].joint = true;
		// the half with the spring keeps its discharge and the half with the outlet stays one;
		// both carry on with the water they hold, so the frame after the cut shows no dead stubs
		const keep = RIVER.cutPiece(split, partA, split.closed || split.cutFirst, true);
		const extra = RIVER.cutPiece(split, partB, true, split.closed || split.cutLast);
		if (split.name) keep.name = split.name;
		if (split.recaptured) {
			keep.recaptured = true;
			extra.recaptured = true;
		}
		// preserve each outer end's independent dock target (including when split bridged two reaches)
		const keepF = oldTf >= 0 && oldTf !== hit.rB ? oldTf : -1;
		const extraL = oldTl >= 0 && oldTl !== hit.rB ? oldTl : -1;
		const extraIdx = river.reaches.length;
		river.reaches[hit.rB] = keep;
		river.reaches.push(extra);
		if (canDockA) {
			// both halves end at the one vertex: the same station when the split stands where
			// the host does, a seam link when the two are a lap apart
			RIVER.dockEnd(map, river, keep, true, hit.rA, vA);
			RIVER.dockEnd(map, river, extra, false, hit.rA, vA);
		}
		RIVER.setDock(keep, keepF, canDockA ? hit.rA : -1, river.reaches, hit.rB);
		RIVER.setDock(extra, canDockA ? hit.rA : -1, extraL, river.reaches, extraIdx);
		// a downstream piece whose free tail ends exactly on a junction station (a loop
		// piece closing on the junction it was cut from) hands its water to that station
		if (!extra.cutLast && RIVER.dockLast(extra.dock) < 0) {
			const tail = extra.samples[extra.samples.length - 1];
			const r2 = RIVER.JOINT_R * RIVER.JOINT_R;
			const hosts = [through, keep];
			for (let h = 0; h < hosts.length && !extra.ringAt; h++) {
				for (let i = 0; i < hosts[h].samples.length; i++) {
					const s = hosts[h].samples[i];
					if (!s.joint) continue;
					const dxw = MAP.deltaX(map, s.x - tail.x);
					const dyw = MAP.deltaY(map, s.y - tail.y);
					if (dxw * dxw + dyw * dyw <= r2) {
						extra.ringAt = s;
						break;
					}
				}
			}
		}
		const both = [keep, extra];
		for (let i = 0; i < 2; i++) {
			RIVER.refresh(map, both[i]);
			LAW.updateReach(both[i]);
			RIVER.remesh(both[i].samples);
		}
		RIVER.remesh(tList);
		return true;
	},

	// A small piece that carries water from one curve to another and has a curve docked on it
	// is not folded away for its size: that curve lives on its water. A piece nothing hangs on
	// goes, or crossing rivers pile up shavings until the reach cap.
	isLink(river, reach) {
		const dock = reach.dock;
		if (!dock || !(reach.routeQ > 0)) return false;
		const first = RIVER.dockFirst(dock);
		const last = RIVER.dockLast(dock);
		if (first < 0 || last < 0 || first === last) return false;
		const s = reach.samples;
		if (Math.hypot(s[s.length - 1].x - s[0].x, s[s.length - 1].y - s[0].y) <= RIVER.DOCK_R) return false;
		const me = river.reaches.indexOf(reach);
		for (const other of river.reaches) {
			if (other === reach || !other.dock) continue;
			if (RIVER.dockFirst(other.dock) === me || RIVER.dockLast(other.dock) === me) return true;
		}
		return false;
	},

	cutPiece(from, samples, cutFirst, cutLast) {
		let inletAt = -1;
		for (let i = 0; i < samples.length; i++) if (samples[i].inlet) { inletAt = i; break; }
		const hasSpring = inletAt >= 0 || (!cutFirst && !!samples.length && !!from.samples.length && samples[0] === from.samples[0]);
		const piece = {
			samples,
			path: null,
			roughness: from.roughness,
			discharge: hasSpring ? from.discharge : 0,
			inletAt: inletAt >= 0 ? inletAt : 0,
			closed: !!(cutFirst && cutLast),
			cutFirst: !!cutFirst,
			cutLast: !!cutLast,
			routeQ: from.routeQ,
			qSeeded: !!from.qSeeded,
		};
		// each end of the piece keeps the continuation grown behind that end of the
		// original, route consumption included: the cut itself does not move the seam
		const fromSamples = from.samples;
		if (samples.length && fromSamples.length && samples[samples.length - 1] === fromSamples[fromSamples.length - 1]) {
			if (from.growLast) piece.growLast = Object.assign({}, from.growLast);
			piece.ringAt = from.ringAt;
			piece.linkLast = from.linkLast || null;
		}
		if (samples.length && fromSamples.length && samples[0] === fromSamples[0]) {
			if (from.growFirst) piece.growFirst = Object.assign({}, from.growFirst);
			piece.linkFirst = from.linkFirst || null;
		}
		return piece;
	},

	// Run the stations the other way; docks and cut ends change places with them.
	reverseReach(reach) {
		const { samples, dock, cutFirst } = reach;
		samples.reverse();
		reach.inletAt = RIVER.sourceIndex(reach);
		for (let i = 0; i < samples.length; i++) samples[i].flow = -samples[i].flow;
		reach.cutFirst = reach.cutLast;
		reach.cutLast = cutFirst;
		// continuations travel with their physical ends, then both settle: growth must
		// not resume mid-route behind either end after the order flips
		const growFirst = reach.growFirst;
		reach.growFirst = reach.growLast;
		reach.growLast = growFirst;
		RIVER.wrapSettle(reach, false);
		RIVER.wrapSettle(reach, true);
		reach.ringAt = null;
		const overF = reach.linkFirst;
		reach.linkFirst = reach.linkLast;
		reach.linkLast = overF;
		if (!dock) return reach;
		const first = RIVER.dockFirst(dock);
		const last = RIVER.dockLast(dock);
		dock.toFirst = last;
		dock.toLast = first;
		dock.first = dock.to >= 0 && last === dock.to;
		dock.last = dock.to >= 0 && first === dock.to;
		return reach;
	},

	// True when two remnant polylines trace the same channel (forward or reversed) within tol.
	remnantMatches(a, b, lenA, lenB, tol) {
		if (!(tol > 0) || Math.abs(lenA - lenB) > tol * 2) return false;
		const tol2 = tol * tol;
		const la = a.length - 1;
		const lb = b.length - 1;
		const d00 = (a[0].x - b[0].x) ** 2 + (a[0].y - b[0].y) ** 2;
		const dll = (a[la].x - b[lb].x) ** 2 + (a[la].y - b[lb].y) ** 2;
		const d0l = (a[0].x - b[lb].x) ** 2 + (a[0].y - b[lb].y) ** 2;
		const dl0 = (a[la].x - b[0].x) ** 2 + (a[la].y - b[0].y) ** 2;
		if (!((d00 <= tol2 && dll <= tol2) || (d0l <= tol2 && dl0 <= tol2))) return false;
		for (let i = 1; i < lb; i++) {
			if (RIVER.distToPoly(b[i].x, b[i].y, a) > tol) return false;
		}
		for (let i = 1; i < la; i++) {
			if (RIVER.distToPoly(a[i].x, a[i].y, b) > tol) return false;
		}
		return true;
	},

	// Retired channels remain visible and stay inactive until an active reach separates from
	// them (ready flips true) and later reconnects to them. load stays 0 so the mass ledger
	// never counts a copy. Near-duplicate copies are suppressed and REMNANT_CAP bounds growth.
	preserveChannel(river, samples, first, last) {
		const copy = [];
		let len = 0;
		for (let i = first; i <= last; i++) {
			const s = samples[i];
			if (copy.length) {
				const prev = copy[copy.length - 1];
				const d = Math.hypot(s.x - prev.x, s.y - prev.y);
				if (!(d > 1e-6)) continue;
				len += d;
			}
			copy.push({ x: s.x, y: s.y, w: s.w, bed: s.bed, speed: s.speed, load: 0, vol: 0, kappa: s.kappa });
		}
		if (copy.length < 2 || len <= RIVER.WELD) return;
		const remnants = river.remnants || (river.remnants = []);
		const tol = RIVER.REMNANT_DEDUP_R;
		if (tol > 0) {
			for (let k = 0; k < remnants.length; k++) {
				const rem = remnants[k];
				const rs = rem && rem.samples;
				if (!rs || rs.length < 2) continue;
				let rLen = rem.len;
				if (!(rLen >= 0)) {
					rLen = 0;
					for (let i = 1; i < rs.length; i++) rLen += Math.hypot(rs[i].x - rs[i - 1].x, rs[i].y - rs[i - 1].y);
					rem.len = rLen;
				}
				if (RIVER.remnantMatches(rs, copy, rLen, len, tol)) return;
			}
		}
		const cap = RIVER.REMNANT_CAP;
		if (cap > 0 && remnants.length >= cap) remnants.splice(0, remnants.length - cap + 1);
		remnants.push({ samples: copy, ready: false, len });
	},

	// fold a cut-down leftover into the through channel: its load moves to the nearest
	// through station, its carved channel stays in the terrain, every dock that pointed at
	// it repoints to the surviving target (indices after fromIdx shift down). Pass
	// preserve=false for degenerate all-joint split shavings swept by absorbDegenerate.
	absorbReach(river, fromIdx, toIdx, preserve) {
		const piece = river.reaches[fromIdx];
		const target = river.reaches[toIdx];
		if (!piece || !target) return false;
		const ps = piece.samples;
		let keepRem = preserve !== false;
		if (keepRem && piece.recaptured) {
			let len = 0;
			for (let i = 1; i < ps.length; i++) len += Math.hypot(ps[i].x - ps[i - 1].x, ps[i].y - ps[i - 1].y);
			// a recaptured remnant that shrank back down to merge size was reworked and consumed
			if (len <= RIVER.COLLAPSE_MERGE) keepRem = false;
		}
		if (keepRem) RIVER.preserveChannel(river, ps, 0, ps.length - 1);
		const stamp = RIVER.markShared(river);
		let load = 0;
		let vol = 0;
		let cx = 0;
		let cy = 0;
		for (let i = 0; i < ps.length; i++) {
			const s = ps[i];
			if (s.sharedTwin !== stamp) {
				load += s.load;
				vol += s.vol || 0;
			}
			cx += s.x;
			cy += s.y;
		}
		cx /= ps.length;
		cy /= ps.length;
		const ts = target.samples;
		let best = 0;
		let bestD = Infinity;
		for (let i = 0; i < ts.length; i++) {
			const d = (ts[i].x - cx) * (ts[i].x - cx) + (ts[i].y - cy) * (ts[i].y - cy);
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		}
		ts[best].load += load;
		ts[best].vol += vol;
		const newTo = toIdx > fromIdx ? toIdx - 1 : toIdx;
		const reaches = river.reaches;
		reaches.splice(fromIdx, 1);
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const dock = reach.dock;
			if (!dock) continue;
			let tf = RIVER.dockFirst(dock);
			let tl = RIVER.dockLast(dock);
			if (tf === fromIdx) tf = r !== newTo ? newTo : -1;
			else if (tf > fromIdx) tf--;
			if (tl === fromIdx) tl = r !== newTo ? newTo : -1;
			else if (tl > fromIdx) tl--;
			RIVER.setDock(reach, tf, tl);
		}
		// re-select primary dock.to so routing links remain acyclic while keeping geometric mouth pins
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (!reach.dock) continue;
			RIVER.setDock(reach, RIVER.dockFirst(reach.dock), RIVER.dockLast(reach.dock), reaches, r);
		}
		return true;
	},

	// one op per pass with a fresh grid; weld first (crossings are distance-0 welds), then
	// the within-reach crossing safety net, then crossings between reaches
	// Degenerate cut fragments — closed, tiny, every station a joint left by a cut — can
	// never be pair-cut again (two-station rings have no pairs at all; all-joint stations
	// trip the already-cut guard), so they would pile up to the reach cap and, once there,
	// block every other operation. Fold them into their dock target eagerly. Runs at both
	// ends of resolveTopology: a fragment born in the pass loop must not survive to be
	// read as a fresh crossing by the next report.
	jointStamp: 0,

	// a ring's target station is live only while the tail still ends on it (within
	// DOCK_R, toroidally) and the station still exists in some reach: growth and cuts
	// move the tail on, and a stale identity would teleport its outflow back upstream
	ringStale(river, tail, at) {
		if (!at) return true;
		let dx = at.x - tail.x;
		let dy = at.y - tail.y;
		if (RIVER.WRAP_X) dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX);
		if (RIVER.WRAP_Y) dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY);
		if (dx * dx + dy * dy > RIVER.DOCK_R * RIVER.DOCK_R) return true;
		for (let r = 0; r < river.reaches.length; r++) {
			if (river.reaches[r].samples.indexOf(at) >= 0) return false;
		}
		return true;
	},

	// Clear joint flags (and orphaned bonds) no longer referenced by any live bonded pair
	// or live docked reach mouth. Without this, absorbed loops leave permanent pinned kinks
	// that disable anti-kink, block remesh folding, and blind findTopoWeld/findTopoCross.
	releaseStaleJoints(river) {
		const reaches = river.reaches;
		const n = reaches.length;
		let stamp = ++RIVER.jointStamp;
		if (stamp > 0x7ffffff0) {
			for (let r = 0; r < n; r++) {
				const s = reaches[r].samples;
				for (let i = 0; i < s.length; i++) s[i].jKeep = 0;
			}
			stamp = RIVER.jointStamp = 1;
		}
		const bondR2 = RIVER.BOND_R * RIVER.BOND_R;
		const dockR2 = RIVER.DOCK_R * RIVER.DOCK_R;
		// 1) live bonded pairs within BOND_R (clear orphaned/broken bond ids)
		for (let r = 0; r < n; r++) {
			const s = reaches[r].samples;
			for (let i = 0; i < s.length; i++) {
				const a = s[i];
				if (!a.bond || a.jKeep === stamp) continue;
				let paired = false;
				for (let j = i + 1; j < s.length; j++) {
					const b = s[j];
					if (b.bond !== a.bond) continue;
					// a bonded pair can sit one lap apart in raw coords (the seam
					// crossing): measure the tile distance, as step 2 does below
					let dx = b.x - a.x;
					let dy = b.y - a.y;
					if (RIVER.WRAP_X) dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX);
					if (RIVER.WRAP_Y) dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY);
					if (dx * dx + dy * dy <= bondR2) {
						a.jKeep = stamp;
						b.jKeep = stamp;
						paired = true;
					} else {
						b.bond = undefined;
					}
					break;
				}
				if (!paired) a.bond = undefined;
			}
		}
		// 2) live docked mouths and their anchored joints on the target reach (both ends independently)
		for (let r = 0; r < n; r++) {
			const reach = reaches[r];
			const dock = reach.dock;
			if (!dock) continue;
			const list = reach.samples;
			if (!list.length) {
				reach.dock = null;
				continue;
			}
			let tf = RIVER.dockFirst(dock);
			let tl = RIVER.dockLast(dock);
			// range only: a self index is a mouth on the own body, kept like any dock
			if (!(tf >= 0 && tf < n)) tf = -1;
			if (!(tl >= 0 && tl < n)) tl = -1;
			// a dock is only as good as its landing: a cut that moved the target station
			// away leaves the mouth pointing rows upstream, so resolve the landing and
			// drop the stale end - the mouth then holds or grows free like any open end.
			// A pinned mouth's landing is its pinned station: identity, never a raw
			// geometric landing on another lap's passage (which also rewrites `land`)
			const dockLive = (host, m, link) => host && host.samples.length > 1 &&
				(host.samples.indexOf(m) >= 0 || (!!link && host.samples.indexOf(link) >= 0));
			if (tf >= 0 && !dockLive(reaches[tf], list[0], reach.linkFirst)) tf = -1;
			if (tl >= 0 && !dockLive(reaches[tl], list[list.length - 1], reach.linkLast)) tl = -1;
			if (tf < 0 && tl < 0) {
				reach.dock = null;
				continue;
			}
			if (tf !== RIVER.dockFirst(dock) || tl !== RIVER.dockLast(dock)) RIVER.setDock(reach, tf, tl, reaches, r);
			if (tf >= 0) {
				const m = list[0];
				const ts = reaches[tf].samples;
				if (m.joint) m.jKeep = stamp;
				if (ts.indexOf(m) >= 0) m.jKeep = stamp;
				for (let i = 0; i < ts.length; i++) {
					if (!ts[i].joint) continue;
					let dx = ts[i].x - m.x;
					let dy = ts[i].y - m.y;
					if (RIVER.WRAP_X) dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX);
					if (RIVER.WRAP_Y) dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY);
					if (dx * dx + dy * dy <= dockR2) ts[i].jKeep = stamp;
				}
			}
			if (tl >= 0) {
				const m = list[list.length - 1];
				const ts = reaches[tl].samples;
				if (m.joint) m.jKeep = stamp;
				if (ts.indexOf(m) >= 0) m.jKeep = stamp;
				for (let i = 0; i < ts.length; i++) {
					if (!ts[i].joint) continue;
					let dx = ts[i].x - m.x;
					let dy = ts[i].y - m.y;
					if (RIVER.WRAP_X) dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX);
					if (RIVER.WRAP_Y) dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY);
					if (dx * dx + dy * dy <= dockR2) ts[i].jKeep = stamp;
				}
			}
		}
		// 2b) a ring's single shared station: keep its joint pin while the tail still meets
		// it; once growth or a cut moves the tail away, release the tail as a free end
		for (let r = 0; r < n; r++) {
			const reach = reaches[r];
			const list = reach.samples;
			if (!list.length) continue;
			if (!reach.ringAt) continue;
			if (RIVER.ringStale(river, list[list.length - 1], reach.ringAt)) {
				reach.ringAt = null;
				reach.closed = false;
				reach.cutLast = false;
				continue;
			}
			if (list[0].joint) list[0].jKeep = stamp;
			if (list[list.length - 1].joint) list[list.length - 1].jKeep = stamp;
			reach.ringAt.jKeep = stamp;
		}
		// 3) release unreferenced joints and fold any trapped short span / hairpin
		let any = false;
		for (let r = 0; r < n; r++) {
			const s = reaches[r].samples;
			let released = false;
			for (let i = 0; i < s.length; i++) {
				if (s[i].joint && s[i].jKeep !== stamp) {
					s[i].joint = false;
					s[i].bond = undefined;
					released = true;
				}
			}
			if (released) {
				RIVER.remesh(s);
				any = true;
			}
		}
		return any;
	},

	absorbDegenerate(river) {
		let changed = false;
		const stubLen = RIVER.WELD * 2;
		for (let r = river.reaches.length - 1; r > 0; r--) {
			const reach = river.reaches[r];
			const s = reach.samples;
			if (s.length > RIVER.ABSORB_MAX || RIVER.isLink(river, reach)) continue;
			if (reach.cutStamp === RIVER.topoStamp) continue;
			let joints = 0;
			let len = 0;
			for (let i = 0; i < s.length; i++) {
				if (s[i].joint) joints++;
				if (i > 0) len += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
			}
			// a reach needs a length and a direction: two stations are a stitch across a
			// junction, never a channel, so they fold into the reach they hang on
			const stitch = s.length < 3;
			if (!stitch) {
				// a closed piece this small that hugs its own junction is a cut shaving
				if (!reach.closed) continue;
				if (joints < s.length - 1 && len > stubLen) continue;
			}
			// a source needs a course of its own to feed: a fed stitch keeps its head station
			if (stitch && FLOWGRAPH.fed(reach)) continue;
			const to = reach.dock && reach.dock.to !== r && reach.dock.to >= 0 ? reach.dock.to : 0;
			// degenerate all-joint fragments and tiny stubs are cut shavings, not abandoned channels
			if (RIVER.absorbReach(river, r, to === r ? 0 : to, false)) changed = true;
		}
		return changed;
	},

	// Minimum distance from point (x, y) to polyline `poly` (segments only).
	distToPoly(x, y, poly) {
		let best = Infinity;
		for (let i = 0; i + 1 < poly.length; i++) {
			const a = poly[i];
			const b = poly[i + 1];
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const len2 = dx * dx + dy * dy;
			let px = a.x;
			let py = a.y;
			if (len2 > 0) {
				let t = ((x - a.x) * dx + (y - a.y) * dy) / len2;
				if (t < 0) t = 0;
				else if (t > 1) t = 1;
				px += dx * t;
				py += dy * t;
			}
			const d2 = (x - px) * (x - px) + (y - py) * (y - py);
			if (d2 < best) best = d2;
		}
		return Math.sqrt(best);
	},

	// like distToPoly, but wrapped axes read the nearest tile copy so segments meet cleanly
	distToPolyDock(x, y, poly) {
		let best = Infinity;
		for (let i = 0; i + 1 < poly.length; i++) {
			const a = poly[i];
			const b = poly[i + 1];
			let dx = b.x - a.x;
			let dy = b.y - a.y;
			let sx = x - a.x;
			let sy = y - a.y;
			if (RIVER.WRAP_X) { dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX); sx -= RIVER.MAP_NX * Math.round(sx / RIVER.MAP_NX); }
			if (RIVER.WRAP_Y) { dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY); sy -= RIVER.MAP_NY * Math.round(sy / RIVER.MAP_NY); }
			const len2 = dx * dx + dy * dy;
			let t = len2 > 0 ? (sx * dx + sy * dy) / len2 : 0;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
			const ex = sx - dx * t;
			const ey = sy - dy * t;
			const d2 = ex * ex + ey * ey;
			if (d2 < best) best = d2;
		}
		return Math.sqrt(best);
	},

	// Reconnect retired remnants when an active reach meets them after having separated
	// (ready flips true once every active reach clears DOCK_R, preventing instant revive
	// right after collapseSmall). Tiny stubs are consumed; longer old channels revive as
	// live closed reaches docked (or T-split) onto the contacting reach with load = 0.
	reconnectRemnants(map, river) {
		const remnants = river.remnants;
		const reaches = river.reaches;
		if (!remnants || !remnants.length || !reaches || !reaches.length) return false;
		const W = RIVER.WELD;
		const dockR = RIVER.DOCK_R;
		const pad = dockR + 0.05;
		let changed = false;
		for (let k = remnants.length - 1; k >= 0; k--) {
			const rem = remnants[k];
			const rs = rem && rem.samples;
			if (!rs || rs.length < 2) {
				remnants.splice(k, 1);
				continue;
			}
			let rx0 = Infinity, ry0 = Infinity, rx1 = -Infinity, ry1 = -Infinity;
			for (let i = 0; i < rs.length; i++) {
				const x = rs[i].x, y = rs[i].y;
				if (x < rx0) rx0 = x;
				if (y < ry0) ry0 = y;
				if (x > rx1) rx1 = x;
				if (y > ry1) ry1 = y;
			}
			const armed = rem.ready !== false;
			const limit = armed ? W : dockR;
			let minD = Infinity;
			let bestTi = -1, bestIR = 0, bestIT = 0, bestSR = 0, bestST = 0;
			let dFirst = Infinity, dLast = Infinity, firstTi = -1, lastTi = -1;
			const rLast = rs[rs.length - 1];
			for (let r = 0; r < reaches.length; r++) {
				const ts = reaches[r].samples;
				if (ts.length < 2) continue;
				let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;
				for (let j = 0; j < ts.length; j++) {
					const x = ts[j].x, y = ts[j].y;
					if (x < tx0) tx0 = x;
					if (y < ty0) ty0 = y;
					if (x > tx1) tx1 = x;
					if (y > ty1) ty1 = y;
				}
				if (rx1 + pad < tx0 || tx1 + pad < rx0 || ry1 + pad < ty0 || ty1 + pad < ry0) continue;
				if (armed) {
					const df = RIVER.distToPoly(rs[0].x, rs[0].y, ts);
					if (df < dFirst) { dFirst = df; firstTi = r; }
					const dl = RIVER.distToPoly(rLast.x, rLast.y, ts);
					if (dl < dLast) { dLast = dl; lastTi = r; }
				}
				for (let i = 0; i + 1 < rs.length; i++) {
					const a = rs[i], b = rs[i + 1];
					const bx0 = a.x < b.x ? a.x : b.x;
					const bx1 = a.x > b.x ? a.x : b.x;
					const by0 = a.y < b.y ? a.y : b.y;
					const by1 = a.y > b.y ? a.y : b.y;
					for (let j = 0; j + 1 < ts.length; j++) {
						const c = ts[j], d = ts[j + 1];
						if (bx1 + limit < (c.x < d.x ? c.x : d.x)) continue;
						if ((c.x > d.x ? c.x : d.x) + limit < bx0) continue;
						if (by1 + limit < (c.y < d.y ? c.y : d.y)) continue;
						if ((c.y > d.y ? c.y : d.y) + limit < by0) continue;
						const near = RIVER.segNear(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y);
						if (near.d < minD) {
							minD = near.d;
							bestTi = r;
							bestIR = i;
							bestIT = j;
							bestSR = near.s;
							bestST = near.t;
							if (!armed && minD <= dockR) break;
						}
					}
					if (!armed && minD <= dockR) break;
				}
				if (!armed && minD <= dockR) break;
			}
			if (!armed) {
				if (minD > dockR) rem.ready = true;
				continue;
			}
			if (minD > W && dFirst >= dockR && dLast >= dockR) continue;
			remnants.splice(k, 1);
			let len = 0;
			for (let i = 1; i < rs.length; i++) len += Math.hypot(rs[i].x - rs[i - 1].x, rs[i].y - rs[i - 1].y);
			if (rs.length < 4 || len <= W * 2 || reaches.length >= RIVER.REACH_CAP) {
				RIVER.topoStats.reconnect++;
				continue;
			}
			const ti = dFirst < dockR || dLast < dockR
				? (dFirst <= dLast ? firstTi : lastTi)
				: bestTi;
			const target = reaches[ti];
			const parentSlope = target && target.samples && target.samples.length
				? RIVER.reachSlope(target.samples)
				: LAW.MIN_SLOPE;
			const samples = new Array(rs.length);
			for (let i = 0; i < rs.length; i++) {
				const p = rs[i];
				const s = RIVER.section(p.x, p.y);
				s.w = p.w > 0 ? p.w : 1;
				s.wRef = s.w;
				s.bed = p.bed > s.w ? p.bed : s.w;
				s.q = 0;
				s.qBase = 0;
				s.qRef = 0;
				s.slopeRef = parentSlope;
				s.load = 0;
				s.vol = 0;
				s.volLive = true;
				samples[i] = s;
			}
			const reach = {
				samples,
				path: null,
				roughness: target.roughness,
				discharge: 0,
				closed: true,
				smallTick: 0,
				recaptured: true,
			};
			if (dFirst < dockR || dLast < dockR) {
				// each end opens into the reach it touches: an old curve between two rivers links them.
				// The weld is the host's station itself, so the two plates are one cross-section
				const weld = (hostIdx, s) => {
					if (hostIdx < 0) return false;
					const at = RIVER.dockLanding(map, reaches[hostIdx].samples, s);
					if (at < 0 || RIVER.place2(map, reaches[hostIdx].samples[at], s) > dockR * dockR) return false;
					RIVER.dockEnd(map, river, reach, s === samples[samples.length - 1], hostIdx, reaches[hostIdx].samples[at]);
					return true;
				};
				const hitF = weld(firstTi, samples[0]);
				const hitL = weld(lastTi, samples[samples.length - 1]);
				RIVER.setDock(reach, hitF ? firstTi : -1, hitL ? lastTi : -1);
				if (hitF) samples[0].joint = true;
				if (hitL) samples[samples.length - 1].joint = true;
				RIVER.refresh(map, reach);
				LAW.updateReach(reach);
				RIVER.remesh(reach.samples);
				reaches.push(reach);
			} else if (samples.length <= RIVER.ABSORB_MAX) {
				// short interior scar: absorbed/erased on contact
				RIVER.topoStats.reconnect++;
				continue;
			} else {
				const rB = reaches.length;
				reaches.push(reach);
				const ts = target.samples;
				const px = ts[bestIT].x + (ts[bestIT + 1].x - ts[bestIT].x) * bestST;
				const py = ts[bestIT].y + (ts[bestIT + 1].y - ts[bestIT].y) * bestST;
				const hit = RIVER.topoHit;
				hit.kind = 3;
				hit.straddle = 0;
				hit.rA = ti;
				hit.iA = bestIT;
				hit.rB = rB;
				hit.iB = bestIR;
				hit.tA = bestST;
				hit.tB = bestSR;
				hit.ax = px;
				hit.ay = py;
				hit.bx = px;
				hit.by = py;
				if (!RIVER.applyCrossReachCut(map, river, hit)) {
					reaches.pop();
					continue;
				}
			}
			RIVER.topoStats.reconnect++;
			changed = true;
		}
		return changed;
	},

	resolveTopology(map, river) {
		if (!river || !river.reaches || !river.reaches.length) return river;
		RIVER.topoStamp++;
		// every splice below shifts station and reach indices: the routing computed for the
		// old layout is void from here, and finishRouting starts over
		RIVER.absorbDegenerate(river);
		RIVER.bondSnap(river);
		RIVER.dockJoin(map, river);
		RIVER.releaseStaleJoints(river);
		const stats = RIVER.topoStats;
		for (let pass = 0; pass < RIVER.TOPO_PASS_CAP; pass++) {
			RIVER.buildTopoGrid(map, river);
			const weld = RIVER.findTopoWeld(river);
			if (weld) {
				stats.weld++;
				if (!RIVER.applyCut(map, river, weld)) break;
				RIVER.absorbDegenerate(river);
				RIVER.dockJoin(map, river);
				RIVER.releaseStaleJoints(river);
				continue;
			}
			const cross = RIVER.findTopoCross(river, false);
			if (cross) {
				stats.cross++;
				if (!RIVER.applyJunction(map, river, cross)) break;
				RIVER.absorbDegenerate(river);
				RIVER.dockJoin(map, river);
				RIVER.releaseStaleJoints(river);
				continue;
			}
			const bridge = RIVER.findTopoCross(river, true) || RIVER.findCrossReachWeld(river);
			if (bridge) {
				stats.crossReach++;
				if (!RIVER.applyCrossReachCut(map, river, bridge)) break;
				RIVER.absorbDegenerate(river);
				RIVER.dockJoin(map, river);
				RIVER.releaseStaleJoints(river);
				continue;
			}
			if (RIVER.reconnectRemnants(map, river)) {
				RIVER.dockJoin(map, river);
				RIVER.releaseStaleJoints(river);
				continue;
			}
			if (RIVER.absorbDegenerate(river) || RIVER.releaseStaleJoints(river)) continue;
			// the grid is only valid for the reaches it was built from: rebuild it after
			// the final absorb so an outside findTopoWeld/findTopoCross sees this state
			RIVER.finishRouting(map, river);
			RIVER.buildTopoGrid(map, river);
			return river;
		}
		stats.cap++;
		RIVER.absorbDegenerate(river);
		RIVER.releaseStaleJoints(river);
		RIVER.finishRouting(map, river);
		RIVER.buildTopoGrid(map, river);
		return river;
	},

	// exact intersection checker in the 2D rendered tile frame [0, nx) x [0, ny):
	// returns every true interior crossing (modulo wrap), ignoring only shared vertices.
	findAllCrossings(map, river) {
		const nx = map.nx;
		const ny = map.ny;
		const wrapX = !!map.wrapX;
		const wrapY = !!map.wrapY;
		const rs = river.reaches;
		const hits = [];
		const vEps = RIVER.JOINT_R;
		const fold = (p, q) => {
			let ox = wrapX ? Math.floor((p.x + q.x) * 0.5 / nx) * nx : 0;
			let oy = wrapY ? Math.floor((p.y + q.y) * 0.5 / ny) * ny : 0;
			return [p.x - ox, p.y - oy, q.x - ox, q.y - oy];
		};
		for (let r1 = 0; r1 < rs.length; r1++) {
			const a = rs[r1].samples;
			for (let i = 0; i + 1 < a.length; i++) {
				const s1 = fold(a[i], a[i + 1]);
				for (let r2 = r1; r2 < rs.length; r2++) {
					const b = rs[r2].samples;
					for (let j = (r1 === r2 ? i + 2 : 0); j + 1 < b.length; j++) {
						const s2 = fold(b[j], b[j + 1]);
						for (let ky = (wrapY ? -1 : 0); ky <= (wrapY ? 1 : 0); ky++) {
							const cy = s2[1] + ky * ny;
							const dy = s2[3] + ky * ny;
							if (Math.min(s1[1], s1[3]) > Math.max(cy, dy) || Math.min(cy, dy) > Math.max(s1[1], s1[3])) continue;
							for (let kx = (wrapX ? -1 : 0); kx <= (wrapX ? 1 : 0); kx++) {
								const cx = s2[0] + kx * nx;
								const dx = s2[2] + kx * nx;
								if (Math.min(s1[0], s1[2]) > Math.max(cx, dx) || Math.min(cx, dx) > Math.max(s1[0], s1[2])) continue;
								const ax = s1[0], ay = s1[1], bx = s1[2], by = s1[3];
								const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
								const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
								if (d1 * d2 >= 0) continue;
								const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
								const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
								if (d3 * d4 >= 0) continue;
								const tA = d3 / (d3 - d4);
								const tB = d1 / (d1 - d2);
								const lenA = Math.hypot(bx - ax, by - ay);
								const lenB = Math.hypot(dx - cx, dy - cy);
								const endA = tA * lenA < vEps || (1 - tA) * lenA < vEps;
								const endB = tB * lenB < vEps || (1 - tB) * lenB < vEps;
								if (endA && endB) continue;
								if (endA || endB) {
									const isJ = (r, idx, a0, a1) => (a0 && r.samples[idx].joint) || (a1 && r.samples[idx + 1].joint);
									if (isJ(rs[r1], i, tA * lenA < vEps, (1 - tA) * lenA < vEps) ||
										isJ(rs[r2], j, tB * lenB < vEps, (1 - tB) * lenB < vEps)) continue;
								}
								hits.push({ r1, i, r2, j, tA, tB, x: ax + (bx - ax) * tA, y: ay + (by - ay) * tA });
							}
						}
					}
				}
			}
		}
		return hits;
	},

	// a reach born in this pass has no routed discharge yet, and a cut may have replaced a
	// docked one with fresh stations: solve the junctions now and refresh, so the frame
	// rendered after this step shows live water instead of a loop waiting for the next step.
	finishRouting(map, river) {
		FLOWGRAPH.route(map, river);
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			if (reach.routeQ === undefined) continue;
			// the next step refreshes everything; until then only a newcomer lacks its section
			if (reach.routed) RIVER.applyReachFlow(reach, true);
			else RIVER.refresh(map, reach, true);
			LAW.updateReach(reach);
		}
		return river;
	},

	// One vertex, one cross-section: the stations topology welded to one point - bonded crossing
	// visits, a loop piece closing on its junction, a periodic loop's tail on its head - are one
	// section. They pool the carved bed they were dug into, and a seam that hands water end to
	// end also pools its amount and re-splits it by the arc each party owns, which is what makes
	// the width either side of a seam match. Bookkept at each end instead, a station drains
	// faster than it refills and the seam reads as a knot with a wall through it. Membership is
	// by identity (bond, link, loop pairs), never by distance: a party that migrated stays in its
	// own seam, so a pooled volume can never land on a span too small to hold it.
	// A dock is not a member: a mouth and its host share the station object itself, so their
	// vertex has one amount, one bed and one depth before this pass runs.
	// Only a seam that can drain pools water: `takes` is WATER.endTarget (injected, since
	// river.js must not reach into water.js) and names where an end's outflow lands, so a closed
	// leftover or a settled tip - which holds its water - is never filled. The counts below ask
	// for exactly two reaches meeting end to end, one giving; a confluence or crossing shares the
	// carved bed it was dug into and keeps its own water, its slope and its reference discharge.
	fuseStamp: 0,
	fuseEdges: [],
	fuseRoot: null,
	fuseRootGroup: null,
	jointMembers: [],
	jointGroups: [],
	// seams the last pass fused
	jointPooled: 0,

	fuseJoints(map, river, takes) {
		const reaches = river.reaches;
		const stamp = ++RIVER.fuseStamp;
		for (let r = 0; r < reaches.length; r++) {
			const samples = reaches[r].samples;
			for (let k = 0; k < samples.length; k++) {
				const s = samples[k];
				s.fuseMark = stamp;
				s.fuseR = r;
				s.fuseI = k;
				s.fuseTag = -1;
			}
		}
		const edges = RIVER.fuseEdges;
		let ec = 0;
		const link = (a, b) => {
			if (!b || b.fuseMark !== stamp || b === a) return;
			if (ec + 1 > edges.length) edges.length = ec + 8;
			edges[ec] = a;
			edges[ec + 1] = b;
			ec += 2;
		};
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const samples = reach.samples;
			const n = samples.length;
			if (n < 2) continue;
			for (let k = 0; k < n; k++) {
				const s = samples[k];
				const end = k === 0 || k === n - 1;
				if (!end && !s.joint && !s.bond) continue;
				if (s.bond) {
					for (let j = k + 1; j < n; j++) {
						if (samples[j].bond === s.bond) { link(s, samples[j]); break; }
					}
				}
				// a cross-lap dock is a continuation, not a shared cell: its hand-over station
				// is the other party of this seam, so the two pool as one section
				if (end) {
					const over = k === n - 1 ? reach.linkLast : reach.linkFirst;
					if (over) link(s, over);
				}
				if (end && reach.ringAt) link(s, reach.ringAt);
				if (end && RIVER.isRing(map, reach)) link(s, samples[k === 0 ? n - 1 : 0]);
			}
		}
		RIVER.jointPooled = 0;
		if (!ec) {
			for (let g = 0; g < RIVER.jointGroups.length; g++) RIVER.jointGroups[g].length = 0;
			return river;
		}
		// slots: one per distinct station touched by an edge; groups are the connected parts
		let slots = 0;
		for (let e = 0; e < ec; e += 2) {
			if (edges[e].fuseTag < 0) edges[e].fuseTag = slots++;
			if (edges[e + 1].fuseTag < 0) edges[e + 1].fuseTag = slots++;
		}
		if (!RIVER.fuseRoot || RIVER.fuseRoot.length < slots) RIVER.fuseRoot = new Int32Array(Math.max(slots, 64));
		if (!RIVER.fuseRootGroup || RIVER.fuseRootGroup.length < slots) RIVER.fuseRootGroup = new Int32Array(Math.max(slots, 64));
		const root = RIVER.fuseRoot;
		const rootGroup = RIVER.fuseRootGroup;
		for (let i = 0; i < slots; i++) {
			root[i] = i;
			rootGroup[i] = -1;
		}
		const find = i => {
			while (root[i] !== i) i = root[i] = root[root[i]];
			return i;
		};
		for (let e = 0; e < ec; e += 2) root[find(edges[e].fuseTag)] = find(edges[e + 1].fuseTag);
		const groups = RIVER.jointGroups;
		const members = RIVER.jointMembers;
		let gc = 0;
		let mc = 0;
		for (let e = 0; e < ec; e += 2) {
			for (let h = 0; h < 2; h++) {
				const s = edges[e + h];
				const rt = find(s.fuseTag);
				let g = rootGroup[rt];
				if (g < 0) {
					g = gc++;
					rootGroup[rt] = g;
					const fresh = groups[g] || (groups[g] = []);
					fresh.length = 0;
				}
				const list = groups[g];
				let seen = false;
				for (let k = 0; k < list.length && !seen; k++) seen = members[list[k]].s === s;
				if (seen) continue;
				const m = members[mc] || (members[mc] = { s: null, r: 0, span: 0, end: false, to: null, gives: false, pooled: false });
				m.s = s;
				m.pooled = false;
				m.r = s.fuseR;
				const reach = reaches[s.fuseR];
				const at = s.fuseI;
				m.span = RIVER.sectionSpan(reach.samples, at);
				m.end = at === 0 || at === reach.samples.length - 1;
				m.gives = RIVER.flowsOut(reach, at);
				m.to = m.end && takes ? takes(map, river, reach, at === reach.samples.length - 1) : null;
				list.push(mc);
				mc++;
			}
		}
		for (let g = gc; g < groups.length; g++) groups[g].length = 0;
		for (let g = 0; g < gc; g++) RIVER.fuseSeam(river, groups[g], members);
		return river;
	},

	// pool one fused vertex: the parties share the bed they were dug into; a two-reach
	// end-to-end handover also shares the amount standing in the vertex, split by the arc
	// each party owns so every party reads the same water per unit channel
	fuseSeam(river, list, members) {
		const count = list.length;
		if (count < 2) return;
		let spans = 0, vol = 0, load = 0, bed = 0;
		let transit = 0;
		for (let k = 0; k < count; k++) {
			const m = members[list[k]];
			const s = m.s;
			const reach = river.reaches[m.r];
			const at = s.fuseI;
			// an end impounds when the transport holds its water here: outflow through
			// this end suppressed in the direction the water flows. Everything else
			// transits - handovers, mutual rings, pass-through stations, confluences
			m.transit = !(m.end && m.to === null && RIVER.flowsOut(reach, at));
			// a spring branch the steady graph assigns no flow transits nothing: it
			// impounds what it holds instead of drawing a pooled share that keeps a
			// dried branch's tail wet forever (cut pieces are through-segments of the
			// host channel and pool as before)
			if (m.end && !(reach.routeQ > 0) && FLOWGRAPH.isSpring(reach)) m.transit = false;
			spans += m.span;
			bed += s.bed > 0 ? s.bed : 0;
			if (m.transit) {
				transit++;
				vol += s.vol > 0 ? s.vol : 0;
				load += s.load > 0 ? s.load : 0;
			}
		}
		bed /= count;
		for (let k = 0; k < count; k++) members[list[k]].s.bed = bed;
		// one channel of water split by owned arc; parties that impound keep their own
		if (transit < 2 || !(spans > 0)) return;
		let volLeft = vol;
		let loadLeft = load;
		let left = transit;
		for (let k = 0; k < count; k++) {
			const m = members[list[k]];
			const s = m.s;
			if (!m.transit) continue;
			const share = m.span / spans;
			if (--left === 0) {
				s.vol = volLeft;
				s.load = loadLeft;
			} else {
				s.vol = vol * share;
				s.load = load * share;
				volLeft -= s.vol;
				loadLeft -= s.load;
			}
			s.volLive = true;
			m.pooled = true;
		}
		RIVER.jointPooled++;
	},

	// the two visits of one crossing share a bond id: migration displaces them by their own
	// curvature, so without this the node drifts apart and the same crossing re-fires
	// forever (each fire adds two stations — the junction count runs away). Snap bonded
	// pairs back to their midpoint while they are still within BOND_R.
	bondSnap(river) {
		const r2 = RIVER.BOND_R * RIVER.BOND_R;
		for (let r = 0; r < river.reaches.length; r++) {
			const s = river.reaches[r].samples;
			for (let i = 0; i < s.length; i++) {
				const a = s[i];
				if (!a.bond) continue;
				for (let j = i + 1; j < s.length; j++) {
					const b = s[j];
					if (b.bond !== a.bond) continue;
					let dx = b.x - a.x;
					let dy = b.y - a.y;
					if (RIVER.WRAP_X) dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX);
					if (RIVER.WRAP_Y) dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY);
					if (dx * dx + dy * dy > r2) break; // drifted for real: leave it to the
					// crossing finder                                // crossing pass
					// midpoint in a's wrap frame; b keeps its own wrap offset
					const ox = (b.x - a.x) - dx;
					const oy = (b.y - a.y) - dy;
					const mx = a.x + dx * 0.5;
					const my = a.y + dy * 0.5;
					a.x = mx;
					a.y = my;
					b.x = mx + ox;
					b.y = my + oy;
					break;
				}
			}
		}
	},

	// Branch conductance for the overlay: LAW.referenceWidth solved for Q over one unit of head,
	// C = w·d^(5/3)/(n·√L_eff), so a split by C runs on the same law that already sizes
	// the channel. L_eff is the arc length plus the bend budget: every radian of turn
	// costs BEND_LOSS channel-widths of equivalent length, which is how curvature enters
	// the resistance — a curly branch carries less than a straight one of equal arc.
	// from/to select the span (the whole reach, or the target's channel between two
	// mouths); minLen floors a contact path shorter than one weld cell.
	channelConductance(samples, from, to, roughness, minLen) {
		const n = samples.length;
		if (n < 2 || !(roughness > 0)) return 0;
		let a = from < to ? from : to;
		let b = from < to ? to : from;
		if (a < 0) a = 0;
		if (b > n - 1) b = n - 1;
		let w = 0;
		let d = 0;
		let len = 0;
		let turn = 0;
		let count = 0;
		for (let i = a; i <= b; i++) {
			const s = samples[i];
			w += s.w;
			d += s.d;
			count++;
			if (i < b) len += Math.hypot(samples[i + 1].x - s.x, samples[i + 1].y - s.y);
			if (i > a && i < b) {
				const p = samples[i - 1];
				const q = samples[i + 1];
				const ax = s.x - p.x;
				const ay = s.y - p.y;
				const bx = q.x - s.x;
				const by = q.y - s.y;
				const la = Math.hypot(ax, ay);
				const lb = Math.hypot(bx, by);
				if (la > 0 && lb > 0) {
					const c = (ax * bx + ay * by) / (la * lb);
					turn += Math.acos(c < -1 ? -1 : c > 1 ? 1 : c);
				}
			}
		}
		if (!count) return 0;
		w /= count;
		d /= count;
		if (!(w > 0) || !(d > 0)) return 0;
		if (len < minLen) len = minLen;
		if (!(len > 0)) return 0;
		return w * Math.pow(d, 5 / 3) / (roughness * Math.sqrt(len + RIVER.BEND_LOSS * turn * w));
	},

	// does a point lie on the polyline within `limit`, looking only at the stations around
	// `index`: a mouth touches the other line where it was projected, and the turn at a
	// vertex means the paired segment's own line is not the line it sits on
	polylineNear(poly, x, y, index, span, limit) {
		const lo = index - span < 0 ? 0 : index - span;
		const hi = index + span + 1 > poly.length - 1 ? poly.length - 1 : index + span + 1;
		const r2 = limit * limit;
		for (let i = lo; i < hi; i++) {
			const a = poly[i];
			const b = poly[i + 1];
			// read the segment in the wrap copy nearest the probe point
			const ox = RIVER.WRAP_X ? Math.round((x - (a.x + b.x) * 0.5) / RIVER.MAP_NX) * RIVER.MAP_NX : 0;
			const oy = RIVER.WRAP_Y ? Math.round((y - (a.y + b.y) * 0.5) / RIVER.MAP_NY) * RIVER.MAP_NY : 0;
			const ax = a.x + ox;
			const ay = a.y + oy;
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const len2 = dx * dx + dy * dy;
			if (!(len2 > 0)) continue;
			let t = ((x - ax) * dx + (y - ay) * dy) / len2;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
			const px = ax + dx * t - x;
			const py = ay + dy * t - y;
			if (px * px + py * py <= r2) return true;
		}
		return false;
	},

	// Independent per-end dock accessors. Keeps legacy { to, first, last } fields synced to
	// the lower-index primary target (for absorbing, report.js, and tests) while storing
	// optional toFirst / toLast so a bridge spanning two different reaches holds both mouths.
	dockFirst(d) {
		if (!d) return -1;
		if (d.toFirst !== undefined) return d.toFirst;
		return d.first && d.to >= 0 ? d.to : -1;
	},

	dockLast(d) {
		if (!d) return -1;
		if (d.toLast !== undefined) return d.toLast;
		return d.last && d.to >= 0 ? d.to : -1;
	},

	setDock(reach, tf, tl, reaches, r) {
		const n = reaches ? reaches.length : Infinity;
		// a self-dock (tf or tl === r) is a mouth on the own body: kept as a geometric pin,
		// never as the primary target (dockReaches refuses the cycle below)
		const a = tf >= 0 && tf < n ? tf : -1;
		const b = tl >= 0 && tl < n ? tl : -1;
		const oldF = RIVER.dockFirst(reach.dock);
		const oldL = RIVER.dockLast(reach.dock);
		RIVER.undock(reach, reaches, oldF, oldL, a, b);
		if (a < 0 && b < 0) {
			reach.dock = null;
			return null;
		}
		// primary target prefers the lower reach index (main stem 0) while avoiding
		// a cycle along dock.to; geometric mouth pins toFirst / toLast still stay active so
		// sibling branches that mutually cross-connect never drop a T-junction mouth
		const lo = a >= 0 && (b < 0 || a <= b) ? a : b;
		const hi = lo === a ? b : a;
		let to = -1;
		if (lo >= 0 && (!reaches || !RIVER.dockReaches(reaches, lo, r))) to = lo;
		else if (hi >= 0 && (!reaches || !RIVER.dockReaches(reaches, hi, r))) to = hi;
		const d = reach.dock || (reach.dock = { to, first: false, last: false });
		d.to = to;
		d.first = to >= 0 && a === to;
		d.last = to >= 0 && b === to;
		d.toFirst = a;
		d.toLast = b;
		return d;
	},

	// A mouth end that loses its host takes its own section back: a dock is a place, so a
	// place that is no longer shared leaves the vertex's water, bed and depth with the vertex.
	undock(reach, reaches, oldF, oldL, newF, newL) {
		const list = reach.samples;
		const n = list.length;
		for (let end = 0; end < 2; end++) {
			if ((end ? oldL : oldF) === (end ? newL : newF)) continue;
			if (end) reach.linkLast = null;
			else reach.linkFirst = null;
			const host = end ? oldL : oldF;
			if (host < 0 || !reaches || host >= reaches.length || reaches[host] === reach || n < 2) continue;
			const i = end ? n - 1 : 0;
			const at = reaches[host].samples.indexOf(list[i]);
			if (at >= 0) list[i] = RIVER.detachStation(reaches[host].samples[at]);
		}
	},

	// True when walking primary `dock.to` starting from `start` reaches `target` (cycle guard).
	dockReaches(reaches, start, target) {
		let cur = start;
		for (let step = 0; step < reaches.length; step++) {
			if (cur === target) return true;
			const d = reaches[cur] && reaches[cur].dock;
			if (!d || !(d.to >= 0 && d.to < reaches.length)) return false;
			cur = d.to;
		}
		return false;
	},

	// Nearest dock target within DOCK_R for one mouth station. Ties within 1e-6 break
	// toward the lower reach index (canonical main-stem preference at triple junctions).
	findDockTarget(reaches, r, station) {
		const dockR = RIVER.DOCK_R;
		let bestTi = -1;
		let bestD = dockR;
		for (let ti = 0; ti < reaches.length; ti++) {
			if (ti === r) continue;
			const ts = reaches[ti].samples;
			if (ts.length < 2) continue;
			const d = RIVER.distToPolyDock(station.x, station.y, ts);
			if (d >= dockR) continue;
			if (bestTi < 0 || d < bestD - 1e-6 || (d <= bestD + 1e-6 && ti < bestTi)) {
				bestD = d;
				bestTi = ti;
			}
		}
		return bestTi;
	},

	// a mouth releases its host when the host no longer reaches it: the contact is one
	// cross-section while the two stand together, and a channel that walked away leaves an
	// open mouth behind
	DOCK_R: 1.5,

	// Folded squared distance between two stations: the tile distance, so a place measured
	// one lap away still reads as the same place.
	place2(map, a, b) {
		const dx = MAP.deltaX(map, b.x - a.x);
		const dy = MAP.deltaY(map, b.y - a.y);
		return dx * dx + dy * dy;
	},

	// The host station a mouth end lands on: the nearest one in the folded frame. Read once
	// when the dock is made or re-made, never as a per-step landing.
	dockLanding(map, host, s) {
		let best = Infinity;
		let at = -1;
		for (let i = 0; i < host.length; i++) {
			const d = RIVER.place2(map, host[i], s);
			if (d < best) {
				best = d;
				at = i;
			}
		}
		return at;
	},

	// One cross-section: the mouth's end station goes away and the host's station takes its
	// amount, load and carved bed. From here the arm reads the vertex directly, so the flow
	// divides by conveyance and no water is handed between two stations.
	pinStation(J, s) {
		J.vol = (J.vol || 0) + (s.vol || 0);
		J.load = (J.load || 0) + (s.load || 0);
		const bed = ((J.bed > 0 ? J.bed : 0) + (s.bed > 0 ? s.bed : 0)) * 0.5;
		if (bed > J.bed) J.bed = bed;
		J.volLive = J.volLive || s.volLive;
		J.joint = true;
	},

	// The mouth stops sharing: it takes its own section back, standing where the junction
	// stands and holding none of the vertex's water, which stays with the vertex.
	detachStation(J) {
		const s = RIVER.section(J.x, J.y);
		s.w = J.w;
		s.wRef = J.wRef;
		s.d = J.d;
		s.bed = J.bed;
		s.cut = J.cut;
		s.ground = J.ground;
		s.shift = J.shift || 0;
		s.slope = J.slope;
		s.slopeRef = J.slopeRef;
		s.volLive = true;
		return s;
	},

	// Weld one mouth end to the host station the topology put it on. Two stations on one lap
	// are one cross-section: the end becomes that station. A landing one lap away cannot be
	// shared - one cell cannot stand at two lifts - so the end keeps its own station and
	// hands its water over the seam (linkFirst/linkLast).
	dockEnd(map, river, reach, last, hostIdx, J) {
		const list = reach.samples;
		const i = last ? list.length - 1 : 0;
		const s = list[i];
		if (!J || s === J) return true;
		// one cross-section cannot stand at both ends of one channel: a piece that already
		// holds the vertex would loop onto itself and lose a direction
		const at = list.indexOf(J);
		if (at >= 0 && at !== i) return false;
		// sharing needs one raw place: a vertex a lap away is the same cell on the torus but
		// not the same point in a station list, and pinning to it would stretch the channel
		const dx = J.x - s.x;
		const dy = J.y - s.y;
		if (dx * dx + dy * dy <= RIVER.DOCK_R * RIVER.DOCK_R) {
			// the mouth's water moves into the vertex only when this reach held it alone:
			// a mouth station that is a shared cut vertex stays booked on the piece that
			// keeps it, and folding it here would count one pool twice
			const stamp = RIVER.markShared(river);
			if (s.sharedTwin !== stamp) RIVER.pinStation(J, s);
			else {
				J.volLive = J.volLive || s.volLive;
				J.joint = true;
			}
			list[i] = J;
			return true;
		}
		RIVER.pinToVertex(s, J);
		if (last) reach.linkLast = J;
		else reach.linkFirst = J;
		return true;
	},

	// One docked end: keep it welded, re-landing it when the host spliced its station away.
	// False when no host station reaches the mouth any more, so the end goes free.
	dockHold(map, river, reach, hostIdx, last) {
		const reaches = river.reaches;
		// a mouth on the own body is a pin, never a junction: only a reach at the cap keeps
		// one, and it tracks the contact visit instead of sharing a station
		if (hostIdx === river.reaches.indexOf(reach)) {
			const list = reach.samples;
			return last && RIVER.snapSelfStation(list[list.length - 1], list, reach.ringAt) >= 0;
		}
		const host = hostIdx >= 0 && hostIdx < reaches.length ? reaches[hostIdx] : null;
		if (!host || host.samples.length < 2) return false;
		const list = reach.samples;
		const i = last ? list.length - 1 : 0;
		const s = list[i];
		if (host.samples.indexOf(s) >= 0) {
			s.joint = true;
			return true;
		}
		const r2 = RIVER.DOCK_R * RIVER.DOCK_R;
		const link = last ? reach.linkLast : reach.linkFirst;
		if (link && host.samples.indexOf(link) >= 0 && RIVER.place2(map, link, s) <= r2) {
			RIVER.pinToVertex(s, link);
			return true;
		}
		const at = RIVER.dockLanding(map, host.samples, s);
		if (at < 0 || RIVER.place2(map, host.samples[at], s) > r2) return false;
		return RIVER.dockEnd(map, river, reach, last, hostIdx, host.samples[at]);
	},

	// Every docked mouth is welded before anything moves, and a free mouth close to a channel
	// docks to it. Membership is station identity, never a per-step projection, so a junction
	// cannot drift, be double booked, or be missed by a distance scan.
	dockJoin(map, river) {
		const reaches = river.reaches;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const list = reach.samples;
			if (list.length < 2) continue;
			const dock = reach.dock;
			const oldF = RIVER.dockFirst(dock);
			const oldL = RIVER.dockLast(dock);
			let tf = oldF >= 0 && RIVER.dockHold(map, river, reach, oldF, false) ? oldF : -1;
			let tl = oldL >= 0 && RIVER.dockHold(map, river, reach, oldL, true) ? oldL : -1;
			if (tf < 0 || tl < 0) {
				const free = RIVER.freeMouths(map, river, r, tf < 0, tl < 0);
				if (tf < 0) tf = free.first;
				if (tl < 0) tl = free.last;
			}
			if (tf === oldF && tl === oldL) continue;
			RIVER.setDock(reach, tf, tl, reaches, r);
		}
		return river;
	},

	// A free mouth just short of a channel docks to it within DOCK_R, unless it is the one
	// end that must stay open: the spring end takes water in, the outlet end gives it away.
	freeMouths(map, river, r, first, last) {
		const reaches = river.reaches;
		const reach = reaches[r];
		const list = reach.samples;
		const n = list.length;
		const srcI = RIVER.sourceIndex(reach);
		const spring = FLOWGRAPH.isSpring(reach);
		const outlet = FLOWGRAPH.isOutlet(reach);
		const out = { first: -1, last: -1 };
		if (first && !(srcI === 0 && spring) && !(srcI === n - 1 && n > 1 && outlet)) {
			const ti = RIVER.findDockTarget(reaches, r, list[0]);
			const at = ti >= 0 ? RIVER.dockLanding(map, reaches[ti].samples, list[0]) : -1;
			if (at >= 0 && RIVER.place2(map, reaches[ti].samples[at], list[0]) <= RIVER.DOCK_R * RIVER.DOCK_R &&
				RIVER.dockEnd(map, river, reach, false, ti, reaches[ti].samples[at])) {
				out.first = ti;
				list[0].joint = true;
			}
		}
		if (last && !(srcI === n - 1 && spring) && !(srcI !== n - 1 && outlet)) {
			const ti = RIVER.findDockTarget(reaches, r, list[n - 1]);
			const at = ti >= 0 ? RIVER.dockLanding(map, reaches[ti].samples, list[n - 1]) : -1;
			if (at >= 0 && RIVER.place2(map, reaches[ti].samples[at], list[n - 1]) <= RIVER.DOCK_R * RIVER.DOCK_R &&
				RIVER.dockEnd(map, river, reach, true, ti, reaches[ti].samples[at])) {
				out.last = ti;
				list[n - 1].joint = true;
			}
		}
		return out;
	},

	// keep a docked mouth locked onto its exact host junction vertex (nearest wrap copy)
	pinToVertex(s, hostVertex) {
		let dx = hostVertex.x - s.x;
		let dy = hostVertex.y - s.y;
		if (RIVER.WRAP_X) dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX);
		if (RIVER.WRAP_Y) dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY);
		if (Math.abs(dx) + Math.abs(dy) <= 1e-12) return false;
		s.x += dx;
		s.y += dy;
		return true;
	},

	// move a station to its nearest point on the polyline; 1 moved, 0 already there,
	// -1 released (no point of the target within DOCK_R)
	snapStation(s, poly) {
		if (!poly || poly.length < 2) return -1;
		return RIVER.snapWindow(s, poly, 0, poly.length - 2);
	},

	// a mouth docked on the own body tracks the contact visit: snapped onto the two
	// segments incident to the visit station (the junction it crossed at), read in the
	// nearest lap copy — never onto its own incoming segments, which would hide the drift
	snapSelfStation(s, poly, visit) {
		const at = visit ? poly.indexOf(visit) : -1;
		if (at < 0) return -1;
		const lo = at > 0 ? at - 1 : 0;
		const hi = at < poly.length - 1 ? at : poly.length - 2;
		return RIVER.snapWindow(s, poly, lo, hi);
	},

	snapWindow(s, poly, loSeg, hiSeg) {
		let best = RIVER.DOCK_R * RIVER.DOCK_R;
		let found = false;
		let bx = s.x;
		let by = s.y;
		for (let i = loSeg; i <= hiSeg && i + 1 < poly.length; i++) {
			const a = poly[i];
			const b = poly[i + 1];
			let dx = b.x - a.x;
			let dy = b.y - a.y;
			let sx = s.x - a.x;
			let sy = s.y - a.y;
			if (RIVER.WRAP_X) { dx -= RIVER.MAP_NX * Math.round(dx / RIVER.MAP_NX); sx -= RIVER.MAP_NX * Math.round(sx / RIVER.MAP_NX); }
			if (RIVER.WRAP_Y) { dy -= RIVER.MAP_NY * Math.round(dy / RIVER.MAP_NY); sy -= RIVER.MAP_NY * Math.round(sy / RIVER.MAP_NY); }
			const len2 = dx * dx + dy * dy;
			if (!(len2 > 0)) continue;
			let t = (sx * dx + sy * dy) / len2;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
			const px = dx * t - sx;
			const py = dy * t - sy;
			const d2 = px * px + py * py;
			if (d2 < best) {
				best = d2;
				found = true;
				bx = s.x + px;
				by = s.y + py;
			}
		}
		if (!found) return -1;
		const moved = Math.abs(bx - s.x) + Math.abs(by - s.y) > 1e-9;
		s.x = bx;
		s.y = by;
		return moved ? 1 : 0;
	},
};

if (typeof module !== 'undefined') module.exports = RIVER;
