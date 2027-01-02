// owns: initial-bed generator and live reach seeding fixtures
// edit for: path rules, monotone envelope, footprint/waterline cases

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
// classic scripts resolve MAP/LAW/CURVE at call time; CommonJS has no shared lexical scope
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');

const close = (actual, expected, label, tol = 1e-6) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// index.html load order runs in one browser-like scope
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.ok(sources.indexOf('bed.js') > sources.indexOf('map.js'), 'bed.js loads after map.js');
assert.ok(sources.indexOf('river.js') > sources.indexOf('bed.js'), 'river.js loads after bed.js');
const scope = vm.createContext({});
for (const src of sources) vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), scope, { filename: src });
assert.equal(vm.runInContext('typeof BED.generate', scope), 'function');
assert.equal(vm.runInContext('typeof RIVER.create', scope), 'function');

// fixed seed/noise/tilt reproduces the path; another seed changes it
const seeded = () => {
	const map = MAP.create(0.05);
	MAP.generate(map, 7, 0.1);
	map.tilt = 0.05;
	return map;
};
const a = seeded();
const pathA = BED.generate(a, 64, 0);
const field = Float32Array.from(a.heights);
const b = seeded();
const pathB = BED.generate(b, 64, 0);
assert.deepEqual(Array.from(pathA), Array.from(pathB), 'fixed seed reproduces path');
assert.deepEqual(Array.from(a.heights), Array.from(b.heights), 'fixed seed reproduces dug heights');
const c = MAP.create(0.05);
MAP.generate(c, 8, 0.1);
c.tilt = 0.05;
const pathC = BED.generate(c, 64, 0);
assert.notDeepEqual(Array.from(pathA), Array.from(pathC), 'another seed changes path');

// path is 8-connected, unique, ends on the bottom row
const nx = a.nx;
const ny = a.ny;
const seen = new Set();
for (let k = 0; k < pathA.length; k++) {
	assert.ok(!seen.has(pathA[k]), 'path does not revisit a cell');
	seen.add(pathA[k]);
	if (k === 0) continue;
	const dx = Math.abs((pathA[k] % nx) - (pathA[k - 1] % nx));
	const dy = Math.abs(((pathA[k] / nx) | 0) - ((pathA[k - 1] / nx) | 0));
	assert.ok(dx <= 1 && dy <= 1 && dx + dy > 0, `8-connected step at ${k}`);
}
assert.equal(((pathA[pathA.length - 1] / nx) | 0), ny - 1, 'path ends on the bottom sink row');
assert.equal(pathA[0] % nx, 64, 'path starts at the source column');

// dug ground descends strictly along path cells, at least grade per step, within float precision
const grade = BED.grade(a);
for (let k = 1; k < pathA.length; k++) {
	const step = Math.max(Math.abs((pathA[k] % nx) - (pathA[k - 1] % nx)), Math.abs(((pathA[k] / nx) | 0) - ((pathA[k - 1] / nx) | 0)));
	const g0 = MAP.ground(a, pathA[k - 1]);
	const g1 = MAP.ground(a, pathA[k]);
	assert.ok(g1 < g0, `ground descends at ${k}`);
	assert.ok(g0 - g1 >= grade * step - 1e-5, `grade floor at ${k}`);
}
// the bed envelope is smoother than the raw ground: the old grade chain dug a flat shelf
// then a drop at every anchor; the smoothed envelope rounds the descent rate instead
const envBeds = new Float64Array(pathA.length);
const envArc = new Float64Array(pathA.length);
BED.bedAlong(a, pathA, envBeds, envArc, undefined);
let envRough = 0;
let groundRough = 0;
for (let k = 2; k < pathA.length; k++) {
	const dEnv = envBeds[k - 1] - envBeds[k];
	const dEnvPrev = envBeds[k - 2] - envBeds[k - 1];
	envRough += Math.abs(dEnv - dEnvPrev);
	const gg0 = MAP.ground(a, pathA[k - 2]);
	const gg1 = MAP.ground(a, pathA[k - 1]);
	const gg2 = MAP.ground(a, pathA[k]);
	groundRough += Math.abs((gg1 - gg2) - (gg0 - gg1));
}
assert.ok(envRough < groundRough, `bed envelope is smoother than the raw ground (${envRough.toFixed(5)} < ${groundRough.toFixed(5)})`);
// the dig books nothing and keeps the reserve: only visible height dropped
close(a.reserve[pathA[10]], 0.05, 'band dig keeps the reserve');
assert.ok(a.heights[pathA[10]] < 0.05, 'band dig carved the visible surface');

// the envelope subtracts only the MIN_GRADE floor from live ground that already carries tilt:
// subtracting the full tilt drop as well would pin raw heights to their running minimum near zero
assert.ok(BED.grade(a) <= 1e-4 + 1e-12, 'bed grade is the per-cell floor, not tilt again');
let pinnedLow = 0;
for (const cell of pathA) if (a.heights[cell] < 1e-4) pinnedLow++;
assert.ok(pinnedLow < pathA.length / 10, `tilt already sits in ground; path is not dug to zero (${pinnedLow} low cells)`);

// flat world digs a straight column at the grade floor to the bottom sink
const flat = MAP.create(0.05);
MAP.generate(flat, 7, 0);
flat.tilt = 0;
const flatPath = BED.generate(flat, 64, 0);
assert.equal(flatPath.length, ny, 'flat path is one cell per row');
for (let k = 0; k < flatPath.length; k++) {
	assert.equal(flatPath[k] % nx, 64, 'flat path holds the source column');
	assert.equal((flatPath[k] / nx) | 0, k, 'flat path steps one row at a time');
	if (k > 0) close(MAP.ground(flat, flatPath[k - 1]) - MAP.ground(flat, flatPath[k]), BED.MIN_GRADE, 'flat grade floor', 1e-5);
}

// synthetic pit: jumps to the nearest strictly lower cell, line skips visited cells
const pocket = MAP.create(0.05);
MAP.generate(pocket, 7, 0);
pocket.tilt = 0;
pocket.heights.fill(0.03);
const row0 = 5 * nx;
pocket.heights[row0 + 64] = 0.01;
pocket.heights[row0 + 60] = 0.0005;
pocket.heights[(5 + 20) * nx + 90] = 0.0002;
pocket.heights[(ny - 1) * nx + 64] = 0;
// 64 at row 5 has only higher neighbours -> pit; nearest lower cell is (60,5) at 0.0005 (d=16)
const pitPath = BED.generate(pocket, 64, 5);
const jump = pitPath.indexOf(60 + row0);
assert.ok(jump > 0, 'pit jump lands on the nearest lower cell');
assert.equal(((pitPath[0] / nx) | 0), 5, 'starts at the requested row');
assert.equal(pitPath[0], 64 + row0, 'starts at the requested source cell');
// the last cell falls back to the bottom sink of its column when no lower cell lies in the line
assert.equal(((pitPath[pitPath.length - 1] / nx) | 0), ny - 1, 'synthetic path still reaches the bottom sink');

// the live switch owns artificial digging: off, the walk stops at its first pit and the
// terrain stays exactly as it was (no initial cut, no pit jump, no growth carve)
const switchMap = MAP.create(0.05);
MAP.generate(switchMap, 7, 0);
switchMap.tilt = 0;
switchMap.heights.fill(0.03);
switchMap.heights[row0 + 64] = 0.01;
switchMap.heights[row0 + 60] = 0.0005;
const switchBefore = Float32Array.from(switchMap.heights);
BED.digToLower = false;
BED.dug = 0;
const offPath = BED.generate(switchMap, 64, 5);
assert.equal(BED.stalled, true, 'switch off stops the walk at its pit');
assert.equal(offPath.length, 1, 'switch off walks nothing past the pit');
assert.equal(BED.dug, 0, 'switch off books no dug material');
assert.deepEqual(Array.from(switchMap.heights), Array.from(switchBefore), 'switch off leaves terrain bit-identical');
BED.digToLower = true;

// the pit rule also owns paths nobody walked: a preset shape and a drawn stroke end at
// their first local minimum when pit jumps are off
const pitShape = MAP.create(0.05, 16, 32);
pitShape.tilt = 0;
pitShape.heights.fill(0.02);
for (let y = 0; y < 8; y++) pitShape.heights[8 + y * 16] = 0.02 - 0.001 * y;
for (let x = 0; x < 16; x++) pitShape.heights[x + 12 * 16] = 0.05;
assert.equal(BED.isPit(pitShape, 8 + 7 * 16), true, 'a cell with only higher neighbours is a pit');
assert.equal(BED.isPit(pitShape, 8 + 6 * 16), false, 'a cell above its neighbour is on the slope');
const shapePath = MAP.create(0.05, 16, 32);
shapePath.tilt = 0.2;
MAP.generate(shapePath, 7, 0.2, 16);
const shapeOn = BED.curvePath(shapePath, 4, 60, 0.2, true);
const shapeOff = BED.curvePath(shapePath, 4, 60, 0.2, false);
assert.ok(shapeOff.length <= shapeOn.length, 'the preset walk never outruns the pit-jumping one');
if (shapeOff.length < shapeOn.length) {
	assert.equal(BED.isPit(shapePath, shapeOff[shapeOff.length - 1]), true, 'the preset shape stops on its pit');
	assert.equal(shapeOff.length, BED.stopAtPit(shapePath, shapeOn, false).length, 'the truncation is the shared rule');
}
const stroke = Int32Array.from([64, 64 + shapePath.nx, 64 + 2 * shapePath.nx]);
assert.equal(BED.stopAtPit(shapePath, stroke, true), stroke, 'pit jumps leave a given path alone');

// waterlines strictly descend along the sampled centreline and widths seed from w_ref
const map = seeded();
const path2 = BED.generate(map, 64, 0);
const river = RIVER.create(map, path2);
const reach = river.reaches[0];
const samples = reach.samples;
assert.ok(samples.length > 8, 'reach has samples');
assert.ok(samples[0].y < 1 && samples[samples.length - 1].y > ny - 2, 'endpoints pinned to source and outlet');
for (let i = 1; i < samples.length; i++) assert.ok(samples[i].wl < samples[i - 1].wl, `waterline descends at ${i}`);
const sReach0 = RIVER.reachSlope(samples);
for (const sample of samples) {
	assert.ok(sample.slope > 0, 'every seeded slope is positive');
	assert.ok(Number.isFinite(sample.kappa), 'curvature finite');
	assert.ok(Number.isFinite(sample.speed), 'speed finite');
	// the seed anchors to the reach grade on local flats: a near-zero local slope must not
	// divide the width up into a wide spot
	const anchored = sample.slope > sReach0 ? sample.slope : sReach0;
	const ref = LAW.referenceWidth(sample.q, sample.d, anchored, reach.roughness);
	close(sample.wRef, ref, 'w_ref from anchored slope');
	close(sample.wExcess, sample.bed - sample.wRef, 'excess is carved bed beyond the reference');
	assert.ok(sample.vol > 0, 'boot channel stands full of stored amount');
	assert.ok(sample.w > 0, 'boot width positive');
}
const sp = RIVER.SAMPLE_SPACING;
for (let i = 0; i < samples.length; i++) {
	assert.ok(samples[i].ds > sp * 0.4 && samples[i].ds < sp * 1.7, `arc spacing near the ${sp}-cell target at ${i}`);
}

// Virtual-bank cuts and inboard deposits use separate half-cell strips, and a cell shared by their
// rasterized areas belongs only to the outer strip. Edge samples clip normally, so check only interiors.
let checked = 0;
for (let i = 2; i < samples.length - 2; i += 5) {
	const sample = samples[i];
	const out = sample.w * 0.5 + 2;
	if (sample.x < out || sample.x > nx - 1 - out || sample.y < out || sample.y > ny - 1 - out) continue;
	const areas = {};
	for (const [fp, label, full] of [
		[sample.fpOutL, 'outer left', true],
		[sample.fpOutR, 'outer right', true],
		[sample.fpInL, 'inner left', false],
		[sample.fpInR, 'inner right', false],
	]) {
		let area = 0;
		for (let k = 0; k < fp.n; k++) {
			assert.ok(fp.cov[k] > 0 && fp.cov[k] <= 1 + 1e-6, `${label} coverage in (0,1]`);
			area += fp.cov[k];
		}
		areas[label] = area;
		if (full) close(area, sample.ds * RIVER.STRIP_DEPTH, `${label} strip area equals depth times spacing`, 1e-3);
		else assert.ok(area > 0 && area <= sample.ds * RIVER.STRIP_DEPTH + 1e-3, `${label} skips outer cells but keeps a partial strip`);
	}
	const outer = new Set();
	for (const fp of [sample.fpOutL, sample.fpOutR]) for (let k = 0; k < fp.n; k++) outer.add(fp.cells[k]);
	for (const fp of [sample.fpInL, sample.fpInR]) {
		for (let k = 0; k < fp.n; k++) assert.ok(!outer.has(fp.cells[k]), 'deposit strip never shares a cell with its outer strips');
	}
	let shared = 0;
	const other = new Set();
	for (const fp of [sample.fpInL, sample.fpInR]) for (let k = 0; k < fp.n; k++) other.add(fp.cells[k]);
	for (const cell of outer) if (other.has(cell)) shared++;
	assert.equal(shared, 0, 'outer and inner strips are cell-disjoint');
	checked++;
}
assert.ok(checked > 3, 'interior footprint strips were checked');

// tilt change updates the live waterline/slope; the carved bed and the stored amount survive it
const before = samples[10];
const excess0 = 2.5;
before.bed = before.wRef + excess0;
before.wExcess = excess0;
const wet0 = before.w;
const vol0 = before.vol;
RIVER.setTilt(map, reach, 0.1);
close(samples[10].bed, before.bed, 'carved bed kept through tilt change');
close(samples[10].wExcess, samples[10].bed - samples[10].wRef, 'excess stays bed beyond the reference');
close(samples[10].vol, vol0, 'stored amount untouched by tilt');
close(samples[10].w, Math.max(wet0, before.bed), 'width follows the carved channel and the standing amount through a tilt change');
MAP.generate(map, 7, 0.1);
map.tilt = 0.05;
const again = RIVER.create(map, BED.generate(map, 64, 0));
assert.ok(again.reaches[0].samples.length === samples.length, 'fixed-seed reset reproduces sampling');

// reach discharge needs a positive outlet head: pooled sections keep it instead of drying to Q=0
const flatMap = MAP.create(0.05);
MAP.generate(flatMap, 7, 0);
flatMap.tilt = 0;
const flatReach = RIVER.create(flatMap, RIVER.straightPath(flatMap)).reaches[0];
assert.ok(flatReach.samples.every(sample => sample.q === 0), 'zero reach head carries no discharge');
const stepMap = MAP.create(0.05);
MAP.generate(stepMap, 7, 0);
stepMap.tilt = 0;
for (let y = 0; y < stepMap.ny; y++) {
	for (let x = 0; x < stepMap.nx; x++) stepMap.heights[x + y * stepMap.nx] = y < 64 ? 0.1 : 0;
}
const stepReach = RIVER.create(stepMap, RIVER.straightPath(stepMap)).reaches[0];
let pooled = 0;
for (const sample of stepReach.samples) if (!(sample.slope > 0)) pooled++;
assert.ok(pooled > 8, 'plateau sections have no local slope');
assert.ok(stepReach.samples.every(sample => sample.q === stepReach.discharge), 'pooled sections keep the reach discharge');
console.log('initial_bed_fixtures=pass');
