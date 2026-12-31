// owns: heightmap grid, gradient-noise baseline, downhill gravity vector and terrain ledger
// edit for: terrain storage, noise/tilt/gravity, carve/fill accounting, reserve rules

const MAP_BITS = new ArrayBuffer(4);
const MAP = {
	NX: 128,
	// the circular direction control writes both components of one plane ramp:
	// vertical drives the endless Y-lap, lateral steers across a tile
	TILT_MAX: 0.2,
	TILT_LATERAL: 0.2,
	CONTROL_DEAD: 10,
	CONTROL_MAX: 60,
	gravity: { thetaDeg: 180, s: 1, dx: 0, dy: 1 },
	NY: 256,
	SIZES: {
		'64x128': { nx: 64, ny: 128 },
		'128x256': { nx: 128, ny: 256 },
	},
	// base octave in cells: 64 read as one big hill; 16 keeps several landforms plus finer detail
	NOISE_SCALE: 16,
	NOISE_OCTAVES: 4,
	NOISE_LACUNARITY: 2,
	NOISE_GAIN: 0.5,
	GRADIENTS: new Float32Array(32),

	create(depth, nx, ny) {
		const w = nx > 0 ? nx | 0 : MAP.NX;
		const h = ny > 0 ? ny | 0 : MAP.NY;
		const size = w * h;
		const map = {
			nx: w,
			ny: h,
			depth: depth,
			tilt: 0,
			gravX: 0,
			wrapX: false,
			wrapY: false,
			heights: new Float32Array(size),
			reserve: new Float32Array(size),
			// reused by carve/fill so sim steps allocate nothing
			measured: { visible: 0, virtual: 0 },
		};
		map.reserve.fill(depth);
		map.groundAt = i => MAP.ground(map, i);
		return map;
	},

	// integer lattice hash → [0,1): a fixed seed restores the identical field with no stored PRNG state
	hash(x, y, seed) {
		let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) | 0;
		h = Math.imul(h ^ (h >>> 13), 1274126177);
		return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
	},

	// quintic fade removes the value-noise derivative seams that read as blocks
	fade(t) {
		return t * t * t * (t * (t * 6 - 15) + 10);
	},

	// one lattice gradient dot a 2D sample; the table keeps generation allocation-free
	gradientDot(x, y, dx, dy, seed) {
		const g = (MAP.hash(x, y, seed) * 16) | 0;
		return MAP.GRADIENTS[g * 2] * dx + MAP.GRADIENTS[g * 2 + 1] * dy;
	},

	gradientNoise(x, y, seed) {
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const fx = x - x0;
		const fy = y - y0;
		const u = MAP.fade(fx);
		const v = MAP.fade(fy);
		const n00 = MAP.gradientDot(x0, y0, fx, fy, seed);
		const n10 = MAP.gradientDot(x0 + 1, y0, fx - 1, fy, seed);
		const n01 = MAP.gradientDot(x0, y0 + 1, fx, fy - 1, seed);
		const n11 = MAP.gradientDot(x0 + 1, y0 + 1, fx - 1, fy - 1, seed);
		const nx0 = n00 + (n10 - n00) * u;
		const nx1 = n01 + (n11 - n01) * u;
		return nx0 + (nx1 - nx0) * v;
	},

	// normalized fBm: broad landforms plus finer banks, no single lattice cell dominates
	noise(x, y, seed, scale) {
		const base = scale > 0 ? scale : MAP.NOISE_SCALE;
		let sum = 0;
		let amp = 1;
		let norm = 0;
		for (let o = 0; o < MAP.NOISE_OCTAVES; o++) {
			const oct = base * Math.pow(MAP.NOISE_LACUNARITY, o);
			sum += amp * MAP.gradientNoise(x / oct, y / oct, seed + o * 1013);
			norm += amp;
			amp *= MAP.NOISE_GAIN;
		}
		return sum / norm;
	},

	// explicit terrain rebuild: heights and reserve rebaseline together; live tilt is never touched
	generate(map, seed, amplitude, scale) {
		const amp = amplitude > 0 ? amplitude : 0;
		const h = map.heights;
		if (amp === 0) {
			h.fill(0);
			map.reserve.fill(map.depth);
			return;
		}
		let min = Infinity;
		let max = -Infinity;
		for (let y = 0; y < map.ny; y++) {
			for (let x = 0; x < map.nx; x++) {
				const v = 0.5 + 0.5 * MAP.noise(x, y, seed, scale);
				h[x + y * map.nx] = v;
				if (v < min) min = v;
				if (v > max) max = v;
			}
		}
		const span = max - min;
		if (span > 1e-9) {
			const k = amp / span;
			for (let i = 0; i < h.length; i++) h[i] = (h[i] - min) * k;
		} else {
			h.fill(amp * 0.5);
		}
		map.reserve.fill(map.depth);
	},

	// Circular ramp control: 0° points up, 90° right, 180° down (the default Y-lap direction).
	// Distance from the dial's dead zone sets strength; the plane is the single source of truth
	// for map.tilt (vertical) and map.gravX (lateral), so fixtures that set tilt directly still work.
	syncGravity(thetaDeg, s) {
		const rad = ((thetaDeg % 360) + 360) % 360 * Math.PI / 180;
		const g = MAP.gravity;
		g.thetaDeg = ((thetaDeg % 360) + 360) % 360;
		g.s = s < 0 ? 0 : s > 1 ? 1 : s;
		g.dx = Math.sin(rad) * g.s || 0;
		g.dy = -Math.cos(rad) * g.s || 0;
		return g;
	},

	setGravityVec(px, py) {
		const dist = Math.hypot(px, py);
		if (dist < MAP.CONTROL_DEAD) return MAP.syncGravity(0, 0);
		const theta = (Math.atan2(px, -py) * 180 / Math.PI + 360) % 360;
		const s = (dist - MAP.CONTROL_DEAD) / (MAP.CONTROL_MAX - MAP.CONTROL_DEAD);
		return MAP.syncGravity(theta, s > 1 ? 1 : s);
	},

	applyGravity(map) {
		const g = MAP.gravity;
		map.tilt = g.dy * MAP.TILT_MAX || 0;
		map.gravX = -g.dx * MAP.TILT_LATERAL || 0;
		return g;
	},

	// inverse used when a report restores a tilt snapshot without a dial angle
	readGravity(map) {
		const y = (map.tilt || 0) / MAP.TILT_MAX;
		const x = -(map.gravX || 0) / MAP.TILT_LATERAL;
		const s = Math.min(1, Math.hypot(x, y));
		const theta = s > 0 ? (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 : 180;
		return MAP.syncGravity(theta, s);
	},

	// plane ramp in height units (same scale as noise amplitude), mean zero on both axes;
	// heights stay untilted so regeneration and the mass invariant never see it
	tiltAt(map, i) {
		const lastY = map.ny - 1;
		const lastX = map.nx - 1;
		let z = 0;
		if (lastY > 0 && map.tilt) z += map.tilt * (1 - 2 * ((i / map.nx) | 0) / lastY);
		if (lastX > 0 && map.gravX) z += map.gravX * (2 * (i % map.nx) / lastX - 1);
		return z;
	},

	// symmetric envelope of the plane, used to normalise the total-height view
	planeRange(map) {
		const half = Math.abs(map.tilt || 0) + Math.abs(map.gravX || 0);
		return { base: -half, span: half * 2 };
	},

	ground(map, i) {
		return map.heights[i] + MAP.tiltAt(map, i);
	},

	// wrapped axes keep live coordinates unwrapped: access folds them home instead of clamping at the border
	mod(value, size) {
		const v = value % size;
		if (v < 0) return v + size;
		return v === 0 ? 0 : v;
	},

	coordX(map, x) {
		return map.wrapX ? MAP.mod(x, map.nx) : x < 0 ? 0 : x > map.nx - 1 ? map.nx - 1 : x;
	},

	coordY(map, y) {
		return map.wrapY ? MAP.mod(y, map.ny) : y < 0 ? 0 : y > map.ny - 1 ? map.ny - 1 : y;
	},

	// cell for an unwrapped integer coordinate, or -1 outside a non-wrapped axis
	cellAt(map, x, y) {
		if (!map.wrapX && (x < 0 || x >= map.nx)) return -1;
		if (!map.wrapY && (y < 0 || y >= map.ny)) return -1;
		return MAP.mod(x, map.nx) + MAP.mod(y, map.ny) * map.nx;
	},

	// shortest signed delta on a wrapped axis (minimum image), plain delta otherwise
	deltaX(map, dx) {
		return map.wrapX ? dx - map.nx * Math.round(dx / map.nx) : dx;
	},

	deltaY(map, dy) {
		return map.wrapY ? dy - map.ny * Math.round(dy / map.ny) : dy;
	},

	// the smallest seam step, so a flat or rising tile still falls where water re-enters
	WRAP_DROP: 1e-4,

	// whole-tile descent in live ground along +Y: mean top row to mean bottom row, tilt included
	tileDrop(map) {
		const last = map.ny - 1;
		if (!(last > 0)) return 0;
		const { nx, heights } = map;
		let top = 0;
		let bottom = 0;
		for (let x = 0; x < nx; x++) {
			top += heights[x];
			bottom += heights[x + last * nx];
		}
		return (top - bottom) / nx + 2 * (map.tilt || 0);
	},

	// Which way the endless ramp falls on Y: the world's global inclination. The tile's own
	// relief decides what is downhill locally and adds to the drop, but the ramp itself is
	// the tilt, so the seam direction never flips under a running river when erosion
	// reshapes a few cells.
	lapSign(map) {
		return (map.tilt || 0) < 0 ? -1 : 1;
	},

	// one row of the endless ramp through the tile in its downhill direction, floored so a
	// flat or rising tile still falls at the seam
	rowStep(map) {
		const last = map.ny - 1;
		if (!(last > 0)) return 0;
		const descent = MAP.tileDrop(map) * MAP.lapSign(map) / last;
		return descent > MAP.WRAP_DROP ? descent : MAP.WRAP_DROP;
	},

	// elevation one whole lap costs the water, one number for the whole tile: the largest
	// column relief along the downhill direction (or the mean descent, if larger) plus one
	// row of the ramp. Every column therefore re-enters at least one row below the row it
	// left, the stored relief keeps its shape lap after lap, and the lap frame is the same
	// for every reach. Always positive; the direction is `lapSign`.
	lapDrop(map) {
		const last = map.ny - 1;
		if (!(last > 0)) return 0;
		const { nx } = map;
		const sign = MAP.lapSign(map);
		let maxDiff = -Infinity;
		for (let x = 0; x < nx; x++) {
			const top = MAP.ground(map, x);
			const bottom = MAP.ground(map, x + last * nx);
			const diff = sign > 0 ? top - bottom : bottom - top;
			if (diff > maxDiff) maxDiff = diff;
		}
		const mean = MAP.tileDrop(map) * sign;
		const step = MAP.rowStep(map);
		const lap = (mean > maxDiff ? mean : maxDiff) + step;
		return lap > step ? lap : step;
	},

	// whole laps down the ramp between the stored tile and an unwrapped row: a lap is one
	// tile farther in the downhill direction, so on a ramp falling toward -Y a negative row
	// is one lap down and a row past the tile is one lap up. Pure arithmetic: stripping a
	// continuation runs after Y-wrap was switched off and still has to see its laps.
	lapOf(map, y) {
		if (!(map.ny > 1)) return 0;
		const lap = MAP.lapSign(map) * Math.floor(y / map.ny);
		return lap === 0 ? 0 : lap;
	},

	// the unwrapped row of a station: `lap` whole laps down the ramp, `row` on the tile
	lapRow(map, lap, row) {
		const y = MAP.lapSign(map) > 0 ? lap * map.ny + row : -lap * map.ny + row;
		return y === 0 ? 0 : y;
	},

	// the tile row the water leaves at, and the row it re-enters the next lap on
	seamRow(map) {
		return MAP.lapSign(map) > 0 ? map.ny - 1 : 0;
	},

	entryRow(map) {
		return MAP.lapSign(map) > 0 ? 0 : map.ny - 1;
	},

	// elevation water uses. No shift is the live ground; a station one lap down reads the same
	// tile lowered by one lapDrop, so the stored heights repeat as one endless downhill ramp.
	// Heights and the tilt ramp stay stored; only this reading shifts.
	flowGround(map, x, y, shift, drop) {
		if (!map.wrapY || !(map.ny > 1)) return MAP.sampleGround(map, x, y);
		const nx = map.nx;
		const ny = map.ny;
		const cx = MAP.coordX(map, x);
		let cy = MAP.coordY(map, y);
		let lapShift = shift || 0;
		if (!(cy < ny)) {
			cy -= ny;
			lapShift += drop || 0;
		}
		const x0 = Math.floor(cx);
		const y0 = Math.floor(cy);
		const x1 = x0 < nx - 1 ? x0 + 1 : map.wrapX ? 0 : x0;
		const y1 = y0 < ny - 1 ? y0 + 1 : 0;
		const fx = cx - x0;
		const fy = cy - y0;
		const nextShift = y0 === ny - 1 ? lapShift + (drop || 0) * MAP.lapSign(map) : lapShift;
		const a = MAP.ground(map, x0 + y0 * nx) - lapShift;
		const b = MAP.ground(map, x1 + y0 * nx) - lapShift;
		const c = MAP.ground(map, x0 + y1 * nx) - nextShift;
		const d = MAP.ground(map, x1 + y1 * nx) - nextShift;
		return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
	},

	// the waterline back in the stored terrain's frame: a lap shift is a reading, not a dug bed
	storedWl(sample) {
		return sample.shift ? sample.wl + sample.shift : sample.wl;
	},

	// bilinear live ground at a cell-coordinate point; waterlines follow the terrain, never the grid
	sampleGround(map, x, y) {
		const nx = map.nx;
		const ny = map.ny;
		const cx = MAP.coordX(map, x);
		const cy = MAP.coordY(map, y);
		const x0 = Math.floor(cx);
		const y0 = Math.floor(cy);
		const x1 = x0 < nx - 1 ? x0 + 1 : map.wrapX ? 0 : x0;
		const y1 = y0 < ny - 1 ? y0 + 1 : map.wrapY ? 0 : y0;
		const fx = cx - x0;
		const fy = cy - y0;
		const a = MAP.ground(map, x0 + y0 * nx);
		const b = MAP.ground(map, x1 + y0 * nx);
		const c = MAP.ground(map, x0 + y1 * nx);
		const d = MAP.ground(map, x1 + y1 * nx);
		return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
	},

	F32: new Float32Array(MAP_BITS),
	I32: new Int32Array(MAP_BITS),

	// largest float32 no higher than a target, so rounding can never raise a bar above its bank
	justBelow(value) {
		const f = Math.fround(value);
		if (f <= value) return f;
		MAP.F32[0] = f;
		if (f > 0) MAP.I32[0] -= 1;
		else if (f < 0) MAP.I32[0] += 1;
		else return -1.401298464324817e-45;
		return MAP.F32[0];
	},

	// Stored height of the solid land around a cell, which new land closes in on. A dug cell
	// counts only by the material it still holds, so an old bed does not read as land.
	landAround(map, i) {
		const { nx, ny, heights, reserve } = map;
		const x = i % nx;
		const y = (i / nx) | 0;
		let sum = 0;
		let weight = 0;
		for (let dv = -1; dv <= 1; dv++) {
			const v = y + dv;
			if (!map.wrapY && (v < 0 || v >= ny)) continue;
			for (let du = -1; du <= 1; du++) {
				const u = x + du;
				if (!map.wrapX && (u < 0 || u >= nx)) continue;
				const j = MAP.cellAt(map, u, v);
				if (j === i || !(reserve[j] > 0)) continue;
				sum += heights[j] * reserve[j];
				weight += reserve[j];
			}
		}
		return weight > 0 ? sum / weight : Infinity;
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

	// the reverse of carve: the subsurface refills first, up to under, the rest raises the visible surface
	settle(map, i, amount, under) {
		const out = map.measured;
		out.visible = 0;
		out.virtual = 0;
		if (!(amount > 0)) return out;
		const h = map.heights[i];
		const r = map.reserve[i];
		const room = under === undefined ? map.depth - r : under;
		const down = room <= 0 ? 0 : amount < room ? amount : room;
		map.reserve[i] = r + down;
		map.heights[i] = h + (amount - down);
		out.virtual = map.reserve[i] - r;
		out.visible = map.heights[i] - h;
		return out;
	},

	// material still needed to raise the covered cell to the stored target height
	fillCost(map, i, target, coverage) {
		if (!(coverage > 0) || coverage > 1) return 0;
		const head = target - map.heights[i];
		return head > 0 ? coverage * head : 0;
	},

	// Partial fill toward a stored target: the requested fraction applies only to the covered area,
	// matching fillCost and carve; even a full sweep of a partial strip cannot spend the whole-cell headroom.
	fillCapped(map, i, target, coverage, fraction) {
		const out = map.measured;
		out.visible = 0;
		out.virtual = 0;
		if (!Number.isFinite(target) || !(coverage > 0) || coverage > 1 || !(fraction > 0)) return out;
		const h = map.heights[i];
		const head = target - h;
		if (!(head > 0)) return out;
		const share = fraction < 1 ? fraction : 1;
		const want = share * coverage * head;
		const desired = h + want;
		let next = Math.fround(desired);
		if (next > desired) next = MAP.justBelow(desired);
		if (next > target) next = MAP.justBelow(target);
		if (!(next > h)) return out;
		map.heights[i] = next;
		out.visible = next - h;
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

for (let i = 0; i < 16; i++) {
	const a = i * Math.PI / 8;
	MAP.GRADIENTS[i * 2] = Math.cos(a);
	MAP.GRADIENTS[i * 2 + 1] = Math.sin(a);
}

if (typeof module !== 'undefined') module.exports = MAP;
