// owns: heightmap grid and the virtual-reserve terrain ledger
// edit for: terrain storage, carve/fill accounting, reserve rules

const MAP = {
	NX: 128,
	NY: 256,

	create(depth) {
		const size = MAP.NX * MAP.NY;
		const map = {
			nx: MAP.NX,
			ny: MAP.NY,
			depth: depth,
			heights: new Float32Array(size),
			reserve: new Float32Array(size),
			// reused by carve/fill so sim steps allocate nothing
			measured: { visible: 0, virtual: 0 },
		};
		map.reserve.fill(depth);
		return map;
	},

	// material per unit of shore advance over the covered part, stored-height units
	advanceCost(map, i, wl, coverage) {
		if (!(coverage > 0) || coverage > 1) return 0;
		const h = map.heights[i];
		const head = h > wl ? h - wl : 0;
		return coverage * (head + map.reserve[i]);
	},

	// top-down demand carve: visible above the waterline first, then reserve; books measured stored deltas only
	carve(map, i, wl, demand, coverage) {
		const out = map.measured;
		out.visible = 0;
		out.virtual = 0;
		if (!(demand > 0) || !(coverage > 0) || coverage > 1) return out;
		const h = map.heights[i];
		const r = map.reserve[i];
		const head = h > wl ? h - wl : 0;
		const avail = coverage * (head + r);
		const take = demand < avail ? demand : avail;
		if (!(take > 0)) return out;
		const visibleWant = take < coverage * head ? take : coverage * head;
		const virtualWant = take - visibleWant;
		map.heights[i] = h - visibleWant;
		map.reserve[i] = r - virtualWant;
		out.visible = h - map.heights[i];
		out.virtual = r - map.reserve[i];
		return out;
	},

	// fill raises the visible surface only; deposited material never comes from the reserve
	fill(map, i, amount) {
		const out = map.measured;
		out.visible = 0;
		out.virtual = 0;
		if (!(amount > 0)) return out;
		const h = map.heights[i];
		map.heights[i] = h + amount;
		out.visible = map.heights[i] - h;
		return out;
	},

	// Kahan sum: visible terrain mass plus remaining virtual subsurface material
	total(map) {
		let sum = 0;
		let comp = 0;
		const h = map.heights;
		const r = map.reserve;
		for (let i = 0; i < h.length; i++) {
			const value = h[i] + r[i] - comp;
			const next = sum + value;
			comp = (next - sum) - value;
			sum = next;
		}
		return sum;
	},
};

if (typeof module !== 'undefined') module.exports = MAP;
