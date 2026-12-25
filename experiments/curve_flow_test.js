// owns: curve-to-hydraulics-to-erosion coupling fixtures
// edit for: signed curvature, section speed and reach erosion handoff

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.CURVE = CURVE;
global.MAP = MAP;
global.LAW = LAW;
const WATER = require('../water.js');

const close = (actual, expected, label) =>
	assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);

const mirrored = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }];
CURVE.updateCurvature(mirrored);
assert.ok(mirrored[1].kappa < 0, 'mirrored bend reverses curvature sign');
const short = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
CURVE.updateCurvature(short);
assert.equal(short[0].kappa, 0, 'short reaches have no endpoint bend');
assert.equal(short[1].kappa, 0, 'short reaches have no downstream bend');
const degenerate = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }];
CURVE.updateCurvature(degenerate);
assert.equal(degenerate[1].kappa, 0, 'coincident points do not create invalid curvature');

const samples = [
	{ x: 10, y: 10, q: 0, w: 2, d: 0.5, ds: 1, load: 0.05 },
	{ x: 11, y: 10, q: 2, w: 2, d: 0.5, ds: 1, load: 0.05 },
	{ x: 12, y: 11, q: 3, w: 3, d: 0.5, ds: 1, load: 0.05 },
	{ x: 13, y: 13, q: 4, w: 2, d: 0.5, ds: 1, load: 0.05 },
	{ x: 14, y: 16, q: 5, w: 2, d: 0.5, ds: 1, load: 0.05 },
];
const reach = { samples };
CURVE.updateCurvature(samples);
LAW.updateReach(reach);
assert.equal(samples[0].kappa, 0, 'open endpoint has no curvature');
assert.equal(samples[4].kappa, 0, 'downstream endpoint has no curvature');
assert.ok(samples[1].kappa > 0 && samples[2].kappa > 0 && samples[3].kappa > 0, 'left bend curvature is signed positive');
close(samples[1].speed, 2, 'hydraulic speed uses Q/(w*d)');
close(samples[2].speed, 2, 'per-section hydraulics use local width');
close(samples[3].speed, 4, 'per-section hydraulics use local Q');
close(LAW.speed(0, 2, 0.5), 0, 'dry section speed');

// The coupling refreshes owner metrics instead of trusting stale render/sample fields.
samples[2].kappa = 0;
samples[2].speed = 0;
const map = MAP.create(0.05);
for (let i = 0; i < samples.length; i++) {
	const cell = 30 + i;
	map.heights[cell] = 0.3;
	samples[i].wl = 0.1;
	samples[i].fp = { cells: Int32Array.of(cell), cov: Float32Array.of(1), n: 1 };
}
const before = MAP.total(map);
for (let i = 0; i < samples.length; i++) {
	samples[i].load = 0.5 * LAW.capacity(WATER.sectionLength(samples, i), samples[i].q);
}
let validationCount = 0;
const result = WATER.erodeReach(map, reach, 0.1, 1, (dn, sample) => {
	validationCount++;
	assert.ok(samples.includes(sample), 'validator receives its owning curve sample');
	return dn <= 0.1;
});
assert.equal(validationCount, 3, 'only curved, flowing sections enter erosion validation');
assert.equal(result.moved, 3, 'three real curved sections erode');
assert.equal(result.rejected, 0, 'reach erosion accepted');
assert.ok(result.material > 0, 'curvature and hydraulic speed produce material removal');
close(before - MAP.total(map), result.material, 'reach carving matches terrain ledger');
close(map.heights[30], 0.3, 'straight dry section does not erode');
close(map.heights[34], 0.3, 'open endpoint does not erode');
console.log('curve_flow_fixtures=pass');

// live-reach erosion books the carved material into each sample's suspended load and the ledger
{
	const C2 = require('../curve.js');
	global.CURVE = C2;
	const RIVER = require('../river.js');
	global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
	const BED = require('../bed.js');
	const m = MAP.create(0.05);
	MAP.generate(m, 7, 0.1);
	m.tilt = 0.05;
	const path = BED.generate(m, m.nx >> 1, 0, 6);
	// the boot seed would bend a straight fixture; this block tests the curvature drive itself
	const seed = RIVER.SEED_AMPLITUDE;
	RIVER.SEED_AMPLITUDE = 0;
	const r = RIVER.create(m, path);
	RIVER.SEED_AMPLITUDE = seed;
	const live = r.reaches[0];
	const loaded = live.samples.reduce((sum, s) => sum + s.load, 0);
	assert.equal(loaded, 0, 'fresh reach starts clear');
	const terrain0 = MAP.total(m);
	for (let i = 0; i < live.samples.length; i++) live.samples[i].load = 0.5 * LAW.SEDIMENT_CAPACITY * WATER.sectionLength(live.samples, i);
	const loadBefore = live.samples.reduce((sum, sample) => sum + sample.load, 0);
	const res = WATER.erodeReach(m, live, 0.05, 4, undefined);
	assert.ok(res.eroded > 0, 'curved live sections erode');
	assert.ok(res.moved > 0, 'some sections moved');
	close(terrain0 - MAP.total(m), res.eroded, 'terrain drop equals booked erosion');
	const loadedAfter = live.samples.reduce((sum, s) => sum + s.load, 0);
	close(loadedAfter - loadBefore, res.eroded, 'carved material enters suspended load');
	// only curved sections carry load; straight seeds stay clear
	assert.ok(live.samples.every(s => s.load <= 0.5 * LAW.SEDIMENT_CAPACITY * s.ds + 1e-9 || s.kappaLag !== 0), 'added erosion load appears only on curved sections');
}
console.log('curve_flow_sediment_fixtures=pass');
