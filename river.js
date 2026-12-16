// owns: central-line reach seeding, live section metrics, bank footprints and topology cuts
// edit for: reach seeds, sample spacing, section footprints, width seeding, crossing resolution

const RIVER = {
	SAMPLE_SPACING: 4,
	DISCHARGE: 0.02,
	DEPTH: 0.05,
	ROUGHNESS: 0.04,
	DEFAULT_WIDTH: 8,
	SMOOTH_PASSES: 3,
	BAND: 6,
	// the cut strip is the curve-adjacent half-cell per side; the fill strip sits one cell farther out
	STRIP_DEPTH: 0.5,
	// a reach with zero curvature can never erode: the seed gives the migration feedback one long-wave bend
	SEED_AMPLITUDE: 2,
	SEED_WAVELENGTH: 96,
	FP_CAP: 64,
	MIGRATION_SMOOTH_PASSES: 2,
	// reused so footprint rebuilds allocate nothing
	poly: new Float64Array(16),
	edge: new Float64Array(16),

	create(map, path) {
		if (!path) path = RIVER.straightPath(map);
		const samples = RIVER.samplePath(map, path);
		const reach = { samples, path, roughness: RIVER.ROUGHNESS, discharge: RIVER.DISCHARGE };
		RIVER.seedSections(map, reach);
		CURVE.updateCurvature(samples);
		LAW.updateReach(reach);
		return { reaches: [reach] };
	},

	clamp(value, max) {
		return value < 0 ? 0 : value > max ? max : value;
	},

	straightPath(map) {
		const x = map.nx >> 1;
		const cells = new Int32Array(map.ny);
		for (let y = 0; y < map.ny; y++) cells[y] = x + y * map.nx;
		return cells;
	},

	// fixed arc spacing with pinned source/outlet; a few convex passes remove the cell staircase,
	// then the smoothed polyline is resampled so spacing stays uniform where smoothing pulled the corner in
	samplePath(map, path) {
		const count = path.length;
		const px = new Float64Array(count);
		const py = new Float64Array(count);
		for (let k = 0; k < count; k++) {
			px[k] = path[k] % map.nx;
			py[k] = (path[k] / map.nx) | 0;
		}
		const raw = RIVER.resample(px, py, count);
		for (let pass = 0; pass < RIVER.SMOOTH_PASSES; pass++) {
			RIVER.smoothArray(raw.x);
			RIVER.smoothArray(raw.y);
		}
		const fixed = RIVER.resample(raw.x, raw.y, raw.n);
		const seeded = RIVER.seedMeander(fixed);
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
			x[i] = RIVER.clamp(poly.x[i] - ty * offset, RIVER.MAP_NX - 1);
			y[i] = RIVER.clamp(poly.y[i] + tx * offset, RIVER.MAP_NY - 1);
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
			const span = arc[j + 1] - arc[j];
			const t = span > 0 ? (target - arc[j]) / span : 0;
			x[s] = px[j] + (px[j + 1] - px[j]) * t;
			y[s] = py[j] + (py[j + 1] - py[j]) * t;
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

	// one sample owns the two half-cell strips at ±n; inner and outer are roles on the same pair
	section(x, y) {
		const sample = {
			x,
			y,
			s: 0,
			ds: 0,
			w: 0,
			d: RIVER.DEPTH,
			q: RIVER.DISCHARGE,
			load: 0,
			speed: 0,
			kappa: 0,
			kappaEff: 0,
			wl: 0,
			slope: 0,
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

	// waterline from live ground, Manning reference width from the local slope; Q needs outlet head
	seedSections(map, reach) {
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		const n = samples.length;
		const q = n > 1 && samples[0].wl > samples[n - 1].wl ? reach.discharge : 0;
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			const ref = LAW.referenceWidth(q, sample.d, sample.slope, reach.roughness);
			sample.q = q;
			sample.wRef = ref;
			sample.w = ref > 0 ? ref : RIVER.DEFAULT_WIDTH;
			sample.wExcess = sample.w - sample.wRef;
		}
		RIVER.buildFootprints(map, reach);
	},

	MAP_NX: MAP.NX,
	MAP_NY: MAP.NY,
	// Resampling a polyline cuts its corners. Do it only when station spacing actually needs repair.
	needsRemap(samples) {
		for (let i = 1; i < samples.length; i++) {
			// a span bounded by anchored junction stations sets its own local spacing
			if (samples[i].joint || samples[i - 1].joint) continue;
			const ds = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
			if (ds < RIVER.SAMPLE_SPACING * 0.5 || ds > RIVER.SAMPLE_SPACING * 1.5) return true;
		}
		return false;
	},

	// persistent index scratch for remap's anchor list (no per-call allocation)
	_idx: null,
	indexScratch(n) {
		if (!RIVER._idx || RIVER._idx.length < n) RIVER._idx = new Int32Array(Math.max(64, n * 2));
		return RIVER._idx;
	},

	// arc-length resample of a moved reach, in place: geometry and section state interpolate along the old
	// arc, section mass is distributed over interval overlap (sender departure = receiver arrival once),
	// then the conserved sum is renormalized with a newTotal > 1e-12 guard. Sample objects are recycled.
	remap(samples) {
		const n = samples.length;
		if (n < 2) return samples;
		// pass A: total length and the anchor list (joint stations plus both ends). Each span
		// between anchors resamples independently, so a topology junction keeps its exact
		// position instead of sliding along the uniform grid (c52's nodes anchor their mesh).
		// With no joints this collapses to the plain uniform resample.
		let length = 0;
		const idx = RIVER.indexScratch(n);
		let nA = 0;
		idx[nA++] = 0;
		let spanArc = 0;
		let m = 2;
		for (let i = 1; i < n; i++) {
			const ds = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
			length += ds;
			if (i < n - 1 && samples[i].joint) {
				const cnt = Math.max(2, Math.round((length - spanArc) / RIVER.SAMPLE_SPACING) + 1);
				m += cnt - 1; // the anchor itself plus this span's interior stations
				spanArc = length;
				idx[nA++] = i;
			}
		}
		if (!(length > 0)) return samples;
		m += Math.max(2, Math.round((length - spanArc) / RIVER.SAMPLE_SPACING) + 1) - 2;
		idx[nA++] = n - 1;
		// a stretched reach remaps to m > n: scratch must cover the new station count, or the mass
		// and boundary writes run past the typed arrays and drop load as undefined
		const scratch = RIVER.scratchFor(Math.max(n, m));
		const arc = scratch.arc;
		arc[0] = 0;
		for (let i = 1; i < n; i++) {
			arc[i] = arc[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
		}
		for (let i = 0; i < n; i++) {
			const a = samples[i];
			scratch.x[i] = a.x;
			scratch.y[i] = a.y;
			scratch.w[i] = a.w;
			scratch.d[i] = a.d;
			scratch.wl[i] = a.wl;
			scratch.wRef[i] = a.wRef;
			scratch.slope[i] = a.slope;
			scratch.load[i] = a.load;
		}
		const total = RIVER.massOf(samples);
		const headJoint = !!samples[0].joint;
		const tailJoint = !!samples[n - 1].joint;
		RIVER.resizeSamples(samples, m);
		const boundary = scratch.boundary;
		boundary[0] = 0;
		let s = 1;
		let prevArc = 0;
		let j = 0;
		// the head stays put
		{
			const out = samples[0];
			out.x = scratch.x[0];
			out.y = scratch.y[0];
			out.w = scratch.w[0];
			out.d = scratch.d[0];
			out.wl = scratch.wl[0];
			out.wRef = scratch.wRef[0];
			out.slope = scratch.slope[0];
			out.wExcess = out.w - out.wRef;
			out.load = 0;
			out.joint = headJoint;
		}
		for (let k = 0; k + 1 < nA; k++) {
			const a = idx[k];
			const b = idx[k + 1];
			const span = arc[b] - arc[a];
			const cnt = Math.max(2, Math.round(span / RIVER.SAMPLE_SPACING) + 1);
			for (let t = 1; t <= cnt - 2; t++) {
				const target = arc[a] + span * t / (cnt - 1);
				while (j < n - 2 && arc[j + 1] < target) j++;
				const seg = arc[j + 1] - arc[j];
				const u = seg > 0 ? (target - arc[j]) / seg : 0;
				const out = samples[s];
				out.x = scratch.x[j] + (scratch.x[j + 1] - scratch.x[j]) * u;
				out.y = scratch.y[j] + (scratch.y[j + 1] - scratch.y[j]) * u;
				out.w = scratch.w[j] + (scratch.w[j + 1] - scratch.w[j]) * u;
				out.d = scratch.d[j] + (scratch.d[j + 1] - scratch.d[j]) * u;
				out.wl = scratch.wl[j] + (scratch.wl[j + 1] - scratch.wl[j]) * u;
				out.wRef = scratch.wRef[j] + (scratch.wRef[j + 1] - scratch.wRef[j]) * u;
				out.wExcess = out.w - out.wRef;
				out.slope = scratch.slope[j] + (scratch.slope[j + 1] - scratch.slope[j]) * u;
				out.load = 0;
				out.joint = false;
				boundary[s] = (prevArc + target) * 0.5;
				prevArc = target;
				s++;
			}
			// the end anchor keeps its exact old position and state
			const out = samples[s];
			out.x = scratch.x[b];
			out.y = scratch.y[b];
			out.w = scratch.w[b];
			out.d = scratch.d[b];
			out.wl = scratch.wl[b];
			out.wRef = scratch.wRef[b];
			out.slope = scratch.slope[b];
			out.wExcess = out.w - out.wRef;
			out.load = 0;
			out.joint = b === n - 1 ? tailJoint : true;
			boundary[s] = (prevArc + arc[b]) * 0.5;
			prevArc = arc[b];
			s++;
		}
		boundary[m] = length;
		RIVER.distributeMass(scratch, arc, n, boundary, samples, m, length);
		if (total > 1e-12) {
			const now = RIVER.massOf(samples);
			if (now > 1e-12 && Math.abs(now - total) > 1e-12 * total) {
				const k = total / now;
				for (let s = 0; s < m; s++) samples[s].load *= k;
			}
		}
		return samples;
	},

	// each old station owns the arc between neighbouring midpoints; its mass spreads over the new
	// stations whose cells overlap that arc, weighted by the overlap length, so arrival equals departure
	distributeMass(scratch, arc, n, boundary, samples, m, length) {
		const old = scratch.load;
		const mass = scratch.mass;
		for (let s = 0; s < m; s++) mass[s] = 0;
		let station = 0;
		for (let i = 0; i < n; i++) {
			const load = old[i];
			if (!(load > 0)) continue;
			const lo = i === 0 ? 0 : (arc[i - 1] + arc[i]) * 0.5;
			const hi = i === n - 1 ? length : (arc[i] + arc[i + 1]) * 0.5;
			const span = hi - lo;
			if (!(span > 0)) {
				while (station < m - 1 && boundary[station + 1] < arc[i]) station++;
				mass[station] += load;
				continue;
			}
			while (station < m - 1 && boundary[station + 1] <= lo) station++;
			for (let s = station; s < m && boundary[s] < hi; s++) {
				const a = boundary[s] > lo ? boundary[s] : lo;
				const b = boundary[s + 1] < hi ? boundary[s + 1] : hi;
				if (!(b > a)) continue;
				mass[s] += load * (b - a) / span;
			}
		}
		for (let s = 0; s < m; s++) samples[s].load = mass[s];
	},

	scratchFor(n) {
		let s = RIVER.remapScratch;
		if (s && s.cap >= n) return s;
		const cap = Math.max(16, n * 2);
		s = RIVER.remapScratch = {
			cap,
			arc: new Float64Array(cap),
			x: new Float64Array(cap),
			y: new Float64Array(cap),
			w: new Float64Array(cap),
			d: new Float64Array(cap),
			wl: new Float64Array(cap),
			wRef: new Float64Array(cap),
			slope: new Float64Array(cap),
			load: new Float64Array(cap),
			mass: new Float64Array(cap),
			boundary: new Float64Array(cap + 1),
		};
		return s;
	},

	spare: [],
	resizeSamples(samples, m) {
		while (samples.length < m) {
			const extra = RIVER.spare.pop() || RIVER.section(0, 0);
			samples.push(extra);
		}
		for (let i = m; i < samples.length; i++) RIVER.spare.push(samples[i]);
		samples.length = m;
	},

	massOf(samples) {
		let sum = 0;
		for (let i = 0; i < samples.length; i++) sum += samples[i].load;
		return sum;
	},

	// live geometry/terrain/tilt refresh: spacing, normals, monotone waterline, slopes, footprints.
	// Reach discharge needs a positive outlet head; pooled sections keep that discharge instead of trapping
	// flow at Q=0. Wet width is persistent: it moves only by Q/tilt reference deltas (respond) and bank
	// displacements, never by snapping to the local slope.
	refresh(map, reach, respond) {
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		const n = samples.length;
		const head = n > 1 ? samples[0].wl - samples[n - 1].wl : 0;
		const q = head > 0 ? reach.discharge : 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			s.q = q;
			if (!respond || !(q > 0) || !(s.slope > 0)) continue;
			const oldRef = s.wRef;
			const ref = LAW.referenceWidth(s.q, s.d, s.slope, reach.roughness);
			s.w = LAW.widthAfterReferenceChange(s.w, oldRef, ref, s.slope);
			s.wRef = ref;
		}
		for (let i = 0; i < n; i++) samples[i].wExcess = samples[i].w - samples[i].wRef;
		RIVER.buildFootprints(map, reach);
		return reach;
	},

	// Q change: wet width moves by the Manning-reference delta; eroded excess is preserved.
	// Closed leftover reaches never take discharge — they are lakes, not channels.
	setReachQ(map, reach, q) {
		reach.discharge = reach.closed ? 0 : q;
		RIVER.refresh(map, reach, true);
		return reach;
	},

	// roughness change: same reference-width response as Q; the live sections keep excess history
	setRoughness(map, reach, n) {
		reach.roughness = n;
		RIVER.refresh(map, reach, true);
		return reach;
	},

	// live tilt change: slope and reference width move, wet width follows the reference delta
	setTilt(map, reach, tilt) {
		map.tilt = tilt;
		RIVER.refresh(map, reach, true);
		return reach;
	},

	// waterline follows the ground, pooled at the upstream level where ground rises: no uphill flow
	updateWaterline(map, samples) {
		let top = Infinity;
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			const raw = MAP.sampleGround(map, s.x, s.y);
			if (raw < top) top = raw;
			s.wl = top;
		}
		return samples;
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
		const x0 = Math.max(0, Math.floor(minX - 0.5));
		const x1 = Math.min(map.nx - 1, Math.ceil(maxX + 0.5));
		const y0 = Math.max(0, Math.floor(minY - 0.5));
		const y1 = Math.min(map.ny - 1, Math.ceil(maxY + 0.5));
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
				const cell = x + y * map.nx;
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
	WELD: 1,           // neck gap in cells that triggers a cut
	TOUCH: 0.75,       // a crossing this close to either endpoint lands on it, not across it
	JOINT_EPS: 1e-6,   // a constructed touch: the joint sits on the other line to float precision
	JOINT_R: 0.25,     // a cut candidate this close to an existing joint is already cut
	CLEAN_MAX: 3,      // a leftover with at most this many stations is absorbed, not detached
	CLEAN_R: 2,        // a crossing loop within this radius of the intersection is a fold artifact
	ABSORB_MAX: 6,     // a leftover the channel cut down to this size folds into the channel
	BOND_R: 1.5,       // bonded junction visits closer than this snap back together each step
	BOND_ID: 0,        // counter for junction visit pairs that must move as one
	TOPO_PASS_CAP: 64, // ops per step before giving up (pathological geometry guard)
	REACH_CAP: 256,    // leftover-count ceiling: beyond this, stop cutting (explosion guard)
	topoStats: { weld: 0, cross: 0, crossReach: 0, clean: 0, detach: 0, absorb: 0, cap: 0, skip: 0 },
	topoHit: { kind: 0, straddle: 0, rA: 0, iA: 0, rB: 0, iB: 0, tA: 0, tB: 0, ax: 0, ay: 0, bx: 0, by: 0 },
	topo: null,        // persistent segment grid (no per-step allocation)
	near: { s: 0, t: 0, d: 0 },
	dockScratch: { x: 0, y: 0 }, // reused point for midpoint dock projection

	// CSR-style grid over every reach's segments: bucketed with TOPO_EXPAND so any pair
	// within WELD shares a cell, queried from the segments' own cells (each pair is then
	// visited exactly once from the lower id).
	buildTopoGrid(map, river) {
		const G = RIVER.TOPO_CELL;
		const cols = Math.ceil(map.nx / G);
		const rows = Math.ceil(map.ny / G);
		const nc = cols * rows;
		let nseg = 0;
		for (let r = 0; r < river.reaches.length; r++) {
			const n = river.reaches[r].samples.length;
			if (n > 1) nseg += n - 1;
		}
		let t = RIVER.topo;
		if (!t || t.nc !== nc || t.cap < nseg) {
			const cap = Math.max(64, nseg);
			t = RIVER.topo = {
				nc, cols, rows, cap, nseg: 0,
				start: new Int32Array(nc + 1),
				cur: new Int32Array(nc + 1),
				items: new Int32Array(cap * 32),
				code: new Int32Array(cap),
				box: new Float64Array(cap * 4),
			};
		}
		t.cols = cols;
		t.rows = rows;
		t.nc = nc;
		const code = t.code;
		const box = t.box;
		let id = 0;
		for (let r = 0; r < river.reaches.length; r++) {
			const s = river.reaches[r].samples;
			for (let i = 0; i + 1 < s.length && id < t.cap; i++) {
				code[id] = (r << 16) | i;
				box[id * 4] = s[i].x;
				box[id * 4 + 1] = s[i].y;
				box[id * 4 + 2] = s[i + 1].x;
				box[id * 4 + 3] = s[i + 1].y;
				id++;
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
		t.cur.set(start.subarray(0, nc + 1));
		const cur = t.cur;
		const items = t.items;
		const capItems = items.length;
		for (let k = 0; k < id; k++) {
			const c0 = Math.max(0, Math.floor(Math.min(box[k * 4], box[k * 4 + 2]) / G) - lim);
			const c1 = Math.min(cols - 1, Math.floor(Math.max(box[k * 4], box[k * 4 + 2]) / G) + lim);
			const r0 = Math.max(0, Math.floor(Math.min(box[k * 4 + 1], box[k * 4 + 3]) / G) - lim);
			const r1 = Math.min(rows - 1, Math.floor(Math.max(box[k * 4 + 1], box[k * 4 + 3]) / G) + lim);
			for (let rr = r0; rr <= r1; rr++) {
				for (let cc = c0; cc <= c1; cc++) {
					const at = cur[rr * cols + cc];
					if (at < capItems) items[at] = k;
					cur[rr * cols + cc]++;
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
						const rA = ck >>> 16;
						if (rA !== (cl >>> 16)) continue;
						const iA = ck & 0xffff;
						const iB = cl & 0xffff;
						if (iB < iA + 2) continue;
						const reach = river.reaches[rA];
						if (iB === iA + 2) {
							// one segment between: skip only when both stations are anchored
							// joints (a fresh breach connector) — a plain fold tip is a neck
							const mid = reach.samples[iA + 1];
							const mid2 = reach.samples[iA + 2];
							if (mid.joint && mid2.joint) continue;
						}
						const cx = box[l * 4];
						const cy = box[l * 4 + 1];
						const dx = box[l * 4 + 2];
						const dy = box[l * 4 + 3];
						if (Math.min(ax, bx) - W > Math.max(cx, dx)) continue;
						if (Math.min(cx, dx) - W > Math.max(ax, bx)) continue;
						if (Math.min(ay, by) - W > Math.max(cy, dy)) continue;
						if (Math.min(cy, dy) - W > Math.max(ay, by)) continue;
						const near = RIVER.segNear(ax, ay, bx, by, cx, cy, dx, dy);
						if (near.d > W) continue;
						// legs that already straddle each other are a crossing, not a neck:
						// both visits land on the intersection and the arms between them are
						// cut loose as the loop (never absorbed — they are channel, not pinch)
						const g1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
						const g2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
						const g3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
						const g4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
						const straddle = g1 * g2 < 0 && g3 * g4 < 0;
						hit.kind = 1;
						hit.straddle = straddle ? 1 : 0;
						hit.rA = rA;
						hit.iA = iA;
						hit.rB = rA;
						hit.iB = iB;
						if (straddle) {
							const tA = g3 / (g3 - g4);
							hit.tA = tA;
							hit.tB = tA;
							hit.ax = ax + (bx - ax) * tA;
							hit.ay = ay + (by - ay) * tA;
							hit.bx = hit.ax;
							hit.by = hit.ay;
						} else {
							// segments whose closest points coincide at a vertex are already
							// touching (a ring mouth, a T) — cutting there would insert a
							// duplicate visit at an existing point
							if (near.d < 1e-6) continue;
							hit.tA = near.s;
							hit.tB = near.t;
							hit.ax = ax + (bx - ax) * near.s;
							hit.ay = ay + (by - ay) * near.s;
							hit.bx = cx + (dx - cx) * near.t;
							hit.by = cy + (dy - cy) * near.t;
						}
						// a candidate landing on a joint is a neck this code already cut —
						// re-cutting a breach churns the same waist into fresh reaches
						if (RIVER.jointNear(reach, hit.ax, hit.ay, RIVER.JOINT_R, iA, iB)) continue;
						if (hit.bx !== hit.ax || hit.by !== hit.ay) {
							if (RIVER.jointNear(reach, hit.bx, hit.by, RIVER.JOINT_R, iA, iB)) continue;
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
						const r1r = ck >>> 16;
						const r2r = cl >>> 16;
						if (crossReach ? r1r === r2r : r1r !== r2r) continue;
						const i1 = ck & 0xffff;
						const i2 = cl & 0xffff;
						if (!crossReach && i2 < i1 + 2) continue;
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
						// a docked tip lies on the other line to within float error; an endpoint
						// touching a line is a T-junction, not a crossing
						const eps = 1e-6;
						if (Math.abs(d1) < eps || Math.abs(d2) < eps || Math.abs(d3) < eps || Math.abs(d4) < eps) continue;
						const tA = d3 / (d3 - d4);
						const tB = d1 / (d1 - d2);
						// both straddles put the intersection strictly inside both segments;
						// landing near an endpoint means the lines touch there (a docked mouth,
						// a neck end) — a T-junction, not an X to cut
						const lenA = Math.hypot(bx - ax, by - ay);
						const lenB = Math.hypot(dx - cx, dy - cy);
						const touch = RIVER.TOUCH;
						const dA0 = tA * lenA;
						const dA1 = (1 - tA) * lenA;
						const dB0 = tB * lenB;
						const dB1 = (1 - tB) * lenB;
						if (dA0 < touch || dA1 < touch || dB0 < touch || dB1 < touch) {
							// the crossing lands on an endpoint: a constructed touch needs
							// that endpoint to be an anchored joint lying ON the other line
							// (a docked tip sits on its through-line to float precision).
							// A leftover mouth near its own arm-crossing is not on that
							// arm's line, and a plain fold tip has no joint — both still cut.
							const reachA = river.reaches[r1r];
							const reachB = river.reaches[r2r];
							const eps = RIVER.JOINT_EPS;
							let jA = false;
							if (dA0 < touch && reachA.samples[i1].joint) {
								const perp = Math.abs((dx - cx) * (reachA.samples[i1].y - cy) - (dy - cy) * (reachA.samples[i1].x - cx)) / (lenB || 1);
								if (perp < eps || reachA.samples[i1].bond) jA = true;
							}
							if (!jA && dA1 < touch && reachA.samples[i1 + 1].joint) {
								const perp = Math.abs((dx - cx) * (reachA.samples[i1 + 1].y - cy) - (dy - cy) * (reachA.samples[i1 + 1].x - cx)) / (lenB || 1);
								if (perp < eps || reachA.samples[i1 + 1].bond) jA = true;
							}
							let jB = false;
							if (dB0 < touch && reachB.samples[i2].joint) {
								const perp = Math.abs((bx - ax) * (reachB.samples[i2].y - ay) - (by - ay) * (reachB.samples[i2].x - ax)) / (lenA || 1);
								if (perp < eps || reachB.samples[i2].bond) jB = true;
							}
							if (!jB && dB1 < touch && reachB.samples[i2 + 1].joint) {
								const perp = Math.abs((bx - ax) * (reachB.samples[i2 + 1].y - ay) - (by - ay) * (reachB.samples[i2 + 1].x - ax)) / (lenA || 1);
								if (perp < eps || reachB.samples[i2 + 1].bond) jB = true;
							}
							if (jA || jB) continue;
						}
						const px = ax + (bx - ax) * tA;
						const py = ay + (by - ay) * tA;
						if (crossReach) {
							hit.rA = r1r < r2r ? r1r : r2r;
							hit.iA = r1r < r2r ? i1 : i2;
							hit.rB = r1r < r2r ? r2r : r1r;
							hit.iB = r1r < r2r ? i2 : i1;
							// params belong to their own segments: swap when the order flipped
							hit.tA = r1r < r2r ? tA : tB;
							hit.tB = r1r < r2r ? tB : tA;
						} else {
							hit.rA = r1r;
							hit.iA = i1;
							hit.rB = r1r;
							hit.iB = i2;
							hit.tA = tA;
							hit.tB = tB;
						}
						hit.kind = crossReach ? 3 : 2;
						hit.ax = px;
						hit.ay = py;
						hit.bx = px;
						hit.by = py;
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
			v.wRef = a.wRef + (b.wRef - a.wRef) * t;
			v.slope = a.slope + (b.slope - a.slope) * t;
			v.wExcess = v.w - v.wRef;
			v.q = a.q;
		}
		samples.splice(index, 0, v);
		return v;
	},

	cloneStation(p) {
		const v = RIVER.section(p.x, p.y);
		v.w = p.w;
		v.d = p.d;
		v.wl = p.wl;
		v.wRef = p.wRef;
		v.slope = p.slope;
		v.wExcess = p.wExcess;
		v.q = p.q;
		v.joint = p.joint;
		return v;
	},

	// absorb a pinched leftover of CLEAN_MAX stations or fewer into the through channel;
	// its load moves onto the kept visit, its carved channel stays in the terrain
	cleanCut(reach, a, b) {
		const samples = reach.samples;
		let load = 0;
		for (let k = a + 1; k <= b; k++) load += samples[k].load;
		samples[a].load += load;
		samples.splice(a + 1, b - a);
		return true;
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
		// both breach ends share one mouth point, so the loop's arms meet in a T instead of
		// crossing each other in the one-cell gap
		const mx = (pa.x + pb.x) * 0.5;
		const my = (pa.y + pb.y) * 0.5;
		ringStations[0].x = mx;
		ringStations[0].y = my;
		ringStations[ringStations.length - 1].x = mx;
		ringStations[ringStations.length - 1].y = my;
		samples.splice(a + 1, b - a - 1);
		const ring = { samples: ringStations, path: null, roughness: reach.roughness, discharge: 0, closed: true };
		ring.dock = { to: river.reaches.indexOf(reach), first: true, last: true };
		RIVER.refresh(map, ring);
		LAW.updateReach(ring);
		if (RIVER.needsRemap(ring.samples)) RIVER.remap(ring.samples);
		river.reaches.push(ring);
		return true;
	},

	// kind 1 (weld): insert both closest-point visits, then detach the loop between them
	// or absorb it when the loop is a pinched leftover
	applyCut(map, river, hit) {
		const reach = river.reaches[hit.rA];
		// a leftover too small to cut: fold it into the reach it was cut from instead of
		// fragmenting it into tinier pieces that then weld against each other
		if (reach.closed && reach.samples.length <= RIVER.ABSORB_MAX && river.reaches.length > 1) {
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
			RIVER.cleanCut(reach, a, b);
			RIVER.topoStats.clean++;
		} else {
			RIVER.detachCut(map, river, reach, a, b);
			RIVER.topoStats.detach++;
			if (hit.straddle) {
				// both visits sat on the same intersection: the through channel needs only
				// one of them (detach already moved the loop out, pb now sits at a + 1)
				samples.splice(a + 1, 1);
			}
		}
		if (RIVER.needsRemap(samples)) RIVER.remap(samples);
		return true;
	},

	// kind 2 (crossing safety net): both legs pass through one shared visit — the crossing
	// becomes a junction node. Nothing is spliced: the arms between the visits are the
	// channel itself, not a loop to cut away.
	applyJunction(map, river, hit) {
		const reach = river.reaches[hit.rA];
		// same tiny-leftover rule as a cut: folding beats fragmenting
		if (reach.closed && reach.samples.length <= RIVER.ABSORB_MAX && river.reaches.length > 1) {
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
		if (RIVER.needsRemap(samples)) RIVER.remap(samples);
		return true;
	},

	// kind 3: the through reach keeps its line; the split reach's two parts dock onto
	// points +/-WELD along that line, so both arms end in T-junctions instead of crossing.
	// A leftover the channel has already cut down to ABSORB_MAX stations is folded into
	// the through channel instead — fragments die, real lakes survive their first cut.
	applyCrossReachCut(map, river, hit) {
		if (river.reaches.length >= RIVER.REACH_CAP) {
			RIVER.topoStats.skip++;
			return false;
		}
		const through = river.reaches[hit.rA];
		const split = river.reaches[hit.rB];
		if (split !== through && split.samples.length <= RIVER.ABSORB_MAX) {
			RIVER.absorbReach(river, hit.rB, hit.rA);
			RIVER.topoStats.absorb++;
			return true;
		}
		const ts = through.samples[hit.iA];
		const te = through.samples[hit.iA + 1];
		if (!ts || !te) return false;
		const dx = te.x - ts.x;
		const dy = te.y - ts.y;
		const len = Math.hypot(dx, dy);
		if (!(len > 0)) return false;
		let s1 = hit.tA - RIVER.WELD / len;
		let s2 = hit.tA + RIVER.WELD / len;
		if (s1 < 0) s1 = 0;
		if (s2 > 1) s2 = 1;
		const a1x = ts.x + dx * s1;
		const a1y = ts.y + dy * s1;
		const a2x = ts.x + dx * s2;
		const a2y = ts.y + dy * s2;
		const list = split.samples;
		const v = RIVER.insertVisit(list, hit.iB + 1, hit.tB, hit.ax, hit.ay);
		const idx = list.indexOf(v);
		if (idx < 1 || idx > list.length - 2) return false;
		const partA = list.slice(0, idx + 1);
		const partB = list.slice(idx);
		partB[0] = RIVER.cloneStation(v);
		partA[idx].x = a1x;
		partA[idx].y = a1y;
		partB[0].x = a2x;
		partB[0].y = a2y;
		const keep = { samples: partA, path: null, roughness: split.roughness, discharge: 0, closed: true };
		const extra = { samples: partB, path: null, roughness: split.roughness, discharge: 0, closed: true };
		keep.dock = { to: hit.rA, first: false, last: true };
		extra.dock = { to: hit.rA, first: true, last: false };
		river.reaches[hit.rB] = keep;
		river.reaches.push(extra);
		const both = [keep, extra];
		for (let i = 0; i < 2; i++) {
			RIVER.refresh(map, both[i]);
			LAW.updateReach(both[i]);
			if (RIVER.needsRemap(both[i].samples)) RIVER.remap(both[i].samples);
		}
		return true;
	},

	// fold a cut-down leftover into the through channel: its load moves to the nearest
	// through station, its carved channel stays in the terrain, every dock that pointed at
	// it follows the splice (indices after fromIdx shift down)
	absorbReach(river, fromIdx, toIdx) {
		const piece = river.reaches[fromIdx];
		const target = river.reaches[toIdx];
		if (!piece || !target) return false;
		let load = 0;
		let cx = 0;
		let cy = 0;
		const ps = piece.samples;
		for (let i = 0; i < ps.length; i++) {
			load += ps[i].load;
			cx += ps[i].x;
			cy += ps[i].y;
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
		river.reaches.splice(fromIdx, 1);
		for (let r = 0; r < river.reaches.length; r++) {
			const dock = river.reaches[r].dock;
			if (!dock) continue;
			if (dock.to === fromIdx) river.reaches[r].dock = null;
			else if (dock.to > fromIdx) dock.to--;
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
	absorbDegenerate(river) {
		for (let r = river.reaches.length - 1; r > 0; r--) {
			const reach = river.reaches[r];
			if (!reach.closed) continue;
			const s = reach.samples;
			if (s.length > RIVER.ABSORB_MAX) continue;
			let joints = 0;
			for (let i = 0; i < s.length; i++) if (s[i].joint) joints++;
			if (joints < s.length - 1) continue;
			const to = reach.dock && reach.dock.to !== r && reach.dock.to >= 0 ? reach.dock.to : 0;
			RIVER.absorbReach(river, r, to === r ? 0 : to);
		}
	},

	resolveTopology(map, river) {
		if (!river || !river.reaches || !river.reaches.length) return river;
		RIVER.absorbDegenerate(river);
		RIVER.bondSnap(river);
		RIVER.dockFollow(river);
		const stats = RIVER.topoStats;
		for (let pass = 0; pass < RIVER.TOPO_PASS_CAP; pass++) {
			RIVER.buildTopoGrid(map, river);
			const weld = RIVER.findTopoWeld(river);
			if (weld) {
				stats.weld++;
				if (!RIVER.applyCut(map, river, weld)) break;
				continue;
			}
			const cross = RIVER.findTopoCross(river, false);
			if (cross) {
				stats.cross++;
				if (!RIVER.applyJunction(map, river, cross)) break;
				continue;
			}
			const bridge = RIVER.findTopoCross(river, true);
			if (bridge) {
				stats.crossReach++;
				if (!RIVER.applyCrossReachCut(map, river, bridge)) break;
				continue;
			}
			RIVER.absorbDegenerate(river);
			return river;
		}
		stats.cap++;
		RIVER.absorbDegenerate(river);
		return river;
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
					const dx = b.x - a.x;
					const dy = b.y - a.y;
					if (dx * dx + dy * dy > r2) break; // drifted for real: leave it to the
					// crossing finder                                // crossing pass
					a.x = b.x = (a.x + b.x) * 0.5;
					a.y = b.y = (a.y + b.y) * 0.5;
					break;
				}
			}
		}
	},

	// docked leftover mouths track their through-line: the station is re-projected onto the
	// target reach each step, so a migrating channel slides along a mouth instead of
	// re-crossing it. Beyond DOCK_R the dock releases and the mouth stays put.
	DOCK_R: 1.5,
	dockFollow(river) {
		for (let r = 0; r < river.reaches.length; r++) {
			const reach = river.reaches[r];
			const dock = reach.dock;
			if (!dock) continue;
			const target = dock.to >= 0 && dock.to < river.reaches.length ? river.reaches[dock.to] : null;
			if (!target || target === reach || !target.samples.length) {
				reach.dock = null;
				continue;
			}
			const list = reach.samples;
			let moved = false;
			if (dock.first && dock.last && list.length >= 2) {
				// a ring's two mouth ends track as ONE point: project their midpoint and put
				// both ends on it, so the arms can never re-cross in the gap
				const f = list[0];
				const l = list[list.length - 1];
				const scratch = RIVER.dockScratch;
				scratch.x = (f.x + l.x) * 0.5;
				scratch.y = (f.y + l.y) * 0.5;
				const res = RIVER.snapStation(scratch, target.samples);
				if (res < 0) {
					dock.first = false;
					dock.last = false;
				} else {
					if (scratch.x !== f.x || scratch.y !== f.y || scratch.x !== l.x || scratch.y !== l.y) moved = true;
					f.x = scratch.x;
					f.y = scratch.y;
					l.x = scratch.x;
					l.y = scratch.y;
				}
			} else {
				if (dock.first && list.length) {
					const res = RIVER.snapStation(list[0], target.samples);
					if (res < 0) dock.first = false;
					else if (res > 0) moved = true;
				}
				if (dock.last && list.length) {
					const res = RIVER.snapStation(list[list.length - 1], target.samples);
					if (res < 0) dock.last = false;
					else if (res > 0) moved = true;
				}
			}
			if (!dock.first && !dock.last) {
				reach.dock = null;
				continue;
			}
			if (moved && RIVER.needsRemap(list)) RIVER.remap(list);
		}
	},

	// move a station to its nearest point on the polyline; 1 moved, 0 already there,
	// -1 released (no point of the target within DOCK_R)
	snapStation(s, poly) {
		let best = RIVER.DOCK_R * RIVER.DOCK_R;
		let found = false;
		let bx = s.x;
		let by = s.y;
		for (let i = 0; i + 1 < poly.length; i++) {
			const a = poly[i];
			const b = poly[i + 1];
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const len2 = dx * dx + dy * dy;
			if (!(len2 > 0)) continue;
			let t = ((s.x - a.x) * dx + (s.y - a.y) * dy) / len2;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
			const px = a.x + dx * t - s.x;
			const py = a.y + dy * t - s.y;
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
