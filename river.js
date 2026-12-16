// owns: central-line reach seeding, live section metrics and bank footprints
// edit for: reach seeds, sample spacing, section footprints, width seeding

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
			const ds = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
			if (ds < RIVER.SAMPLE_SPACING * 0.5 || ds > RIVER.SAMPLE_SPACING * 1.5) return true;
		}
		return false;
	},

	// arc-length resample of a moved reach, in place: geometry and section state interpolate along the old
	// arc, section mass is distributed over interval overlap (sender departure = receiver arrival once),
	// then the conserved sum is renormalized with a newTotal > 1e-12 guard. Sample objects are recycled.
	remap(samples) {
		const n = samples.length;
		if (n < 2) return samples;
		let length = 0;
		for (let i = 1; i < n; i++) length += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
		if (!(length > 0)) return samples;
		// a stretched reach remaps to m > n: scratch must cover the new station count, or the mass
		// and boundary writes run past the typed arrays and drop load as undefined
		const m = Math.max(2, Math.round(length / RIVER.SAMPLE_SPACING) + 1);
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
		RIVER.resizeSamples(samples, m);
		const spacing = length / (m - 1);
		const boundary = scratch.boundary;
		boundary[0] = 0;
		for (let s = 1; s < m; s++) boundary[s] = spacing * (s - 0.5);
		boundary[m] = length;
		let j = 0;
		for (let s = 0; s < m; s++) {
			const target = spacing * s;
			while (j < n - 2 && arc[j + 1] < target) j++;
			const span = arc[j + 1] - arc[j];
			const t = span > 0 ? (target - arc[j]) / span : 0;
			const out = samples[s];
			out.x = scratch.x[j] + (scratch.x[j + 1] - scratch.x[j]) * t;
			out.y = scratch.y[j] + (scratch.y[j + 1] - scratch.y[j]) * t;
			out.w = scratch.w[j] + (scratch.w[j + 1] - scratch.w[j]) * t;
			out.d = scratch.d[j] + (scratch.d[j + 1] - scratch.d[j]) * t;
			out.wl = scratch.wl[j] + (scratch.wl[j + 1] - scratch.wl[j]) * t;
			out.wRef = scratch.wRef[j] + (scratch.wRef[j + 1] - scratch.wRef[j]) * t;
			out.wExcess = out.w - out.wRef;
			out.slope = scratch.slope[j] + (scratch.slope[j + 1] - scratch.slope[j]) * t;
			out.load = 0;
		}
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

	// Q change: wet width moves by the Manning-reference delta; eroded excess is preserved
	setReachQ(map, reach, q) {
		reach.discharge = q;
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
};

if (typeof module !== 'undefined') module.exports = RIVER;
