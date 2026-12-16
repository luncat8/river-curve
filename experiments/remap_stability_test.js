// owns: stationary geometry and local-curvature regression fixtures
// edit for: resampling diffusion and lag reaching straight sections
const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');

function sine() {
	const samples = [];
	for (let i = 0; i < 50; i++) {
		const s = RIVER.section(64 + 8 * Math.sin(i * 0.18), 20 + i * 4);
		s.w = s.wRef = 8;
		s.d = 0.05;
		samples.push(s);
	}
	return samples;
}
const fixed = sine();
const start = fixed.map(s => [s.x, s.y]);
assert.equal(RIVER.needsRemap(fixed), false, 'normal station spacings need no remap');
for (let step = 0; step < 10000; step++) WATER.migrateReach({ samples: fixed });
assert.deepEqual(fixed.map(s => [s.x, s.y]), start, 'zero displacement never smooths stationary bends');
const baseline = sine();
for (let step = 0; step < 1000; step++) RIVER.remap(baseline);
let error = 0;
for (const s of baseline) {
	const p = Math.max(0, Math.min(start.length - 1, (s.y - 20) / 4));
	const i = Math.floor(p);
	const next = Math.min(i + 1, start.length - 1);
	const original = start[i][0] + (start[next][0] - start[i][0]) * (p - i);
	error = Math.max(error, Math.abs(s.x - original));
}
assert.ok(error > 1e-5, `unconditional remap shows the lost geometry (${error})`);
const spaced = sine();
spaced[10].y += 3;
assert.ok(RIVER.needsRemap(spaced), 'excessively uneven stations are repaired');

// Causal lag persists beyond a bend, but straight local geometry has no bend-driven cut.
const map = MAP.create(0.05);
map.tilt = 0.2;
const samples = [];
for (let i = 0; i < 40; i++) {
	const x = i < 12 ? 60 + 5 * Math.sin(Math.PI * i / 12) : 60;
	const s = RIVER.section(x, 20 + i * 4);
	s.w = s.wRef = 8;
	s.d = 0.05;
	s.q = 0.02;
	samples.push(s);
}
const reach = { samples };
CURVE.measureSpacing(samples);
CURVE.updateNormals(samples);
RIVER.updateWaterline(map, samples);
RIVER.buildFootprints(map, reach);
WATER.erodeReach(map, reach, 0.05, 0.25);
const straight = samples[16];
assert.equal(straight.kappa, 0, 'fixture is locally straight');
assert.ok(Math.abs(straight.kappaLag) > 1e-5, 'upstream bend still contributes to lag');
assert.ok(straight.kappaEff === 0, 'lag alone does not supply bend drive');
assert.equal(straight.dnL - straight.dnR, 0, 'straight erosion is not a bend migration');
console.log(`remap_stability_fixtures=pass unconditional_max_shape_error=${error.toFixed(4)}`);
