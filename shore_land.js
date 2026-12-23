// owns: material exchange between the terrain and the water between the shores
// edit for: what eroded land gives, how left land is filled, bar height, resistance of a bank

// The terrain follows the area the water takes or leaves, whichever force moved the shore. A map
// cell that is part wet holds the dry part's land only, so its remaining column shrinks with the
// dry share and no material is counted twice.
const SHORELAND = {
	// height of new land above the water, in water depths
	BAR: 0.15,
	// a bank is felt this far beyond the shore, in cells
	AHEAD: 0.6,
	// thinner dry shares are read as this much, so a crumb cannot stand for a cliff
	MIN_DRY: 0.2,
	// half-cells around a map cell whose water can fill it
	RING: 1,

	// wet share of each map cell the terrain is settled for
	wet: null,
	// the map edge keeps the height it had, so bars at a mouth cannot lift the whole river
	base: null,
	near: new Int32Array(64),

	reset(map) {
		this.wet = new Float64Array(map.nx * map.ny);
		this.base = map.heights.slice();
	},

	outletGround(map, i) {
		const x = i % map.nx;
		const y = (i / map.nx) | 0;
		if (x > 0 && y > 0 && x < map.nx - 1 && y < map.ny - 1) return MAP.ground(map, i);
		return this.base[i] + MAP.tiltAt(map, i);
	},

	// out: eroded and deposited mass is added to it; without out the bed is dug before the ledger starts
	exchange(map, out) {
		const { area, stride } = SHOREFLOW;
		const { wet } = this;
		for (let j = 0, i = 0; j < map.ny; j++) {
			let c = 2 * j * stride;
			for (let x = 0; x < map.nx; x++, i++, c += 2) {
				const now = (area[c] + area[c + 1] + area[c + stride] + area[c + stride + 1]) * 0.25;
				const was = wet[i];
				if (now === was) continue;
				wet[i] = now;
				if (now > was) this.take(map, i, c, was, now, out);
				else if (out) this.fill(map, i, c, was, now, out);
			}
		}
	},

	take(map, i, c, was, now, out) {
		const F = SHOREFLOW;
		const { area, stride } = F;
		if (!(was < 1)) return;
		let to = c;
		if (area[c + 1] > area[to]) to = c + 1;
		if (area[c + stride] > area[to]) to = c + stride;
		if (area[c + stride + 1] > area[to]) to = c + stride + 1;
		const gone = (now - was) / (1 - was);
		const ground = MAP.ground(map, i);
		const head = Math.max(0, ground - F.level[to]);
		const h = map.heights[i];
		const r = map.reserve[i];
		map.heights[i] = h - head * gone;
		map.reserve[i] = r * (1 - gone);
		if (!out) return;
		const mass = h - map.heights[i] + r - map.reserve[i];
		F.load[to] += mass;
		out.eroded += mass;
	},

	// what the water left becomes land as far as its sediment reaches; the rest stays an old bed,
	// lower and easier to take again
	fill(map, i, c, was, now, out) {
		const F = SHOREFLOW;
		const left = was - now;
		const from = this.waterNear(c);
		if (!from) return;
		const { near } = this;
		let load = 0;
		let level = 0;
		for (let k = 0; k < from; k++) {
			load += F.load[near[k]];
			level += F.level[near[k]];
		}
		if (!(load > 0)) return;
		const under = Math.min(left * map.depth, (1 - now) * map.depth - map.reserve[i]);
		const above = left * Math.max(0, level / from + this.BAR * map.depth - MAP.ground(map, i));
		const want = Math.max(0, under) + above;
		if (!(want > 0)) return;
		const r = MAP.settle(map, i, Math.min(want, load), Math.max(0, under));
		const mass = r.visible + r.virtual;
		const keep = 1 - mass / load;
		for (let k = 0; k < from; k++) F.load[near[k]] *= keep;
		out.deposited += mass;
	},

	waterNear(c) {
		const { pos, stride, size } = SHOREFLOW;
		const { near, RING } = this;
		let n = 0;
		for (let dj = -RING; dj < 2 + RING; dj++) {
			for (let di = -RING; di < 2 + RING; di++) {
				const s = c + di + dj * stride;
				if (s >= 0 && s < size && pos[s] >= 0) near[n++] = s;
			}
		}
		return n;
	},

	// land the shore has to move for one unit of area: its height above the water and the bed below
	column(map, i, level) {
		let c = this.cellAhead(map, i, this.AHEAD);
		if (1 - this.wet[c] < this.MIN_DRY) c = this.cellAhead(map, i, this.AHEAD + 0.7);
		const dry = Math.max(this.MIN_DRY, 1 - this.wet[c]);
		return Math.max(0, MAP.ground(map, c) - level) / dry + Math.min(map.depth, map.reserve[c] / dry);
	},

	cellAhead(map, i, reach) {
		const x = Math.round(SHORE.x[i] + SHORE.nx[i] * reach);
		const y = Math.round(SHORE.y[i] + SHORE.ny[i] * reach);
		return RIVER.clamp(x, map.nx - 1) + RIVER.clamp(y, map.ny - 1) * map.nx;
	},
};

if (typeof module !== 'undefined') module.exports = SHORELAND;
