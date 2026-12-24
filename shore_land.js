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
	// half-cells around a map cell whose water trades with it
	RING: 1,
	// wet shares closer than this are the same: the rasterizer sums rounding errors
	SAME: 1e-6,
	// share of the ground standing above its own water that wears off per time unit
	WEAR: 0.02,
	// share of the free carrying capacity the wear may use at once
	WEAR_ROOM: 0.2,
	// less load than this near a cell builds nothing
	CRUMB: 1e-6,

	// wet share of each map cell the terrain is settled for
	wet: null,
	// the map edge keeps the height it had, so bars at a mouth cannot lift the whole river
	base: null,
	near: new Int32Array(64),
	nearCount: 0,
	nearArea: 0,
	nearLevel: 0,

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
	exchange(map, dt, out) {
		const { area, stride } = SHOREFLOW;
		const { wet, SAME } = this;
		for (let j = 0, i = 0; j < map.ny; j++) {
			let c = 2 * j * stride;
			for (let x = 0; x < map.nx; x++, i++, c += 2) {
				let now = (area[c] + area[c + 1] + area[c + stride] + area[c + stride + 1]) * 0.25;
				if (now > 1 - SAME) now = 1;
				const was = wet[i];
				if (now === 1 && was === 1) {
					if (out) this.wear(map, i, c, dt, out);
					continue;
				}
				if (Math.abs(now - was) < SAME && now > SAME) continue;
				if (now > was) this.take(map, i, c, was, now, out);
				else if (out) this.fill(map, i, c, was, now, out);
				wet[i] = now;
			}
		}
	},

	take(map, i, c, was, now, out) {
		if (!this.waterNear(c)) return;
		const gone = (now - was) / (1 - was);
		const mass = this.lower(map, i, Math.max(0, MAP.ground(map, i) - this.nearLevel) * gone, gone);
		if (!out) return;
		this.spread(mass);
		out.eroded += mass;
	},

	// The water level falls while a river works its valley down, and the bed follows it.
	wear(map, i, c, dt, out) {
		const { level, load, area, stride, H } = SHOREFLOW;
		const over = MAP.ground(map, i) - level[c];
		if (!(over > this.SAME) || !this.waterNear(c)) return;
		const full = TWOSHORES.fullLoad(SHOREFLOW.speedAt[c], (area[c] + area[c + 1] + area[c + stride] + area[c + stride + 1]) * H * H);
		const held = load[c] + load[c + 1] + load[c + stride] + load[c + stride + 1];
		const mass = this.lower(map, i, Math.min(over * Math.min(1, this.WEAR * dt), Math.max(0, full - held) * this.WEAR_ROOM), 0);
		this.spread(mass);
		out.eroded += mass;
	},

	lower(map, i, height, gone) {
		const h = map.heights[i];
		const r = map.reserve[i];
		map.heights[i] = h - height;
		map.reserve[i] = r * (1 - gone);
		return h - map.heights[i] + r - map.reserve[i];
	},

	// the water around takes it at one concentration, so a caving bank clouds the river, not one cell
	spread(mass) {
		const { load, area } = SHOREFLOW;
		const { near } = this;
		for (let k = 0; k < this.nearCount; k++) load[near[k]] += mass * area[near[k]] / this.nearArea;
	},

	// what the water left becomes land as far as its sediment reaches; the rest stays an old bed,
	// lower and easier to take again
	fill(map, i, c, was, now, out) {
		if (!this.waterNear(c)) return;
		const F = SHOREFLOW;
		const { near, nearCount } = this;
		const left = was - now;
		let load = 0;
		for (let k = 0; k < nearCount; k++) load += F.load[near[k]];
		if (load < this.CRUMB) return;
		const under = Math.max(0, Math.min(left * map.depth, (1 - now) * map.depth - map.reserve[i]));
		// a bar just above the water, but the water may stand above the plain beside it
		const above = left * Math.max(0, Math.min(MAP.landAround(map, i), this.nearLevel + this.BAR * map.depth - MAP.tiltAt(map, i)) - map.heights[i]);
		const want = under + above;
		if (!(want > 0)) return;
		// the terrain rounds what it stores: never ask for the last crumb
		const r = MAP.settle(map, i, Math.min(want, 0.99 * load), under);
		const mass = r.visible + r.virtual;
		const keep = 1 - mass / load;
		for (let k = 0; k < nearCount; k++) F.load[near[k]] *= keep;
		out.deposited += mass;
	},

	// gathers the half-cells of water in and around a map cell, their area and mean level
	waterNear(c) {
		const { pos, stride, size, area, level } = SHOREFLOW;
		const { near, RING } = this;
		let n = 0;
		let sum = 0;
		let high = 0;
		for (let dj = -RING; dj < 2 + RING; dj++) {
			for (let di = -RING; di < 2 + RING; di++) {
				const s = c + di + dj * stride;
				if (s < 0 || s >= size || pos[s] < 0) continue;
				near[n++] = s;
				sum += area[s];
				high += level[s] * area[s];
			}
		}
		this.nearCount = n;
		this.nearArea = sum;
		this.nearLevel = sum > 0 ? high / sum : 0;
		return sum > 0;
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
