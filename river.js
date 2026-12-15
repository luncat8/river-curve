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
	STRIP_DEPTH: 1,
	FP_CAP: 64,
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
		const samples = new Array(fixed.n);
		for (let i = 0; i < fixed.n; i++) samples[i] = RIVER.section(fixed.x[i], fixed.y[i]);
		return samples;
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

	section(x, y) {
		return {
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
			wl: 0,
			slope: 0,
			wRef: 0,
			wExcess: 0,
			dnL: 0,
			dnR: 0,
			tx: 0,
			ty: 0,
			nx: 0,
			ny: 0,
			fpOutL: RIVER.footprint(),
			fpOutR: RIVER.footprint(),
			fpInL: RIVER.footprint(),
			fpInR: RIVER.footprint(),
		};
	},

	footprint() {
		return { cells: new Int32Array(RIVER.FP_CAP), cov: new Float32Array(RIVER.FP_CAP), n: 0 };
	},

	// waterline from live ground, Manning reference width from the local slope
	seedSections(map, reach) {
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		for (let i = 0; i < samples.length; i++) {
			const sample = samples[i];
			const ref = LAW.referenceWidth(reach.discharge, sample.d, sample.slope, reach.roughness);
			sample.q = reach.discharge;
			sample.wRef = ref;
			sample.w = ref > 0 ? ref : RIVER.DEFAULT_WIDTH;
			sample.wExcess = sample.w - sample.wRef;
		}
		RIVER.buildFootprints(map, reach);
	},

	// live geometry/terrain/tilt refresh: spacing, normals, monotone waterline, slopes, footprints.
	// Wet width is persistent: it changes only by Q/tilt reference deltas (respond) and bank displacements,
	// never by snapping to the local slope. Flat or pooled sections hold width and reference with Q=0.
	refresh(map, reach, respond) {
		const samples = reach.samples;
		CURVE.measureSpacing(samples);
		CURVE.updateNormals(samples);
		RIVER.updateWaterline(map, samples);
		RIVER.updateSlopes(samples);
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			if (!(s.slope > 0)) {
				s.q = 0;
				continue;
			}
			const oldRef = s.wRef;
			s.q = reach.discharge;
			if (!respond) continue;
			const ref = LAW.referenceWidth(s.q, s.d, s.slope, reach.roughness);
			s.w = LAW.widthAfterReferenceChange(s.w, oldRef, ref, s.slope);
			s.wRef = ref;
			s.wExcess = s.w - ref;
		}
		for (let i = 0; i < samples.length; i++) samples[i].wExcess = samples[i].w - samples[i].wRef;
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

	buildFootprints(map, reach) {
		const samples = reach.samples;
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			RIVER.buildStrip(map, s, 1, 1, s.fpOutL);
			RIVER.buildStrip(map, s, -1, 1, s.fpOutR);
			RIVER.buildStrip(map, s, 1, -1, s.fpInL);
			RIVER.buildStrip(map, s, -1, -1, s.fpInR);
		}
	},

	// unit-thickness strip along one bank: side +1/-1 picks +n/-n, out +1 outward, -1 into the channel
	buildStrip(map, sample, side, out, fp) {
		fp.n = 0;
		if (!(sample.ds > 0) || !(sample.w > 0) || (!sample.tx && !sample.ty)) return fp;
		const half = sample.w * 0.5 * side;
		const bx = sample.x + sample.nx * half;
		const by = sample.y + sample.ny * half;
		const tx = sample.tx;
		const ty = sample.ty;
		const ux = sample.nx * side * out;
		const uy = sample.ny * side * out;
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
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const px = x - bx;
				const py = y - by;
				const l = px * tx + py * ty;
				const m = px * ux + py * uy;
				if (l < -h - 0.75 || l > h + 0.75 || m < -0.75 || m > depth + 0.75) continue;
				const area = RIVER.overlapArea(x, y, bx, by, tx, ty, ux, uy, h, depth);
				if (!(area > 1e-5)) continue;
				if (fp.n >= RIVER.FP_CAP) return fp;
				fp.cells[fp.n] = x + y * map.nx;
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
