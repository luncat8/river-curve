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
RIVER.subdivide(fixed);
assert.deepEqual(fixed.map(s => [s.x, s.y]), start, 'in-bounds spacing needs no repair');
for (let step = 0; step < 10000; step++) WATER.migrateReach({ samples: fixed });
assert.deepEqual(fixed.map(s => [s.x, s.y]), start, 'zero displacement never smooths stationary bends');
// Local subdivide must never move or drop an existing station: the old whole-reach remap
// re-interpolated every position and lost exactly this geometry.
const stretched = sine();
for (const s of stretched) { s.y *= 1.7; s.load = 0.5; }
const beforePos = stretched.map(s => [s.x, s.y]);
const massBefore = RIVER.massOf(stretched);
RIVER.subdivide(stretched);
let missing = 0;
for (const p of beforePos) {
	if (!stretched.some(s => s.x === p[0] && s.y === p[1])) missing++;
}
assert.equal(missing, 0, 'subdivide never moves or drops existing stations');
assert.ok(stretched.length > beforePos.length, 'a stretched reach gains stations');
const lo = RIVER.SAMPLE_SPACING * 0.5;
const hi = RIVER.SAMPLE_SPACING * 1.5;
for (let i = 1; i < stretched.length; i++) {
	const d = Math.hypot(stretched[i].x - stretched[i - 1].x, stretched[i].y - stretched[i - 1].y);
	assert.ok(d >= lo - 1e-9 && d <= hi + 1e-9, `subdivided span ${d} repaired into bounds`);
}
assert.ok(Math.abs(RIVER.massOf(stretched) - massBefore) <= 1e-9 * Math.max(1, massBefore), 'subdivide conserves load');
const spaced = sine();
spaced[10].y += 3;
RIVER.subdivide(spaced);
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
RIVER.subdivide(line);
for (const s of line) assert.equal(s.x, 50, 'subdivide keeps straight spans straight');
// Sharp U-turn regression: every inserted point stays on an old span, retaining the old path.
const bendPoints = [[20, 20], [30, 20], [30, 50], [20, 30]];
const bend = bendPoints.map(([x, y]) => {
	const s = RIVER.section(x, y);
	s.w = s.wRef = 8;
	s.d = 0.05;
	return s;
});
const oldBend = bend.map(s => [s.x, s.y]);
RIVER.subdivide(bend);
for (const [x, y] of oldBend) {
	assert.ok(bend.some(s => s.x === x && s.y === y), 'subdivide retains each old bend station');
}
for (let i = 1; i < bend.length - 1; i++) {
	const p = bend[i];
	if (oldBend.some(([x, y]) => x === p.x && y === p.y)) continue;
	const onOldSpan = oldBend.some(([ax, ay], j) => {
		if (j + 1 >= oldBend.length) return false;
		const [bx, by] = oldBend[j + 1];
		const cross = (p.x - ax) * (by - ay) - (p.y - ay) * (bx - ax);
		const dot = (p.x - ax) * (p.x - bx) + (p.y - ay) * (p.y - by);
		return Math.abs(cross) < 1e-9 && dot <= 1e-9;
	});
	assert.ok(onOldSpan, 'new bend station stays on the old water path');
	const a = bend[i - 1], c = bend[i + 1];
	const cross = (p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x);
	assert.ok(Math.abs(cross) < 1e-9, 'subdivision creates no kink inside an old span');
}
// repeated repair of the same geometry is idempotent: nothing left to do
const once = spaced.map(s => [s.x, s.y]);
RIVER.subdivide(spaced);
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
console.log(`remap_stability_fixtures=pass subdivided=${stretched.length - beforePos.length}`);
