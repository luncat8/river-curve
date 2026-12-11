// owns: 128x256 heightmap, deterministic noise, slope hook, fractional cut/fill, mass sum.
// edit for: elevation constants, noise octaves, virtual slope, stamping budgets.

// Heights are detrended: they hold elevation relative to the tilted plane, so
// carving constants and color bands stay in one small band. The tilt itself is
// terrain.slope and the true elevation is E = height - slope * y everywhere.
const terrain = {
	W: 128,
	H: 256,
	SIZE: 128 * 256,
	hPlain: 0.50,
	hWater: 0.45,
	hWaterFill: 0,
	bandMin: 0.46,
	bandMax: 0.55,
	depthScale: 0.10,
	slope: 0.081,
	noiseAmplitude: 2.30,
	bedMode: 'dynamic',
	heights: new Float32Array(128 * 256),
	stampResult: { cut: 0, fill: 0 },
	initialMass: 0,
	_rngState: 0,
	reset,
	totalMass,
	localSlope,
	elevationRange,
	carveCrossSection,
	sampleHeight,
	depthForDischarge,
};

const noiseGrid = new Float32Array(33 * 65);

function reset(seed) {
	terrain._rngState = seed >>> 0;
	terrain.heights.fill(terrain.hPlain);
	const amplitude = terrain.noiseAmplitude;
	addNoiseOctave(4, 8, 0.030 * amplitude);
	addNoiseOctave(8, 16, 0.012 * amplitude);
	addNoiseOctave(16, 32, 0.005 * amplitude);
	addNoiseOctave(32, 64, 0.003 * amplitude);
	for (let k = 0; k < terrain.SIZE; k++) {
		terrain.heights[k] = Math.fround(terrainClamp(terrain.heights[k], terrain.bandMin, terrain.bandMax));
	}
	terrain.hWaterFill = Math.fround(terrain.hWater + 2 ** -24);
	terrain.initialMass = terrain.totalMass();
	return terrain;
}

function addNoiseOctave(cellsX, cellsY, amplitude) {
	const stride = cellsX + 1;
	const count = stride * (cellsY + 1);
	for (let k = 0; k < count; k++) {
		noiseGrid[k] = random() * 2 - 1;
	}
	for (let y = 0; y < terrain.H; y++) {
		const gy = y * cellsY / terrain.H;
		const iy = Math.floor(gy);
		const fy = smoothstep(gy - iy);
		const row = iy * stride;
		const nextRow = row + stride;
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
			terrain.heights[y * terrain.W + x] += amplitude * (top + (bottom - top) * fy);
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

// Along-flow grade of E = h - slope*y: positive when the flow descends. The
// noise term is the negated height gradient so it agrees with graph.potential.
function localSlope(x, y, tx, ty) {
	if (terrain.bedMode === 'fixed') return Math.max(1e-4, terrain.slope * ty);
	const forward = sampleHeight(x + tx, y + ty);
	const backward = sampleHeight(x - tx, y - ty);
	return (backward - forward) * 0.5 + terrain.slope * ty;
}

// The full span of E over the generated band, for tinting the elevation view.
const elevationBounds = { min: 0, max: 0 };
function elevationRange() {
	elevationBounds.min = terrain.bandMin - terrain.slope * (terrain.H - 1);
	elevationBounds.max = terrain.bandMax;
	return elevationBounds;
}

function carveCrossSection(cx, cy, nx, ny, wLeft, wRight, hBed, erodeBudget, depositLoad) {
	const result = terrain.stampResult;
	const heights = terrain.heights;
	const hWater = terrain.hWater;
	const width = terrain.W;
	let cut = 0;
	let fill = 0;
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
	const innerLeft = wLeft < wRight;
	const innerRight = wRight < wLeft;
	const fillReach = maxWidth + 2;
	for (let py = minY; py <= maxY; py++) {
		const dy = py - cy;
		const row = py * width;
		for (let px = minX; px <= maxX; px++) {
			const dx = px - cx;
			if (Math.abs(dx * tx + dy * ty) > halfStream) continue;
			const idx = row + px;
			const u = dx * nx + dy * ny;
			let cov = 0.5 + 0.5 * Math.min(u + wRight, wLeft - u);
			if (cov < 0) cov = 0;
			else if (cov > 1) cov = 1;
			const oldHeight = heights[idx];
			if (cov > 0 && oldHeight > hBed && cut < erodeBudget) {
				const target = oldHeight + (hBed - oldHeight) * cov;
				const dh = Math.min(0.02, erodeBudget - cut, oldHeight - target);
				if (dh > 0) {
					heights[idx] = oldHeight - dh;
					cut += oldHeight - heights[idx];
				}
				continue;
			}
			const nearInnerBank = Math.abs(u) <= fillReach && (innerLeft ? u > wLeft : innerRight ? u < -wRight : true);
			if (cov === 0 && nearInnerBank && oldHeight < hWater && fill < depositLoad) {
				const dh = Math.min(0.02, depositLoad - fill, hWater - oldHeight);
				if (dh > 0) {
					const target = Math.min(hWater, oldHeight + dh);
					heights[idx] = target === hWater ? terrain.hWaterFill : target;
					fill += heights[idx] - oldHeight;
				}
			}
		}
	}
	result.cut = cut;
	result.fill = fill;
	return result;
}

function sampleHeight(x, y) {
	if (x < 0 || y < 0 || x >= terrain.W - 1 || y >= terrain.H - 1) return terrain.hPlain;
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

function depthForDischarge(discharge) {
	return terrain.depthScale * Math.pow(Math.max(0, discharge), 0.3);
}

function terrainClamp(value, min, max) {
	return Math.max(min, Math.min(max, value));
}

if (typeof module !== 'undefined') module.exports = terrain;
