// owns: shore curves as closed loops, their spacing and their reconnection when they touch
// edit for: node storage, contour seeding, contact rules, remesh band, loop cleanup

// A shore is the boundary between water and land. Every loop is closed and directed so that
// water lies on its left; an outline of water winds positive, an island winds negative.
// There is no left or right shore here: that is a property of the flow, not of the curve.
const SHORE = {
	MIN_EDGE: 0.6,
	// twice MIN_EDGE plus slack, so a split can never create an edge the merge would take back
	MAX_EDGE: 1.4,
	// land thinner than this between two waters is gone: the waters join
	NECK: 0.5,
	// water thinner than this parts, unless the flow through it holds it open
	PINCH: 0.35,
	// how far across the water a facing shore is looked for
	GAP_REACH: 1.2,
	// neighbours along the same curve this close are a bend, not a contact
	NEAR_HOPS: 4,
	MIN_LAKE: 1.5,
	MIN_ISLE: 0.8,
	DRY_WIDTH: 1,
	// a channel that ends this close to the map edge runs out over it
	EDGE_NEAR: 2,
	BUCKET: 2,
	CROSS_PASSES: 4,

	size: 0,
	cap: 0,
	free: 0,
	x: null,
	y: null,
	// next < 0 marks a free slot
	next: null,
	prev: null,
	nx: null,
	ny: null,
	kappa: null,
	span: null,
	// open water in front of a node up to the facing shore, GAP_REACH when none is near
	gap: null,
	freeList: null,
	mark: null,
	loops: [],
	loopCount: 0,
	x0: 0,
	y0: 0,
	x1: 0,
	y1: 0,
	heads: null,
	chain: null,
	cols: 0,
	rows: 0,
	stats: { joined: 0, parted: 0, crossed: 0, dropped: 0 },

	reset(map) {
		this.size = 0;
		this.free = 0;
		this.loopCount = 0;
		this.x0 = -0.5;
		this.y0 = -0.5;
		this.x1 = map.nx - 0.5;
		this.y1 = map.ny - 0.5;
		this.cols = Math.ceil(map.nx / this.BUCKET) + 1;
		this.rows = Math.ceil(map.ny / this.BUCKET) + 1;
		if (!this.heads || this.heads.length < this.cols * this.rows) this.heads = new Int32Array(this.cols * this.rows);
		if (!this.cap) this.grow(1024);
		const s = this.stats;
		s.joined = s.parted = s.crossed = s.dropped = 0;
	},

	grow(cap) {
		for (const key of ['x', 'y', 'nx', 'ny', 'kappa', 'span', 'gap']) this[key] = this.widen(this[key], Float64Array, cap);
		for (const key of ['next', 'prev', 'freeList', 'mark', 'chain']) this[key] = this.widen(this[key], Int32Array, cap);
		this.cap = cap;
	},

	widen(old, Type, cap) {
		const out = new Type(cap);
		if (old) out.set(old);
		return out;
	},

	add(x, y) {
		let i = this.size;
		if (this.free) i = this.freeList[--this.free];
		else {
			if (this.size === this.cap) this.grow(this.cap * 2);
			this.size++;
		}
		this.x[i] = x;
		this.y[i] = y;
		this.gap[i] = this.GAP_REACH;
		return i;
	},

	link(a, b) {
		this.next[a] = b;
		this.prev[b] = a;
	},

	drop(i) {
		this.next[i] = -1;
		this.freeList[this.free++] = i;
	},

	// ---- map edge

	side(i) {
		if (this.y[i] === this.y1) return 3;
		if (this.y[i] === this.y0) return 1;
		if (this.x[i] === this.x1) return 2;
		if (this.x[i] === this.x0) return 4;
		return 0;
	},

	// the map edge closes a loop where water leaves the map: that stretch is not a shore
	isEdge(a) {
		const b = this.next[a];
		return (this.y[a] === this.y1 && this.y[b] === this.y1) || (this.y[a] === this.y0 && this.y[b] === this.y0) ||
			(this.x[a] === this.x1 && this.x[b] === this.x1) || (this.x[a] === this.x0 && this.x[b] === this.x0);
	},

	place(i, x, y) {
		this.x[i] = x < this.x0 ? this.x0 : x > this.x1 ? this.x1 : x;
		this.y[i] = y < this.y0 ? this.y0 : y > this.y1 ? this.y1 : y;
	},

	// ---- measures

	// normals point from water to land; curvature is positive where the water bulges into land
	measure() {
		const { x, y, next, prev, nx, ny, kappa, span } = this;
		for (let i = 0; i < this.size; i++) {
			if (next[i] < 0) continue;
			const a = prev[i];
			const c = next[i];
			const edgeA = this.isEdge(a);
			const edgeC = this.isEdge(i);
			const abx = x[i] - x[a];
			const aby = y[i] - y[a];
			const bcx = x[c] - x[i];
			const bcy = y[c] - y[i];
			const ab = Math.sqrt(abx * abx + aby * aby);
			const bc = Math.sqrt(bcx * bcx + bcy * bcy);
			// where a shore meets the map edge only its own span gives it a direction
			const tx = edgeA ? bcx : edgeC ? abx : abx + bcx;
			const ty = edgeA ? bcy : edgeC ? aby : aby + bcy;
			const len = Math.sqrt(tx * tx + ty * ty) || 1;
			nx[i] = ty / len;
			ny[i] = -tx / len;
			span[i] = 0.5 * ((edgeA ? 0 : ab) + (edgeC ? 0 : bc));
			const den = ab * bc * len;
			const k = edgeA || edgeC || !(den > 1e-9) ? 0 : 2 * (abx * bcy - aby * bcx) / den;
			kappa[i] = k > 1 ? 1 : k < -1 ? -1 : k;
		}
	},

	// ---- contact

	bucketOf(px, py) {
		let c = ((px - this.x0) / this.BUCKET) | 0;
		let r = ((py - this.y0) / this.BUCKET) | 0;
		if (c >= this.cols) c = this.cols - 1;
		if (r >= this.rows) r = this.rows - 1;
		return r * this.cols + c;
	},

	// edges are filed under their midpoint: BUCKET exceeds half an edge plus GAP_REACH,
	// so the 3x3 block around a probe holds every edge it can touch
	fileEdges() {
		this.heads.fill(-1, 0, this.cols * this.rows);
		for (let i = 0; i < this.size; i++) {
			const j = this.next[i];
			if (j < 0 || this.isEdge(i)) continue;
			const b = this.bucketOf((this.x[i] + this.x[j]) * 0.5, (this.y[i] + this.y[j]) * 0.5);
			this.chain[i] = this.heads[b];
			this.heads[b] = i;
		}
	},

	near(p, a) {
		let f = p;
		let b = p;
		for (let k = 0; k <= this.NEAR_HOPS; k++) {
			if (f === a || b === a) return true;
			f = this.next[f];
			b = this.prev[b];
		}
		return false;
	},

	hit: { edge: -1, dist: 0, land: false },

	// the closest facing shore. Two shores that face each other always run in opposite
	// directions, whatever river they belong to; what lies between them is land or water
	facing(p) {
		const { x, y, next, nx, ny, hit } = this;
		const px = x[p];
		const py = y[p];
		hit.edge = -1;
		let best = this.GAP_REACH * this.GAP_REACH;
		const home = this.bucketOf(px, py);
		const col = home % this.cols;
		const row = (home / this.cols) | 0;
		for (let r = row > 0 ? row - 1 : 0; r <= row + 1 && r < this.rows; r++) {
			for (let c = col > 0 ? col - 1 : 0; c <= col + 1 && c < this.cols; c++) {
				for (let a = this.heads[r * this.cols + c]; a >= 0; a = this.chain[a]) {
					const b = next[a];
					if (b < 0 || a === p || b === p) continue;
					const ex = x[b] - x[a];
					const ey = y[b] - y[a];
					if (ex * -ny[p] + ey * nx[p] >= 0) continue;
					const l2 = ex * ex + ey * ey;
					let t = l2 > 0 ? ((px - x[a]) * ex + (py - y[a]) * ey) / l2 : 0;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					const dx = x[a] + ex * t - px;
					const dy = y[a] + ey * t - py;
					const d2 = dx * dx + dy * dy;
					if (d2 >= best || this.isEdge(a) || this.near(p, a)) continue;
					best = d2;
					hit.edge = a;
					hit.dist = Math.sqrt(d2);
					hit.land = dx * nx[p] + dy * ny[p] > 0;
				}
			}
		}
		return hit;
	},

	// One rule for joining and parting: swap the tails of the two facing curves. The node that
	// made contact is spent, so the new gap opens as wide as the node spacing and stays open.
	// Within one loop this yields two loops, across two loops it yields one.
	reconnect(p, a) {
		const b = this.next[a];
		const before = this.prev[p];
		const after = this.next[p];
		this.link(before, b);
		this.link(a, after);
		this.drop(p);
	},

	// held(node, gap): the flow keeps this strait open
	touch(held) {
		this.measure();
		this.fileEdges();
		let changed = 0;
		for (let p = 0; p < this.size; p++) {
			if (this.next[p] < 0) continue;
			if (this.isEdge(p) || this.isEdge(this.prev[p])) {
				this.gapAtMouth(p);
				continue;
			}
			this.gap[p] = this.GAP_REACH;
			const hit = this.facing(p);
			if (hit.edge < 0) continue;
			if (hit.land) {
				if (hit.dist >= this.NECK) continue;
				this.stats.joined++;
			} else {
				this.gap[p] = hit.dist;
				if (hit.dist >= this.PINCH || held(p, hit.dist)) continue;
				this.stats.parted++;
			}
			this.reconnect(p, hit.edge);
			changed++;
		}
		return changed;
	},

	gapAtMouth(p) {
		if (!this.isEdge(p)) return;
		const e = this.next[p];
		const d = Math.hypot(this.x[e] - this.x[p], this.y[e] - this.y[p]);
		this.gap[p] = this.gap[e] = d < this.GAP_REACH ? d : this.GAP_REACH;
	},

	crossing(a, c) {
		const { x, y, next } = this;
		const b = next[a];
		const d = next[c];
		if (b === c || d === a || a === c) return false;
		const rx = x[b] - x[a];
		const ry = y[b] - y[a];
		const sx = x[d] - x[c];
		const sy = y[d] - y[c];
		const c1 = rx * (y[c] - y[a]) - ry * (x[c] - x[a]);
		const c2 = rx * (y[d] - y[a]) - ry * (x[d] - x[a]);
		if (!(c1 * c2 < 0)) return false;
		const c3 = sx * (y[a] - y[c]) - sy * (x[a] - x[c]);
		const c4 = sx * (y[b] - y[c]) - sy * (x[b] - x[c]);
		return c3 * c4 < 0;
	},

	// visit every crossing pair once; onPair(a, c) may rewire the curves
	eachCrossing(onPair) {
		this.fileEdges();
		let found = 0;
		for (let a = 0; a < this.size; a++) {
			if (this.next[a] < 0 || this.isEdge(a)) continue;
			const home = this.bucketOf((this.x[a] + this.x[this.next[a]]) * 0.5, (this.y[a] + this.y[this.next[a]]) * 0.5);
			const col = home % this.cols;
			const row = (home / this.cols) | 0;
			for (let r = row > 0 ? row - 1 : 0; r <= row + 1 && r < this.rows; r++) {
				for (let q = col > 0 ? col - 1 : 0; q <= col + 1 && q < this.cols; q++) {
					for (let c = this.heads[r * this.cols + q]; c >= 0; c = this.chain[c]) {
						if (c <= a || this.next[c] < 0 || !this.crossing(a, c)) continue;
						found++;
						onPair.call(this, a, c);
					}
				}
			}
		}
		return found;
	},

	swapTails(a, c) {
		const b = this.next[a];
		const d = this.next[c];
		this.link(a, d);
		this.link(c, b);
	},

	noop() {},

	countCrossings() {
		return this.eachCrossing(this.noop);
	},

	// contact handling normally acts first; this catches a fold that closed within one step
	uncross() {
		let total = 0;
		for (let k = 0; k < this.CROSS_PASSES; k++) {
			const found = this.eachCrossing(this.swapTails);
			if (!found) break;
			total += found;
		}
		this.stats.crossed += total;
		return total;
	},

	// ---- spacing

	remesh() {
		const { MIN_EDGE, MAX_EDGE } = this;
		const count = this.size;
		for (let a = 0; a < count; a++) {
			const b = this.next[a];
			if (b < 0) continue;
			if (this.isEdge(a)) {
				this.straightenMouth(a);
				continue;
			}
			const dx = this.x[b] - this.x[a];
			const dy = this.y[b] - this.y[a];
			const l2 = dx * dx + dy * dy;
			if (l2 > MAX_EDGE * MAX_EDGE) this.split(a, b, Math.sqrt(l2));
			else if (l2 < MIN_EDGE * MIN_EDGE) this.merge(a, b);
		}
	},

	// a mouth is one straight edge between the two shores it ends, bent only by a map corner
	straightenMouth(a) {
		const p = this.prev[a];
		const n = this.next[a];
		if (p === n || !this.isEdge(p)) return;
		if (!(this.x[p] === this.x[a] && this.x[a] === this.x[n]) && !(this.y[p] === this.y[a] && this.y[a] === this.y[n])) return;
		this.link(p, n);
		this.drop(a);
	},

	// cubic midpoint keeps the bend; the bulge is bounded so a corner cannot overshoot
	split(a, b, len) {
		const { x, y } = this;
		const p = this.isEdge(this.prev[a]) ? a : this.prev[a];
		const n = this.isEdge(b) ? b : this.next[b];
		let ox = (x[a] + x[b] - x[p] - x[n]) / 16;
		let oy = (y[a] + y[b] - y[p] - y[n]) / 16;
		const o = Math.sqrt(ox * ox + oy * oy);
		if (o > 0.15 * len) {
			ox *= 0.15 * len / o;
			oy *= 0.15 * len / o;
		}
		const mx = (x[a] + x[b]) * 0.5 + ox;
		const my = (y[a] + y[b]) * 0.5 + oy;
		const m = this.add(mx, my);
		this.place(m, mx, my);
		this.link(a, m);
		this.link(m, b);
	},

	merge(a, b) {
		const after = this.next[b];
		if (this.next[after] === a || after === a) return;
		const sa = this.side(a);
		const sb = this.side(b);
		if (!sa && sb) {
			this.link(this.prev[a], b);
			this.drop(a);
			return;
		}
		if (!sa) this.place(a, (this.x[a] + this.x[b]) * 0.5, (this.y[a] + this.y[b]) * 0.5);
		this.link(a, after);
		this.drop(b);
	},

	// ---- loops

	collect() {
		const { x, y, next, mark } = this;
		mark.fill(0, 0, this.size);
		this.loopCount = 0;
		for (let s = 0; s < this.size; s++) {
			if (next[s] < 0 || mark[s]) continue;
			let area = 0;
			let n = 0;
			let i = s;
			do {
				const j = next[i];
				mark[i] = 1;
				area += x[i] * y[j] - x[j] * y[i];
				n++;
				i = j;
			} while (i !== s);
			let loop = this.loops[this.loopCount];
			if (!loop) loop = this.loops[this.loopCount] = { start: 0, n: 0, area: 0 };
			loop.start = s;
			loop.n = n;
			loop.area = area * 0.5;
			this.loopCount++;
		}
		return this.loopCount;
	},

	// how many outlines wrap a point: 1 in water, 0 on land
	winding(px, py) {
		const { x, y, next } = this;
		let w = 0;
		for (let i = 0; i < this.size; i++) {
			const j = next[i];
			if (j < 0 || y[i] > py === y[j] > py) continue;
			if (x[i] + (py - y[i]) / (y[j] - y[i]) * (x[j] - x[i]) <= px) continue;
			w += y[j] > y[i] ? 1 : -1;
		}
		return w;
	},

	contains(loop, px, py) {
		const { x, y, next } = this;
		let inside = false;
		let i = loop.start;
		do {
			const j = next[i];
			if (y[i] > py !== y[j] > py && px < x[i] + (py - y[i]) / (y[j] - y[i]) * (x[j] - x[i])) inside = !inside;
			i = j;
		} while (i !== loop.start);
		return inside;
	},

	// uncrossing a fold leaves its inverted half behind: a real shore has water on its left
	inverted(loop) {
		const { x, y, next } = this;
		let best = loop.start;
		let bestL = -1;
		let i = loop.start;
		do {
			const j = next[i];
			const l = (x[j] - x[i]) * (x[j] - x[i]) + (y[j] - y[i]) * (y[j] - y[i]);
			if (l > bestL && !this.isEdge(i)) {
				bestL = l;
				best = i;
			}
			i = j;
		} while (i !== loop.start);
		const j = next[best];
		const px = (x[best] + x[j]) * 0.5 - (y[j] - y[best]) * 1e-3;
		const py = (y[best] + y[j]) * 0.5 + (x[j] - x[best]) * 1e-3;
		return this.winding(px, py) !== 1;
	},

	dropLoop(loop) {
		let i = loop.start;
		do {
			const j = this.next[i];
			this.drop(i);
			i = j;
		} while (i !== loop.start);
	},

	// puddles and specks are remains of a cut, not rivers; a spring keeps its water however small
	clean(uncrossed, sources) {
		this.collect();
		let dropped = 0;
		for (let k = 0; k < this.loopCount; k++) {
			const loop = this.loops[k];
			const small = loop.n < 4 || (loop.area > 0 ? loop.area < this.MIN_LAKE : -loop.area < this.MIN_ISLE);
			const bad = small ? !this.hasSource(loop, sources) : uncrossed > 0 && this.inverted(loop);
			if (!bad) continue;
			this.dropLoop(loop);
			dropped++;
		}
		if (dropped) this.collect();
		this.stats.dropped += dropped;
		return dropped;
	},

	hasSource(loop, sources) {
		if (loop.area <= 0) return false;
		for (let s = 0; s < sources.length; s++) if (this.contains(loop, sources[s].x, sources[s].y)) return true;
		return false;
	},

	// ---- seed

	// Shores of the initial water: the zero contour of the distance to any channel. The union is
	// taken before a curve exists, so crossing or touching channels seed joined shores.
	seed(map, reaches) {
		this.reset(map);
		const step = 0.5;
		const gx = map.nx * 2 + 1;
		const gy = map.ny * 2 + 1;
		// one dry ring outside the map closes every contour
		const w = gx + 2;
		const h = gy + 2;
		const field = new Float32Array(w * h).fill(-1);
		for (const reach of reaches) this.stamp(field, w, gx, gy, step, reach.samples);
		this.trace(field, w, h, step);
		for (let k = 0; k < 4; k++) this.remesh();
		this.clean(0, []);
	},

	stamp(field, w, gx, gy, step, samples) {
		const n = samples.length;
		for (let k = 0; k + 1 < n; k++) {
			const a = samples[k];
			const b = samples[k + 1];
			const ra = Math.max(this.DRY_WIDTH, a.w || 0) * 0.5;
			const rb = Math.max(this.DRY_WIDTH, b.w || 0) * 0.5;
			const r = Math.max(ra, rb) + 1;
			let ax = a.x;
			let ay = a.y;
			let bx = b.x;
			let by = b.y;
			const out = 2 * this.EDGE_NEAR / (Math.hypot(bx - ax, by - ay) || 1);
			if (k === 0 && this.edgeNear(a)) { ax += (ax - bx) * out; ay += (ay - by) * out; }
			else if (k === n - 2 && this.edgeNear(b)) { bx += (bx - ax) * out; by += (by - ay) * out; }
			const dx = bx - ax;
			const dy = by - ay;
			const l2 = dx * dx + dy * dy;
			const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - this.x0) / step));
			const i1 = Math.min(gx - 1, Math.ceil((Math.max(ax, bx) + r - this.x0) / step));
			const j0 = Math.max(0, Math.floor((Math.min(ay, by) - r - this.y0) / step));
			const j1 = Math.min(gy - 1, Math.ceil((Math.max(ay, by) + r - this.y0) / step));
			for (let j = j0; j <= j1; j++) {
				for (let i = i0; i <= i1; i++) {
					const px = this.x0 + i * step - ax;
					const py = this.y0 + j * step - ay;
					let t = l2 > 0 ? (px * dx + py * dy) / l2 : 0;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					const v = ra + (rb - ra) * t - Math.hypot(px - dx * t, py - dy * t);
					const c = i + 1 + (j + 1) * w;
					if (v > field[c]) field[c] = v;
				}
			}
		}
	},

	// map side a channel end leaves through: top 1, right 2, bottom 4, left 8, none 0
	edgeNear(p) {
		if (this.y1 - p.y < this.EDGE_NEAR) return 4;
		if (this.x1 - p.x < this.EDGE_NEAR) return 2;
		if (p.x - this.x0 < this.EDGE_NEAR) return 8;
		return p.y - this.y0 < this.EDGE_NEAR ? 1 : 0;
	},

	// marching squares, directed: inside a cell the contour runs from the boundary point where
	// a walk around the cell leaves the water to the point where it enters again
	trace(field, w, h, step) {
		const ids = new Map();
		const at = (cx, cy, dx, dy) => {
			const key = (cx + cy * w) * 2 + dy;
			let id = ids.get(key);
			if (id !== undefined) return id;
			const a = field[cx + cy * w];
			const b = field[cx + dx + (cy + dy) * w];
			const t = a / (a - b);
			const px = this.x0 + (cx - 1 + dx * t) * step;
			const py = this.y0 + (cy - 1 + dy * t) * step;
			id = this.add(px, py);
			this.place(id, px, py);
			this.next[id] = -1;
			ids.set(key, id);
			return id;
		};
		const wet = (cx, cy) => field[cx + cy * w] > 0;
		for (let j = 0; j + 1 < h; j++) {
			for (let i = 0; i + 1 < w; i++) {
				const c0 = wet(i, j);
				const c1 = wet(i + 1, j);
				const c2 = wet(i + 1, j + 1);
				const c3 = wet(i, j + 1);
				if (c0 === c1 && c1 === c2 && c2 === c3) continue;
				const outs = [];
				const ins = [];
				const visit = (from, to, id, order) => { if (from !== to) (from ? outs : ins).push([order, id()]); };
				visit(c0, c1, () => at(i, j, 1, 0), 0);
				visit(c1, c2, () => at(i + 1, j, 0, 1), 1);
				visit(c2, c3, () => at(i, j + 1, 1, 0), 2);
				visit(c3, c0, () => at(i, j, 0, 1), 3);
				if (outs.length === 1) {
					this.link(outs[0][1], ins[0][1]);
					continue;
				}
				// two wet corners across a cell: its mean decides whether the water connects
				const mean = field[i + j * w] + field[i + 1 + j * w] + field[i + (j + 1) * w] + field[i + 1 + (j + 1) * w];
				const turn = mean > 0 ? 1 : 3;
				for (const out of outs) this.link(out[1], ins.find(e => e[0] === (out[0] + turn) % 4)[1]);
			}
		}
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
