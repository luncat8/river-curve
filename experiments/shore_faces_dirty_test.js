// owns: dirty-only wet-face extraction contract
// edit for: topology cache invalidation and per-step face reuse

const assert = require('node:assert/strict');
global.MAP = require('../map.js');
global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.RIVER = require('../river.js');
global.WATER = require('../water.js');
global.SHOREFACES = require('../shore_faces.js');
const SHORE = require('../shores.js');

const samples = [[4, 4], [4, 6], [4, 8], [4, 10]].map(([x, y]) => {
	const s = RIVER.section(x, y);
	s.w = 2;
	return s;
});
CURVE.updateNormals(samples);
SHORE.seed({ reaches: [{ id: 1, samples, roughness: RIVER.ROUGHNESS, discharge: 0 }] }, 0);
const map = MAP.create(0.05, 20, 20);
map.heights.fill(0);
map.tilt = 0;

// Freeze geometry evolution/topology to isolate cache behavior from the hydrology.
const original = {
	evolveBanks: SHORE.evolveBanks,
	weldPass: SHORE.weldPass,
	spacingPass: SHORE.spacingPass,
	sweepPass: SHORE.sweepPass,
};
SHORE.evolveBanks = () => {};
SHORE.weldPass = () => 0;
SHORE.spacingPass = () => 0;
SHORE.sweepPass = () => 0;
const extract = SHOREFACES.extract;
let extracts = 0;
SHOREFACES.extract = function (...args) {
	extracts++;
	return extract.apply(this, args);
};

SHORE.step(map, 1, { recycle: false });
assert.equal(extracts, 1, 'first step extracts the newly seeded geometry');
assert.equal(SHORE.facesDirty, false, 'extraction clears the dirty flag');
SHORE.step(map, 1, { recycle: false });
assert.equal(extracts, 1, 'unchanged geometry reuses the face topology');

// A real bank displacement invalidates face chords, so the following step rebuilds.
const reach = SHORE.current.reaches[0];
reach.samples[1].dwL = 0.1;
SHORE.moveBanks(reach);
reach.samples[1].dwL = 0;
assert.equal(SHORE.facesDirty, true, 'bank movement marks faces dirty');
SHORE.step(map, 1, { recycle: false });
assert.equal(extracts, 2, 'dirty geometry is extracted at the next step');

SHOREFACES.extract = extract;
Object.assign(SHORE, original);
console.log('shore_faces_dirty=pass');
