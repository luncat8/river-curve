// owns: absolute 128x256 heightmap (baked inclination + noise), fractional cut/fill with exact cell mass, mass sum.
// edit for: noise octaves, incline scale, carving budgets, sampling.

// Elevation is absolute: the map inclination is baked in as -slope*y, so growth,
// speed, capacity and carving all read the same field. There is no virtual slope
// and no fixed waterline: water is wherever a water body covers the ground.
const terrain = {
	W: 128,
	H: 256,
	SIZE: 128 * 256,
	base: 0,
	// Baked inclination: the map loses this much height per cell of y. It is a
	// property of the generated terrain, not a live steering parameter.
	slope: 0.081,
	// Optional uniform tilt applied on top of the baked map (0 = off, the default).
	overrideSlope: 0,
	applySlope,
	noiseAmplitude: 2.30,
	heights: new Float32Array(128 * 256),
	stampResult: { cut: 0, fill: 0 },
	initialMass: 0,
	_rngState: 0,
	reset,
	totalMass,
	sampleHeight,
	plainHeight,
	elevationRange,
	carveCrossSection,
	carveBed,
	raiseBed,
	digBowl,
};

const noiseGrid = new Float32Array(33 * 65);
const elevationBounds = { min: 0, max: 0 };

function reset(seed) {
	terrain._rngState = seed >>> 0;
	const heights = terrain.heights;
	for (let y = 0; y < terrain.H; y++) {
		const row = y * terrain.W;
		const plane = terrain.base - terrain.slope * y;
		for (let x = 0; x < terrain.W; x++) heights[row + x] = plane;
	}
	const amplitude = terrain.noiseAmplitude;
	addNoiseOctave(4, 8, 0.030 * amplitude);
	addNoiseOctave(8, 16, 0.012 * amplitude);
	addNoiseOctave(16, 32, 0.005 * amplitude);
	addNoiseOctave(32, 64, 0.003 * amplitude);
	terrain.initialMass = terrain.totalMass();
	return terrain;
}

// A uniform tilt about the map's own mean, so turning it up does not translate
// the whole elevation range. Mass is preserved by construction (a plane about the
// mean adds exactly zero), so the ledger does not move.
function applySlope() {
	const heights = terrain.heights;
	const center = (terrain.H - 1) * 0.5;
	for (let y = 0; y < terrain.H; y++) {
		const delta = -terrain.overrideSlope * (y - center);
		if (delta === 0) continue;
		const row = y * terrain.W;
		for (let x = 0; x < terrain.W; x++) heights[row + x] += delta;
	}
}

function addNoiseOctave(cellsX, cellsY, amplitude) {
	const stride = cellsX + 1;
	const count = stride * (cellsY + 1);
	for (let k = 0; k < count; k++) noiseGrid[k] = random() * 2 - 1;
	for (let y = 0; y < terrain.H; y++) {
		const gy = y * cellsY / terrain.H;
		const iy = Math.floor(gy);
		const fy = smoothstep(gy - iy);
		const row = iy * stride;
		const nextRow = row + stride;
		const out = y * terrain.W;
		for (let x = 0; x < terrain.W; x++) {
			const gx = x * cellsX / terrain.W;
			const ix = Math.floor(gx);
			const fx = smoothstep(gx - ix);
			const a = noiseGrid[row + ix];
			const b = noiseGrid[row + ix + 1];
			const c = noiseGrid[nextRow + ix];
			const d = noiseGrid[nextRow + ix + 1];
			const top = a + (b - a) * fx;
			const bottom = c + (d - c) * fx;
			terrain.heights[out + x] += amplitude * (top + (bottom - top) * fy);
		}
	}
}

function random() {
	let value = terrain._rngState += 0x6D2B79F5;
	value = Math.imul(value ^ value >>> 15, value | 1);
	value ^= value + Math.imul(value ^ value >>> 7, value | 61);
	return ((value ^ value >>> 14) >>> 0) / 4294967296;
}

function smoothstep(value) {
	return value * value * (3 - 2 * value);
}

function totalMass() {
	let sum = 0;
	let compensation = 0;
	for (let k = 0; k < terrain.SIZE; k++) {
		const value = terrain.heights[k] - compensation;
		const next = sum + value;
		compensation = (next - sum) - value;
		sum = next;
	}
	return sum;
}

function plainHeight(y) {
	return terrain.base - terrain.slope * y;
}

function sampleHeight(x, y) {
	if (x < 0 || y < 0 || x >= terrain.W - 1 || y >= terrain.H - 1) return plainHeight(y);
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const row = iy * terrain.W;
	const top = terrain.heights[row + ix] + (terrain.heights[row + ix + 1] - terrain.heights[row + ix]) * fx;
	const bottom = terrain.heights[row + terrain.W + ix] +
		(terrain.heights[row + terrain.W + ix + 1] - terrain.heights[row + terrain.W + ix]) * fx;
	return top + (bottom - top) * fy;
}

// The full span of the map, for tinting the elevation view. Baked inclination
// makes this wide, so the view normalizes instead of assuming a band.
function elevationRange() {
	let min = Infinity;
	let max = -Infinity;
	for (let k = 0; k < terrain.SIZE; k++) {
		const h = terrain.heights[k];
		if (h < min) min = h;
		if (h > max) max = h;
	}
	elevationBounds.min = min;
	elevationBounds.max = max;
	return elevationBounds;
}

// One river cross-section: cut the wetted band down to the bed and fill the band
// just outside the new shore back up to the water surface. Volume that is cut is
// returned as cut (it becomes sediment); fill spends the caller's load. Both are
// measured on the cells actually written, so sum(heights) + sum(load) holds.
function carveCrossSection(cx, cy, nx, ny, wLeft, wRight, hSurf, hBed, cutBudget, fillBudget) {
	const result = terrain.stampResult;
	const heights = terrain.heights;
	const width = terrain.W;
	const maxWidth = Math.max(wLeft, wRight);
	const lateralRadius = Math.ceil(maxWidth + 2);
	const streamRadius = 2;
	const halfStream = 1.25;
	const tx = ny;
	const ty = -nx;
	const radiusX = Math.abs(nx) * lateralRadius + Math.abs(tx) * streamRadius;
	const radiusY = Math.abs(ny) * lateralRadius + Math.abs(ty) * streamRadius;
	const minX = Math.max(0, Math.floor(cx - radiusX));
	const maxX = Math.min(width - 1, Math.ceil(cx + radiusX));
	const minY = Math.max(0, Math.floor(cy - radiusY));
	const maxY = Math.min(terrain.H - 1, Math.ceil(cy + radiusY));
	const fillReach = maxWidth + 2;
	let cut = 0;
	let fill = 0;
	for (let py = minY; py <= maxY; py++) {
		const dy = py - cy;
		const row = py * width;
		for (let px = minX; px <= maxX; px++) {
			const dx = px - cx;
			if (Math.abs(dx * tx + dy * ty) > halfStream) continue;
			const idx = row + px;
			const u = dx * nx + dy * ny;
			const inside = u < wLeft && u > -wRight;
			const oldHeight = heights[idx];
			if (inside && oldHeight > hBed && cut < cutBudget) {
				const depth = Math.min(0.05, cutBudget - cut, oldHeight - hBed);
				if (depth > 0) {
					heights[idx] = Math.fround(oldHeight - depth);
					cut += oldHeight - heights[idx];
				}
				continue;
			}
			const nearBank = Math.abs(u) <= fillReach;
			if (!inside && nearBank && oldHeight < hSurf && fill < fillBudget) {
				const rise = Math.min(0.05, fillBudget - fill, hSurf - oldHeight);
				if (rise > 0) {
					heights[idx] = Math.fround(oldHeight + rise);
					fill += heights[idx] - oldHeight;
				}
			}
		}
	}
	result.cut = cut;
	result.fill = fill;
	return result;
}

// Vertical work near the thalweg: the river bed itself. `delta` < 0 incises
// (cut), > 0 aggrades (fill). The caller books the measured volume.
function carveBed(cx, cy, nx, ny, halfWidth, delta, budget) {
	const heights = terrain.heights;
	const radius = Math.ceil(halfWidth + 1);
	const minX = Math.max(0, Math.floor(cx - radius));
	const maxX = Math.min(terrain.W - 1, Math.ceil(cx + radius));
	const minY = Math.max(0, Math.floor(cy - radius));
	const maxY = Math.min(terrain.H - 1, Math.ceil(cy + radius));
	let done = 0;
	const target = delta < 0 ? -Math.abs(delta) : Math.abs(delta);
	const sign = delta < 0 ? -1 : 1;
	for (let py = minY; py <= maxY; py++) {
		const dy = py - cy;
		const row = py * terrain.W;
		for (let px = minX; px <= maxX; px++) {
			const dx = px - cx;
			const across = dx * nx + dy * ny;
			const along = Math.abs(dx * ny - dy * nx);
			if (Math.abs(across) > halfWidth || along > 1.25) continue;
			const weight = 1 - Math.abs(across) / (halfWidth + 1);
			const want = target * weight;
			if (want <= 1e-6 || done >= budget) continue;
			const idx = row + px;
			const oldHeight = heights[idx];
			const step = Math.min(want, budget - done);
			const next = Math.fround(oldHeight + sign * step);
			heights[idx] = next;
			done += Math.abs(next - oldHeight);
		}
	}
	terrain.stampResult.cut = sign < 0 ? done : 0;
	terrain.stampResult.fill = sign > 0 ? done : 0;
	return terrain.stampResult;
}

function raiseBed(cx, cy, nx, ny, halfWidth, delta) {
	return carveBed(cx, cy, nx, ny, halfWidth, Math.abs(delta), Infinity);
}

// A shallow bowl for a standing water body (lake or pond): the ground dips below
// the given surface by depth at the centre and returns to the surface at radius.
function digBowl(cx, cy, radius, hSurf, depth, budget) {
	const heights = terrain.heights;
	const r = Math.max(1.5, radius);
	const minX = Math.max(0, Math.floor(cx - r));
	const maxX = Math.min(terrain.W - 1, Math.ceil(cx + r));
	const minY = Math.max(0, Math.floor(cy - r));
	const maxY = Math.min(terrain.H - 1, Math.ceil(cy + r));
	let cut = 0;
	for (let py = minY; py <= maxY; py++) {
		const dy = (py - cy) / r;
		const row = py * terrain.W;
		for (let px = minX; px <= maxX; px++) {
			const dx = (px - cx) / r;
			const d2 = dx * dx + dy * dy;
			if (d2 > 1) continue;
			const idx = row + px;
			const target = hSurf - depth * (1 - d2);
			const oldHeight = heights[idx];
			if (oldHeight <= target || cut >= budget) continue;
			const step = Math.min(0.05, budget - cut, oldHeight - target);
			heights[idx] = Math.fround(oldHeight - step);
			cut += oldHeight - heights[idx];
		}
	}
	terrain.stampResult.cut = cut;
	terrain.stampResult.fill = 0;
	return terrain.stampResult;
}

if (typeof module !== 'undefined') module.exports = terrain;
