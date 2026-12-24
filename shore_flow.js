// owns: the water between the shores — exact wet areas, water level, velocity, suspended sediment
// edit for: rasterization, level equations, downhill transport, bend lag

// The area enclosed by the shores is cut by a half-cell grid. Openings between cells are the
// exact lengths left free by the shores, so an island, a split or a confluence needs no node:
// water simply finds every opening. Level drives flow, u = K * -grad(level), with K from Manning.
const SHOREFLOW = {
	H: 0.5,
	// an outlet cell reaches the edge over half a cell
	EDGE_GAIN: 2,
	// a closed outlet opens within the same solve once the water stands this far above it, in depths
	SPILL: 0.1,
	SEED_ITERATIONS: 200,
	// shores move slowly: each step starts from the last level and only has to follow
	STEP_ITERATIONS: 30,
	// Pressure crosses a river far faster than its water does. Storage only has to keep a pool
	// without an outlet solvable; more than that starves the tail of a growing river.
	STORAGE: 2e-4,
	// fraction of a cell below which it holds no water
	MIN_AREA: 2e-3,
	// bend memory in mean widths: water keeps turning this long after the shore straightens
	LAG_WIDTHS: 2.5,

	stride: 0,
	gx: 0,
	gy: 0,
	size: 0,
	// dense per-cell fields
	area: null,
	openW: null,
	openN: null,
	edge: null,
	pos: null,
	level: null,
	load: null,
	// speed survives re-rasterization, so K does not restart when a shore moves
	speedAt: null,
	// wet cells in compact order
	n: 0,
	cap: 0,
	cell: null,
	west: null,
	north: null,
	gW: null,
	gN: null,
	gEdge: null,
	fW: null,
	fN: null,
	fEdge: null,
	diag: null,
	b: null,
	ux: null,
	uy: null,
	speed: null,
	wx: null,
	wy: null,
	turn: null,
	turnW: null,
	tmp: null,
	tmpW: null,
	bend: null,
	// speed of the whole section, evened out from shore to shore
	pace: null,
	tmpP: null,
	feed: null,
	pending: null,
	added: null,
	order: null,
	i0: 0,
	i1: -1,
	j0: 0,
	j1: -1,
	meanWidth: 1,
	wetArea: 0,
	iterations: 0,
	exported: 0,
	outflow: 0,
	// sediment of cells that fell dry with no water next to them: [map cell, mass] pairs
	stranded: [],

	reset(map) {
		this.gx = map.nx * 2;
		this.gy = map.ny * 2;
		this.stride = this.gx + 2;
		this.size = this.stride * (this.gy + 2);
		for (const key of ['area', 'openW', 'openN', 'edge', 'level', 'load', 'speedAt']) this[key] = new Float64Array(this.size);
		this.pos = new Int32Array(this.size).fill(-1);
		SHORESOLVER.reset(this.stride, this.gy);
		this.n = 0;
		this.i0 = 0;
		this.j0 = 0;
		this.i1 = -1;
		this.j1 = -1;
		if (!this.cap) this.grow(4096);
	},

	grow(cap) {
		for (const key of ['gW', 'gN', 'gEdge', 'fW', 'fN', 'fEdge', 'diag', 'b', 'ux', 'uy', 'speed',
			'wx', 'wy', 'turn', 'turnW', 'tmp', 'tmpW', 'bend', 'pace', 'tmpP', 'feed']) this[key] = new Float64Array(cap);
		for (const key of ['west', 'north', 'pending', 'added']) this[key] = new Int32Array(cap);
		for (const key of ['cell', 'order']) {
			const old = this[key];
			this[key] = new Int32Array(cap);
			if (old) this[key].set(old);
		}
		SHORESOLVER.grow(cap);
		this.cap = cap;
	},

	mapCell(map, c) {
		return ((c % this.stride) >> 1) + (((c / this.stride) | 0) >> 1) * map.nx;
	},

	// ---- exact coverage

	// Signed crossings of the grid lines plus a running sum: the order of the shores does not
	// matter and nothing is sorted. The result is exact for straight spans.
	raster(shore, map) {
		const { area, openW, openN, edge, stride } = this;
		// a shore in the last row closes its openings in the row below
		for (let j = this.j0; j <= this.j1 + 1; j++) {
			const from = this.i0 + j * stride;
			const to = this.i1 + 2 + j * stride;
			area.fill(0, from, to);
			openW.fill(0, from, to);
			openN.fill(0, from, to);
			edge.fill(0, from, to);
		}
		let i0 = this.gx;
		let j0 = this.gy;
		let i1 = 0;
		let j1 = 0;
		const { x, y, next } = shore;
		for (let a = 0; a < shore.size; a++) {
			const b = next[a];
			if (b < 0) continue;
			const ax = (x[a] - shore.x0) * 2;
			const ay = (y[a] - shore.y0) * 2;
			if (ax < i0) i0 = ax;
			if (ax > i1) i1 = ax;
			if (ay < j0) j0 = ay;
			if (ay > j1) j1 = ay;
			this.walk(ax, ay, (x[b] - shore.x0) * 2, (y[b] - shore.y0) * 2);
		}
		this.i0 = i0 | 0;
		this.j0 = j0 | 0;
		this.i1 = Math.min(this.gx, i1 | 0);
		this.j1 = Math.min(this.gy, j1 | 0);
		for (let j = this.j0; j <= this.j1; j++) {
			let sa = 0;
			let sn = 0;
			for (let c = this.i0 + j * stride, end = this.i1 + j * stride; c <= end; c++) {
				sa += area[c];
				sn += openN[c];
				area[c] = sa;
				openN[c] = sn;
				if (j > this.j0) openW[c] += openW[c - stride];
			}
			// the running sum ends here; its last fragment is not water
			area[this.i1 + 1 + j * stride] = 0;
		}
		this.settle(map);
	},

	walk(ax, ay, bx, by) {
		const { gx, gy, stride, openW, openN, edge } = this;
		if (ay === gy && by === gy) this.markEdge(ax, bx, (gy - 1) * stride, 1, 4);
		else if (ay === 0 && by === 0) this.markEdge(ax, bx, 0, 1, 1);
		else if (ax === gx && bx === gx) this.markEdge(ay, by, gx - 1, stride, 2);
		else if (ax === 0 && bx === 0) this.markEdge(ay, by, 0, stride, 8);
		const dx = bx - ax;
		const dy = by - ay;
		let i = Math.floor(ax);
		let j = Math.floor(ay);
		const ie = Math.floor(bx);
		const je = Math.floor(by);
		const si = dx > 0 ? 1 : -1;
		const sj = dy > 0 ? 1 : -1;
		let px = ax;
		let py = ay;
		let left = Math.abs(ie - i) + Math.abs(je - j);
		while (left-- > 0) {
			const lx = si > 0 ? i + 1 : i;
			const ly = sj > 0 ? j + 1 : j;
			const tx = i === ie ? 2 : (lx - ax) / dx;
			const ty = j === je ? 2 : (ly - ay) / dy;
			if (tx <= ty) {
				const cy = Math.min(j + 1, Math.max(j, ay + dy * tx));
				this.piece(i, j, px, py, lx, cy);
				const c = lx + j * stride;
				openW[c] += si * (j + 1 - cy);
				openW[c + stride] += si * (cy - j);
				px = lx;
				py = cy;
				i += si;
			} else {
				const cx = Math.min(i + 1, Math.max(i, ax + dx * ty));
				this.piece(i, j, px, py, cx, ly);
				const c = i + ly * stride;
				openN[c] -= sj * (i + 1 - cx);
				openN[c + 1] -= sj * (cx - i);
				px = cx;
				py = ly;
				j += sj;
			}
		}
		this.piece(i, j, px, py, bx, by);
	},

	piece(i, j, ax, ay, bx, by) {
		const dy = by - ay;
		if (!dy) return;
		const c = i + j * this.stride;
		const f = (ax + bx) * 0.5 - i;
		this.area[c] -= dy * (1 - f);
		this.area[c + 1] -= dy * f;
	},

	markEdge(a, b, base, step, side) {
		if (!(this.openSides & side)) return;
		const lo = Math.min(a, b);
		const hi = Math.max(a, b);
		for (let i = Math.floor(lo); i < hi; i++) {
			this.edge[base + i * step] += Math.min(hi, i + 1) - Math.max(lo, i);
		}
	},
	// a thinner opening, in half-cells, fades out of the velocity instead of dropping out
	MIN_OPEN: 0.3,
	// a farther cell answers for a shore only when clearly fuller: rounding must not choose
	FULLER: 0.02,
	// at a quarter, four neighbours swap instead of mixing and leave a checkerboard
	MIX: 0.2,
	// bit per map side where a river leaves: top 1, right 2, bottom 4, left 8
	openSides: 0,

	// Swap the wet set. New cells take the level beside them; a cell that fell dry passes its
	// sediment to the water next to it or leaves it to the bank.
	settle(map) {
		const { area, pos, level, load, stride } = this;
		const cells = (this.i1 - this.i0 + 1) * (this.j1 - this.j0 + 1);
		if (cells > this.cap) this.grow(Math.min(this.gx * this.gy, cells * 2));
		const old = this.n;
		const was = this.pending;
		for (let k = 0; k < old; k++) was[k] = this.cell[this.order[k]];
		this.stranded.length = 0;
		// cells keep last step's downhill order, which is the best order to eliminate them in
		let n = 0;
		for (let k = 0; k < old; k++) if (this.fill(was[k])) this.cell[n++] = was[k];
		let fresh = 0;
		let wet = 0;
		const { added } = this;
		for (let j = this.j0; j <= this.j1 && j < this.gy; j++) {
			for (let i = this.i0; i <= this.i1 && i < this.gx; i++) {
				const c = i + j * stride;
				const a = this.fill(c);
				if (!a) continue;
				wet += a;
				if (pos[c] >= 0) continue;
				added[fresh++] = c;
				this.cell[n++] = c;
			}
		}
		for (let pass = 0; pass < 4 && fresh; pass++) fresh = this.inherit(fresh);
		for (let k = 0; k < fresh; k++) level[added[k]] = MAP.ground(map, this.mapCell(map, added[k]));
		for (let k = 0; k < old; k++) pos[was[k]] = -1;
		for (let k = 0; k < n; k++) {
			pos[this.cell[k]] = k;
			this.order[k] = k;
		}
		for (let k = 0; k < old; k++) {
			const c = was[k];
			if (pos[c] >= 0 || !load[c]) continue;
			const to = this.wetNear(c);
			if (to >= 0) load[to] += load[c];
			else this.stranded.push(this.mapCell(map, c), load[c]);
			load[c] = 0;
		}
		this.n = n;
		this.wetArea = wet * this.H * this.H;
	},

	fill(c) {
		const a = this.area[c];
		if (a > this.MIN_AREA) return a < 1 ? a : this.area[c] = 1;
		return this.area[c] = 0;
	},

	inherit(fresh) {
		const { pos, level, added, stride } = this;
		let left = 0;
		for (let k = 0; k < fresh; k++) {
			const c = added[k];
			let sum = 0;
			let m = 0;
			for (let d = 0; d < 4; d++) {
				const s = c + (d === 0 ? 1 : d === 1 ? -1 : d === 2 ? stride : -stride);
				if (s < 0 || s >= this.size || pos[s] < 0) continue;
				sum += level[s];
				m++;
			}
			if (m) {
				level[c] = sum / m;
				pos[c] = 0;
			}
			else added[left++] = c;
		}
		return left;
	},

	wetNear(c) {
		const { pos, stride } = this;
		for (let r = 1; r <= 2; r++) {
			for (let dj = -r; dj <= r; dj++) {
				for (let di = -r; di <= r; di++) {
					const s = c + di + dj * stride;
					if (s >= 0 && s < this.size && pos[s] >= 0) return s;
				}
			}
		}
		return -1;
	},

	// ---- level

	// Water storage makes the solve implicit in time: a still lake keeps its level, a cut-off
	// loop settles, and a change at the spring travels down the river.
	solve(map, dt, sources, conveyance, depth, cap) {
		const { n, cell, pos, area, openW, openN, edge, level, stride, west, north, gW, gN, gEdge, diag, b, wx } = this;
		const fast = conveyance * conveyance;
		const uMin = conveyance * Math.sqrt(LAW.MIN_SLOPE);
		const store = this.STORAGE * this.H * this.H / dt;
		// K settles toward u = C * sqrt(slope); the last velocity gives the slope it needed
		for (let k = 0; k < n; k++) {
			const c = cell[k];
			wx[k] = fast / Math.max(this.speedAt[c], uMin);
			diag[k] = store * Math.max(area[c], 0.05);
			b[k] = diag[k] * level[c];
		}
		for (let k = 0; k < n; k++) {
			const c = cell[k];
			gW[k] = gN[k] = gEdge[k] = 0;
			const w = pos[c - 1];
			const u = c >= stride ? pos[c - stride] : -1;
			west[k] = w;
			north[k] = u;
			if (w >= 0 && openW[c] > 1e-6) {
				const g = Math.sqrt(wx[k] * wx[w]) * depth * openW[c];
				gW[k] = g;
				diag[k] += g;
				diag[w] += g;
			}
			if (u >= 0 && openN[c] > 1e-6) {
				const g = Math.sqrt(wx[k] * wx[u]) * depth * openN[c];
				gN[k] = g;
				diag[k] += g;
				diag[u] += g;
			}
		}
		this.drain(map, depth, 0);
		for (let s = 0; s < sources.length; s++) if (sources[s].k >= 0) b[sources[s].k] += sources[s].q;
		this.iterations = SHORESOLVER.solve(this, cap);
		// a mouth that moved can leave only dry outlets behind: open those the water rose above
		for (let pass = 0; pass < 3 && this.drain(map, depth, this.SPILL * depth); pass++) this.iterations += SHORESOLVER.solve(this, cap);
		this.flux(map, depth);
	},

	// The map edge only drains, and only where the water stands higher than the outlet by `above`.
	drain(map, depth, above) {
		const { n, cell, edge, level, gEdge, diag, b, wx } = this;
		let opened = 0;
		for (let k = 0; k < n; k++) {
			const c = cell[k];
			if (!edge[c] || gEdge[k]) continue;
			const out = SHORELAND.outletGround(map, this.mapCell(map, c));
			if (level[c] <= out + above) continue;
			gEdge[k] = wx[k] * depth * edge[c] * this.EDGE_GAIN;
			diag[k] += gEdge[k];
			b[k] += gEdge[k] * out;
			opened++;
		}
		return opened;
	},

	flux(map, depth) {
		const { n, cell, west, north, gW, gN, gEdge, fW, fN, fEdge, level, ux, uy, wx, wy, speed, openW, openN } = this;
		const face = depth * this.H;
		for (let k = 0; k < n; k++) ux[k] = uy[k] = wx[k] = wy[k] = 0;
		this.outflow = 0;
		for (let k = 0; k < n; k++) {
			const c = cell[k];
			const w = west[k];
			const u = north[k];
			fW[k] = gW[k] ? gW[k] * (level[cell[w]] - level[c]) : 0;
			fN[k] = gN[k] ? gN[k] * (level[cell[u]] - level[c]) : 0;
			fEdge[k] = 0;
			if (gW[k]) {
				ux[k] += fW[k];
				ux[w] += fW[k];
				wx[k] += openW[c];
				wx[w] += openW[c];
			}
			if (gN[k]) {
				uy[k] += fN[k];
				uy[u] += fN[k];
				wy[k] += openN[c];
				wy[u] += openN[c];
			}
			if (!gEdge[k]) continue;
			const f = gEdge[k] * (level[c] - SHORELAND.outletGround(map, this.mapCell(map, c)));
			fEdge[k] = f > 0 ? f : 0;
			this.outflow += fEdge[k];
		}
		for (let k = 0; k < n; k++) {
			ux[k] /= Math.max(wx[k], this.MIN_OPEN) * face;
			uy[k] /= Math.max(wy[k], this.MIN_OPEN) * face;
			speed[k] = Math.sqrt(ux[k] * ux[k] + uy[k] * uy[k]);
			const c = cell[k];
			const last = this.speedAt[c];
			this.speedAt[c] = last > 0 ? Math.sqrt(last * Math.max(speed[k], 1e-4)) : speed[k];
		}
	},

	// ---- bend

	// Turn of the flow, felt across the whole width: both shores write their curvature into the
	// water, it mixes sideways, so a bay that widens on both sides alike does not steer.
	clearTurn() {
		this.turn.fill(0, 0, this.n);
		this.turnW.fill(0, 0, this.n);
	},

	mixAcross() {
		const { n, west, north, gW, gN, turn, turnW, tmp, tmpW, pace, tmpP, speed } = this;
		for (let k = 0; k < n; k++) pace[k] = speed[k];
		const across = this.meanWidth / this.H;
		const passes = Math.max(3, Math.min(12, Math.ceil(across * across * 0.4)));
		for (let s = 0; s < passes; s++) {
			for (let k = 0; k < n; k++) {
				tmp[k] = turn[k];
				tmpW[k] = turnW[k];
				tmpP[k] = pace[k];
			}
			for (let k = 0; k < n; k++) {
				if (gW[k]) this.blend(k, west[k]);
				if (gN[k]) this.blend(k, north[k]);
			}
		}
	},

	blend(a, b) {
		const { turn, turnW, pace, tmp, tmpW, tmpP, area, cell } = this;
		const wetA = area[cell[a]];
		const wetB = area[cell[b]];
		const dv = this.MIX * (tmp[b] - tmp[a]);
		const dw = this.MIX * (tmpW[b] - tmpW[a]);
		// by water, so a sliver of a cell at the rim does not slow its full neighbour
		const dp = this.MIX * Math.min(wetA, wetB) * (tmpP[b] - tmpP[a]);
		turn[a] += dv;
		turn[b] -= dv;
		turnW[a] += dw;
		turnW[b] -= dw;
		pace[a] += dp / wetA;
		pace[b] -= dp / wetB;
	},

	// Eddies carry sediment across the stream lines, from the shore that is cut to the one that grows.
	mixLoad() {
		const { n, cell, west, north, gW, gN, area, load, tmp } = this;
		for (let k = 0; k < n; k++) tmp[k] = load[cell[k]] / area[cell[k]];
		for (let k = 0; k < n; k++) {
			const c = cell[k];
			for (let side = 0; side < 2; side++) {
				if (!(side ? gN[k] : gW[k])) continue;
				const o = side ? north[k] : west[k];
				const d = cell[o];
				const f = 0.2 * Math.min(area[c], area[d]) * (tmp[k] - tmp[o]);
				load[c] -= f;
				load[d] += f;
			}
		}
	},

	// ---- downhill sweep

	// Water only runs to a lower level, so the wet cells sort themselves: one visit per cell in
	// flow order moves the sediment and the bend memory implicitly, for any step and any split.
	sweep(dt, depth, sources) {
		const { n, cell, pos, area, load, west, north, fW, fN, fEdge, pending, order, feed, bend, turn, turnW, speed, wx, stride } = this;
		const volume = this.H * this.H * depth;
		const lag = this.LAG_WIDTHS * this.meanWidth;
		let tail = 0;
		for (let k = 0; k < n; k++) {
			feed[k] = bend[k] = wx[k] = 0;
			pending[k] = 0;
		}
		for (let k = 0; k < n; k++) {
			if (fW[k]) pending[fW[k] > 0 ? k : west[k]]++;
			if (fN[k]) pending[fN[k] > 0 ? k : north[k]]++;
		}
		for (let s = 0; s < sources.length; s++) {
			if (sources[s].k < 0) continue;
			feed[sources[s].k] += sources[s].load;
			wx[sources[s].k] += sources[s].q;
		}
		for (let k = 0; k < n; k++) if (!pending[k]) order[tail++] = k;
		let exported = 0;
		for (let head = 0; head < tail; head++) {
			const k = order[head];
			const c = cell[k];
			const e = pos[c + 1];
			const d = pos[c + stride];
			const toW = fW[k] < 0 ? -fW[k] : 0;
			const toN = fN[k] < 0 ? -fN[k] : 0;
			const toE = e >= 0 && fW[e] > 0 ? fW[e] : 0;
			const toS = d >= 0 && fN[d] > 0 ? fN[d] : 0;
			const out = toW + toN + toE + toS + fEdge[k];
			const v = volume * area[c];
			// shores bend the water they touch; upstream water arrives still turning
			const own = turnW[k] > 1e-9 ? v * speed[k] / lag : 0;
			const total = wx[k] + own;
			bend[k] = total > 0 ? (bend[k] + (own ? own * turn[k] / turnW[k] : 0)) / total : 0;
			const mass = load[c] + feed[k];
			const kept = mass / (1 + dt * out / v);
			load[c] = kept;
			const carry = dt * kept / v;
			if (toW) tail = this.pass(west[k], toW, carry, bend[k], tail);
			if (toN) tail = this.pass(north[k], toN, carry, bend[k], tail);
			if (toE) tail = this.pass(e, toE, carry, bend[k], tail);
			if (toS) tail = this.pass(d, toS, carry, bend[k], tail);
			exported += fEdge[k] * carry;
		}
		this.exported = exported;
		return tail;
	},

	pass(to, f, carry, bend, tail) {
		this.feed[to] += f * carry;
		this.bend[to] += f * bend;
		this.wx[to] += f;
		if (--this.pending[to] === 0) this.order[tail++] = to;
		return tail;
	},

	// ---- probes

	// the fullest wet cell in front of a shore node; slivers hold too little water to speak for it
	cellInside(shore, i) {
		let best = -1;
		let most = -this.FULLER;
		// even the thinnest strait must answer: it may be all that carries the river
		for (let d = Math.min(0.25, shore.gap[i] * 0.5); d < 1 && d <= shore.gap[i]; d += 0.35) {
			const k = this.cellAt(shore, shore.x[i] - shore.nx[i] * d, shore.y[i] - shore.ny[i] * d);
			if (k < 0 || this.area[this.cell[k]] <= most + this.FULLER) continue;
			most = this.area[this.cell[k]];
			best = k;
		}
		return best;
	},

	// nearest wet cell to a fixed point such as a spring
	cellNear(shore, px, py) {
		for (let r = 0; r < 3; r += 0.5) {
			for (let a = 0; a < 8; a++) {
				const k = this.cellAt(shore, px + r * Math.cos(a * Math.PI / 4), py + r * Math.sin(a * Math.PI / 4));
				if (k >= 0) return k;
			}
		}
		return -1;
	},

	cellAt(shore, px, py) {
		let i = Math.floor((px - shore.x0) * 2);
		let j = Math.floor((py - shore.y0) * 2);
		i = i < 0 ? 0 : i >= this.gx ? this.gx - 1 : i;
		j = j < 0 ? 0 : j >= this.gy ? this.gy - 1 : j;
		return this.pos[i + j * this.stride];
	},

	totalLoad() {
		let sum = 0;
		for (let k = 0; k < this.n; k++) sum += this.load[this.cell[k]];
		return sum;
	},
};

if (typeof module !== 'undefined') module.exports = SHOREFLOW;
