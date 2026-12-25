// owns: stationary geometry and local-curvature regression fixtures
// edit for: local spacing repair and lag reaching straight sections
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

function sine() {
	const samples = [];
	for (let i = 0; i < 50; i++) {
		const s = RIVER.section(64 + 8 * Math.sin(i * 0.18), 20 + i * RIVER.SAMPLE_SPACING);
		s.w = s.wRef = 8;
		s.d = 0.05;
		samples.push(s);
	}
	return samples;
}
const fixed = sine();
const start = fixed.map(s => [s.x, s.y]);
RIVER.remesh(fixed);
assert.deepEqual(fixed.map(s => [s.x, s.y]), start, 'in-bounds spacing needs no repair');
for (let step = 0; step < 10000; step++) WATER.migrateReach({ samples: fixed });
assert.deepEqual(fixed.map(s => [s.x, s.y]), start, 'zero displacement never smooths stationary bends');
// Local remesh must never move or drop an existing station: the old whole-reach remap
// re-interpolated every position and lost exactly this geometry.
const stretched = sine().slice(0, 30);
for (const s of stretched) { s.y = 5 + (s.y - 20) * 1.7; s.load = 0.5; }
const beforePos = stretched.map(s => [s.x, s.y]);
const massBefore = RIVER.massOf(stretched);
RIVER.remesh(stretched);
let missing = 0;
for (const p of beforePos) {
	if (!stretched.some(s => s.x === p[0] && s.y === p[1])) missing++;
}
assert.equal(missing, 0, 'remesh never moves or drops existing stations');
assert.ok(stretched.length > beforePos.length, 'a stretched reach gains stations');
const hi = RIVER.SAMPLE_SPACING * 1.5;
for (let i = 1; i < stretched.length; i++) {
	const d = Math.hypot(stretched[i].x - stretched[i - 1].x, stretched[i].y - stretched[i - 1].y);
	assert.ok(d <= hi + 1e-9, `remeshed span ${d} repaired into bounds`);
}
assert.ok(Math.abs(RIVER.massOf(stretched) - massBefore) <= 1e-9 * Math.max(1, massBefore), 'remesh conserves load');
const spaced = sine();
spaced[10].y += 3;
RIVER.remesh(spaced);
for (let i = 1; i < spaced.length; i++) {
	const d = Math.hypot(spaced[i].x - spaced[i - 1].x, spaced[i].y - spaced[i - 1].y);
	assert.ok(d <= hi + 1e-9, `uneven span ${d} repaired into bounds`);
}
// a new station lies on its span: subdividing a straight span creates no angle
const line = [];
for (let i = 0; i < 4; i++) {
	const s = RIVER.section(50, 20 + i * 8);
	s.w = s.wRef = 8;
	s.d = 0.05;
	line.push(s);
}
RIVER.remesh(line);
for (const s of line) assert.equal(s.x, 50, 'remesh keeps straight spans straight');
// c52's bounded four-point rule rounds a bend without moving its control stations.
const bend = [[20, 30], [30, 20], [40, 20], [50, 30]].map(([x, y]) => RIVER.section(x, y));
const oldBend = bend.slice();
RIVER.splitSpan(bend, 1);
assert.equal(bend[2].x, 35);
assert.equal(bend[2].y, 18.75);
for (const station of oldBend) assert.ok(bend.includes(station), 'original bend stations remain');
const joint = [[20, 30], [30, 20], [40, 20], [50, 30]].map(([x, y]) => RIVER.section(x, y));
joint[1].joint = joint[2].joint = true;
RIVER.splitSpan(joint, 1);
assert.equal(joint[2].y, 20, 'junction tangents do not pull across branches');
// repeated repair of the same geometry is idempotent: nothing left to do
const once = spaced.map(s => [s.x, s.y]);
RIVER.remesh(spaced);
assert.deepEqual(spaced.map(s => [s.x, s.y]), once, 'repair reaches a fixpoint in one pass');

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
console.log(`remap_stability_fixtures=pass remeshed=${stretched.length - beforePos.length}`);
