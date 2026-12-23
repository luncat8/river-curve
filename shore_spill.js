// owns: overflow — where fed water without a mouth runs over, and how it reaches the map edge
// edit for: overflow route, front speed, mouth detection

// Water that is fed but has no way out fills its hollow and leaves over the lowest rim. The map is
// flooded backwards from its open sides, always over the lowest land first: a cell reached earlier
// lies closer to the way out, and the cell it was reached from is the next one downstream.
const SHORESPILL = {
	// width of an overflow front, in cells
	FRONT: 3,
	// how many cells downstream the front looks for its direction
	AHEAD: 3,
	// terrain changes slowly; flow solves between two floodings
	REFRESH: 32,

	rank: null,
	down: null,
	key: null,
	heap: null,
	count: 0,
	age: 0,
	// per overflowing loop: water cell, map position, direction downstream
	fronts: [],

	reset(map) {
		const cells = map.nx * map.ny;
		this.rank = new Int32Array(cells);
		this.down = new Int32Array(cells);
		this.key = new Float64Array(cells);
		this.heap = new Int32Array(cells);
		this.age = 0;
		this.fronts.length = 0;
	},

	locate(map, sources) {
		this.fronts.length = 0;
		for (let l = 0; l < SHORE.loopCount; l++) {
			const loop = SHORE.loops[l];
			if (loop.area > 0 && SHORE.hasSource(loop, sources) && !this.hasMouth(loop)) this.overflow(map, loop);
		}
		if (!this.fronts.length) this.age = 0;
	},

	hasMouth(loop) {
		let i = loop.start;
		do {
			if (SHORE.isEdge(i) && this.drainsAt(i)) return true;
			i = SHORE.next[i];
		} while (i !== loop.start);
		return false;
	},

	drainsAt(i) {
		const { x, y, next, x1, y1 } = SHORE;
		const bit = y[i] === y[next[i]] ? (y[i] === y1 ? 4 : 1) : x[i] === x1 ? 2 : 8;
		return (SHOREFLOW.openSides & bit) !== 0;
	},

	overflow(map, loop) {
		if (this.age-- <= 0) this.flood(map);
		const S = SHORE;
		let low = -1;
		let cell = -1;
		let i = loop.start;
		do {
			if (!S.isEdge(i)) {
				const c = Math.round(RIVER.clamp(S.x[i] + S.nx[i], map.nx - 1)) + Math.round(RIVER.clamp(S.y[i] + S.ny[i], map.ny - 1)) * map.nx;
				if (this.rank[c] >= 0 && (cell < 0 || this.rank[c] < this.rank[cell])) {
					cell = c;
					low = i;
				}
			}
			i = S.next[i];
		} while (i !== loop.start);
		const k = low < 0 ? -1 : SHOREFLOW.cellInside(S, low);
		if (k < 0) return;
		SHOREFLOW.edge[SHOREFLOW.cell[k]] += 1;
		for (let s = 0; s < this.AHEAD && this.down[cell] >= 0; s++) cell = this.down[cell];
		const dx = cell % map.nx - S.x[low];
		const dy = ((cell / map.nx) | 0) - S.y[low];
		const d = Math.hypot(dx, dy) || 1;
		this.fronts.push({ k, x: S.x[low], y: S.y[low], dx: dx / d, dy: dy / d });
	},

	// what runs over covers new land: at constant depth a discharge q takes q / depth per time unit
	advance(move, depth, dt) {
		const S = SHORE;
		const near = this.FRONT * this.FRONT / 4;
		for (const f of this.fronts) {
			const dn = Math.min(WATER.DN_MAX, SHOREFLOW.fEdge[f.k] / (depth * this.FRONT) * dt);
			for (let i = 0; i < S.size; i++) {
				if (S.next[i] < 0 || S.isEdge(i)) continue;
				if ((S.x[i] - f.x) * (S.x[i] - f.x) + (S.y[i] - f.y) * (S.y[i] - f.y) > near) continue;
				const facing = S.nx[i] * f.dx + S.ny[i] * f.dy;
				if (facing > 0) move[i] += dn * facing;
			}
		}
	},

	flood(map) {
		const { nx, ny } = map;
		const { rank, down } = this;
		const open = SHOREFLOW.openSides;
		this.age = this.REFRESH;
		this.count = 0;
		rank.fill(-1);
		for (let i = 0; i < nx; i++) {
			if (open & 1) this.reach(map, i, -1);
			if (open & 4) this.reach(map, i + (ny - 1) * nx, -1);
		}
		for (let j = 0; j < ny; j++) {
			if (open & 8) this.reach(map, j * nx, -1);
			if (open & 2) this.reach(map, nx - 1 + j * nx, -1);
		}
		// a closed side is a valley wall: its border cells carry no water
		const i0 = open & 8 ? 0 : 1;
		const i1 = nx - (open & 2 ? 1 : 2);
		const j0 = open & 1 ? 0 : 1;
		const j1 = ny - (open & 4 ? 1 : 2);
		for (let order = 0; this.count; order++) {
			const c = this.pop();
			rank[c] = order;
			const i = c % nx;
			const j = (c / nx) | 0;
			if (i > i0) this.reach(map, c - 1, c);
			if (i < i1) this.reach(map, c + 1, c);
			if (j > j0) this.reach(map, c - nx, c);
			if (j < j1) this.reach(map, c + nx, c);
		}
	},

	// rank -2 marks a cell that waits in the heap
	reach(map, c, from) {
		if (this.rank[c] !== -1) return;
		const ground = MAP.ground(map, c);
		// the small rise per cell leads straight out of a filled hollow
		this.key[c] = from < 0 ? ground : Math.max(ground, this.key[from] + 1e-7);
		this.rank[c] = -2;
		this.down[c] = from;
		const { heap, key } = this;
		let i = this.count++;
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (key[heap[up]] <= key[c]) break;
			heap[i] = heap[up];
			i = up;
		}
		heap[i] = c;
	},

	pop() {
		const { heap, key } = this;
		const top = heap[0];
		const last = heap[--this.count];
		let i = 0;
		for (let kid = 1; kid < this.count; kid = 2 * i + 1) {
			if (kid + 1 < this.count && key[heap[kid + 1]] < key[heap[kid]]) kid++;
			if (key[heap[kid]] >= key[last]) break;
			heap[i] = heap[kid];
			i = kid;
		}
		heap[i] = last;
		return top;
	},
};

if (typeof module !== 'undefined') module.exports = SHORESPILL;
