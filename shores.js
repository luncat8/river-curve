// owns: explicit two-bank geometry, paired medial resampling, contact welds and the shore step
// edit for: bank sampling, weld transactions, endpoint snapping, shore flow step

const SHORE = {
	current: null,
	facesDirty: true,
	// node ids are born once per geometry and retire only when a merge consumes them
	nextId: 0,
	// contact distance in cells: below it a node rests on a foreign edge instead of passing it
	WELD: 0.5,
	// non-adjacent edges of one corridor polygon may not come closer than this:
	// below it the outline probe cannot tell the dry side from across the gap
	SELF_EPS: 0.4,
	// station ceiling per reach: the shear cycle nets splits over folds, so
	// without a bound n grows through the whole run (59 -> 290 measured) and
	// the O(n) checks scale with it. Above this, spaceReach folds the longest
	// pair first
	CAP_N: 150,
	// weld-scan farness slack: a station whose nearest edge lies beyond WELD + slack is
	// marked far and skipped until cumulative bank motion could close the gap (the scan
	// uses true point-to-segment distances without changing contact snapping)
	weldSlack: 0.5,
	// max bank-station movement since the last full weld scan; a far station stays beyond
	// WELD while twice this stays under the slack, so partial scans skip it provably
	weldMove: 0,
	// largest single-step bank movement, folded into weldMove by the next weld pass so the
	// accumulator bounds any station's travel since the last full scan
	weldStepMax: 0,
	weldTolerance: 0,
	weldCacheActive: false,
	// reusable signed migration field for moveBanks and its candidateOk mirror: the
	// (dnL−dnR)/2 pair smoothed before it displaces any bank
	shiftScratch: null,
	// midpoint snapshot for elasticBanks: the shared forces move the line, both banks
	// follow by the same displacement; the bank snapshot lets a crossing-triggered
	// restore put the corridor back exactly
	elasticSnap: null,
	elasticBankSnap: null,
	// reusable uniform grid over every committed bank edge: the weld scan queries the
	// cells around a probe instead of walking all banks; geometry moves and scene swaps
	// mark it dirty, and rebuilds reuse the grown typed arrays
	edgeGrid: {
		dirty: true,
		list: null,
		cell: 1,
		minX: 0,
		minY: 0,
		cols: 0,
		rows: 0,
		count: 0,
		head: new Int32Array(0),
		next: new Int32Array(0),
		er: new Int32Array(0),
		es: new Int32Array(0),
		ej: new Int32Array(0),
		stamp: new Int32Array(0),
		gen: 0,
	},
	// reference switch: false forces the direct scan so benchmarks can pair both paths
	useEdgeIndex: true,
	// seed corridor for a dry source curve: above the weld tolerance so it cannot mass-contact itself
	DRY_WIDTH: 1,
	// shore-owned ledger: terrain cut/fill joins the shared mass invariant through
	// the eroded/deposited terms booked by the transactional bank step
	ledger: { load0: 0, input: 0, exported: 0, recycled: 0, pending: 0, eroded: 0, deposited: 0 },
	stepResult: { exported: 0, input: 0, recycled: 0, eroded: 0, deposited: 0, rejected: 0, faces: 0, junctionQ: 0 },
	feedOut: { recycled: 0 },
	weldResult: { applied: false, reason: '', snapped: false, split: false },
	proj: { t: 0, x: 0, y: 0, endpoint: false },
	best: { r: 0, side: 0, j: 0, t: 0, x: 0, y: 0, endpoint: false, distSq: 0, trueDistSq: 0 },
	lerpFields: ['q', 'qBase', 'qRef', 'w', 'wRef', 'wExcess', 'wl', 'slope', 'slopeRef', 'speed'],
	// per-attempt amounts of the bank transaction; grown with the reach, never reallocated per step
	sim: { mat: null, dep: null, dwL: null, dwR: null, dnL: null, dnR: null },
	shadow: null,
	candGeom: null,
	bankScale: null,
	candidateFailure: { reason: '', station: -1, crossing: null },

	loopX(bank, i) {
		return i < bank.n ? bank.leftX[i] : bank.rightX[2 * bank.n - 1 - i];
	},

	loopY(bank, i) {
		return i < bank.n ? bank.leftY[i] : bank.rightY[2 * bank.n - 1 - i];
	},

	segmentCrosses(ax, ay, bx, by, cx, cy, dx, dy, eps = 0) {
		const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
		const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
		const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
		if (abC * abD < -1e-12 && cdA * cdB < -1e-12) return true;
		if (!(eps > 0)) return false;
		// a pair meeting at a coincident endpoint is a shared weld node, not an
		// approach: the weld machinery sections the outline there (audits read
		// clean through those joins), and the exact test above still catches a
		// true crossing through the node. Neck pairs of independent chains never
		// share a vertex, so they stay guarded
		const nodeTol = 1e-6;
		if ((Math.abs(ax - cx) < nodeTol && Math.abs(ay - cy) < nodeTol) ||
			(Math.abs(ax - dx) < nodeTol && Math.abs(ay - dy) < nodeTol) ||
			(Math.abs(bx - cx) < nodeTol && Math.abs(by - cy) < nodeTol) ||
			(Math.abs(bx - dx) < nodeTol && Math.abs(by - dy) < nodeTol)) return false;
		// near-touch counts as contact for the candidate gate: a hairpin whose
		// legs close below the outline probe's reach curls into a loop whose
		// outer arc needs three stations per inner one — a shear the paired
		// sections can never sample (churn) and whose coincident arms break the
		// outline (unmatched endpoints). Exact callers keep eps = 0
		const minx1 = ax < bx ? ax : bx;
		const maxx1 = ax > bx ? ax : bx;
		const miny1 = ay < by ? ay : by;
		const maxy1 = ay > by ? ay : by;
		const minx2 = cx < dx ? cx : dx;
		const maxx2 = cx > dx ? cx : dx;
		const miny2 = cy < dy ? cy : dy;
		const maxy2 = cy > dy ? cy : dy;
		const gapX = (minx1 > minx2 ? minx1 : minx2) - (maxx1 < maxx2 ? maxx1 : maxx2);
		if (gapX > eps) return false;
		const gapY = (miny1 > miny2 ? miny1 : miny2) - (maxy1 < maxy2 ? maxy1 : maxy2);
		if (gapY > eps) return false;
		// the buffer owns only the dead zone above the pinch range: pairs
		// closer than WELD*0.5 are pinches, and the pinch machinery (weld,
		// reroute) owns those — blocking them here froze the pinch scenes
		// outright, while leaving 0.25-0.4 unguarded lets necks close where
		// neither the probes nor the pinch detectors can see them
		const gap = this.segGap(ax, ay, bx, by, cx, cy, dx, dy);
		return gap < eps && gap >= this.WELD * 0.5;
	},

	// non-crossing segment distance: the closest of the four endpoint legs
	segGap(ax, ay, bx, by, cx, cy, dx, dy) {
		return Math.min(
			this.ptSeg(ax, ay, cx, cy, dx, dy),
			this.ptSeg(bx, by, cx, cy, dx, dy),
			this.ptSeg(cx, cy, ax, ay, bx, by),
			this.ptSeg(dx, dy, ax, ay, bx, by));
	},

	ptSeg(px, py, ax, ay, bx, by) {
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
		if (t < 0) t = 0;
		else if (t > 1) t = 1;
		const ex = px - (ax + dx * t);
		const ey = py - (ay + dy * t);
		return Math.sqrt(ex * ex + ey * ey);
	},

	crossesSeam(bank) {
		const n = bank.n;
		for (let side = 0; side < 2; side++) {
			const xs = side === 0 ? bank.leftX : bank.rightX;
			const ys = side === 0 ? bank.leftY : bank.rightY;
			for (let i = 0; i < n - 1; i++) {
				for (let j = i + 2; j < n - 1; j++) {
					if (i === 0 && j === n - 2) continue;
					if (this.segmentCrosses(xs[i], ys[i], xs[i + 1], ys[i + 1],
						xs[j], ys[j], xs[j + 1], ys[j + 1])) return true;
				}
			}
		}
		for (let i = 0; i < n - 1; i++) {
			for (let j = 0; j < n - 1; j++) {
				if (this.segmentCrosses(bank.leftX[i], bank.leftY[i], bank.leftX[i + 1], bank.leftY[i + 1],
					bank.rightX[j], bank.rightY[j], bank.rightX[j + 1], bank.rightY[j + 1])) return true;
			}
		}
		return false;
	},

	// validation grid scratch for crosses/firstCrossing: one midpoint cell list
	// over the polygon's loop edges, rebuilt per call. candidateOk runs the scan
	// dozens of times per step and the raw pair count is quadratic in n — that
	// product (retries x n²) is what made long default-scene runs decay to
	// 40+ ms/step while a grid walk stays linear
	validGrid: { head: new Int32Array(0), next: new Int32Array(0), prefix: new Float64Array(0), minX: 0, minY: 0, cell: 4, gw: 0, gh: 0, maxLen: 0 },

	buildValidGrid(bank) {
		const count = 2 * bank.n;
		const G = this.validGrid;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		let maxLen = 0;
		if (G.prefix.length < count + 1) G.prefix = new Float64Array(count + 2);
		G.prefix[0] = 0;
		for (let i = 0; i < count; i++) {
			const x = this.loopX(bank, i);
			const y = this.loopY(bank, i);
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
			const j = (i + 1) % count;
			const dx = this.loopX(bank, j) - x;
			const dy = this.loopY(bank, j) - y;
			const len = Math.sqrt(dx * dx + dy * dy);
			if (len > maxLen) maxLen = len;
			G.prefix[i + 1] = G.prefix[i] + len;
		}
		const cell = RIVER.SAMPLE_SPACING * 2;
		const gw = Math.max(1, Math.floor((maxX - minX) / cell) + 1);
		const gh = Math.max(1, Math.floor((maxY - minY) / cell) + 1);
		const cells = gw * gh;
		if (G.head.length < cells) G.head = new Int32Array(cells);
		if (G.next.length < count) G.next = new Int32Array(count * 2);
		// -1 terminates the walks: 0 is a valid edge id, a zero-filled head
		// would chain empty cells into edge 0's self-loop
		G.head.fill(-1, 0, cells);
		G.minX = minX;
		G.minY = minY;
		G.cell = cell;
		G.gw = gw;
		G.gh = gh;
		G.maxLen = maxLen;
		for (let i = 0; i < count; i++) {
			const i1 = (i + 1) % count;
			const mx = (this.loopX(bank, i) + this.loopX(bank, i1)) * 0.5;
			const my = (this.loopY(bank, i) + this.loopY(bank, i1)) * 0.5;
			const c = this.validCell(mx, my);
			G.next[i] = G.head[c];
			G.head[c] = i;
		}
		return G;
	},

	validCell(x, y) {
		const G = this.validGrid;
		let cx = Math.floor((x - G.minX) / G.cell);
		let cy = Math.floor((y - G.minY) / G.cell);
		if (cx < 0) cx = 0;
		else if (cx >= G.gw) cx = G.gw - 1;
		if (cy < 0) cy = 0;
		else if (cy >= G.gh) cy = G.gh - 1;
		return cy * G.gw + cx;
	},

	// cell range covering (x, y) bbox grown by margin; results in validX0..validY1
	validRange(G, minX, minY, maxX, maxY, margin) {
		let x0 = Math.floor((minX - margin - G.minX) / G.cell);
		let x1 = Math.floor((maxX + margin - G.minX) / G.cell);
		let y0 = Math.floor((minY - margin - G.minY) / G.cell);
		let y1 = Math.floor((maxY + margin - G.minY) / G.cell);
		if (x0 < 0) x0 = 0;
		if (y0 < 0) y0 = 0;
		if (x1 >= G.gw) x1 = G.gw - 1;
		if (y1 >= G.gh) y1 = G.gh - 1;
		this.validX0 = x0;
		this.validX1 = x1;
		this.validY0 = y0;
		this.validY1 = y1;
	},

	// walk every vertex-disjoint edge pair the brute scan would test, through the
	// grid: pairs (i, j) with j > i, skipping j === i + 1 and the start chord's
	// (0, count - 1) — identical coverage to the i/(i + 2) double loop
	gridPairs(bank, eps, onPair) {
		const count = 2 * bank.n;
		const G = this.buildValidGrid(bank);
		const margin = G.maxLen + eps;
		const total = G.prefix[count];
		// pairs joined by a short boundary hop (a micro-edge or a join stub
		// between them) are local squiggles the outline crosses continuously —
		// the exact test still applies, only the wide proximity buffer does not.
		// Necks and hairpins separate along a long boundary path on both sides
		// and stay guarded
		const pathTol = RIVER.SAMPLE_SPACING * 0.5;
		for (let i = 0; i < count; i++) {
			const i1 = (i + 1) % count;
			const ax = this.loopX(bank, i);
			const ay = this.loopY(bank, i);
			const bx = this.loopX(bank, i1);
			const by = this.loopY(bank, i1);
			this.validRange(G,
				ax < bx ? ax : bx, ay < by ? ay : by,
				ax > bx ? ax : bx, ay > by ? ay : by, margin);
			for (let gy = this.validY0; gy <= this.validY1; gy++) {
				// walk each cell of the range: head indices are per-cell
				for (let gx = this.validX0; gx <= this.validX1; gx++) {
					for (let j = G.head[gy * G.gw + gx]; j >= 0; j = G.next[j]) {
						if (j <= i) continue;
						if (j === i + 1) continue;
						if (i === 0 && j === count - 1) continue;
						const j1 = (j + 1) % count;
						const fwd = G.prefix[j] - G.prefix[i + 1];
						const bwd = total - G.prefix[j + 1] + G.prefix[i];
						const pairEps = (fwd < bwd ? fwd : bwd) < pathTol ? 0 : eps;
						if (onPair(ax, ay, bx, by,
							this.loopX(bank, j), this.loopY(bank, j),
							this.loopX(bank, j1), this.loopY(bank, j1), i, j, pairEps)) return true;
					}
				}
			}
		}
		return false;
	},

	crosses(bank, eps = 0) {
		if (bank.seam) return this.crossesSeam(bank);
		return this.gridPairs(bank, eps, (ax, ay, bx, by, cx, cy, dx, dy, i, j, pairEps) =>
			this.segmentCrosses(ax, ay, bx, by, cx, cy, dx, dy, pairEps));
	},

	// first strict bank-edge intersection, reported in paired station coordinates so
	// an evolution retry can damp only the local motion that creates the collision
	firstCrossing(bank) {
		const n = bank.n;
		if (bank.seam) {
			for (let side = 0; side < 2; side++) {
				const xs = side === 0 ? bank.leftX : bank.rightX;
				const ys = side === 0 ? bank.leftY : bank.rightY;
				for (let i = 0; i < n - 1; i++) {
					for (let j = i + 2; j < n - 1; j++) {
						if (i === 0 && j === n - 2) continue;
					if (this.segmentCrosses(xs[i], ys[i], xs[i + 1], ys[i + 1],
						xs[j], ys[j], xs[j + 1], ys[j + 1]))
							return { sideA: side, edgeA: i, sideB: side, edgeB: j };
					}
				}
			}
			for (let i = 0; i < n - 1; i++) {
				for (let j = 0; j < n - 1; j++) {
					if (this.segmentCrosses(bank.leftX[i], bank.leftY[i], bank.leftX[i + 1], bank.leftY[i + 1],
						bank.rightX[j], bank.rightY[j], bank.rightX[j + 1], bank.rightY[j + 1]))
						return { sideA: 0, edgeA: i, sideB: 1, edgeB: j };
				}
			}
			return null;
		}
		const count = 2 * n;
		const edge = (i) => {
			if (i < n - 1) return { side: 0, at: i };
			if (i === n - 1) return { side: -1, at: n - 1 };
			if (i < count - 1) return { side: 1, at: count - 2 - i };
			return { side: -1, at: 0 };
		};
		// the grid walk yields i ascending like the brute scan: finish the first
		// i that carries a hit (its smallest j wins) and stop at the next i
		let hitI = -1;
		let hitJ = -1;
		this.gridPairs(bank, this.SELF_EPS, (ax, ay, bx, by, cx, cy, dx, dy, i, j, pairEps) => {
			if (hitI >= 0 && i > hitI) return true;
			if (!this.segmentCrosses(ax, ay, bx, by, cx, cy, dx, dy, pairEps)) return false;
			if (hitI < 0) {
				hitI = i;
				hitJ = j;
			} else if (j < hitJ) hitJ = j;
			return false;
		});
		if (hitI < 0) return null;
		const a = edge(hitI);
		const b = edge(hitJ);
		return { sideA: a.side, edgeA: a.at, sideB: b.side, edgeB: b.at };
	},

	projectContact(px, py, ax, ay, bx, by, tolerance, out) {
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
		if (t < 0) t = 0;
		if (t > 1) t = 1;
		const ex = ax + dx * t;
		const ey = ay + dy * t;
		const rx = px - ex;
		const ry = py - ey;
		out.distSq = rx * rx + ry * ry;
		if (out.distSq > tolerance * tolerance) return false;
		const da = (px - ax) * (px - ax) + (py - ay) * (py - ay);
		const db = (px - bx) * (px - bx) + (py - by) * (py - by);
		if (da <= tolerance * tolerance && da <= db) t = 0;
		else if (db <= tolerance * tolerance) t = 1;
		out.t = t;
		out.x = ax + dx * t;
		out.y = ay + dy * t;
		out.endpoint = t === 0 || t === 1;
		return true;
	},

	commit(candidate, eps = 0) {
		if (!candidate || !candidate.reaches) return false;
		for (let i = 0; i < candidate.reaches.length; i++) {
			if (this.crosses(candidate.reaches[i], eps)) return false;
		}
		this.current = candidate;
		this.weldMove = this.weldSlack;
		// seed can leave the grid clean on this very candidate, so the install itself
		// is the invalidation a later direct write relies on
		this.edgeGrid.dirty = true;
		return true;
	},

	resamplePair(leftX, leftY, rightX, rightY, spacing, wets) {
		if (!(spacing > 0)) spacing = 2;
		const n = leftX.length;
		const arc = new Float64Array(n);
		for (let i = 1; i < n; i++) {
			const ax = (leftX[i - 1] + rightX[i - 1]) * 0.5;
			const ay = (leftY[i - 1] + rightY[i - 1]) * 0.5;
			const bx = (leftX[i] + rightX[i]) * 0.5;
			const by = (leftY[i] + rightY[i]) * 0.5;
			arc[i] = arc[i - 1] + Math.hypot(bx - ax, by - ay);
		}
		const length = arc[n - 1];
		if (!(length > 1e-12)) return { leftX, leftY, rightX, rightY, n, length, wets };
		const count = Math.max(2, Math.round(length / spacing) + 1);
		if (count === n) return { leftX, leftY, rightX, rightY, n, length, wets };
		const outLeftX = new Float64Array(count);
		const outLeftY = new Float64Array(count);
		const outRightX = new Float64Array(count);
		const outRightY = new Float64Array(count);
		const outWets = wets ? new Float64Array(count) : null;
		let j = 0;
		for (let k = 0; k < count; k++) {
			const target = length * k / (count - 1);
			while (j < n - 2 && arc[j + 1] < target) j++;
			const span = arc[j + 1] - arc[j];
			const t = span > 0 ? (target - arc[j]) / span : 0;
			outLeftX[k] = leftX[j] + (leftX[j + 1] - leftX[j]) * t;
			outLeftY[k] = leftY[j] + (leftY[j + 1] - leftY[j]) * t;
			outRightX[k] = rightX[j] + (rightX[j + 1] - rightX[j]) * t;
			outRightY[k] = rightY[j] + (rightY[j + 1] - rightY[j]) * t;
			if (outWets) outWets[k] = wets[j] + (wets[j + 1] - wets[j]) * t;
		}
		return { leftX: outLeftX, leftY: outLeftY, rightX: outRightX, rightY: outRightY, n: count, length, wets: outWets };
	},

	cornerId(reach, id) {
		const last = reach.n - 1;
		return id === reach.idL[0] || id === reach.idL[last] || id === reach.idR[0] || id === reach.idR[last];
	},

	occurrences(reach, id) {
		let count = 0;
		for (let i = 0; i < reach.n; i++) {
			if (reach.idL[i] === id) count++;
			if (reach.idR[i] === id) count++;
		}
		return count;
	},

	// id occurrence counts across the whole shore set, rebuilt once per step: a bank
	// whose id appears beyond its own station is a junction knot and stays anchored
	buildShared() {
		const list = this.current ? this.current.reaches : [];
		const bound = this.nextId;
		if (!this.sharedIds || this.sharedIds.length < bound) {
			this.sharedIds = new Int32Array(bound);
			this.sharedUsed = [];
		} else {
			const used = this.sharedUsed;
			for (let k = 0; k < used.length; k++) this.sharedIds[used[k]] = 0;
			used.length = 0;
		}
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (!reach.idL) continue;
			for (let i = 0; i < reach.n; i++) {
				this.countShared(reach.idL[i]);
				this.countShared(reach.idR[i]);
			}
		}
	},

	countShared(id) {
		if (id < 0 || id >= this.sharedIds.length) return;
		if (this.sharedIds[id]++ === 0) this.sharedUsed.push(id);
	},

	// two junctions at one point are one junction: every occurrence of `from`
	// becomes `to`, so a fold that merges coincident stations never orphans a node
	remapId(from, to) {
		if (from === to || from < 0) return;
		const list = this.current ? this.current.reaches : [];
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (!reach.idL) continue;
			for (let i = 0; i < reach.n; i++) {
				if (reach.idL[i] === from) reach.idL[i] = to;
				if (reach.idR[i] === from) reach.idR[i] = to;
			}
		}
	},

	// true when this bank's id exists somewhere besides its own station pair
	pinnedSide(reach, side, i) {
		if (!this.sharedIds || !reach.idL) return false;
		const a = reach.idL[i];
		const b = reach.idR[i];
		const id = side === 0 ? a : b;
		const own = 1 + ((side === 0 ? b : a) === id ? 1 : 0);
		return this.sharedIds[id] > own;
	},

	// nearest in-tolerance edge for a node; a committed reach is answered from the
	// edge grid, everything else falls through to the direct scan, which stays the
	// reference implementation both paths must match
	scanEdges(reach, r, side, skipA, skipB, px, py, tol, best) {
		const list = this.useEdgeIndex && this.current ? this.current.reaches : null;
		if (list && list[r] === reach) {
			this.ensureEdgeGrid();
			this.scanEdgeGrid(reach, r, side, skipA, skipB, px, py, tol, best);
			return;
		}
		const xs = side === 0 ? reach.leftX : reach.rightX;
		const ys = side === 0 ? reach.leftY : reach.rightY;
		for (let j = 0; j < reach.n - 1; j++) {
			if (j === skipA || j === skipB) continue;
			this.probeEdge(xs, ys, j, r, side, px, py, tol, best);
		}
	},

	// one bank edge against the running best: the AABB lower bound prunes segments that
	// cannot improve the true distance, the contact projection tracks farness, and the
	// snapped distance ranks candidates — ties keep the direct scan's order (smallest j
	// on this bank, the earlier scan call across banks)
	probeEdge(xs, ys, j, r, side, px, py, tol, best) {
		const minX = Math.min(xs[j], xs[j + 1]);
		const maxX = Math.max(xs[j], xs[j + 1]);
		const minY = Math.min(ys[j], ys[j + 1]);
		const maxY = Math.max(ys[j], ys[j + 1]);
		const dx = px < minX ? minX - px : px > maxX ? px - maxX : 0;
		const dy = py < minY ? minY - py : py > maxY ? py - maxY : 0;
		if (dx * dx + dy * dy >= best.trueDistSq) return;
		const proj = this.proj;
		if (!this.projectContact(px, py, xs[j], ys[j], xs[j + 1], ys[j + 1], tol, proj)) {
			if (proj.distSq < best.trueDistSq) best.trueDistSq = proj.distSq;
			return;
		}
		if (proj.distSq < best.trueDistSq) best.trueDistSq = proj.distSq;
		const rx = px - proj.x;
		const ry = py - proj.y;
		const distSq = rx * rx + ry * ry;
		if (distSq > best.distSq) return;
		if (distSq === best.distSq && (best.r !== r || best.side !== side || j >= best.j)) return;
		best.distSq = distSq;
		best.r = r;
		best.side = side;
		best.j = j;
		best.t = proj.t;
		best.x = proj.x;
		best.y = proj.y;
		best.endpoint = proj.endpoint;
	},

	// indexed branch of scanEdges: edges whose AABB shares a cell with the probe box
	// (tol + slack radius) are marked first, then probed in the direct scan's j order —
	// same prune decisions, same tie-breaks, same farness within the radius
	scanEdgeGrid(reach, r, side, skipA, skipB, px, py, tol, best) {
		const grid = this.edgeGrid;
		if (!grid.count) return;
		const q = tol + this.weldSlack;
		// division, not a reciprocal multiply: insert and query must floor identically
		// at a shared cell boundary or an edge could hide one cell outside the range
		let cx0 = Math.floor((px - q - grid.minX) / grid.cell);
		let cx1 = Math.floor((px + q - grid.minX) / grid.cell);
		let cy0 = Math.floor((py - q - grid.minY) / grid.cell);
		let cy1 = Math.floor((py + q - grid.minY) / grid.cell);
		if (cx0 < 0) cx0 = 0;
		if (cy0 < 0) cy0 = 0;
		if (cx1 > grid.cols - 1) cx1 = grid.cols - 1;
		if (cy1 > grid.rows - 1) cy1 = grid.rows - 1;
		if (cx0 > cx1 || cy0 > cy1) return;
		let gen = grid.gen + 1;
		if (gen > 1000000000) {
			grid.stamp.fill(0);
			gen = 1;
		}
		grid.gen = gen;
		const stamp = grid.stamp;
		const cols = grid.cols;
		const head = grid.head;
		const next = grid.next;
		const er = grid.er;
		const es = grid.es;
		const ej = grid.ej;
		for (let cy = cy0; cy <= cy1; cy++) {
			const row = cy * cols;
			for (let cx = cx0; cx <= cx1; cx++) {
				for (let e = head[row + cx]; e !== 0; e = next[e]) {
					if (er[e] === r && es[e] === side) stamp[ej[e]] = gen;
				}
			}
		}
		const xs = side === 0 ? reach.leftX : reach.rightX;
		const ys = side === 0 ? reach.leftY : reach.rightY;
		for (let j = 0; j < reach.n - 1; j++) {
			if (stamp[j] !== gen) continue;
			if (j === skipA || j === skipB) continue;
			this.probeEdge(xs, ys, j, r, side, px, py, tol, best);
		}
	},

	ensureEdgeGrid() {
		const grid = this.edgeGrid;
		if (grid.dirty || grid.list !== this.current) this.rebuildEdgeGrid();
	},

	// capacity for bucket slots beyond the initial estimate; chains already written
	// keep their indices, so the copy preserves every live link
	growEdgeGrid(at) {
		const grid = this.edgeGrid;
		let cap = grid.next.length * 2 || 64;
		while (cap <= at) cap *= 2;
		const next = new Int32Array(cap);
		next.set(grid.next);
		const er = new Int32Array(cap);
		er.set(grid.er);
		const es = new Int32Array(cap);
		es.set(grid.es);
		const ej = new Int32Array(cap);
		ej.set(grid.ej);
		grid.next = next;
		grid.er = er;
		grid.es = es;
		grid.ej = ej;
	},

	// two passes over live geometry: bounds and edge count first, then bucket heads
	// cleared and linked lists filled; arrays only grow, so steady steps never allocate
	rebuildEdgeGrid() {
		const grid = this.edgeGrid;
		const list = this.current ? this.current.reaches : [];
		let count = 0;
		let maxN = 0;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (!reach.leftX || reach.n < 2) continue;
			if (reach.n > maxN) maxN = reach.n;
			for (let side = 0; side < 2; side++) {
				const xs = side === 0 ? reach.leftX : reach.rightX;
				const ys = side === 0 ? reach.leftY : reach.rightY;
				for (let j = 0; j < reach.n - 1; j++) {
					count++;
					const ax = xs[j];
					const bx = xs[j + 1];
					const ay = ys[j];
					const by = ys[j + 1];
					if (ax < minX) minX = ax;
					if (bx < minX) minX = bx;
					if (ay < minY) minY = ay;
					if (by < minY) minY = by;
					if (ax > maxX) maxX = ax;
					if (bx > maxX) maxX = bx;
					if (ay > maxY) maxY = ay;
					if (by > maxY) maxY = by;
				}
			}
		}
		grid.list = this.current;
		grid.count = count;
		grid.dirty = false;
		if (!count) {
			grid.cols = 0;
			grid.rows = 0;
			return;
		}
		const cell = RIVER.SAMPLE_SPACING * 0.5;
		const cols = Math.floor((maxX - minX) / cell) + 1;
		const rows = Math.floor((maxY - minY) / cell) + 1;
		const size = cols * rows;
		if (grid.head.length < size) {
			let cap = 64;
			while (cap < size) cap *= 2;
			grid.head = new Int32Array(cap);
		}
		if (grid.stamp.length < maxN) {
			let cap = 64;
			while (cap < maxN) cap *= 2;
			grid.stamp = new Int32Array(cap);
		}
		grid.head.fill(0, 0, size);
		grid.cell = cell;
		grid.minX = minX;
		grid.minY = minY;
		grid.cols = cols;
		grid.rows = rows;
		let e = 1;
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (!reach.leftX || reach.n < 2) continue;
			for (let side = 0; side < 2; side++) {
				const xs = side === 0 ? reach.leftX : reach.rightX;
				const ys = side === 0 ? reach.leftY : reach.rightY;
				for (let j = 0; j < reach.n - 1; j++) {
					const cx0 = Math.floor((Math.min(xs[j], xs[j + 1]) - minX) / cell);
					const cx1 = Math.floor((Math.max(xs[j], xs[j + 1]) - minX) / cell);
					const cy0 = Math.floor((Math.min(ys[j], ys[j + 1]) - minY) / cell);
					const cy1 = Math.floor((Math.max(ys[j], ys[j + 1]) - minY) / cell);
					for (let cy = cy0; cy <= cy1; cy++) {
						const row = cy * cols;
						for (let cx = cx0; cx <= cx1; cx++) {
							// one edge lands in every cell its AABB covers, so slot count,
							// not edge count, drives the linked-array capacity
							if (e >= grid.next.length) this.growEdgeGrid(e);
							grid.next[e] = grid.head[row + cx];
							grid.er[e] = r;
							grid.es[e] = side;
							grid.ej[e] = j;
							grid.head[row + cx] = e;
							e++;
						}
					}
				}
			}
		}
	},

	// the moved or inserted node sits inside a bank neighbour's arc-grid floor:
	// sub-floor spans feed the normalizer noise tangents and freeze the reach
	tight(xs, ys, at) {
		if (at <= 0 || at + 1 >= xs.length) return false;
		const min = RIVER.SAMPLE_SPACING * 0.125;
		return Math.hypot(xs[at] - xs[at - 1], ys[at] - ys[at - 1]) < min ||
			Math.hypot(xs[at] - xs[at + 1], ys[at] - ys[at + 1]) < min;
	},

	cloneGeometry(reach) {
		return {
			leftX: Float64Array.from(reach.leftX),
			leftY: Float64Array.from(reach.leftY),
			rightX: Float64Array.from(reach.rightX),
			rightY: Float64Array.from(reach.rightY),
			idL: Int32Array.from(reach.idL),
			idR: Int32Array.from(reach.idR),
			seam: !!reach.seam,
			n: reach.n,
		};
	},

	// both banks gain one station so the paired grid keeps a single index per cross-section:
	// the split edge carries the junction point, the sibling bank the point opposite it
	insertStation(cand, side, j, t, wx, wy) {
		const ex = side === 0 ? cand.leftX : cand.rightX;
		const ey = side === 0 ? cand.leftY : cand.rightY;
		const sx = side === 0 ? cand.rightX : cand.leftX;
		const sy = side === 0 ? cand.rightY : cand.leftY;
		const n = cand.n;
		const nx = new Float64Array(n + 1);
		const ny = new Float64Array(n + 1);
		nx.set(ex.subarray(0, j + 1));
		ny.set(ey.subarray(0, j + 1));
		nx[j + 1] = wx;
		ny[j + 1] = wy;
		nx.set(ex.subarray(j + 1), j + 2);
		ny.set(ey.subarray(j + 1), j + 2);
		const lx = new Float64Array(n + 1);
		const ly = new Float64Array(n + 1);
		lx.set(sx.subarray(0, j + 1));
		ly.set(sy.subarray(0, j + 1));
		lx[j + 1] = sx[j] + (sx[j + 1] - sx[j]) * t;
		ly[j + 1] = sy[j] + (sy[j + 1] - sy[j]) * t;
		lx.set(sx.subarray(j + 1), j + 2);
		ly.set(sy.subarray(j + 1), j + 2);
		if (side === 0) {
			cand.leftX = nx;
			cand.leftY = ny;
			cand.rightX = lx;
			cand.rightY = ly;
		} else {
			cand.rightX = nx;
			cand.rightY = ny;
			cand.leftX = lx;
			cand.leftY = ly;
		}
		cand.n = n + 1;
	},

	// empty string means the candidate is committable; anything else is a rejection reason
	validateCand(original, cand, split) {
		const grew = cand.leftX.length - original.n;
		if (cand.leftX.length !== cand.rightX.length || grew !== (split ? 1 : 0)) return 'structure';
		// the self-approach buffer guards the evolution gate; crosses() itself
		// keeps the historical exact contract for commit, seed and tests
		if (this.crosses(cand, this.SELF_EPS)) return 'crossing';
		if (this.pinched(cand) && !this.pinched(original)) return 'pinch';
		const last = cand.leftX.length - 1;
		const oLast = original.n - 1;
		// coverage: source and exit anchors may rotate with the live normal (the
		// endpoint re-orthogonalization swings the corners in place) but their
		// midpoint — the map anchor — must not translate (epsilon absorbs the
		// one-ulp noise of summing the rotated corners back together)
		const EPSC = 1e-9;
		if (Math.abs((cand.leftX[0] + cand.rightX[0]) - (original.leftX[0] + original.rightX[0])) > EPSC ||
			Math.abs((cand.leftY[0] + cand.rightY[0]) - (original.leftY[0] + original.rightY[0])) > EPSC ||
			Math.abs((cand.leftX[last] + cand.rightX[last]) - (original.leftX[oLast] + original.rightX[oLast])) > EPSC ||
			Math.abs((cand.leftY[last] + cand.rightY[last]) - (original.leftY[oLast] + original.rightY[oLast])) > EPSC)
			return 'coverage';
		return '';
	},

	// a welded-in section inherits the corridor's hydraulic state but never a neighbour's load
	sectionLerp(up, down, t) {
		const s = RIVER.section((up.x + down.x) * 0.5, (up.y + down.y) * 0.5);
		const fields = this.lerpFields;
		for (let i = 0; i < fields.length; i++) {
			const f = fields[i];
			s[f] = up[f] + (down[f] - up[f]) * t;
		}
		s.load = 0;
		s.kappa = 0;
		s.kappaEff = 0;
		s.dnL = 0;
		s.dnR = 0;
		s.dwL = 0;
		s.dwR = 0;
		s.joint = false;
		s.bond = undefined;
		s.jKeep = 0;
		return s;
	},

	// ids mirror the station grid: a split shifts every downstream id with its station
	growIds(ids, at) {
		const out = new Int32Array(ids.length + 1);
		out.set(ids.subarray(0, at));
		out.set(ids.subarray(at), at + 1);
		return out;
	},

	applyGeometry(reach, cand) {
		this.facesDirty = true;
		this.edgeGrid.dirty = true;
		reach.leftX = cand.leftX;
		reach.leftY = cand.leftY;
		reach.rightX = cand.rightX;
		reach.rightY = cand.rightY;
		reach.n = cand.n;
	},

	// the mover and the split station share one junction id; a snap instead adopts the
	// endpoint's existing id, so cross-section corners and prior vertices keep their identity
	applyWeld(reachA, reachB, candA, candB, side, station, best, split) {
		this.applyGeometry(reachA, candA);
		const aL = Int32Array.from(reachA.idL);
		const aR = Int32Array.from(reachA.idR);
		let bL = null;
		let bR = null;
		if (split) {
			this.applyGeometry(reachB, candB);
			bL = this.growIds(reachB.idL, best.j + 1);
			bR = this.growIds(reachB.idR, best.j + 1);
		}
		const moverIds = side === 0 ? aL : aR;
		if (split) {
			const junction = this.nextId++;
			(best.side === 0 ? bL : bR)[best.j + 1] = junction;
			(best.side === 0 ? bR : bL)[best.j + 1] = this.nextId++;
			const fresh = this.sectionLerp(reachB.samples[best.j], reachB.samples[best.j + 1], best.t);
			fresh.x = (candB.leftX[best.j + 1] + candB.rightX[best.j + 1]) * 0.5;
			fresh.y = (candB.leftY[best.j + 1] + candB.rightY[best.j + 1]) * 0.5;
			reachB.samples.splice(best.j + 1, 0, fresh);
			moverIds[station] = junction;
		} else {
			const edgeIds = best.side === 0 ? reachB.idL : reachB.idR;
			moverIds[station] = edgeIds[best.t === 0 ? best.j : best.j + 1];
		}
		reachA.idL = aL;
		reachA.idR = aR;
		if (split) {
			reachB.idL = bL;
			reachB.idR = bR;
		}
		const section = reachA.samples[station];
		section.x = (candA.leftX[station] + candA.rightX[station]) * 0.5;
		section.y = (candA.leftY[station] + candA.rightY[station]) * 0.5;
	},

	// transactional node-on-edge weld across the whole shore set: validate copied loops,
	// then commit arrays, ids and sections of both the mover and the edge reach
	weld(reachIndex, side, station, tolerance) {
		const out = this.weldResult;
		if (!this.weldCacheActive) this.weldMove = this.weldSlack;
		out.applied = false;
		out.reason = '';
		out.snapped = false;
		out.split = false;
		const list = this.current ? this.current.reaches : null;
		const reachA = list && reachIndex >= 0 && reachIndex < list.length ? list[reachIndex] : null;
		if (!reachA) {
			out.reason = 'missing';
			return out;
		}
		if (!reachA.idL || !reachA.idR || !reachA.samples) {
			out.reason = 'unidentified';
			return out;
		}
		if ((side !== 0 && side !== 1) || station <= 0 || station >= reachA.n - 1) {
			out.reason = 'pinned';
			return out;
		}
		const ids = side === 0 ? reachA.idL : reachA.idR;
		const id = ids[station];
		if (this.cornerId(reachA, id) || this.occurrences(reachA, id) > 1) {
			out.reason = 'pinned';
			return out;
		}
		const xs = side === 0 ? reachA.leftX : reachA.rightX;
		const ys = side === 0 ? reachA.leftY : reachA.rightY;
		const px = xs[station];
		const py = ys[station];
		const tol = tolerance > 0 ? tolerance : this.WELD;
		const best = this.best;
		best.distSq = Infinity;
		best.trueDistSq = Infinity;
		// Only foreign reaches are candidates: a reach never welds to itself. A split
		// there would copy one junction into two indices of a single chain and pin the
		// spike between them behind the shared id; opposite banks of one reach would
		// seal the through-flow. Self-crossings belong to the sweep.
		for (let r = 0; r < list.length; r++) {
			if (r === reachIndex) continue;
			this.scanEdges(list[r], r, 0, -1, -1, px, py, tol, best);
			this.scanEdges(list[r], r, 1, -1, -1, px, py, tol, best);
		}
		// farness is the true nearest distance, tracked beside the in-tolerance best: a
		// station beyond WELD + slack stays beyond WELD until bank motion closes the slack
		const sample = reachA.samples && reachA.samples[station];
		if (sample && this.weldCacheActive) {
			if (side === 0) sample.weldFarL = best.trueDistSq > (tol + this.weldSlack) ** 2;
			else sample.weldFarR = best.trueDistSq > (tol + this.weldSlack) ** 2;
		}
		if (!(best.distSq < Infinity)) {
			out.reason = 'no-contact';
			return out;
		}
		const reachB = list[best.r];
		const split = !best.endpoint;
		const edgeIds = best.side === 0 ? reachB.idL : reachB.idR;
		// a snap whose mover already shares the target id is topology-complete: when
		// geometry already sits on the contact point, re-applying it would spin the
		// pass guard while ids and geometry stay put. But evolution slides welded
		// pairs apart and no other pass puts them back — the seam opens into an
		// outline gap — so a drifted pair falls through and re-applies the snap
		if (!split && edgeIds && ids[station] === edgeIds[best.t === 0 ? best.j : best.j + 1] &&
			Math.abs(px - best.x) < 1e-9 && Math.abs(py - best.y) < 1e-9) {
			out.reason = 'unchanged';
			return out;
		}
		// a hit that lands on a station this bank already carries would twin it: the
		// loop that forms is fenced by shared-id protection and no fold can heal it,
		// so a seam run lying on its own foreign edge refuses — the contact stays
		// geometric and the fold pass merges the redundancy instead
		const floor = RIVER.SAMPLE_SPACING * 0.125;
		for (let k = 0; k < reachA.n; k++) {
			if (k >= station - 1 && k <= station + 1) continue;
			const dx = xs[k] - best.x;
			const dy = ys[k] - best.y;
			if (dx * dx + dy * dy < floor * floor) {
				out.reason = 'carried';
				return out;
			}
		}
		if (!split && edgeIds) {
			const adopt = edgeIds[best.t === 0 ? best.j : best.j + 1];
			for (let k = 0; k < reachA.n; k++) {
				if (k === station) continue;
				if (reachA.idL[k] === adopt || reachA.idR[k] === adopt) {
					out.reason = 'carried';
					return out;
				}
			}
		}
		const candA = this.cloneGeometry(reachA);
		const candB = split ? this.cloneGeometry(reachB) : null;
		if (split) {
			this.insertStation(candB, best.side, best.j, best.t, best.x, best.y);
			candB.idL = this.growIds(candB.idL, best.j + 1);
			candB.idR = this.growIds(candB.idR, best.j + 1);
			// This node only becomes shared if the weld commits; keep it explicitly
			// unpinned while validating the candidate's newly inserted cross-section.
			candB.idL[best.j + 1] = -1;
			candB.idR[best.j + 1] = -1;
		}
		const cx = side === 0 ? candA.leftX : candA.rightX;
		const cy = side === 0 ? candA.leftY : candA.rightY;
		cx[station] = best.x;
		cy[station] = best.y;
		// a mover or fresh station inside a neighbour's arc-grid floor would feed the
		// normalizer noise tangents and freeze the reach at every gain
		const bx = split ? (best.side === 0 ? candB.leftX : candB.rightX) : null;
		const by = split ? (best.side === 0 ? candB.leftY : candB.rightY) : null;
		if (this.tight(cx, cy, station) || (split && this.tight(bx, by, best.j + 1))) {
			out.reason = 'tight';
			return out;
		}
		const reason = this.validateCand(reachA, candA, false) ||
			this.validateCand(reachB, candB || reachB, split);
		if (reason) {
			out.reason = 'rejected-' + reason;
			return out;
		}
		// a snap that folds its own bank past the reversal threshold would freeze
		// behind the shared id the weld donates — no fold may consume it later, so
		// the contact stays unshared until the fold pass straightens the bank
		if (this.newKink(reachA, candA) >= 0) {
			out.reason = 'rejected-kink';
			return out;
		}
		this.applyWeld(reachA, reachB, candA, candB, side, station, best, split);
		this.weldMove = this.weldSlack;
		out.applied = true;
		out.reason = 'ok';
		out.snapped = !split;
		out.split = split;
		return out;
	},

	// one weld per restart: splits shift every downstream index, so the scan begins again.
	// a partial scan skips far stations: bank motion since the last full scan is bounded by
	// weldMove, so a station measured beyond WELD + slack cannot have closed to WELD yet
	weldPass(tolerance) {
		let total = 0;
		const list = this.current ? this.current.reaches : [];
		const tol = tolerance > 0 ? tolerance : this.WELD;
		if (tol !== this.weldTolerance) this.weldMove = this.weldSlack;
		this.weldTolerance = tol;
		this.weldMove += this.weldStepMax;
		this.weldStepMax = 0;
		for (let guard = 0; guard < 32; guard++) {
			const full = this.weldMove > this.weldSlack * 0.5;
			let applied = false;
			scan:
			for (let r = 0; r < list.length; r++) {
				const reach = list[r];
				const n = reach.n;
				const samples = reach.samples;
				for (let side = 0; side < 2; side++) {
					for (let station = 1; station < n - 1; station++) {
						if (!full && samples && (side === 0 ? samples[station].weldFarL : samples[station].weldFarR)) continue;
						this.weldCacheActive = true;
						const result = this.weld(r, side, station, tolerance);
						this.weldCacheActive = false;
						if (!result.applied) continue;
						total++;
						applied = true;
						this.weldMove = this.weldSlack;
						break scan;
					}
				}
			}
			if (full && !applied) this.weldMove = 0;
			if (!applied) break;
		}
		return total;
	},

	// Fable's length adaptation on the paired grid: a bank span outside [0.5, 1.5] x
	// SAMPLE_SPACING splits at a bounded four-point midpoint or folds a station away —
	// never re-splitting an edge this pass created (split and fold would chase each
	// other), never an endpoint or a shared junction node, and never a fold that would
	// leave either bank's chord over the long bound
	spacingPass() {
		const list = this.current ? this.current.reaches : [];
		let total = 0;
		for (let r = 0; r < list.length; r++) total += this.spaceReach(list[r]);
		if (total) this.weldMove = this.weldSlack;
		return total;
	},

	// the half-span a split must leave behind: the fold floor plus a margin, so FP
	// noise on the measured half cannot land it back under the fold threshold and
	// make fold undo the split next pass
	halfFloor() {
		return RIVER.SAMPLE_SPACING * 0.5 * 1.05;
	},

	spaceReach(reach) {
		if (!reach.idL || !reach.idR || !reach.samples || reach.n < 3) return 0;
		const lo = RIVER.SAMPLE_SPACING * 0.5;
		const hi = RIVER.SAMPLE_SPACING * 1.5;
		const cap = reach.n * 4 + 64;
		let ops = 0;
		let i = 0;
		while (i + 1 < reach.n && ops < cap) {
			// squareBanks' rotation slides the two banks in opposite along-arc
			// directions every accepted step: the stretch side splits, the
			// squeeze side folds, and splits win the parity — n climbed 59 ->
			// 290 by step 15000 and every O(n) check paid for it. Fold the
			// longest pair while the count runs away; it is >= 2*lo by the
			// trigger (or skipped), so its halves stay above lo and this never
			// starts a fold-undo chase
			if (reach.n > this.CAP_N) {
				let bi = -1;
				let bmax = -1;
				for (let k = 0; k + 1 < reach.n; k++) {
					const m = Math.max(this.bankSpan(reach.leftX, reach.leftY, k),
						this.bankSpan(reach.rightX, reach.rightY, k));
					if (m > bmax) {
						bmax = m;
						bi = k;
					}
				}
				if (bi >= 0 && bmax >= 2 * lo && this.spaceFold(reach, bi)) {
					ops++;
					if (bi < i) i--;
					continue;
				}
			}
			const l = this.bankSpan(reach.leftX, reach.leftY, i);
			const r = this.bankSpan(reach.rightX, reach.rightY, i);
			// the split clamps each bank's half-span above the fold floor, so even a
			// sheared pair is safe to refine here: the follow-up fold cannot immediately
			// undo the split. Allowing this also lets folds heal weld-placed sub-lo edges.
			if (Math.max(l, r) > hi && this.spaceSplit(reach, i)) {
				// both edges the split creates are stepped over: they may split only next pass
				ops++;
				i += 2;
				continue;
			}
			if (Math.min(l, r) < lo || this.reversed(reach, i) || this.reversed(reach, i + 1)) {
				// the cursor never moves backwards: a merge left behind by an earlier fold
				// waits for the next pass, and edges this pass created stay behind it
				if (this.spaceFold(reach, i)) ops++;
				else i++;
			} else i++;
		}
		return ops;
	},

	// a reversal turn is a hairpin tip whose spans can sit inside the [min, max] band,
	// so span tests alone never fold it away — a bank hairpins on its own when a weld
	// drags a corner out of the run and the section line never shows it
	reversed(reach, k) {
		if (RIVER.foldable(reach.samples, k) > 2) return true;
		return this.bankReversed(reach.leftX, reach.leftY, k) ||
			this.bankReversed(reach.rightX, reach.rightY, k);
	},

	// a bank edge pair turning past a right angle: free banks never turn that far
	// on their own (junction corners are shared knots), and the outline probe slips
	// under anything sharper, so both the fold and the weld guard use this line
	bankReversed(xs, ys, k) {
		if (k <= 0 || k + 1 >= xs.length) return false;
		const ax = xs[k] - xs[k - 1];
		const ay = ys[k] - ys[k - 1];
		const bx = xs[k + 1] - xs[k];
		const by = ys[k + 1] - ys[k];
		if ((ax * ax + ay * ay) < 1e-18 || (bx * bx + by * by) < 1e-18) return false;
		return ax * bx + ay * by < 0;
	},

	// first station where the candidate folds a bank back and the original did not;
	// index-aligned only, so it pairs with validateCand's non-split path
	newKink(original, cand) {
		const n = cand.leftX.length;
		let k = this.kinkSide(original.leftX, original.leftY, cand.leftX, cand.leftY, n);
		return k >= 0 ? k : this.kinkSide(original.rightX, original.rightY, cand.rightX, cand.rightY, n);
	},

	kinkSide(ox, oy, cx, cy, n) {
		for (let k = 1; k + 1 < n; k++) {
			if (this.bankReversed(cx, cy, k) && !this.bankReversed(ox, oy, k)) return k;
		}
		return -1;
	},

	bankSpan(xs, ys, i) {
		return Math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i]);
	},

	// clone banks, ids and the section array for a validate-then-commit topology op
	spaceClone(reach) {
		return {
			leftX: Float64Array.from(reach.leftX),
			leftY: Float64Array.from(reach.leftY),
			rightX: Float64Array.from(reach.rightX),
			rightY: Float64Array.from(reach.rightY),
			idL: Int32Array.from(reach.idL),
			idR: Int32Array.from(reach.idR),
			samples: reach.samples.slice(),
			seam: !!reach.seam,
			n: reach.n,
		};
	},

	// paired-array structure and the pinned source/map-exit cross-sections: the base
	// candidate check both topology passes share
	candOk(original, cand) {
		if (cand.leftX.length !== cand.rightX.length || cand.leftX.length !== cand.samples.length) return false;
		if (cand.n !== cand.leftX.length || cand.n < 3) return false;
		if (cand.idL.length !== cand.n || cand.idR.length !== cand.n) return false;
		const last = cand.n - 1;
		const end = original.n - 1;
		return cand.leftX[0] === original.leftX[0] && cand.leftY[0] === original.leftY[0] &&
			cand.rightX[0] === original.rightX[0] && cand.rightY[0] === original.rightY[0] &&
			cand.leftX[last] === original.leftX[end] && cand.leftY[last] === original.leftY[end] &&
			cand.rightX[last] === original.rightX[end] && cand.rightY[last] === original.rightY[end];
	},

	spacingOk(original, cand) {
		if (!this.candOk(original, cand)) return false;
		// the same buffer as evolution: spacing must not create a pair inside
		// [WELD*0.5, SELF_EPS) either — candidateOk would then refuse every
		// later step that inherits it and the reach freezes with no way back
		// (the pinch test's 0.3998 neck). Folds whose chord lands in the
		// buffer fail here and retry next pass; CAP_N keeps the station count
		// bounded regardless
		return !this.crosses(cand, this.SELF_EPS) && (!this.pinched(cand) || this.pinched(original));
	},

	applySpace(reach, cand) {
		this.applyGeometry(reach, cand);
		reach.idL = cand.idL;
		reach.idR = cand.idR;
		reach.samples = cand.samples;
	},

	spaceSplit(reach, i) {
		// A midpoint split cannot repair a bank shorter than two fold floors:
		// one of its halves would remain short and the next fold would undo it.
		const floor = this.halfFloor();
		const minLen = Math.min(this.bankSpan(reach.leftX, reach.leftY, i),
			this.bankSpan(reach.rightX, reach.rightY, i));
		if (minLen < 2 * floor) return false;
		const cand = this.spaceClone(reach);
		const a = cand.samples[i];
		const b = cand.samples[i + 1];
		const la = a.load;
		const lb = b.load;
		const bx = b.x - a.x;
		const by = b.y - a.y;
		const len2 = bx * bx + by * by;
		RIVER.splitSpan(cand.samples, i);
		// both banks insert at the new section's own parameter: inserting each bank at
		// its independently curved midpoint tilts the cross-section, the squaring pass
		// then straightens it by squeezing a neighbour span under the fold floor and
		// the fold undoes this split. The clamp keeps both bank halves above that floor
		const sec = cand.samples[i + 1];
		const tMin = Math.min(0.5, floor / minLen);
		const t = len2 > 0
			? Math.min(1 - tMin, Math.max(tMin, ((sec.x - a.x) * bx + (sec.y - a.y) * by) / len2))
			: 0.5;
		const n = cand.n;
		const leftX = new Float64Array(n + 1);
		const leftY = new Float64Array(n + 1);
		const rightX = new Float64Array(n + 1);
		const rightY = new Float64Array(n + 1);
		leftX.set(cand.leftX.subarray(0, i + 1));
		leftY.set(cand.leftY.subarray(0, i + 1));
		leftX.set(cand.leftX.subarray(i + 1), i + 2);
		leftY.set(cand.leftY.subarray(i + 1), i + 2);
		rightX.set(cand.rightX.subarray(0, i + 1));
		rightY.set(cand.rightY.subarray(0, i + 1));
		rightX.set(cand.rightX.subarray(i + 1), i + 2);
		rightY.set(cand.rightY.subarray(i + 1), i + 2);
		leftX[i + 1] = cand.leftX[i] + (cand.leftX[i + 1] - cand.leftX[i]) * t;
		leftY[i + 1] = cand.leftY[i] + (cand.leftY[i + 1] - cand.leftY[i]) * t;
		rightX[i + 1] = cand.rightX[i] + (cand.rightX[i + 1] - cand.rightX[i]) * t;
		rightY[i + 1] = cand.rightY[i] + (cand.rightY[i + 1] - cand.rightY[i]) * t;
		cand.leftX = leftX;
		cand.leftY = leftY;
		cand.rightX = rightX;
		cand.rightY = rightY;
		cand.idL = this.growIds(cand.idL, i + 1);
		cand.idR = this.growIds(cand.idR, i + 1);
		cand.idL[i + 1] = this.nextId++;
		cand.idR[i + 1] = this.nextId++;
		cand.n = n + 1;
		if (!this.spacingOk(reach, cand)) {
			a.load = la;
			b.load = lb;
			return false;
		}
		this.applySpace(reach, cand);
		return true;
	},

	spanAcross(xs, ys, a, b) {
		return Math.hypot(xs[b] - xs[a], ys[b] - ys[a]);
	},

	// a station whose node id appears anywhere else in the shore set is a junction node:
	// length adaptation may not consume it — the protection RIVER.foldable gives joints
	sharedNode(reach, k) {
		return this.idShared(reach.idL[k], reach, 0, k) || this.idShared(reach.idR[k], reach, 1, k);
	},

	// one side of a station is a junction node when its id appears elsewhere
	sideShared(reach, side, k) {
		const ids = side === 0 ? reach.idL : reach.idR;
		return this.idShared(ids[k], reach, side, k);
	},

	idShared(id, skipReach, skipSide, skipStation) {
		const list = this.current ? this.current.reaches : [];
		for (let r = 0; r < list.length; r++) {
			const other = list[r];
			if (!other.idL) continue;
			for (let side = 0; side < 2; side++) {
				const ids = side === 0 ? other.idL : other.idR;
				for (let i = 0; i < ids.length; i++) {
					if (ids[i] !== id) continue;
					if (other === skipReach && side === skipSide && i === skipStation) continue;
					return true;
				}
			}
		}
		return false;
	},

	omitStation(cand, at, count) {
		const n = cand.n;
		const keep = n - count;
		const leftX = new Float64Array(keep);
		const leftY = new Float64Array(keep);
		const rightX = new Float64Array(keep);
		const rightY = new Float64Array(keep);
		leftX.set(cand.leftX.subarray(0, at));
		leftY.set(cand.leftY.subarray(0, at));
		leftX.set(cand.leftX.subarray(at + count), at);
		leftY.set(cand.leftY.subarray(at + count), at);
		rightX.set(cand.rightX.subarray(0, at));
		rightY.set(cand.rightY.subarray(0, at));
		rightX.set(cand.rightX.subarray(at + count), at);
		rightY.set(cand.rightY.subarray(at + count), at);
		cand.leftX = leftX;
		cand.leftY = leftY;
		cand.rightX = rightX;
		cand.rightY = rightY;
		const idL = new Int32Array(keep);
		const idR = new Int32Array(keep);
		idL.set(cand.idL.subarray(0, at));
		idL.set(cand.idL.subarray(at + count), at);
		idR.set(cand.idR.subarray(0, at));
		idR.set(cand.idR.subarray(at + count), at);
		cand.idL = idL;
		cand.idR = idR;
		cand.n = keep;
	},

	// fold one station of a short span away: never an endpoint. A merge chord over
	// the long bound is allowed — the split's half-floor clamp makes the follow-up
	// split safe (no chase), and it lets folds heal weld-placed sub-lo edges beside
	// a protected junction station (the non-shared neighbour is the only foldable
	// side there). Junction ids never orphan and junctions never move: the
	// survivor's side slides onto the dropped position and keeps the id — its own,
	// the dropped one (adopted), or the merge of both when two junctions sit at one
	// point (coincident same-side pairs, the fold-up of a crossing lens). When the
	// survivors already share a node id and neither consumed station is a junction,
	// the pair fuses instead — the surviving side labels and position carry the
	// shared node
	spaceFold(reach, i) {
		const n = reach.n;
		if (n < 3 || i + 1 >= n) return false;
		let drop = -1;
		let bestSpan = Infinity;
		let bestTurn = Infinity;
		for (let k = i; k <= i + 1; k++) {
			const turn = RIVER.foldable(reach.samples, k);
			if (turn < 0) continue;
			const ml = this.spanAcross(reach.leftX, reach.leftY, k - 1, k + 1);
			const mr = this.spanAcross(reach.rightX, reach.rightY, k - 1, k + 1);
			if (!(ml >= 0) || !(mr >= 0)) continue;
			const fuse = reach.idL[k - 1] === reach.idL[k + 1] || reach.idR[k - 1] === reach.idR[k + 1];
			if (fuse) {
				// the lobe fuses away with its far station — only as a fuse: a plain
				// drop would leave the survivors' shared id on a self-loop edge
				if (this.sharedNode(reach, k)) continue;
				if (k + 1 >= n - 1) continue;
				if (!this.fuseSafe(reach, k)) continue;
			} else if (!this.dropSafe(reach, k, k === i ? i + 1 : i)) continue;
			const merged = ml > mr ? ml : mr;
			if (merged < bestSpan - 1e-9 || (merged <= bestSpan + 1e-9 && turn < bestTurn)) {
				drop = k;
				bestSpan = merged;
				bestTurn = turn;
			}
		}
		if (drop < 0) return false;
		const surv = drop === i ? i + 1 : i;
		const fuse = reach.idL[drop - 1] === reach.idL[drop + 1] || reach.idR[drop - 1] === reach.idR[drop + 1];
		const cand = this.spaceClone(reach);
		this.omitStation(cand, drop, fuse ? 2 : 1);
		cand.samples.splice(drop, 1);
		if (fuse) cand.samples.splice(drop, 1);
		// junction ids survive the fold and the junction never moves: the survivor's
		// side slides onto the dropped position and keeps the id — its own, the
		// dropped one adopted over an unshared side, or the merge of both when the
		// survivor's side is busy (two junctions at one point are one junction; the
		// remap runs after commit so the folded reach keeps the merge)
		const merges = [];
		if (!fuse) {
			const at = surv > drop ? surv - 1 : surv;
			for (let s = 0; s < 2; s++) {
				if (!this.sideShared(reach, s, drop)) continue;
				const dropIds = s === 0 ? reach.idL : reach.idR;
				const survIds = s === 0 ? reach.idL : reach.idR;
				const xs = s === 0 ? cand.leftX : cand.rightX;
				const ys = s === 0 ? cand.leftY : cand.rightY;
				xs[at] = (s === 0 ? reach.leftX : reach.rightX)[drop];
				ys[at] = (s === 0 ? reach.leftY : reach.rightY)[drop];
				if (dropIds[drop] === survIds[surv]) continue;
				if (this.sideShared(reach, s, surv)) {
					merges.push([dropIds[drop], survIds[surv]]);
				} else {
					(s === 0 ? cand.idL : cand.idR)[at] = dropIds[drop];
				}
			}
		}
		if (!this.spacingOk(reach, cand)) return false;
		// the load leaves with the consumed stations, split by arc ratio across the survivors
		RIVER.dropStation(reach.samples, drop);
		if (fuse) RIVER.dropStation(reach.samples, drop);
		this.applySpace(reach, cand);
		for (let m = 0; m < merges.length; m++) this.remapId(merges[m][0], merges[m][1]);
		return true;
	},

	// a station may fold only with every junction id it carries still in play after:
	// the survivor's side keeps the id — its own, the dropped one, or the merge of
	// both when the two carry different junctions at one point — and slides onto the
	// dropped position so the junction never moves and its welded partners stay
	// coincident. Beyond WELD the slide would shear the section too far, and an
	// endpoint survivor may never move or lose its corner id: those folds wait
	dropSafe(reach, drop, surv) {
		if (!this.sharedNode(reach, drop)) return true;
		if (surv <= 0 || surv >= reach.n - 1) return false;
		for (let s = 0; s < 2; s++) {
			if (!this.sideShared(reach, s, drop)) continue;
			const xs = s === 0 ? reach.leftX : reach.rightX;
			const ys = s === 0 ? reach.leftY : reach.rightY;
			if (Math.hypot(xs[drop] - xs[surv], ys[drop] - ys[surv]) > this.WELD) return false;
		}
		return true;
	},

	// a fuse consumes the dropped station and its far neighbour: every shared id
	// they carry must already sit on a survivor within WELD, so the welded partner
	// re-snaps instead of dangling. A blocked fuse just leaves the lobe for a
	// later pass — adoption never rewrites a survivor the lobe needs
	fuseSafe(reach, drop) {
		for (let c = drop; c <= drop + 1; c++) {
			if (!this.sharedNode(reach, c)) continue;
			for (let s = 0; s < 2; s++) {
				if (!this.sideShared(reach, s, c)) continue;
				const ids = s === 0 ? reach.idL : reach.idR;
				const xs = s === 0 ? reach.leftX : reach.rightX;
				const ys = s === 0 ? reach.leftY : reach.rightY;
				let ok = false;
				for (let w = drop - 1; w <= drop + 2; w += 3) {
					if (w < 0 || w >= reach.n) continue;
					if (ids[w] !== ids[c]) continue;
					if (Math.hypot(xs[c] - xs[w], ys[c] - ys[w]) <= this.WELD) { ok = true; break; }
				}
				if (!ok) return false;
			}
		}
		return true;
	},

	// segment-crossing sweep scratch: pooled segment arrays, a bucket grid of pooled
	// index lists, the per-pass skip set and one reusable hit record
	sweepCap: 0,
	sweepX1: new Float64Array(0),
	sweepY1: new Float64Array(0),
	sweepX2: new Float64Array(0),
	sweepY2: new Float64Array(0),
	sweepR: new Int32Array(0),
	sweepS: new Int32Array(0),
	sweepJ: new Int32Array(0),
	sweepIdA: new Int32Array(0),
	sweepIdB: new Int32Array(0),
	sweepBuckets: new Map(),
	sweepPool: [],
	sweepSkip: new Set(),
	sweepHit: { r1: 0, s1: 0, j1: 0, t1: 0, r2: 0, s2: 0, j2: 0, t2: 0, x: 0, y: 0, key: '' },

	ensureSweep(count) {
		if (this.sweepCap >= count) return;
		let cap = this.sweepCap || 512;
		while (cap < count) cap *= 2;
		this.sweepX1 = new Float64Array(cap);
		this.sweepY1 = new Float64Array(cap);
		this.sweepX2 = new Float64Array(cap);
		this.sweepY2 = new Float64Array(cap);
		this.sweepR = new Int32Array(cap);
		this.sweepS = new Int32Array(cap);
		this.sweepJ = new Int32Array(cap);
		this.sweepIdA = new Int32Array(cap);
		this.sweepIdB = new Int32Array(cap);
		this.sweepMouth = new Uint8Array(cap);
		this.sweepCap = cap;
	},

	// the crossing sweep: a spatial grid of buckets around every bank segment finds proper
	// crossings — pairs sharing a node and wall-to-wall contact are skipped, endpoint hits
	// belong to the node-on-edge weld — then both edges split at the intersection and the
	// two new nodes merge into one shared id: a crossing becomes a junction, not an overpass
	sweepPass() {
		const list = this.current ? this.current.reaches : [];
		const skip = this.sweepSkip;
		skip.clear();
		let total = 0;
		for (let guard = 0; guard < 64; guard++) {
			const hit = this.findCrossing(list);
			if (!hit) break;
			const done = hit.m1 || hit.m2
				? this.resolveMouth(list, hit)
				: this.resolveCrossing(list, hit);
			if (done) total++;
			else skip.add(hit.key);
		}
		if (total) this.weldMove = this.weldSlack;
		return total;
	},

	findCrossing(list) {
		let count = 0;
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (!reach.idL || !reach.idR || !reach.samples || reach.n < 2) continue;
			this.ensureSweep(count + 2 * (reach.n - 1) + 2);
			for (let side = 0; side < 2; side++) {
				const xs = side === 0 ? reach.leftX : reach.rightX;
				const ys = side === 0 ? reach.leftY : reach.rightY;
				const ids = side === 0 ? reach.idL : reach.idR;
				for (let j = 0; j < reach.n - 1; j++) {
					this.sweepX1[count] = xs[j];
					this.sweepY1[count] = ys[j];
					this.sweepX2[count] = xs[j + 1];
					this.sweepY2[count] = ys[j + 1];
					this.sweepR[count] = r;
					this.sweepS[count] = side;
					this.sweepJ[count] = j;
					this.sweepMouth[count] = 0;
					this.sweepIdA[count] = ids[j];
					this.sweepIdB[count] = ids[j + 1];
					count++;
				}
			}
			// closed source seams have no source/outlet chord; their two bank chains
			// are separate cycles and the duplicated endpoint carries the closure
			if (reach.seam) continue;
			this.sweepX1[count] = reach.rightX[0];
			this.sweepY1[count] = reach.rightY[0];
			this.sweepX2[count] = reach.leftX[0];
			this.sweepY2[count] = reach.leftY[0];
			this.sweepR[count] = r;
			this.sweepS[count] = 0;
			this.sweepJ[count] = 0;
			this.sweepMouth[count] = 1;
			this.sweepIdA[count] = reach.idR[0];
			this.sweepIdB[count] = reach.idL[0];
			count++;
			this.sweepX1[count] = reach.leftX[reach.n - 1];
			this.sweepY1[count] = reach.leftY[reach.n - 1];
			this.sweepX2[count] = reach.rightX[reach.n - 1];
			this.sweepY2[count] = reach.rightY[reach.n - 1];
			this.sweepR[count] = r;
			this.sweepS[count] = 0;
			this.sweepJ[count] = reach.n - 1;
			this.sweepMouth[count] = 1;
			this.sweepIdA[count] = reach.idL[reach.n - 1];
			this.sweepIdB[count] = reach.idR[reach.n - 1];
			count++;
		}
		const cell = RIVER.SAMPLE_SPACING * 2;
		const buckets = this.sweepBuckets;
		const pool = this.sweepPool;
		buckets.forEach((arr) => {
			arr.length = 0;
			pool.push(arr);
		});
		buckets.clear();
		for (let i = 0; i < count; i++) {
			const cx0 = Math.floor(Math.min(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy0 = Math.floor(Math.min(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			const cx1 = Math.floor(Math.max(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy1 = Math.floor(Math.max(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			for (let cy = cy0; cy <= cy1; cy++) {
				for (let cx = cx0; cx <= cx1; cx++) {
					const key = cy * 1024 + cx;
					let arr = buckets.get(key);
					if (!arr) {
						arr = pool.pop() || [];
						buckets.set(key, arr);
					}
					arr.push(i);
				}
			}
		}
		const hit = this.sweepHit;
		for (let i = 0; i < count; i++) {
			const cx0 = Math.floor(Math.min(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy0 = Math.floor(Math.min(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			const cx1 = Math.floor(Math.max(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy1 = Math.floor(Math.max(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			for (let cy = cy0; cy <= cy1; cy++) {
				for (let cx = cx0; cx <= cx1; cx++) {
					const arr = buckets.get(cy * 1024 + cx);
					if (!arr) continue;
					for (let n = 0; n < arr.length; n++) {
						const j = arr[n];
						if (j <= i) continue;
						const aA = this.sweepIdA[i];
						const aB = this.sweepIdB[i];
						const bA = this.sweepIdA[j];
						const bB = this.sweepIdB[j];
						const ax = this.sweepX1[i];
						const ay = this.sweepY1[i];
						const px = this.sweepX2[i] - ax;
						const py = this.sweepY2[i] - ay;
						const cx2 = this.sweepX1[j];
						const cy2 = this.sweepY1[j];
						const qx = this.sweepX2[j] - cx2;
						const qy = this.sweepY2[j] - cy2;
						const d = px * qy - py * qx;
						// parallel segments are wall-to-wall contact, not a crossing
						if (!(Math.abs(d) > 1e-12)) continue;
						const ex = cx2 - ax;
						const ey = cy2 - ay;
						const t = (ex * qy - ey * qx) / d;
						if (!(t > 1e-9 && t < 1 - 1e-9)) continue;
						const u = (ex * py - ey * px) / d;
						if (!(u > 1e-9 && u < 1 - 1e-9)) continue;
						const k1 = aA < aB ? aA + '_' + aB : aB + '_' + aA;
						const k2 = bA < bB ? bA + '_' + bB : bB + '_' + bA;
						const key = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1;
						if (this.sweepSkip.has(key)) continue;
					hit.r1 = this.sweepR[i];
					hit.s1 = this.sweepS[i];
					hit.j1 = this.sweepJ[i];
					hit.t1 = t;
					hit.m1 = this.sweepMouth[i] === 1;
					hit.r2 = this.sweepR[j];
					hit.s2 = this.sweepS[j];
					hit.j2 = this.sweepJ[j];
					hit.t2 = u;
					hit.m2 = this.sweepMouth[j] === 1;
					hit.x = ax + px * t;
					hit.y = ay + py * t;
					hit.key = key;
					return hit;
					}
				}
			}
		}
		return null;
	},

	// both edges split at the intersection and the fresh nodes share one junction id;
	// a same-reach pair is frame-adjusted because the first insert shifts the paired grid
	// the second one lands in. A split only subdivides edges in place, so the crossing set
	// is invariant — candidates are checked for structure and pinned ends, not for crossings,
	// which would deadlock a loop that still crosses somewhere else.
	resolveCrossing(list, hit) {
		const reachA = list[hit.r1];
		const reachB = list[hit.r2];
		if (!reachA || !reachB || !reachA.idL || !reachB.idL) return false;
		return reachA === reachB
			? this.resolveSelfCrossing(list, hit)
			: this.crossJunction(reachA, reachB, hit);
	},

	resolveSelfCrossing(list, hit) {
		const reachA = list[hit.r1];
		const reachB = list[hit.r2];
		if (!reachA || !reachB || !reachA.idL || !reachB.idL) return false;
		const same = reachA === reachB;
		const candA = this.spaceClone(reachA);
		const candB = same ? candA : this.spaceClone(reachB);
		this.insertStation(candA, hit.s1, hit.j1, hit.t1, hit.x, hit.y);
		let s2 = hit.s2;
		let j2 = hit.j2;
		let u2 = hit.t2;
		if (same) {
			if (s2 !== hit.s1 && j2 === hit.j1) {
				// both crossings sit on the same span: the first split subdivides the
				// second's edge, so re-express its parameter on the surviving halves
				if (u2 > hit.t1) {
					j2++;
					u2 = (u2 - hit.t1) / (1 - hit.t1);
				} else {
					u2 = u2 / hit.t1;
				}
			} else if (j2 > hit.j1) {
				j2++;
			}
		}
		const p1 = hit.j1 + 1;
		const p2 = j2 + 1;
		this.insertStation(candB, s2, j2, u2, hit.x, hit.y);
		const fresh1 = this.sectionLerp(reachA.samples[hit.j1], reachA.samples[hit.j1 + 1], hit.t1);
		candA.samples.splice(p1, 0, fresh1);
		const fresh2 = this.sectionLerp(reachB.samples[hit.j2], reachB.samples[hit.j2 + 1], hit.t2);
		candB.samples.splice(p2, 0, fresh2);
		const pos1 = same && p2 <= p1 ? p1 + 1 : p1;
		fresh1.x = (candA.leftX[pos1] + candA.rightX[pos1]) * 0.5;
		fresh1.y = (candA.leftY[pos1] + candA.rightY[pos1]) * 0.5;
		fresh2.x = (candB.leftX[p2] + candB.rightX[p2]) * 0.5;
		fresh2.y = (candB.leftY[p2] + candB.rightY[p2]) * 0.5;
		candA.idL = this.growIds(candA.idL, p1);
		candA.idR = this.growIds(candA.idR, p1);
		if (same) {
			candA.idL = this.growIds(candA.idL, p2);
			candA.idR = this.growIds(candA.idR, p2);
		} else {
			candB.idL = this.growIds(candB.idL, p2);
			candB.idR = this.growIds(candB.idR, p2);
		}
		if (!this.candOk(reachA, candA)) return false;
		if (!same && !this.candOk(reachB, candB)) return false;
		const junction = this.nextId++;
		const aCross = hit.s1 === 0 ? candA.idL : candA.idR;
		const aOther = hit.s1 === 0 ? candA.idR : candA.idL;
		aCross[pos1] = junction;
		aOther[pos1] = this.nextId++;
		const bReach = same ? candA : candB;
		const bCross = hit.s2 === 0 ? bReach.idL : bReach.idR;
		const bOther = hit.s2 === 0 ? bReach.idR : bReach.idL;
		bCross[p2] = junction;
		bOther[p2] = this.nextId++;
		this.applySpace(reachA, candA);
		if (!same) this.applySpace(reachB, candB);
		return true;
	},

	// cross-reach: each side splits at the parameter or pulls its near endpoint onto
	// the hit — a fresh station inside the arc-grid floor would pile the junction and
	// freeze the reach on noise tangents
	crossJunction(reachA, reachB, hit) {
		const candA = this.spaceClone(reachA);
		const candB = this.spaceClone(reachB);
		const planA = this.crossSide(candA, hit.s1, hit.j1, hit.t1, hit.x, hit.y);
		const planB = this.crossSide(candB, hit.s2, hit.j2, hit.t2, hit.x, hit.y);
		this.crossSection(reachA, candA, planA);
		this.crossSection(reachB, candB, planB);
		// a moved endpoint donates its own id so a knot's partner elsewhere stays shared
		const share = planA.moved ? planA.id : planB.moved ? planB.id : this.nextId++;
		this.crossIds(candA, planA, share);
		this.crossIds(candB, planB, share);
		if (!this.candOk(reachA, candA) || !this.candOk(reachB, candB)) return false;
		this.applySpace(reachA, candA);
		this.applySpace(reachB, candB);
		return true;
	},

	// split at the parameter unless the edge itself sits under the arc-grid floor or
	// the near endpoint is already tight with its outer neighbour — a second adjacent
	// split would stack three stations and feed the normalizer noise tangents; a
	// blocked split pulls the movable endpoint onto the hit instead
	crossSide(cand, side, j, t, hx, hy) {
		const xs = side === 0 ? cand.leftX : cand.rightX;
		const ys = side === 0 ? cand.leftY : cand.rightY;
		const span = Math.hypot(xs[j + 1] - xs[j], ys[j + 1] - ys[j]);
		const floor = RIVER.SAMPLE_SPACING * 0.125;
		const ep = t < 0.5 ? j : j + 1;
		const other = ep === j ? j - 1 : j + 2;
		const piece = Math.min(t, 1 - t) * span;
		const blocked = piece < floor && other > 0 && other < cand.n - 1 &&
			Math.hypot(xs[ep] - xs[other], ys[ep] - ys[other]) < floor;
		if (ep > 0 && ep < cand.n - 1 && (span < 2 * floor || blocked)) {
			xs[ep] = hx;
			ys[ep] = hy;
			return { at: ep, j, t, side, moved: true, id: (side === 0 ? cand.idL : cand.idR)[ep] };
		}
		this.insertStation(cand, side, j, t, hx, hy);
		return { at: j + 1, j, t, side, moved: false, id: 0 };
	},

	// an inserted split gains a lerped section; a moved endpoint carries its own
	crossSection(reach, cand, plan) {
		if (plan.moved) {
			const s = reach.samples[plan.at];
			s.x = (cand.leftX[plan.at] + cand.rightX[plan.at]) * 0.5;
			s.y = (cand.leftY[plan.at] + cand.rightY[plan.at]) * 0.5;
			return;
		}
		const fresh = this.sectionLerp(reach.samples[plan.j], reach.samples[plan.j + 1], plan.t);
		cand.samples.splice(plan.at, 0, fresh);
		fresh.x = (cand.leftX[plan.at] + cand.rightX[plan.at]) * 0.5;
		fresh.y = (cand.leftY[plan.at] + cand.rightY[plan.at]) * 0.5;
	},

	// both sides carry the shared id: an insert adopts the share and takes a new id
	// on the far bank, a moved endpoint just re-labels its crossing bank
	crossIds(cand, plan, share) {
		if (plan.moved) {
			(plan.side === 0 ? cand.idL : cand.idR)[plan.at] = share;
			return;
		}
		cand.idL = this.growIds(cand.idL, plan.at);
		cand.idR = this.growIds(cand.idR, plan.at);
		const cross = plan.side === 0 ? cand.idL : cand.idR;
		const other = plan.side === 0 ? cand.idR : cand.idL;
		cross[plan.at] = share;
		other[plan.at] = this.nextId++;
	},

	// a mouth chord is a fixed cross-section with no station to split, so only the
	// bank side takes the new station: its node lands on the mouth and the overpass
	// becomes a contact the weld can later share
	resolveMouth(list, hit) {
		if (hit.m1 && hit.m2) return false;
		const fromFirst = !!hit.m1;
		const reach = list[fromFirst ? hit.r2 : hit.r1];
		const side = fromFirst ? hit.s2 : hit.s1;
		const j = fromFirst ? hit.j2 : hit.j1;
		const t = fromFirst ? hit.t2 : hit.t1;
		if (!reach || !reach.idL || !reach.idR || !reach.samples) return false;
		// an in-zone node re-lands instead of stacking: bank motion drifts it off the
		// chord each step and the fold pass cannot consume the pile it would leave;
		// a refused re-landing still falls through to the fresh-station path
		const near = this.mouthNode(reach, side, hit);
		if (near >= 0 && this.relandMouth(reach, side, near, hit)) return true;
		const cand = this.spaceClone(reach);
		this.insertStation(cand, side, j, t, hit.x, hit.y);
		const fresh = this.sectionLerp(reach.samples[j], reach.samples[j + 1], t);
		cand.samples.splice(j + 1, 0, fresh);
		fresh.x = (cand.leftX[j + 1] + cand.rightX[j + 1]) * 0.5;
		fresh.y = (cand.leftY[j + 1] + cand.rightY[j + 1]) * 0.5;
		cand.idL = this.growIds(cand.idL, j + 1);
		cand.idR = this.growIds(cand.idR, j + 1);
		// growIds leaves its slot empty: an unassigned id reads as station 0 and fuses
		// the source corner into a face with every landed node
		cand.idL[j + 1] = this.nextId++;
		cand.idR[j + 1] = this.nextId++;
		if (this.tight(cand.leftX, cand.leftY, j + 1) ||
			this.tight(cand.rightX, cand.rightY, j + 1)) return false;
		if (!this.candOk(reach, cand)) return false;
		this.applySpace(reach, cand);
		return true;
	},

	// nearest interior station of the bank side inside the contact distance of the hit
	mouthNode(reach, side, hit) {
		const xs = side === 0 ? reach.leftX : reach.rightX;
		const ys = side === 0 ? reach.leftY : reach.rightY;
		let best = -1;
		let bestDist = this.WELD;
		for (let k = 1; k < reach.n - 1; k++) {
			const d = Math.hypot(xs[k] - hit.x, ys[k] - hit.y);
			if (d <= bestDist) {
				bestDist = d;
				best = k;
			}
		}
		return best;
	},

	// pull the resting node onto the fresh crossing point; its section follows the banks.
	// Refused when the pull would tighten a neighbour below the arc-grid floor or invert
	// its pair — both are gain-independent freezes the next evolution could never retry away
	relandMouth(reach, side, at, hit) {
		const cand = this.spaceClone(reach);
		const cx = side === 0 ? cand.leftX : cand.rightX;
		const cy = side === 0 ? cand.leftY : cand.rightY;
		cx[at] = hit.x;
		cy[at] = hit.y;
		if (this.tight(cx, cy, at)) return false;
		const s = reach.samples[at];
		const w = (cand.rightX[at] - cand.leftX[at]) * s.nx +
			(cand.rightY[at] - cand.leftY[at]) * s.ny;
		if (!(w > 0)) return false;
		// like the insert path, structure and ends only: a mouth contact must not
		// deadlock on an unrelated self-crossing the sweep has yet to resolve
		if (!this.candOk(reach, cand)) return false;
		this.applySpace(reach, cand);
		const section = reach.samples[at];
		section.x = (reach.leftX[at] + reach.rightX[at]) * 0.5;
		section.y = (reach.leftY[at] + reach.rightY[at]) * 0.5;
		return true;
	},

	// shared Q and sediment contracts on the paired sections; each reach's bank evolution is
	// a transaction, junction faces route the shared Q between welded reaches, the weld pass
	// reconciles the contacts every move can create, the length pass keeps every bank span
	// inside [min, max], and the crossing sweep turns strict crossings into shared junctions
	step(map, dt, options) {
		const opts = options || WATER.defaults;
		const out = this.stepResult;
		out.exported = 0;
		out.input = 0;
		out.recycled = 0;
		out.eroded = 0;
		out.deposited = 0;
		out.rejected = 0;
		out.faces = 0;
		out.junctionQ = 0;
		const list = this.current ? this.current.reaches : [];
		// junction dips are re-derived every step, so the waterline refresh sees clean qBase
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (reach.routeDips) reach.routeDips.length = 0;
			const samples = reach.samples;
			if (!samples || samples.length < 2) continue;
			RIVER.refresh(map, reach, reach.routeQ !== undefined);
		}
		this.buildShared();
		if (this.facesDirty) {
			SHOREFACES.extract(list, this.nextId, this.WELD);
			this.facesDirty = false;
		}
		const flux = SHOREFACES.route(list, this.WELD);
		out.faces = flux.faces;
		out.junctionQ = flux.q;
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			const samples = reach.samples;
			if (!samples || samples.length < 2) continue;
			if (!WATER.advectFlow(reach, dt)) LAW.updateReach(reach);
			const exported = WATER.advectReach(reach, dt);
			reach.lastExport = exported;
			out.input += WATER.sourceInput(reach, dt, opts.recycle, this.ledger);
			if (opts.recycle) {
				const feedOut = this.feedOut;
				feedOut.recycled = 0;
				WATER.feedSources(reach, exported, feedOut, this.ledger);
				out.recycled += feedOut.recycled;
				this.ledger.recycled += feedOut.recycled;
			} else {
				this.ledger.exported += exported;
			}
			out.exported += exported;
			this.evolveBanks(map, reach, dt, opts, out);
		}
		this.weldPass(this.WELD);
		// folds merge edges and pulls move stations: either can close a far station's gap,
		// so the next weld scan re-measures instead of trusting the cached farness
		this.spacingPass();
		this.sweepPass();
		if (list.length === 1 && out.rejected) this.reroutePinch(map, list[0]);
		return out;
	},

	pinchIndex(reach, floor = this.WELD * 0.5) {
		for (let i = 1; i < reach.n - 1; i++) {
			const dx = reach.rightX[i] - reach.leftX[i];
			const dy = reach.rightY[i] - reach.leftY[i];
			if (dx * dx + dy * dy >= floor * floor) continue;
			// a zero-width section at a welded bank is a valid contact, not a collapsed
			// reach; keep the dry bank history and let the shared node own the junction
			if (this.pinnedSide(reach, 0, i) || this.pinnedSide(reach, 1, i)) continue;
			return i;
		}
		return -1;
	},

	pinched(reach, floor = this.WELD * 0.5) {
		return this.pinchIndex(reach, floor) >= 0;
	},

	// An isolated blocked channel can avulse without deleting another reach's junction.
	// Trace live terrain without digging: subsequent bank exchange owns terrain and ledger edits.
	reroutePinch(map, reach) {
		if (reach.closed || !(reach.discharge > 0) || !this.pinched(reach, this.WELD)) return false;
		const source = reach.samples[0];
		const path = BED.trace(map, source.x, source.y);
		const samples = RIVER.samplePath(map, path, false);
		if (samples.length < 3) return false;
		samples[0].x = source.x;
		samples[0].y = source.y;
		CURVE.updateNormals(samples);
		const recovered = { samples, id: reach.id, discharge: reach.discharge, roughness: reach.roughness };
		let load = 0;
		let width = 0;
		for (const s of reach.samples) {
			load += s.load;
			width += s.w;
		}
		const firstId = this.nextId;
		width = Math.max(this.DRY_WIDTH, width / reach.n);
		for (let attempt = 0; attempt < 4; attempt++) {
			for (const s of samples) s.w = width;
			const pair = this.expandCurve(recovered, RIVER.SAMPLE_SPACING);
			if (pair && !this.pinched(pair) && !this.crosses(pair, this.SELF_EPS)) {
				for (const s of pair.samples) s.load = load / pair.n;
				this.current.reaches[0] = pair;
				this.facesDirty = true;
				this.edgeGrid.dirty = true;
				this.weldMove = this.weldSlack;
				return true;
			}
			this.nextId = firstId;
			width *= 0.5;
		}
		return false;
	},

	ensureSim(n) {
		const sim = this.sim;
		if (!sim.mat || sim.mat.length < n) {
			sim.mat = new Float64Array(n);
			sim.dep = new Float64Array(n);
			sim.dwL = new Float64Array(n);
			sim.dwR = new Float64Array(n);
			sim.dnL = new Float64Array(n);
			sim.dnR = new Float64Array(n);
		}
		return sim;
	},

	ensureBankScale(n) {
		if (!this.bankScale || this.bankScale.length < n) this.bankScale = new Float64Array(n);
		return this.bankScale;
	},

	// terrain shadow: heights and reserve swap to copies so a refused candidate never
	// leaves a carve or fill behind on the real map
	ensureShadow(map) {
		const size = map.heights.length;
		let sh = this.shadow;
		if (!sh || sh.heights.length !== size) {
			sh = this.shadow = { heights: new Float32Array(size), reserve: new Float32Array(size) };
		}
		return sh;
	},

	anyDelta(n) {
		const sim = this.sim;
		for (let i = 0; i < n; i++) {
			if (sim.mat[i] || sim.dep[i] || sim.dnL[i] || sim.dnR[i] || sim.dwL[i] || sim.dwR[i]) return true;
		}
		return false;
	},

	// one erosion+deposition pass over the paired sections against whatever terrain is
	// installed on the map: per-section amounts land in the sim scratch, never on the
	// reach, so every gain attempt starts from identical inputs
	simulate(map, reach, dnMax, step, opts, depositRate, gains, gain, bankScale) {
		const samples = reach.samples;
		const n = samples.length;
		const sim = this.ensureSim(n);
		sim.mat.fill(0);
		sim.dep.fill(0);
		sim.dwL.fill(0);
		sim.dwR.fill(0);
		sim.dnL.fill(0);
		sim.dnR.fill(0);
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			const localGain = gain * (bankScale ? bankScale[i] : 1);
			const drives = WATER.erosionDrives(sample, i, samples, gains, step, WATER.driveOut);
			let mat = 0;
			for (let side = 0; side < 2; side++) {
				const drive = side === 0 ? drives.driveL : drives.driveR;
				if (!(drive > 0)) continue;
				const bendSide = (side === 0 ? drives.kappa < 0 : drives.kappa > 0) ? drives.bendDrive : 0;
				const share = bendSide / drive;
				const fp = (side === 0 ? sample.fpOutL : sample.fpOutR) || sample.fp;
				const p = WATER.proposeSection(map, fp, sample.wl, sample.kappa, sample.speed, dnMax, step,
					opts.validate, sample, drive, drives.referenceCost);
				if (!(p.dn > 0)) continue;
				const dn = p.dn * localGain;
				const carved = WATER.carveSection(map, fp, sample.wl, dn);
				mat += carved.material;
				// only the visible cut widens the corridor; a virtual carve under the waterline does not
				const volume = drives.referenceCost > 0 ? carved.visible / drives.referenceCost : 0;
				if (side === 0) {
					sim.dwL[i] += volume;
					sim.dnL[i] += dn * share;
				} else {
					sim.dwR[i] += volume;
					sim.dnR[i] += dn * share;
				}
			}
			sim.mat[i] = mat;
			// the deposit intent reads the post-erosion load exactly like the shared step;
			// the augmentation rolls back below so a refused transaction leaves load untouched
			sample.load += mat;
		}
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			const localGain = gain * (bankScale ? bankScale[i] : 1);
			const pick = WATER.innerFootprints(sample, WATER.branch);
			const weights = WATER.branchWeights;
			const total = WATER.depositIntent(sample, i, samples, step, depositRate, WATER.intentOut).total;
			if (total > 0) {
				let shrinkL = 0;
				let shrinkR = 0;
				for (let b = 0; b < 2; b++) {
					const fp = pick[b];
					const budget = total * weights[b] * localGain;
					if (!fp || !(budget > 0)) continue;
					const res = WATER.depositResult;
					res.spent = 0;
					res.cells = 0;
					WATER.depositFootprint(map, sample, fp, budget, dnMax, res);
					if (!(res.spent > 0)) continue;
					sim.dep[i] += res.spent;
					const shrink = sample.ds > 0 && sample.d > 0 ? res.spent / (sample.d * sample.ds) : 0;
					if (fp === sample.fpInL) shrinkL += shrink;
					else if (fp === sample.fpInR) shrinkR += shrink;
				}
				sim.dwL[i] -= shrinkL;
				sim.dwR[i] -= shrinkR;
				const asymmetry = Math.abs(weights[0] - weights[1]);
				const center = (shrinkL - shrinkR) * asymmetry * 0.5;
				sim.dnL[i] -= center;
				sim.dnR[i] += center;
			}
			sample.load -= sim.mat[i];
		}
		return sim;
	},

	candidateFor(reach) {
		const n = reach.n;
		let c = this.candGeom;
		if (!c || c.leftX.length !== n) {
			c = this.candGeom = {
				leftX: new Float64Array(n),
				leftY: new Float64Array(n),
				rightX: new Float64Array(n),
				rightY: new Float64Array(n),
				n,
			};
		}
		c.n = n;
		c.idL = reach.idL;
		c.idR = reach.idR;
		c.seam = !!reach.seam;
		c.leftX.set(reach.leftX.subarray(0, n));
		c.leftY.set(reach.leftY.subarray(0, n));
		c.rightX.set(reach.rightX.subarray(0, n));
		c.rightY.set(reach.rightY.subarray(0, n));
		return c;
	},

	// reach gate: mirror the bank probe, including its global and local scales, then
	// apply the same strict geometry checks as the commit. A failure records its local
	// cause so evolveBanks can damp only that neighborhood before halving the gain.
	candidateOk(reach, gain, bankScale) {
		const n = reach.n;
		const failure = this.candidateFailure;
		failure.reason = '';
		failure.station = -1;
		failure.crossing = null;
		if (!bankScale) {
			bankScale = this.ensureBankScale(n);
			bankScale.fill(1, 0, n);
		}
		if (!this.anyDelta(n)) return true;
		const cand = this.candidateFor(reach);
		const sim = this.sim;
		const samples = reach.samples;
		// exact mirror of moveBanks: pinned-gated width pair as opening, smoothed and
		// capped migration pair as lateral shift, applied per bank
		let shift = this.shiftScratch;
		if (!shift || shift.length < n) shift = this.shiftScratch = new Float64Array(n);
		for (let i = 0; i < n; i++) shift[i] = (sim.dnL[i] - sim.dnR[i]) * 0.5;
		for (let pass = 0; pass < RIVER.MIGRATION_SMOOTH_PASSES; pass++) {
			WATER.smoothDisplacement(shift, n);
		}
		const cap = WATER.MIGRATION_CAP;
		for (let i = 1; i < n - 1; i++) {
			const s = samples[i];
			const localGain = gain * bankScale[i];
			const nx = s.nx;
			const ny = s.ny;
			const keepL = this.pinnedSide(reach, 0, i);
			const keepR = this.pinnedSide(reach, 1, i);
			// an anchored knot bank pair never moves, so it can never be the step's
			// inversion: rejecting on it would deadlock every later step. Exact
			// mirror of moveBanks' whole-pair skip
			if (keepL || keepR) continue;
			let open = (sim.dwR[i] + sim.dwL[i]) * 0.5;
			// mirror of moveBanks' width pull: the gate runs before applyWidth, so the
			// sample already carries the pre-carve width the commit will subtract dw from
			if (samples[i].w > 0) {
				const len = Math.hypot(reach.rightX[i] - reach.leftX[i], reach.rightY[i] - reach.leftY[i]);
				open += (samples[i].w - len) * 0.25 * localGain;
			}
			let lat = shift[i];
			if (lat > cap) lat = cap;
			else if (lat < -cap) lat = -cap;
			const dl = lat - open;
			const dr = lat + open;
			let lx = reach.leftX[i] + nx * dl;
			let ly = reach.leftY[i] + ny * dl;
			let rx = reach.rightX[i] + nx * dr;
			let ry = reach.rightY[i] + ny * dr;
			// pair inversion: reject a new or worsening reversal, but do not freeze a
			// merged reach forever when its anchored junction already carries one;
			// validateCand likewise permits a pinch already present before this attempt.
			const widthN = (rx - lx) * nx + (ry - ly) * ny;
			const oldWidthN = (reach.rightX[i] - reach.leftX[i]) * nx +
				(reach.rightY[i] - reach.leftY[i]) * ny;
			if (widthN < 0 && widthN < oldWidthN - 1e-12) {
				failure.reason = 'inversion';
				failure.station = i;
				return false;
			}
			cand.leftX[i] = lx;
			cand.leftY[i] = ly;
			cand.rightX[i] = rx;
			cand.rightY[i] = ry;
		}
		// endpoint re-orthogonalization: the commit rotates the seeded mouth pair by
		// this gain around its own midpoint, so the probe must bake the identical swing
		// or the gate validates a state the hook never sees — the one-sided drift that
		// cut a ring seam when the rotation ran full-gain outside any transaction
		if (gain > 0 && !reach.seam) {
			for (const i of [0, n - 1]) {
				// squareEnds skips a mouth with either bank pinned; probing a swing there
				// invents a crossing the commit will never make, freezing merged reaches.
				if (this.pinnedSide(reach, 0, i) || this.pinnedSide(reach, 1, i)) continue;
				const dx = reach.rightX[i] - reach.leftX[i];
				const dy = reach.rightY[i] - reach.leftY[i];
				const len = Math.hypot(dx, dy);
				if (!(len > 0)) continue;
				const s = samples[i];
				const theta = Math.atan2(dx * s.ny - dy * s.nx, dx * s.nx + dy * s.ny);
				const swing = theta * gain * bankScale[i];
				if (Math.abs(swing) < 1e-12) continue;
				const cos = Math.cos(swing);
				const sin = Math.sin(swing);
				const ux = (dx * cos - dy * sin) / len;
				const uy = (dx * sin + dy * cos) / len;
				const half = len * 0.5;
				const cx = (reach.leftX[i] + reach.rightX[i]) * 0.5;
				const cy = (reach.leftY[i] + reach.rightY[i]) * 0.5;
				cand.leftX[i] = cx - ux * half;
				cand.leftY[i] = cy - uy * half;
				cand.rightX[i] = cx + ux * half;
				cand.rightY[i] = cy + uy * half;
			}
		}
		const reason = this.validateCand(reach, cand, false);
		if (!reason) return true;
		failure.reason = reason;
		if (reason === 'crossing') failure.crossing = this.firstCrossing(cand);
		else if (reason === 'pinch') failure.station = this.pinchIndex(cand);
		return false;
	},

	// a near-contact blocks only the local bank transaction, not the whole reach;
	// the two-station halo covers both passes of migration smoothing
	dampenCandidate(reach, bankScale) {
		const failure = this.candidateFailure;
		let changed = false;
		const damp = (station) => {
			for (let i = station - 2; i <= station + 2; i++) {
				if (i < 0 || i >= reach.n || !(bankScale[i] > 0)) continue;
				bankScale[i] = 0;
				changed = true;
			}
		};
		if (failure.reason === 'inversion' || failure.reason === 'pinch') {
			if (failure.station >= 0) damp(failure.station);
		} else if (failure.reason === 'crossing' && failure.crossing) {
			const hit = failure.crossing;
			const dampEdge = (side, edge) => {
				if (side < 0) damp(edge === 0 ? 0 : reach.n - 1);
				else {
					damp(edge);
					damp(edge + 1);
				}
			};
			dampEdge(hit.sideA, hit.edgeA);
			dampEdge(hit.sideB, hit.edgeB);
		}
		return changed;
	},

	commitSim(reach, out) {
		const samples = reach.samples;
		const n = reach.n;
		const sim = this.sim;
		const L = this.ledger;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			const mat = sim.mat[i];
			const dep = sim.dep[i];
			if (mat > 0) {
				s.load += mat;
				L.eroded += mat;
				out.eroded += mat;
			}
			if (dep > 0) {
				s.load -= dep;
				L.deposited += dep;
				out.deposited += dep;
			}
			s.dnL = sim.dnL[i];
			s.dnR = sim.dnR[i];
			// a pinned knot pair books no displacement: width state must follow the
			// anchored geometry instead of drifting away from it. Either side pinned
			// freezes the whole cross-section, matching moveBanks' pair skip
			const frozen = this.pinnedSide(reach, 0, i) || this.pinnedSide(reach, 1, i);
			s.dwL = frozen ? 0 : sim.dwL[i];
			s.dwR = frozen ? 0 : sim.dwR[i];
		}
	},

	// bank motion mirrors the central (migrateReach, applyWidth) contract around the
	// implicit midpoint: the width pair (dwL+dwR) opens the corridor half a bank at a
	// time — bit-identical separation change to the old per-side retreat — while the
	// migration pair (dnL−dnR)/2, the geometric cut asymmetry central's centerline
	// moves by, shifts both banks laterally after the same 2 convex smoothing passes
	// and step cap; the visible-volume dw booking alone is ~100x too small to migrate
	// a corridor whose carves go mostly virtual; endpoints stay pinned for coverage
	moveBanks(reach, gain = 1, bankScale) {
		const samples = reach.samples;
		const n = reach.n;
		if (n < 3) return;
		let shift = this.shiftScratch;
		if (!shift || shift.length < n) shift = this.shiftScratch = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			shift[i] = ((s.dnL || 0) - (s.dnR || 0)) * 0.5;
		}
		for (let pass = 0; pass < RIVER.MIGRATION_SMOOTH_PASSES; pass++) {
			WATER.smoothDisplacement(shift, n);
		}
		const cap = WATER.MIGRATION_CAP;
		for (let i = 1; i < n - 1; i++) {
			const s = samples[i];
			const dw = (s.dwL || 0) + (s.dwR || 0);
			let open = dw * 0.5;
			// The shore lines are the wet edge, so their separation tracks the hydraulic
			// width: on a merged water body the carve/deposit balance can report a sane
			// width while the two banks drift apart or close over each other. The pull
			// targets the pre-carve width — applyWidth already folded dw into s.w, and
			// charging it twice would overshoot the identity sep == w that keeps the
			// straight corridors exact. A dry corridor never moves.
			if (s.w > 0) {
				// scaled by the accepted gain and the local damp so the gate can still
				// shrink or silence the pull where a near-inverted pair would worsen
				const len = Math.hypot(reach.rightX[i] - reach.leftX[i], reach.rightY[i] - reach.leftY[i]);
				open += (s.w - dw - len) * 0.25 * gain * (bankScale ? bankScale[i] : 1);
			}
			let lat = shift[i];
			if (lat > cap) lat = cap;
			else if (lat < -cap) lat = -cap;
			if (Math.abs(open) < 1e-12 && !lat) continue;
			// each knot bank stays anchored: the two reaches' copies of a shared id
			// would otherwise drift apart and re-cross (or re-weld) every step. Half
			// anchoring is worse than either extreme — the free bank shears around
			// the pinned copy into a jut whose ends are both shared, and no fold may
			// consume it, so one shared id freezes the whole pair
			const keepL = this.pinnedSide(reach, 0, i);
			const keepR = this.pinnedSide(reach, 1, i);
			if (keepL || keepR) continue;
			this.facesDirty = true;
			this.edgeGrid.dirty = true;
			const dl = lat - open;
			reach.leftX[i] += s.nx * dl;
			reach.leftY[i] += s.ny * dl;
			this.weldStepMax = Math.max(this.weldStepMax, Math.abs(dl) * Math.hypot(s.nx, s.ny));
			const dr = lat + open;
			reach.rightX[i] += s.nx * dr;
			reach.rightY[i] += s.ny * dr;
			this.weldStepMax = Math.max(this.weldStepMax, Math.abs(dr) * Math.hypot(s.nx, s.ny));
			s.x = (reach.leftX[i] + reach.rightX[i]) * 0.5;
			s.y = (reach.leftY[i] + reach.rightY[i]) * 0.5;
		}
	},

	// the seeded endpoint pair never re-orthogonalizes on its own, so the trapezoid it
	// forms with the migrating first station twists until the corner edges cross and
	// the gate refuses every gain; rotate the pair toward the live normal around its
	// own midpoint by the probed/accepted gain — gain scaling is what lets the gate
	// shrink the swing whenever it would cut nearby geometry (a ring seam), where a
	// full-gain rotation would bake the cut unvalidated. Midpoint stays put: source
	// and exit coverage is anchor position, not corner orientation
	squareEnds(reach, gain, bankScale) {
		if (!(gain > 0)) return;
		const samples = reach.samples;
		const n = reach.n;
		if (n < 3 || reach.seam) return;
		let moved = false;
		let far = 0;
		for (const i of [0, n - 1]) {
			const keepL = this.pinnedSide(reach, 0, i);
			const keepR = this.pinnedSide(reach, 1, i);
			if (keepL || keepR) continue;
			const s = samples[i];
			const dx = reach.rightX[i] - reach.leftX[i];
			const dy = reach.rightY[i] - reach.leftY[i];
			const len = Math.hypot(dx, dy);
			if (!(len > 0)) continue;
			const half = len * 0.5;
			const theta = Math.atan2(dx * s.ny - dy * s.nx, dx * s.nx + dy * s.ny);
			const swing = theta * gain * (bankScale ? bankScale[i] : 1);
			if (Math.abs(swing) < 1e-12) continue;
			const cos = Math.cos(swing);
			const sin = Math.sin(swing);
			const ux = (dx * cos - dy * sin) / len;
			const uy = (dx * sin + dy * cos) / len;
			const cx = (reach.leftX[i] + reach.rightX[i]) * 0.5;
			const cy = (reach.leftY[i] + reach.rightY[i]) * 0.5;
			const lx = cx - ux * half;
			const ly = cy - uy * half;
			const rx = cx + ux * half;
			const ry = cy + uy * half;
			const md = Math.max(Math.hypot(lx - reach.leftX[i], ly - reach.leftY[i]),
				Math.hypot(rx - reach.rightX[i], ry - reach.rightY[i]));
			if (!md) continue;
			moved = true;
			far = Math.max(far, md);
			reach.leftX[i] = lx;
			reach.leftY[i] = ly;
			reach.rightX[i] = rx;
			reach.rightY[i] = ry;
		}
		if (moved) {
			this.facesDirty = true;
			this.edgeGrid.dirty = true;
			this.weldStepMax = Math.max(this.weldStepMax, far);
		}
	},

	// central's elastic pass translated onto explicit banks: displace the midpoint line
	// with the shared weak forces, then carry both banks by the same amount so station
	// zigzag dies without opening the corridor (a fold past ~90° inverts the pair and
	// the transaction gate would then refuse every step)
	elasticBanks(reach) {
		const samples = reach.samples;
		const n = reach.n;
		if (n < 3) return;
		let snap = this.elasticSnap;
		if (!snap || snap.length < n * 2) snap = this.elasticSnap = new Float64Array(n * 2);
		for (let i = 0; i < n; i++) {
			snap[i] = samples[i].x;
			snap[n + i] = samples[i].y;
		}
		// elastic runs after the transactional gate, so a force that would fold the
		// corridor into a crossing has to undo itself: the gate can never retry it
		let bankSnap = this.elasticBankSnap;
		if (!bankSnap || bankSnap.length < n * 4) bankSnap = this.elasticBankSnap = new Float64Array(n * 4);
		for (let i = 0; i < n; i++) {
			bankSnap[i] = reach.leftX[i];
			bankSnap[n + i] = reach.leftY[i];
			bankSnap[2 * n + i] = reach.rightX[i];
			bankSnap[3 * n + i] = reach.rightY[i];
		}
		WATER.elasticDisplace(reach);
		let moved = false;
		for (let i = 1; i < n - 1; i++) {
			const keepL = this.pinnedSide(reach, 0, i);
			const keepR = this.pinnedSide(reach, 1, i);
			if (keepL || keepR) {
				// an anchored knot keeps its midpoint: elastic must not slide the
				// shared node out from under the reach that shares its id
				samples[i].x = snap[i];
				samples[i].y = snap[n + i];
				continue;
			}
			const dx = samples[i].x - snap[i];
			const dy = samples[i].y - snap[n + i];
			if (!dx && !dy) continue;
			moved = true;
			reach.leftX[i] += dx;
			reach.leftY[i] += dy;
			reach.rightX[i] += dx;
			reach.rightY[i] += dy;
		}
		if (moved && this.crosses(reach, this.SELF_EPS)) {
			for (let i = 1; i < n - 1; i++) {
				samples[i].x = snap[i];
				samples[i].y = snap[n + i];
				reach.leftX[i] = bankSnap[i];
				reach.leftY[i] = bankSnap[n + i];
				reach.rightX[i] = bankSnap[2 * n + i];
				reach.rightY[i] = bankSnap[3 * n + i];
			}
			return;
		}
		if (moved) {
			let far = 0;
			for (let i = 1; i < n - 1; i++) {
				const dx = samples[i].x - snap[i];
				const dy = samples[i].y - snap[n + i];
				if (!dx && !dy) continue;
				far = Math.max(far, Math.hypot(dx, dy));
			}
			this.facesDirty = true;
			this.edgeGrid.dirty = true;
			this.weldStepMax = Math.max(this.weldStepMax, far);
		}
	},

	// Fable's station-scale relaxation on the explicit banks. The midpoint elastic
	// pass can leave a sharp bank hairpin even when the corridor itself is valid;
	// smooth each bank independently, then validate the complete paired candidate.
	smoothBanks(reach) {
		const n = reach.n;
		if (n < 3) return;
		let junctioned = false;
		for (let i = 1; i < n - 1; i++) {
			if (this.pinnedSide(reach, 0, i) || this.pinnedSide(reach, 1, i)) {
				junctioned = true;
				break;
			}
		}
		if (!junctioned) return;
		const cand = this.candidateFor(reach);
		let scratch = this.smoothScratch;
		if (!scratch || scratch.length < n * 4) scratch = this.smoothScratch = new Float64Array(n * 4);
		const lx = scratch;
		const ly = scratch.subarray(n);
		const rx = scratch.subarray(n * 2);
		const ry = scratch.subarray(n * 3);
		for (let i = 1; i < n - 1; i++) {
			lx[i] = (cand.leftX[i - 1] + cand.leftX[i + 1]) * 0.5 - cand.leftX[i];
			ly[i] = (cand.leftY[i - 1] + cand.leftY[i + 1]) * 0.5 - cand.leftY[i];
			rx[i] = (cand.rightX[i - 1] + cand.rightX[i + 1]) * 0.5 - cand.rightX[i];
			ry[i] = (cand.rightY[i - 1] + cand.rightY[i + 1]) * 0.5 - cand.rightY[i];
		}
		let moved = false;
		let far = 0;
		for (let i = 1; i < n - 1; i++) {
			if (this.pinnedSide(reach, 0, i) || this.pinnedSide(reach, 1, i)) continue;
			const activity = WATER.elasticActivity(reach.samples, i);
			if (!(activity > 0)) continue;
			for (let side = 0; side < 2; side++) {
				const xs = side === 0 ? cand.leftX : cand.rightX;
				const ys = side === 0 ? cand.leftY : cand.rightY;
				const dxLap = side === 0 ? lx : rx;
				const dyLap = side === 0 ? ly : ry;
				const tx = xs[i + 1] - xs[i - 1];
				const ty = ys[i + 1] - ys[i - 1];
				const t2 = tx * tx + ty * ty;
				if (t2 <= 1e-12) continue;
				let dx = WATER.ELASTIC_SCALE * activity *
					(dxLap[i] - (dxLap[i - 1] + dxLap[i + 1]) * 0.5);
				let dy = WATER.ELASTIC_SCALE * activity *
					(dyLap[i] - (dyLap[i - 1] + dyLap[i + 1]) * 0.5);
				const q = 4 * (dxLap[i] * dxLap[i] + dyLap[i] * dyLap[i]) / t2 - WATER.ELASTIC_KINK_C0;
				if (q > 0) {
					const k = WATER.ELASTIC_KINK * activity * (q > 1 ? 1 : q);
					dx += k * dxLap[i];
					dy += k * dyLap[i];
				}
				const slide = WATER.ELASTIC_TANGENT * activity * (dxLap[i] * tx + dyLap[i] * ty) / t2;
				dx += slide * tx;
				dy += slide * ty;
				const beforeX = xs[i - 1] - xs[i];
				const beforeY = ys[i - 1] - ys[i];
				const afterX = xs[i + 1] - xs[i];
				const afterY = ys[i + 1] - ys[i];
				const span = Math.min(Math.hypot(beforeX, beforeY), Math.hypot(afterX, afterY));
				const cap = Math.min(0.25, span * 0.2);
				const mag = Math.hypot(dx, dy);
				if (mag > cap && mag > 0) {
					dx *= cap / mag;
					dy *= cap / mag;
				}
				if (Math.abs(dx) + Math.abs(dy) < 1e-12) continue;
				xs[i] += dx;
				ys[i] += dy;
				moved = true;
				far = Math.max(far, Math.hypot(dx, dy));
			}
		}
		if (!moved) return;
		if (this.validateCand(reach, cand, false) || this.newKink(reach, cand) >= 0) return;
		reach.leftX.set(cand.leftX);
		reach.leftY.set(cand.leftY);
		reach.rightX.set(cand.rightX);
		reach.rightY.set(cand.rightY);
		for (let i = 1; i < n - 1; i++) {
			const s = reach.samples[i];
			s.x = (reach.leftX[i] + reach.rightX[i]) * 0.5;
			s.y = (reach.leftY[i] + reach.rightY[i]) * 0.5;
		}
		this.facesDirty = true;
		this.edgeGrid.dirty = true;
		this.weldStepMax = Math.max(this.weldStepMax, far);
	},

	// transactional bank evolution: probe each halved gain against the terrain shadow,
	// damping only a local collision neighborhood before rejecting the whole reach.
	evolveBanks(map, reach, step, opts, out) {
		const samples = reach.samples;
		const n = samples.length;
		CURVE.updateCurvature(samples);
		CURVE.lagCurvature(samples);
		const gains = CURVE.bendGains(samples, WATER.gainScratch) || WATER.gainScratch;
		WATER.gainScratch = gains;
		LAW.updateReach(reach);
		const dnMax = opts.dnMax > 0 ? opts.dnMax : WATER.DN_MAX;
		const depositRate = opts.depositRate > 0 ? opts.depositRate : LAW.DEPOSIT_RATE;
		const shadow = this.ensureShadow(map);
		const realHeights = map.heights;
		const realReserve = map.reserve;
		const bankScale = this.ensureBankScale(n);
		// Several contacts can enter the same proposed move; leave a probe after
		// the last local damp so every zeroed neighborhood is actually tested.
		const localRetries = 32;
		let gain = 0;
		for (let attempt = 0; attempt < WATER.RETRIES; attempt++) {
			const trialGain = 1 / (1 << attempt);
			bankScale.fill(1, 0, n);
			for (let localAttempt = 0; localAttempt <= localRetries; localAttempt++) {
				shadow.heights.set(realHeights);
				shadow.reserve.set(realReserve);
				map.heights = shadow.heights;
				map.reserve = shadow.reserve;
				this.simulate(map, reach, dnMax, step, opts, depositRate, gains, trialGain, bankScale);
				if (this.candidateOk(reach, trialGain, bankScale)) {
					gain = trialGain;
					break;
				}
				if (localAttempt === localRetries || !this.dampenCandidate(reach, bankScale)) break;
			}
			if (gain) break;
		}
		map.heights = realHeights;
		map.reserve = realReserve;
		if (!gain) {
			// a refused geometry step changes no sediment, ledger term or bank position
			for (let i = 0; i < n; i++) {
				const s = samples[i];
				s.dnL = 0;
				s.dnR = 0;
				s.dwL = 0;
				s.dwR = 0;
			}
			out.rejected++;
			return;
		}
		// the deterministic commit pass on the real terrain reproduces the validated amounts
		this.simulate(map, reach, dnMax, step, opts, depositRate, gains, gain, bankScale);
		if (!this.anyDelta(n)) return;
		this.commitSim(reach, out);
		WATER.applyWidth(reach);
		LAW.updateReach(reach);
		this.moveBanks(reach, gain, bankScale);
		this.squareEnds(reach, gain, bankScale);
		this.elasticBanks(reach);
		this.smoothBanks(reach);
	},

	resetLedger() {
		const L = this.ledger;
		L.load0 = 0;
		const list = this.current ? this.current.reaches : [];
		for (let r = 0; r < list.length; r++) {
			const samples = list[r].samples;
			if (!samples) continue;
			for (let i = 0; i < samples.length; i++) L.load0 += samples[i].load;
		}
		L.input = 0;
		L.exported = 0;
		L.recycled = 0;
		L.pending = 0;
		L.eroded = 0;
		L.deposited = 0;
		return L;
	},

	seed(river, fraction) {
		const source = river && river.reaches;
		this.facesDirty = true;
		if (!source || !source.length) {
			this.current = null;
			this.resetLedger();
			return null;
		}
		const reaches = [];
		const spacing = RIVER.SAMPLE_SPACING;
		for (let r = 0; r < source.length; r++) {
			const pair = this.expandCurve(source[r], spacing);
			if (pair) reaches.push(pair);
		}
		const candidate = { reaches };
		// a wide channel's offset curve crosses itself where a tight bend turns inside
		// the half-width: the topology passes run on the candidate so those pinches join
		// into shared nodes, and a curve no detector can clean drops per reach so one
		// bad curve never rejects the whole seed
		const prev = this.current;
		this.current = candidate;
		this.weldMove = this.weldSlack;
		this.weldPass(this.WELD);
		this.spacingPass();
		this.sweepPass();
		this.current = prev;
		// seed commits at eps 0: raw offsets of short or sharply bent source
		// curves can sit inside the self-approach buffer before refinement has
		// opened them, and the strict check would splice whole corridors that
		// never truly cross. The evolve loop enforces the buffer from the first
		// step on
		while (!this.commit(candidate, 0)) {
			const bad = candidate.reaches.findIndex(rr => this.crosses(rr, 0));
			if (bad < 0) break;
			candidate.reaches.splice(bad, 1);
		}
		if (this.current !== candidate) return this.current;
		WATER.seedSediment(this.current, fraction);
		this.resetLedger();
		return this.current;
	},

	expandCurve(from, spacing) {
		const samples = from.samples;
		const n = samples.length;
		if (n < 2) return null;
		const leftX = new Float64Array(n);
		const leftY = new Float64Array(n);
		const rightX = new Float64Array(n);
		const rightY = new Float64Array(n);
		const wets = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			// wet width is hydraulic state: sub-1e-9 residue is a dry curve — zero wet
			// width, but it still seeds a visible corridor that renders and welds
			wets[i] = s.w > 1e-9 ? s.w : 0;
			const half = (wets[i] || this.DRY_WIDTH) * 0.5;
			leftX[i] = s.x - s.nx * half;
			leftY[i] = s.y - s.ny * half;
			rightX[i] = s.x + s.nx * half;
			rightY[i] = s.y + s.ny * half;
		}
		const pair = this.resamplePair(leftX, leftY, rightX, rightY, spacing, wets);
		// a zero-arc curve has no corridor to seed and must not poison the rest
		if (!(pair.length > 1e-12)) return null;
		pair.id = from.id;
		pair.discharge = from.discharge === undefined ? RIVER.DISCHARGE : from.discharge;
		pair.roughness = from.roughness === undefined ? RIVER.ROUGHNESS : from.roughness;
		pair.closed = false;
		pair.seam = false;
		pair.qSeeded = false;
		pair.idL = new Int32Array(pair.n);
		pair.idR = new Int32Array(pair.n);
		pair.samples = new Array(pair.n);
		for (let i = 0; i < pair.n; i++) {
			pair.idL[i] = this.nextId++;
			pair.idR[i] = this.nextId++;
			const section = RIVER.section(
				(pair.leftX[i] + pair.rightX[i]) * 0.5,
				(pair.leftY[i] + pair.rightY[i]) * 0.5);
			section.w = pair.wets[i];
			section.wRef = pair.wets[i];
			section.wExcess = 0;
			section.q = pair.discharge;
			section.qBase = pair.discharge;
			section.qRef = pair.discharge;
			section.load = 0;
			pair.samples[i] = section;
		}
		// closed or adjacent ends share the loop seam: copy the last cross-section
		// onto the first so the ends coincide instead of X-crossing where no pass
		// can split it — adjacency is one resample step, never id or reach identity
		const k = pair.n - 1;
		const gap = Math.hypot(
			(pair.leftX[0] + pair.rightX[0] - pair.leftX[k] - pair.rightX[k]) * 0.5,
			(pair.leftY[0] + pair.rightY[0] - pair.leftY[k] - pair.rightY[k]) * 0.5);
		const width = Math.hypot(pair.leftX[0] - pair.rightX[0], pair.leftY[0] - pair.rightY[0]);
		if (gap < width && (from.closed || gap < spacing)) {
			pair.seam = true;
			pair.idL[k] = pair.idL[0];
			pair.idR[k] = pair.idR[0];
			pair.leftX[0] = pair.leftX[k];
			pair.leftY[0] = pair.leftY[k];
			pair.rightX[0] = pair.rightX[k];
			pair.rightY[0] = pair.rightY[k];
			pair.samples[0].x = pair.samples[k].x;
			pair.samples[0].y = pair.samples[k].y;
		}
		CURVE.measureSpacing(pair.samples);
		return pair;
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
