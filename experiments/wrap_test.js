// owns: X/Y wrap fixtures — seam sampling, unwrapped migration, footprints and the downhill trace
// edit for: wrap flags, minimum-image deltas, seam-crossing seed paths

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
const BED = require('../bed.js');

const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// ground sampling folds unwrapped coordinates home on wrapped axes and clamps on plain ones
const m = MAP.create(0.05, 8, 8);
for (let y = 0; y < m.ny; y++) for (let x = 0; x < m.nx; x++) m.heights[x + y * m.nx] = x;
m.wrapX = true;
close(MAP.sampleGround(m, 7.75, 0), 1.75, 'east edge interpolates across the seam');
close(MAP.sampleGround(m, 8.25, 0), 0.25, 'past the edge reads the west cells');
close(MAP.sampleGround(m, -0.25, 0), 1.75, 'west of the edge folds to the east cells');
m.wrapX = false;
close(MAP.sampleGround(m, 7.75, 0), 7, 'unwrapped axis keeps the border clamp');
for (let y = 0; y < m.ny; y++) for (let x = 0; x < m.nx; x++) m.heights[x + y * m.nx] = y;
m.wrapY = true;
close(MAP.sampleGround(m, 0, 7.75), 1.75, 'south edge interpolates across the seam');
close(MAP.sampleGround(m, 0, -0.25), 1.75, 'north of the edge folds to the south cells');
assert.equal(MAP.cellAt(m, 8, 0), -1, 'unwrapped Y still rejects the south border');
m.wrapX = true;
assert.equal(MAP.cellAt(m, 8, 1), 8, 'wrapped X folds the east neighbour home');
assert.equal(MAP.cellAt(m, -1, 1), 15, 'wrapped X folds the west neighbour home');
assert.equal(MAP.deltaX(m, 9), 1, 'minimum image across the seam');
assert.equal(MAP.deltaY(m, 9), 1, 'minimum image across the seam');
m.wrapX = false;
m.wrapY = false;
assert.equal(MAP.deltaX(m, 9), 9, 'plain axis keeps the raw delta');

// migration moves a station across the border instead of pinning it there
const migrateCase = wrapX => {
	RIVER.MAP_NX = 8;
	RIVER.MAP_NY = 8;
	RIVER.WRAP_X = wrapX;
	RIVER.WRAP_Y = false;
	const samples = [];
	for (let i = 0; i < 8; i++) {
		const s = RIVER.section(7, i);
		s.nx = 1;
		s.ny = 0;
		s.dnL = 4;
		samples.push(s);
	}
	WATER.migrateReach({ samples });
	return samples;
};
close(migrateCase(true)[3].x, 7.5, 'wrapped station crosses the east border', 1e-6);
close(migrateCase(false)[3].x, 7, 'unwrapped station stays on the border', 1e-9);
RIVER.WRAP_X = false;

// bank footprints wrap their cells across the seam instead of ending at the border
const fm = MAP.create(0.05, 8, 8);
fm.wrapX = true;
RIVER.MAP_NX = 8;
RIVER.MAP_NY = 8;
RIVER.WRAP_X = true;
const edgeSample = RIVER.section(7.6, 4);
edgeSample.tx = 0;
edgeSample.ty = 1;
edgeSample.nx = -1;
edgeSample.ny = 0;
edgeSample.ds = 2;
edgeSample.w = 4;
RIVER.buildFootprints(fm, { samples: [edgeSample] });
assert.ok(edgeSample.fpOutR.cells.slice(0, edgeSample.fpOutR.n).some(cell => cell % 8 === 0), 'east strip owns the wrapped west cells');
fm.wrapX = false;
RIVER.WRAP_X = false;
RIVER.buildFootprints(fm, { samples: [edgeSample] });
assert.ok(!edgeSample.fpOutR.cells.slice(0, edgeSample.fpOutR.n).some(cell => cell % 8 === 0), 'unwrapped east strip ends at the border');

// the downhill trace crosses the seam when the terrain falls across it, and seeding unwraps the path
const tm = MAP.create(0.05, 16, 16);
for (let y = 0; y < tm.ny; y++) {
	const xc = (12 + y) % 16;
	for (let x = 0; x < tm.nx; x++) {
		const d = Math.min(Math.abs(x - xc), 16 - Math.abs(x - xc));
		tm.heights[x + y * tm.nx] = -5 * y + 10 * d;
	}
}
const cellX = cell => cell % 16;
const crosses = path => {
	for (let i = 1; i < path.length; i++) if (cellX(path[i - 1]) === 15 && cellX(path[i]) === 0) return true;
	return false;
};
tm.wrapX = true;
const wrappedPath = BED.trace(tm, 12, 0);
assert.ok(crosses(wrappedPath), 'trace steps across the east seam');
assert.equal((wrappedPath[wrappedPath.length - 1] / 16) | 0, 15, 'wrapped trace still ends on the sink row');
tm.wrapX = false;
assert.ok(!crosses(BED.trace(tm, 12, 0)), 'unwrapped trace keeps the border');
tm.wrapX = true;
const seeded = RIVER.create(tm, BED.generate(tm, 12, 0, RIVER.BAND));
const seededSamples = seeded.reaches[0].samples;
assert.ok(Math.max(...seededSamples.map(s => s.x)) > 15, 'seeded stations stay unwrapped past the seam');
assert.ok(seededSamples.every(s => Number.isFinite(s.ds) && s.ds > 0 && s.ds < 3.5), 'seeded spacing never jumps across the map');
tm.wrapX = false;
RIVER.WRAP_X = false;

console.log('wrap_fixtures=pass');
