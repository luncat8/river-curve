// owns: heightmap grid, deterministic noise, live tilt/noise, ground/head sampling, measured cut/fill
// edit for: map size, noise field, slope model, terrain storage
const MAP = {
	NX: 128,
	NY: 256,
	create(seed, noiseAmp) {
		const map = {
			nx: MAP.NX,
			ny: MAP.NY,
			seed: seed,
			noiseAmp: noiseAmp,
			tilt: 0,
			base: new Float32Array(MAP.NX * MAP.NY),
			carve: new Float32Array(MAP.NX * MAP.NY),
			heights: new Float32Array(MAP.NX * MAP.NY),
			version: 0,
		};
		MAP.regenBase(map);
		return map;
	},
	regenBase(map) {
		const { nx, ny, seed, base, noiseAmp } = map;
		for (let iy = 0; iy < ny; iy++) {
			for (let ix = 0; ix < nx; ix++) {
				let n = 0.65 * MAP.valueNoise(ix / 40, iy / 40, seed);
				n += 0.35 * MAP.valueNoise(ix / 18 + 7.3, iy / 18 + 3.1, seed ^ 0x9e3779b9);
				base[iy * nx + ix] = noiseAmp * n;
			}
		}
		MAP.rebuild(map);
	},
	rebuild(map) {
		const { base, carve, heights, nx, ny } = map;
		for (let i = 0; i < nx * ny; i++) heights[i] = base[i] + carve[i];
		map.version++;
	},
	hash2(ix, iy, seed) {
		let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
		h = Math.imul(h ^ (h >>> 13), 1274126177);
		return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
	},
	valueNoise(x, y, seed) {
		const ix = Math.floor(x), iy = Math.floor(y);
		const fx = x - ix, fy = y - iy;
		const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
		const a = MAP.hash2(ix, iy, seed), b = MAP.hash2(ix + 1, iy, seed);
		const c = MAP.hash2(ix, iy + 1, seed), d = MAP.hash2(ix + 1, iy + 1, seed);
		const top = a + (b - a) * sx;
		const bot = c + (d - c) * sx;
		return top + (bot - top) * sy;
	},
	setSeed(map, seed) {
		map.seed = seed;
		MAP.regenBase(map);
	},
	setNoiseAmp(map, amp) {
		map.noiseAmp = amp;
		MAP.regenBase(map);
	},
	setTilt(map, tilt) {
		map.tilt = tilt;
	},
	resetTerrain(map) {
		map.carve.fill(0);
		MAP.regenBase(map);
	},
	ground(map, x, y) {
		const nx = map.nx, ny = map.ny, h = map.heights;
		let u = x - 0.5, v = y - 0.5;
		if (u < 0) u = 0;
		else if (u > nx - 1) u = nx - 1;
		if (v < 0) v = 0;
		else if (v > ny - 1) v = ny - 1;
		const x0 = Math.floor(u), y0 = Math.floor(v);
		const x1 = x0 + 1 < nx ? x0 + 1 : nx - 1;
		const y1 = y0 + 1 < ny ? y0 + 1 : ny - 1;
		const fx = u - x0, fy = v - y0;
		const a = h[y0 * nx + x0], b = h[y0 * nx + x1];
		const c = h[y1 * nx + x0], d = h[y1 * nx + x1];
		const top = a + (b - a) * fx;
		const bot = c + (d - c) * fx;
		return top + (bot - top) * fy;
	},
	baseAt(map, x, y) {
		const nx = map.nx, ny = map.ny, b = map.base;
		const u = Math.min(Math.max(x - 0.5, 0), nx - 1);
		const v = Math.min(Math.max(y - 0.5, 0), ny - 1);
		const x0 = Math.floor(u), y0 = Math.floor(v);
		const x1 = x0 + 1 < nx ? x0 + 1 : nx - 1;
		const y1 = y0 + 1 < ny ? y0 + 1 : ny - 1;
		const fx = u - x0, fy = v - y0;
		const top = b[y0 * nx + x0] + (b[y0 * nx + x1] - b[y0 * nx + x0]) * fx;
		const bot = b[y1 * nx + x0] + (b[y1 * nx + x1] - b[y1 * nx + x0]) * fx;
		return top + (bot - top) * fy;
	},
	head(map, x, y) {
		return MAP.ground(map, x, y) + map.tilt * (1 - y / map.ny);
	},
	dhx(map, x, y) {
		const e = 1;
		return (MAP.ground(map, x + e, y) - MAP.ground(map, x - e, y)) / (2 * e);
	},
	dhy(map, x, y) {
		const e = 1;
		return (MAP.ground(map, x, y + e) - MAP.ground(map, x, y - e)) / (2 * e);
	},
	// bilinear fractional cut: lowers the 4 nearest cells, returns measured stored delta
	cut(map, x, y, amount) {
		if (!(amount > 0)) return 0;
		const nx = map.nx, ny = map.ny, h = map.heights, carve = map.carve;
		const u = Math.min(Math.max(x - 0.5, 0), nx - 1);
		const v = Math.min(Math.max(y - 0.5, 0), ny - 1);
		const x0 = Math.floor(u), y0 = Math.floor(v);
		const x1 = x0 + 1 < nx ? x0 + 1 : nx - 1;
		const y1 = y0 + 1 < ny ? y0 + 1 : ny - 1;
		const fx = u - x0, fy = v - y0;
		let measured = 0;
		measured += MAP.takeCell(h, carve, y0 * nx + x0, amount * (1 - fx) * (1 - fy));
		measured += MAP.takeCell(h, carve, y0 * nx + x1, amount * fx * (1 - fy));
		measured += MAP.takeCell(h, carve, y1 * nx + x0, amount * (1 - fx) * fy);
		measured += MAP.takeCell(h, carve, y1 * nx + x1, amount * fx * fy);
		if (measured !== 0) map.version++;
		return measured;
	},
	takeCell(h, carve, idx, dh) {
		const old = h[idx];
		let next = old - dh;
		if (next < 0) next = 0;
		h[idx] = next;
		carve[idx] += next - old;
		return old - h[idx];
	},
	// bilinear fractional fill capped at cap height per cell; returns measured stored delta
	fill(map, x, y, amount, cap) {
		if (!(amount > 0)) return 0;
		const nx = map.nx, ny = map.ny, h = map.heights, carve = map.carve;
		const u = Math.min(Math.max(x - 0.5, 0), nx - 1);
		const v = Math.min(Math.max(y - 0.5, 0), ny - 1);
		const x0 = Math.floor(u), y0 = Math.floor(v);
		const x1 = x0 + 1 < nx ? x0 + 1 : nx - 1;
		const y1 = y0 + 1 < ny ? y0 + 1 : ny - 1;
		const fx = u - x0, fy = v - y0;
		let measured = 0;
		measured += MAP.putCell(h, carve, y0 * nx + x0, amount * (1 - fx) * (1 - fy), cap);
		measured += MAP.putCell(h, carve, y0 * nx + x1, amount * fx * (1 - fy), cap);
		measured += MAP.putCell(h, carve, y1 * nx + x0, amount * (1 - fx) * fy, cap);
		measured += MAP.putCell(h, carve, y1 * nx + x1, amount * fx * fy, cap);
		if (measured !== 0) map.version++;
		return measured;
	},
	putCell(h, carve, idx, dh, cap) {
		const old = h[idx];
		let add = dh;
		if (cap < Infinity && old + add > cap) add = cap - old;
		if (!(add > 0)) return 0;
		h[idx] = old + add;
		carve[idx] += h[idx] - old;
		return h[idx] - old;
	},
	sum(map) {
		const h = map.heights;
		let s = 0;
		for (let i = 0; i < h.length; i++) s += h[i];
		return s;
	},
};

if (typeof module !== 'undefined' && module.exports) module.exports = MAP;
