// owns: correspondence between two shore polylines and their medial spine
// edit for: shore projection, pairing validity, and spine buffers

var SPINE = {
	create(nmax) {
		nmax = Math.max(0, Math.floor(nmax) || 0);
		const spine = {
			n: 0, capacity: nmax, valid: false, L: 0, ds: 0, rawN: 0, window: 3,
			x: new Float64Array(nmax), y: new Float64Array(nmax), w: new Float64Array(nmax),
			leftPos: new Float64Array(nmax), rightPos: new Float64Array(nmax),
			outX: new Float64Array(nmax), outY: new Float64Array(nmax), outW: new Float64Array(nmax),
			outL: new Float64Array(nmax), outR: new Float64Array(nmax),
			leftCapacity: 0, rightCapacity: 0, rawCapacity: 0,
			leftSeg: null, leftT: null, leftArc: null, rightSeg: null, rightT: null, rightArc: null,
			rawL: null, rawR: null, rawX: null, rawY: null, rawW: null, rawS: null,
			unmatched: 0, leftUnmatched: 0, rightUnmatched: 0, minSeparation: Infinity,
			inconsistent: 0, crossed: 0, inverted: 0, unordered: 0, outputInvalid: 0, intersections: 0, invalid: 0, maxGap: 0,
			tmp: { segment: -1, fraction: 0, distance2: Infinity },
			grid: {
				head: null, next: null, segment: null, seen: null, long: null,
				headSize: 0, segmentCapacity: 0, entries: 0, longCount: 0, stamp: 0,
				cell: 1, minX: 0, minY: 0, lx: null, ly: null, ln: 0, rx: null, ry: null, rn: 0
			}
		};
		SPINE.reserve(spine, nmax * 2, nmax);
		SPINE.reserve(spine, nmax, nmax * 2);
		return spine;
	},

	reserve(spine, ln, rn) {
		if (ln > spine.leftCapacity) {
			const cap = Math.max(ln, spine.leftCapacity * 2, 2);
			spine.leftCapacity = cap;
			spine.leftSeg = new Int32Array(cap);
			spine.leftT = new Float64Array(cap);
			spine.leftArc = new Float64Array(cap);
		}
		if (rn > spine.rightCapacity) {
			const cap = Math.max(rn, spine.rightCapacity * 2, 2);
			spine.rightCapacity = cap;
			spine.rightSeg = new Int32Array(cap);
			spine.rightT = new Float64Array(cap);
			spine.rightArc = new Float64Array(cap);
		}
		if (ln + rn > spine.rawCapacity) {
			const cap = Math.max(ln + rn, spine.rawCapacity * 2, 2);
			spine.rawCapacity = cap;
			spine.rawL = new Float64Array(cap);
			spine.rawR = new Float64Array(cap);
			spine.rawX = new Float64Array(cap);
			spine.rawY = new Float64Array(cap);
			spine.rawW = new Float64Array(cap);
			spine.rawS = new Float64Array(cap);
		}
		const segments = Math.max(0, ln - 1) + Math.max(0, rn - 1);
		const grid = spine.grid;
		let size = 64;
		while (size < segments * 2 && size < 131072) size *= 2;
		if (size > grid.headSize) {
			grid.headSize = size;
			grid.head = new Int32Array(size);
		}
		if (segments > grid.segmentCapacity) {
			const cap = Math.max(segments, grid.segmentCapacity * 2, 2);
			grid.segmentCapacity = cap;
			grid.next = new Int32Array(cap * 4);
			grid.segment = new Int32Array(cap * 4);
			grid.seen = new Int32Array(cap);
			grid.long = new Int32Array(cap);
		}
	},

	arc(x, y, n, out) {
		if (n < 2) return 0;
		out[0] = 0;
		for (let i = 1; i < n; i++) {
			const dx = x[i] - x[i - 1], dy = y[i] - y[i - 1];
			if (!Number.isFinite(dx) || !Number.isFinite(dy)) return NaN;
			out[i] = out[i - 1] + Math.hypot(dx, dy);
		}
		return out[n - 1];
	},

	at(a, n, pos) {
		if (n < 2) return a[0];
		const j = Math.max(0, Math.min(n - 2, Math.floor(pos)));
		const t = Math.max(0, Math.min(1, pos - j));
		return a[j] + (a[j + 1] - a[j]) * t;
	},

	spacing(arc, n, pos) {
		if (n < 2) return 0;
		const j = Math.max(0, Math.min(n - 2, Math.floor(pos)));
		const t = pos - j;
		if (t > 1e-12 && t < 1 - 1e-12) return arc[j + 1] - arc[j];
		const i = t > 0.5 ? j + 1 : j;
		return Math.max(i > 0 ? arc[i] - arc[i - 1] : 0, i < n - 1 ? arc[i + 1] - arc[i] : 0);
	},

	closest(px, py, x, y, n, start, window, out, minPosition = -Infinity) {
		let best = Infinity, segment = -1, fraction = 0;
		const end = Math.min(n - 2, start + window);
		for (let j = Math.max(0, start - 1); j <= end; j++) {
			const dx = x[j + 1] - x[j], dy = y[j + 1] - y[j];
			const d2 = dx * dx + dy * dy;
			if (!(d2 > 0) || !Number.isFinite(d2)) continue;
			let t = Math.max(0, Math.min(1, ((px - x[j]) * dx + (py - y[j]) * dy) / d2));
			if (j + t < minPosition - 1e-12) continue;
			if (t < 1e-12) t = 0;
			if (t > 1 - 1e-12) t = 1;
			const ex = px - (x[j] + dx * t), ey = py - (y[j] + dy * t);
			const distance2 = ex * ex + ey * ey;
			if (distance2 >= best) continue;
			best = distance2;
			segment = j;
			fraction = t;
		}
		if (fraction === 1 && segment < n - 2 && segment >= 0) { segment++; fraction = 0; }
		out.segment = segment;
		out.fraction = fraction;
		out.distance2 = best;
		return out;
	},

	side(x, y, n, pos, dx, dy) {
		const j = Math.max(0, Math.min(n - 2, Math.floor(pos)));
		const t = pos - j;
		let i = j;
		if (t > 1 - 1e-12) i = j + 1;
		let tx = 0, ty = 0;
		if (t <= 1e-12 || t >= 1 - 1e-12) {
			if (i > 0) {
				const ax = x[i] - x[i - 1], ay = y[i] - y[i - 1], len = Math.hypot(ax, ay);
				if (len > 0) { tx += ax / len; ty += ay / len; }
			}
			if (i < n - 1) {
				const ax = x[i + 1] - x[i], ay = y[i + 1] - y[i], len = Math.hypot(ax, ay);
				if (len > 0) { tx += ax / len; ty += ay / len; }
			}
		} else {
			tx = x[j + 1] - x[j]; ty = y[j + 1] - y[j];
		}
		const len = Math.hypot(tx, ty);
		return len > 0 ? (tx * dy - ty * dx) / len : 0;
	},

	bind(spine, lx, ly, ln, rx, ry, rn) {
		const grid = spine.grid;
		grid.lx = lx; grid.ly = ly; grid.ln = ln; grid.rx = rx; grid.ry = ry; grid.rn = rn;
	},

	gridBuild(spine, lx, ly, ln, rx, ry, rn, leftLength, rightLength) {
		const grid = spine.grid;
		SPINE.bind(spine, lx, ly, ln, rx, ry, rn);
		grid.head.fill(-1);
		grid.seen.fill(0, 0, ln + rn - 2);
		grid.entries = 0; grid.longCount = 0; grid.stamp = 0;
		grid.cell = Math.max(1e-12, (leftLength + rightLength) / (ln + rn - 2));
		let minX = Infinity, minY = Infinity;
		for (let i = 0; i < ln; i++) { minX = Math.min(minX, lx[i]); minY = Math.min(minY, ly[i]); }
		for (let i = 0; i < rn; i++) { minX = Math.min(minX, rx[i]); minY = Math.min(minY, ry[i]); }
		grid.minX = minX; grid.minY = minY;
		for (let i = 0; i < ln - 1; i++) SPINE.gridInsert(grid, lx[i], ly[i], lx[i + 1], ly[i + 1], i);
		for (let i = 0; i < rn - 1; i++) SPINE.gridInsert(grid, rx[i], ry[i], rx[i + 1], ry[i + 1], ln - 1 + i);
	},

	gridInsert(grid, ax, ay, bx, by, id) {
		if (ax === bx && ay === by) return;
		const x0 = Math.floor((Math.min(ax, bx) - grid.minX) / grid.cell);
		const x1 = Math.floor((Math.max(ax, bx) - grid.minX) / grid.cell);
		const y0 = Math.floor((Math.min(ay, by) - grid.minY) / grid.cell);
		const y1 = Math.floor((Math.max(ay, by) - grid.minY) / grid.cell);
		// Long segments are checked globally instead of filling an unbounded grid.
		if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4) { grid.long[grid.longCount++] = id; return; }
		for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
			const h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) & (grid.headSize - 1);
			grid.segment[grid.entries] = id;
			grid.next[grid.entries] = grid.head[h];
			grid.head[h] = grid.entries++;
		}
	},

	on(px, py, ax, ay, bx, by, eps) {
		const dx = bx - ax, dy = by - ay;
		if (Math.abs(dx * (py - ay) - dy * (px - ax)) > eps) return false;
		const dot = (px - ax) * dx + (py - ay) * dy;
		const len2 = dx * dx + dy * dy;
		return dot >= -1e-12 * len2 && dot <= len2 * (1 + 1e-12);
	},

	strict(px, py, ax, ay, bx, by, eps) {
		if (!SPINE.on(px, py, ax, ay, bx, by, eps)) return false;
		const len = Math.hypot(bx - ax, by - ay);
		return Math.hypot(px - ax, py - ay) > 1e-12 * len && Math.hypot(px - bx, py - by) > 1e-12 * len;
	},

	hit(ax, ay, bx, by, cx, cy, dx, dy) {
		const abx = bx - ax, aby = by - ay, cdx = dx - cx, cdy = dy - cy;
		const ab = Math.hypot(abx, aby), cd = Math.hypot(cdx, cdy);
		if (!(ab > 0) || !(cd > 0)) return 0;
		const eps = 1e-12 * ab * cd;
		const c1 = abx * (cy - ay) - aby * (cx - ax), c2 = abx * (dy - ay) - aby * (dx - ax);
		const c3 = cdx * (ay - cy) - cdy * (ax - cx), c4 = cdx * (by - cy) - cdy * (bx - cx);
		if ((c1 > eps && c2 < -eps || c1 < -eps && c2 > eps) && (c3 > eps && c4 < -eps || c3 < -eps && c4 > eps)) return 1;
		const aOn = SPINE.on(ax, ay, cx, cy, dx, dy, eps);
		const bOn = SPINE.on(bx, by, cx, cy, dx, dy, eps);
		if (aOn && bOn || SPINE.strict(cx, cy, ax, ay, bx, by, eps) && SPINE.strict(dx, dy, ax, ay, bx, by, eps)) return 4;
		if (aOn || bOn) {
			if (SPINE.strict(cx, cy, ax, ay, bx, by, eps) || SPINE.strict(dx, dy, ax, ay, bx, by, eps)) return 4;
			return aOn ? 2 : 3;
		}
		if (SPINE.on(cx, cy, ax, ay, bx, by, eps) || SPINE.on(dx, dy, ax, ay, bx, by, eps)) return 1;
		return 0;
	},

	adjacent(pos, segment) {
		if (pos < 0) return false;
		const j = Math.floor(pos), t = pos - j;
		if (t < 1e-12) return segment === j || segment === j - 1;
		if (t > 1 - 1e-12) return segment === j || segment === j + 1;
		return segment === j;
	},

	gridSegment(grid, id, ax, ay, bx, by, leftPos, rightPos, ownerFilter) {
		if (grid.seen[id] === grid.stamp) return false;
		grid.seen[id] = grid.stamp;
		const left = id < grid.ln - 1;
		if (ownerFilter >= 0 && (ownerFilter === 0) !== left) return false;
		const i = left ? id : id - (grid.ln - 1);
		const x = left ? grid.lx : grid.rx, y = left ? grid.ly : grid.ry;
		const hit = SPINE.hit(ax, ay, bx, by, x[i], y[i], x[i + 1], y[i + 1]);
		if (!hit) return false;
		if (ownerFilter >= 0 || hit === 4 || hit === 1) return true;
		if (hit === 2 && left && SPINE.adjacent(leftPos, i)) return false;
		if (hit === 3 && !left && SPINE.adjacent(rightPos, i)) return false;
		return true;
	},

	gridBucket(grid, x, y, ax, ay, bx, by, leftPos, rightPos, ownerFilter) {
		const h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) & (grid.headSize - 1);
		for (let e = grid.head[h]; e >= 0; e = grid.next[e]) {
			if (SPINE.gridSegment(grid, grid.segment[e], ax, ay, bx, by, leftPos, rightPos, ownerFilter)) return true;
		}
		return false;
	},

	gridCheck(grid, ax, ay, bx, by, leftPos, rightPos, ownerFilter) {
		if (++grid.stamp >= 2147483647) { grid.seen.fill(0); grid.stamp = 1; }
		for (let i = 0; i < grid.longCount; i++) {
			if (SPINE.gridSegment(grid, grid.long[i], ax, ay, bx, by, leftPos, rightPos, ownerFilter)) return true;
		}
		const cell = grid.cell, dx = bx - ax, dy = by - ay;
		let x = Math.floor((ax - grid.minX) / cell), y = Math.floor((ay - grid.minY) / cell);
		const ex = Math.floor((bx - grid.minX) / cell), ey = Math.floor((by - grid.minY) / cell);
		const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0, sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
		const deltaX = dx ? cell / Math.abs(dx) : Infinity, deltaY = dy ? cell / Math.abs(dy) : Infinity;
		let tx = dx ? ((sx > 0 ? (x + 1) * cell : x * cell) - (ax - grid.minX)) / dx : Infinity;
		let ty = dy ? ((sy > 0 ? (y + 1) * cell : y * cell) - (ay - grid.minY)) / dy : Infinity;
		while (true) {
			if (SPINE.gridBucket(grid, x, y, ax, ay, bx, by, leftPos, rightPos, ownerFilter)) return true;
			if (x === ex && y === ey) break;
			if (x === ex) tx = Infinity;
			if (y === ey) ty = Infinity;
			if (tx < ty) { x += sx; tx += deltaX; }
			else if (ty < tx) { y += sy; ty += deltaY; }
			else { if (x !== ex) x += sx; if (y !== ey) y += sy; tx += deltaX; ty += deltaY; }
		}
		return false;
	},

	shoreCrossings(spine) {
		const grid = spine.grid;
		for (let i = 0; i < grid.ln - 1; i++) {
			if (SPINE.gridCheck(grid, grid.lx[i], grid.ly[i], grid.lx[i + 1], grid.ly[i + 1], -1, -1, 1)) return 1;
		}
		return 0;
	},

	validPair(spine, leftPos, rightPos, ax, ay, bx, by) {
		const width = Math.hypot(bx - ax, by - ay);
		if (Number.isFinite(width) && width < spine.minSeparation) spine.minSeparation = width;
		if (!(width > 0) || !Number.isFinite(width)) return 0;
		const grid = spine.grid, dx = bx - ax, dy = by - ay;
		const leftSide = SPINE.side(grid.lx, grid.ly, grid.ln, leftPos, dx, dy);
		const rightSide = SPINE.side(grid.rx, grid.ry, grid.rn, rightPos, dx, dy);
		const eps = 1e-12 * width;
		if (leftSide > eps || rightSide > eps || Math.min(leftSide, rightSide) >= -eps) { spine.inverted++; return 0; }
		if (SPINE.gridCheck(grid, ax, ay, bx, by, leftPos, rightPos, -1)) { spine.crossed++; return 0; }
		return 1;
	},

	project(spine, ax, ay, an, bx, by, bn, arcA, arcB, seg, fraction, window, left) {
		let cursor = 0, last = -Infinity, valid = 0;
		for (let i = 0; i < an; i++) {
			seg[i] = -1;
			const p = SPINE.closest(ax[i], ay[i], bx, by, bn, cursor, window, spine.tmp, last);
			if (p.segment < 0) continue;
			const j = p.segment, t = p.fraction, pos = j + t;
			cursor = j; last = pos;
			const qx = SPINE.at(bx, bn, pos), qy = SPINE.at(by, bn, pos);
			const width = Math.hypot(qx - ax[i], qy - ay[i]);
			if (Number.isFinite(width) && width < spine.minSeparation) spine.minSeparation = width;
			const back = SPINE.closest(qx, qy, ax, ay, an, Math.max(0, i - window), window * 2, spine.tmp);
			if (back.segment < 0) { spine.inconsistent++; continue; }
			const backPos = back.segment + back.fraction;
			const difference = Math.abs(SPINE.at(arcA, an, backPos) - arcA[i]);
			const eps = 1e-12 * Math.max(1, arcA[an - 1], arcB[bn - 1]);
			const local = Math.max(SPINE.spacing(arcA, an, i), SPINE.spacing(arcB, bn, pos));
			// Curved cross-sections need a width-scaled tolerance, still bounded by the scan window.
			const tolerance = pos <= 1e-12 || pos >= bn - 1 - 1e-12 ? eps : Math.min((window + 1) * local, Math.max(0.5 * local, 0.2 * width)) + eps;
			if (difference > tolerance) { spine.inconsistent++; continue; }
			const leftPos = left ? i : pos, rightPos = left ? pos : i;
			const lx = left ? ax[i] : qx, ly = left ? ay[i] : qy;
			const rx = left ? qx : ax[i], ry = left ? qy : ay[i];
			if (!SPINE.validPair(spine, leftPos, rightPos, lx, ly, rx, ry)) continue;
			seg[i] = j; fraction[i] = t; valid++;
		}
		return valid;
	},

	merge(spine, ln, rn) {
		let i = 0, j = 0, count = 0, lastL = -Infinity, lastR = -Infinity;
		const leftSeg = spine.leftSeg, leftT = spine.leftT, rightSeg = spine.rightSeg, rightT = spine.rightT;
		while (i < ln || j < rn) {
			while (i < ln && leftSeg[i] < 0) i++;
			while (j < rn && rightSeg[j] < 0) j++;
			if (i >= ln && j >= rn) break;
			let l, r, forward;
			if (i < ln && j < rn) {
				const rl = rightSeg[j] + rightT[j];
				forward = i < rl - 1e-12 || Math.abs(i - rl) <= 1e-12 && leftSeg[i] + leftT[i] <= j + 1e-12;
			} else forward = i < ln;
			if (forward) { l = i; r = leftSeg[i] + leftT[i]; i++; }
			else { l = rightSeg[j] + rightT[j]; r = j; j++; }
			if (count && (l <= lastL + 1e-12 || r <= lastR + 1e-12)) {
				if (l < lastL - 1e-12 || r < lastR - 1e-12) spine.unordered++;
				continue;
			}
			if (count) spine.maxGap = Math.max(spine.maxGap, l - lastL, r - lastR);
			const grid = spine.grid;
			const lx = SPINE.at(grid.lx, ln, l), ly = SPINE.at(grid.ly, ln, l);
			const rx = SPINE.at(grid.rx, rn, r), ry = SPINE.at(grid.ry, rn, r);
			const x = (lx + rx) * 0.5, y = (ly + ry) * 0.5;
			if (count && x === spine.rawX[count - 1] && y === spine.rawY[count - 1]) { spine.unordered++; continue; }
			spine.rawL[count] = l; spine.rawR[count] = r;
			spine.rawX[count] = x; spine.rawY[count] = y; spine.rawW[count] = Math.hypot(rx - lx, ry - ly);
			spine.rawS[count] = count ? spine.rawS[count - 1] + Math.hypot(x - spine.rawX[count - 1], y - spine.rawY[count - 1]) : 0;
			lastL = l; lastR = r; count++;
		}
		return count;
	},

	output(spine, ds) {
		const raw = spine.rawN, grid = spine.grid;
		if (raw < 1 || spine.capacity < 1) return 0;
		const length = spine.rawS[raw - 1];
		const sampled = ds > 0 && Number.isFinite(ds) && length > 0;
		const target = sampled ? Math.max(2, Math.round(length / ds) + 1) : Math.max(grid.ln, grid.rn);
		// A gap in the merged pairs is interpolated across, not a reason to coarsen the grid:
		// dropping to the raw count doubles ds and the spine never recovers its resolution.
		const n = Math.min(spine.capacity, target);
		if (n < 1 || raw > 1 && !(length > 0)) return 0;
		// Validate in scratch so a rejected update cannot overwrite the prior spine.
		let j = 0, outLength = 0;
		for (let i = 0; i < n; i++) {
			let l, r;
			if (n === raw && !(ds > 0)) { l = spine.rawL[i]; r = spine.rawR[i]; }
			else if (n === 1) { l = spine.rawL[0]; r = spine.rawR[0]; }
			else {
				const s = i * length / (n - 1);
				while (j < raw - 2 && spine.rawS[j + 1] < s) j++;
				const span = spine.rawS[j + 1] - spine.rawS[j];
				const f = span > 0 ? Math.max(0, Math.min(1, (s - spine.rawS[j]) / span)) : 0;
				l = spine.rawL[j] + (spine.rawL[j + 1] - spine.rawL[j]) * f;
				r = spine.rawR[j] + (spine.rawR[j + 1] - spine.rawR[j]) * f;
			}
			const lx = SPINE.at(grid.lx, grid.ln, l), ly = SPINE.at(grid.ly, grid.ln, l);
			const rx = SPINE.at(grid.rx, grid.rn, r), ry = SPINE.at(grid.ry, grid.rn, r);
			const width = Math.hypot(rx - lx, ry - ly);
			if (!SPINE.validPair(spine, l, r, lx, ly, rx, ry)) { spine.outputInvalid++; return 0; }
			spine.outL[i] = l; spine.outR[i] = r;
			spine.outX[i] = (lx + rx) * 0.5; spine.outY[i] = (ly + ry) * 0.5; spine.outW[i] = width;
			if (i) outLength += Math.hypot(spine.outX[i] - spine.outX[i - 1], spine.outY[i] - spine.outY[i - 1]);
		}
		for (let i = 0; i < n; i++) {
			spine.x[i] = spine.outX[i]; spine.y[i] = spine.outY[i]; spine.w[i] = spine.outW[i];
			spine.leftPos[i] = spine.outL[i]; spine.rightPos[i] = spine.outR[i];
		}
		spine.n = n; spine.L = outLength; spine.ds = n > 1 ? outLength / (n - 1) : 0; spine.valid = true;
		return n;
	},

	pair(lx, ly, ln, rx, ry, rn, spine, window = 3, ds = 0) {
		spine.valid = false; spine.rawN = 0; spine.unmatched = 0; spine.leftUnmatched = 0; spine.rightUnmatched = 0;
		spine.minSeparation = Infinity; spine.inconsistent = 0; spine.crossed = 0; spine.inverted = 0; spine.unordered = 0; spine.outputInvalid = 0; spine.intersections = 0; spine.invalid = 0; spine.maxGap = 0;
		spine.window = Number.isFinite(window) ? Math.max(1, Math.floor(window)) : 3;
		if (ln < 2 || rn < 2 || spine.capacity < 1) { spine.invalid = 1; return 0; }
		SPINE.reserve(spine, ln, rn);
		const leftLength = SPINE.arc(lx, ly, ln, spine.leftArc), rightLength = SPINE.arc(rx, ry, rn, spine.rightArc);
		if (!(leftLength > 0) || !(rightLength > 0)) { spine.invalid = 1; spine.unmatched = ln + rn; return 0; }
		SPINE.gridBuild(spine, lx, ly, ln, rx, ry, rn, leftLength, rightLength);
		spine.intersections = SPINE.shoreCrossings(spine);
		const leftValid = SPINE.project(spine, lx, ly, ln, rx, ry, rn, spine.leftArc, spine.rightArc, spine.leftSeg, spine.leftT, spine.window, true);
		const rightValid = SPINE.project(spine, rx, ry, rn, lx, ly, ln, spine.rightArc, spine.leftArc, spine.rightSeg, spine.rightT, spine.window, false);
		spine.leftUnmatched = ln - leftValid; spine.rightUnmatched = rn - rightValid;
		spine.unmatched = spine.leftUnmatched + spine.rightUnmatched;
		spine.rawN = SPINE.merge(spine, ln, rn);
		if (spine.intersections || spine.rawN < 1 || spine.maxGap > 2 * spine.window + 1) { if (spine.maxGap > 2 * spine.window + 1) spine.invalid = 1; return 0; }
		return SPINE.output(spine, ds);
	},

	resample(spine, ds) {
		if (!spine.valid || !(ds > 0) || !Number.isFinite(ds) || spine.rawN < 1) return 0;
		spine.valid = false; spine.outputInvalid = 0;
		return SPINE.output(spine, ds);
	},

	mapShore(positions, n, dx, dy, shoreN, x, y, outX, outY, factor) {
		let j = 0;
		for (let i = 0; i < shoreN; i++) {
			while (j < n - 2 && positions[j + 1] < i) j++;
			let f = 0, k = j;
			if (i <= positions[0]) { k = 0; f = 0; }
			else if (i >= positions[n - 1]) { k = n - 1; f = 0; }
			else {
				const span = positions[j + 1] - positions[j];
				f = span > 0 ? (i - positions[j]) / span : 0;
			}
			const ax = k === n - 1 ? dx[k] : dx[k] + (dx[k + 1] - dx[k]) * f;
			const ay = k === n - 1 ? dy[k] : dy[k] + (dy[k + 1] - dy[k]) * f;
			outX[i] = x[i] + ax * factor; outY[i] = y[i] + ay * factor;
		}
	},

	move(spine, lx, ly, ln, rx, ry, rn, leftDx, leftDy, rightDx, rightDy, factor, outLX, outLY, outRX, outRY) {
		if (!spine.valid || spine.n < 2 || !Number.isFinite(factor)) return false;
		SPINE.mapShore(spine.leftPos, spine.n, leftDx, leftDy, ln, lx, ly, outLX, outLY, factor);
		SPINE.mapShore(spine.rightPos, spine.n, rightDx, rightDy, rn, rx, ry, outRX, outRY, factor);
		return true;
	},

	scaleShore(positions, n, x, y, shoreN, centerX, centerY, scale, outX, outY) {
		let j = 0;
		for (let i = 0; i < shoreN; i++) {
			while (j < n - 2 && positions[j + 1] < i) j++;
			let cx = centerX[0], cy = centerY[0];
			if (i >= positions[n - 1]) { cx = centerX[n - 1]; cy = centerY[n - 1]; }
			else if (i > positions[0]) {
				const span = positions[j + 1] - positions[j];
				const f = span > 0 ? (i - positions[j]) / span : 0;
				cx = centerX[j] + (centerX[j + 1] - centerX[j]) * f;
				cy = centerY[j] + (centerY[j + 1] - centerY[j]) * f;
			}
			outX[i] = cx + (x[i] - cx) * scale; outY[i] = cy + (y[i] - cy) * scale;
		}
	},

	scaleWidth(spine, lx, ly, ln, rx, ry, rn, scale, outLX, outLY, outRX, outRY) {
		if (!spine.valid || spine.n < 2 || !(scale > 0) || !Number.isFinite(scale)) return false;
		SPINE.scaleShore(spine.leftPos, spine.n, lx, ly, ln, spine.x, spine.y, scale, outLX, outLY);
		SPINE.scaleShore(spine.rightPos, spine.n, rx, ry, rn, spine.x, spine.y, scale, outRX, outRY);
		return true;
	},

	fromCenterline(x, y, w, n, lx, ly, rx, ry, capacity) {
		if (n < 2 || n > capacity) return 0;
		for (let i = 0; i < n; i++) {
			const a = i > 0 ? i - 1 : i, b = i < n - 1 ? i + 1 : i;
			const width = typeof w === 'number' ? w : w[i];
			if (!(Math.hypot(x[b] - x[a], y[b] - y[a]) > 0) || !(width > 0) || !Number.isFinite(width)) return 0;
		}
		for (let i = 0; i < n; i++) {
			const a = i > 0 ? i - 1 : i, b = i < n - 1 ? i + 1 : i;
			const dx = x[b] - x[a], dy = y[b] - y[a], len = Math.hypot(dx, dy);
			const width = typeof w === 'number' ? w : w[i];
			const nx = -dy / len * width * 0.5, ny = dx / len * width * 0.5;
			lx[i] = x[i] + nx; ly[i] = y[i] + ny;
			rx[i] = x[i] - nx; ry[i] = y[i] - ny;
		}
		return n;
	},

	toCenterline(lx, ly, ln, rx, ry, rn, spine, window = 3, ds = 0) {
		return SPINE.pair(lx, ly, ln, rx, ry, rn, spine, window, ds);
	}
};

if (typeof module !== 'undefined') module.exports = SPINE;
;
