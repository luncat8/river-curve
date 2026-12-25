// owns: seeded gradient-noise determinism, range and smoothness fixtures
// edit for: octave/lattice changes, blockiness checks

const assert = require('node:assert/strict');
const MAP = require('../map.js');

const close = (actual, expected, label) =>
	assert.ok(Math.abs(actual - expected) < 1e-6, `${label || ''}: ${actual} != ${expected}`);

// fixed seed restores the identical field; the field spans the requested amplitude
const map = MAP.create(0.05);
MAP.generate(map, 7, 0.1);
const field = Float32Array.from(map.heights);
let min = Infinity;
let max = -Infinity;
for (let i = 0; i < field.length; i++) {
	const v = field[i];
	if (v < min) min = v;
	if (v > max) max = v;
	assert.ok(v >= 0 && v <= 0.1 + 1e-6, `noise bounds at ${i}`);
}
assert.ok(max - min > 0.095, 'noise spans the requested amplitude');
assert.ok(min < 0.01 && max > 0.09, 'noise uses both ends of the range');
MAP.generate(map, 7, 0.1);
assert.deepEqual(Array.from(map.heights), Array.from(field), 'fixed seed reproduces field');
MAP.generate(map, 8, 0.1);
let diff = 0;
for (let i = 0; i < field.length; i++) if (map.heights[i] !== field[i]) diff++;
assert.ok(diff > 0, 'seed changes field');
MAP.generate(map, 7, 0.1);

// scale is the base octave in cells: the default is 16, a quarter of the old 64-cell hill,
// and a smaller scale packs measurably more cell-to-cell detail into the same amplitude
assert.equal(MAP.NOISE_SCALE, 16, 'default noise scale is 16 cells');
MAP.generate(map, 7, 0.1, 16);
assert.deepEqual(Array.from(map.heights), Array.from(field), 'explicit scale 16 restores the default field');
const coarse = MAP.create(0.05);
MAP.generate(coarse, 7, 0.1, 64);
const meanDelta = m => {
	let sum = 0;
	let count = 0;
	for (let y = 0; y < m.ny; y++) {
		for (let x = 0; x < m.nx - 1; x++) {
			sum += Math.abs(m.heights[x + y * m.nx + 1] - m.heights[x + y * m.nx]);
			count++;
		}
	}
	return sum / count;
};
assert.ok(meanDelta(map) > 2 * meanDelta(coarse), 'scale 16 carries more detail than scale 64');
MAP.generate(map, 7, 0.1);

// no amplitude is a flat baseline, not a normalized constant
const flat = MAP.create(0.05);
MAP.generate(flat, 7, 0);
assert.ok(flat.heights.every(value => value === 0), 'zero amplitude is flat');
close(flat.reserve[0], 0.05, 'flat rebuild keeps reserve depth');

// gradient/fBm noise has no flat lattice runs or constant 2x2 blocks
let flatPairs = 0;
let pairs = 0;
let maxDelta = 0;
for (let y = 0; y < map.ny; y++) {
	for (let x = 0; x < map.nx; x++) {
		const i = x + y * map.nx;
		if (x < map.nx - 1) {
			const delta = Math.abs(map.heights[i + 1] - map.heights[i]);
			if (delta < 1e-9) flatPairs++;
			if (delta > maxDelta) maxDelta = delta;
			pairs++;
		}
	}
}
assert.ok(flatPairs / pairs < 0.01, `no flat lattice runs (${flatPairs}/${pairs})`);
assert.ok(maxDelta < 0.02, `noise has no hard cell steps (${maxDelta})`);

let flatBlocks = 0;
for (let y = 0; y < map.ny - 1; y++) {
	for (let x = 0; x < map.nx - 1; x++) {
		const a = map.heights[x + y * map.nx];
		const b = map.heights[x + 1 + y * map.nx];
		const c = map.heights[x + (y + 1) * map.nx];
		const d = map.heights[x + 1 + (y + 1) * map.nx];
		if (Math.abs(a - b) < 1e-9 && Math.abs(a - c) < 1e-9 && Math.abs(a - d) < 1e-9) flatBlocks++;
	}
}
assert.equal(flatBlocks, 0, 'no constant 2x2 blocks');

// regeneration rebaselines the reserve with the heights
map.reserve[0] = 0;
MAP.generate(map, 7, 0.1);
close(map.reserve[0], 0.05, 'regenerate rebaselines reserve');

console.log('noise_fixtures=pass');
