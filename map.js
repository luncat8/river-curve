// owns: heightmap grid, seeded noise baseline and the virtual-reserve terrain ledger
// edit for: terrain storage, noise/tilt, carve/fill accounting, reserve rules

const MAP = {
	NX: 128,
	NY: 256,
	NOISE_SCALE: 16,
	NOISE_OCTAVES: 4,
	NOISE_LACUNARITY: 2,
	NOISE_GAIN: 0.5,

	create(depth) {
		const size = MAP.NX * MAP.NY;
		const map = {
			nx: MAP.NX,
			ny: MAP.NY,
			depth: depth,
			tilt: 0,
			heights: new Float32Array(size),
			reserve: new Float32Array(size),
			// reused by carve/fill so sim steps allocate nothing
			measured: { visible: 0, virtual: 0 },
		};
		map.reserve.fill(depth);
		return map;
	},

	// integer lattice hash → [0,1): a fixed seed restores the identical field with no stored PRNG state
	hash(x, y, seed) {
		let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) | 0;
		h = Math.imul(h ^ (h >>> 13), 1274126177);
		return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
	},

	// quintic interpolation: smoothstep is only C1 and leaves a faint cell-edge ridge
	valueNoise(x, y, seed) {
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const fx = x - x0;
		const fy = y - y0;
		const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
		const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
		const a = MAP.hash(x0, y0, seed);
		const b = MAP.hash(x0 + 1, y0, seed);
		const c = MAP.hash(x0, y0 + 1, seed);
		const d = MAP.hash(x0 + 1, y0 + 1, seed);
		return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
	},

	// fBm: normalized octave weights keep amplitude a hard bound; heights and reserve rebaseline together
	generate(map, seed, amplitude) {
		const amp = amplitude > 0 ? amplitude : 0;
		const h = map.heights;
		const scales = [];
		const weights = [];
		let weight = 1;
		let norm = 0;
		for (let o = 0; o < MAP.NOISE_OCTAVES; o++) {
			scales.push(MAP.NOISE_SCALE * Math.pow(MAP.NOISE_LACUNARITY, o));
			weights.push(weight);
			norm += weight;
			weight *= MAP.NOISE_GAIN;
		}
		const inv = 1 / norm;
		for (let y = 0; y < map.ny; y++) {
			for (let x = 0; x < map.nx; x++) {
				let value = 0;
				for (let o = 0; o < MAP.NOISE_OCTAVES; o++) {
					value += weights[o] * MAP.valueNoise(x / scales[o], y / scales[o], seed + o * 1013);
				}
				h[x + y * map.nx] = amp * value * inv;
			}
		}
		map.reserve.fill(map.depth);
	},

	// tilt is a live read-time potential: heights stay untilted so regeneration and the mass invariant never see it
	ground(map, i) {
		return map.heights[i] + map.tilt * (1 - ((i / map.nx) | 0) / (map.ny - 1));
	},

	// material per unit of shore advance over the covered part, stored-height units
	advanceCost(map, i, wl, coverage) {
		if (!(coverage > 0) || coverage > 1) return 0;
		const ground = MAP.ground(map, i);
		const head = ground > wl ? ground - wl : 0;
		return coverage * (head + map.reserve[i]);
	},

	// top-down demand carve: visible above the waterline first, then reserve; books measured stored deltas only
	carve(map, i, wl, demand, coverage) {
		const out = map.measured;
		out.visible = 0;
		out.virtual = 0;
		if (!(demand > 0) || !(coverage > 0) || coverage > 1) return out;
		const base = map.heights[i];
		const r = map.reserve[i];
		const ground = MAP.ground(map, i);
		const head = ground > wl ? ground - wl : 0;
		const avail = coverage * (head + r);
		const take = demand < avail ? demand : avail;
		if (!(take > 0)) return out;
		const visibleWant = take < coverage * head ? take : coverage * head;
		const virtualWant = take - visibleWant;
		map.heights[i] = base - visibleWant;
		map.reserve[i] = r - virtualWant;
		out.visible = base - map.heights[i];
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
