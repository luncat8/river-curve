// owns: noise baseline, live tilt and validated cross-section step fixtures
// edit for: generate/ground cases, erodeSection chain, retry protocol

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
// classic-script order arrives as globals; mirror it before water.js resolves MAP/LAW at call time
global.MAP = require('../map.js');
global.LAW = require('../law.js');
const MAP = global.MAP;
const LAW = global.LAW;
const WATER = require('../water.js');

const close = (actual, expected, label) =>
	assert.ok(Math.abs(actual - expected) < 1e-6, `${label || ''}: ${actual} != ${expected}`);

// index.html defines the classic-script load order; the pipeline file must ride along
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.ok(sources.indexOf('water.js') > sources.indexOf('law.js'), 'water.js loads after law.js');
assert.ok(sources.indexOf('curve.js') > sources.indexOf('law.js'), 'curve.js loads after law.js');
assert.ok(sources.indexOf('water.js') > sources.indexOf('curve.js'), 'water.js loads after curve.js');
const scope = vm.createContext({});
for (const src of sources) {
	vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), scope, { filename: src });
}
assert.equal(vm.runInContext('typeof WATER.erodeSection', scope), 'function');

// noise: fixed seed restores the identical field inside [0, amplitude]
const d = 0.05;
const map = MAP.create(d);
MAP.generate(map, 7, 0.1);
const field = Float32Array.from(map.heights);
let varied = 0;
for (let i = 0; i < field.length; i++) {
	assert.ok(map.heights[i] >= 0 && map.heights[i] <= 0.1 + 1e-6, `noise bounds at ${i}`);
	if (map.heights[i] > 0) varied++;
}
assert.ok(varied > field.length / 2, 'noise covers the field');
MAP.generate(map, 7, 0.1);
assert.deepEqual(Array.from(map.heights), Array.from(field), 'fixed seed reproduces field');
MAP.generate(map, 8, 0.1);
let diff = 0;
for (let i = 0; i < field.length; i++) if (map.heights[i] !== field[i]) diff++;
assert.ok(diff > 0, 'seed changes field');
MAP.generate(map, 7, 0.1);
// regeneration rebaselines the reserve with the heights
map.reserve[0] = 0;
MAP.generate(map, 7, 0.1);
close(map.reserve[0], d, 'generate rebaselines reserve');

// tilt: live read-time potential, never baked into heights or the mass invariant
const before = MAP.total(map);
map.tilt = 0.1;
close(MAP.ground(map, 0), map.heights[0] + 0.1, 'top carries full tilt');
close(MAP.ground(map, map.nx * (map.ny - 1)), map.heights[map.nx * (map.ny - 1)] - 0.1, 'bottom carries the opposite tilt');
close(MAP.tiltAt(map, 0) + MAP.tiltAt(map, map.nx * (map.ny - 1)), 0, 'tilt ramp is mean zero');
close(MAP.total(map), before, 'tilt is not material');
const wlTilt = map.heights[0] + 0.05;
close(MAP.advanceCost(map, 0, wlTilt, 1), 0.05 + map.reserve[0], 'cost follows live tilt');
map.tilt = 0;
close(MAP.advanceCost(map, 0, wlTilt, 1), map.reserve[0], 'cost drops with tilt');
close(MAP.total(map), before, 'tilt revert keeps ledger');

// drive: non-negative, sign-insensitive, NaN-safe, scaled by the erodibility constant
close(LAW.erosionDrive(0.5, 2, 1), LAW.ERODE_RATE, 'drive');
close(LAW.erosionDrive(-0.5, 2, 1), LAW.ERODE_RATE, 'drive ignores sign');
close(LAW.erosionDrive(0.5, 0, 1), 0, 'drive needs speed');
close(LAW.erosionDrive(0, 2, 1), 0, 'drive needs curvature');
close(LAW.erosionDrive(NaN, 2, 1), 0, 'drive NaN');

// section chain: drive → footprint cost → displacement → carve, ledger equals booked material
const s = MAP.create(d);
const fp = { cells: Int32Array.of(10, 11, 12), cov: Float32Array.of(1, 1, 1), n: 3 };
const wl = 0.1;
for (const i of fp.cells) s.heights[i] = 0.3;
const kappa = 0.2;
const speed = 1.5;
const dnMax = 0.1;
const dt = 1;
const drive = LAW.erosionDrive(kappa, speed, dt);
let cost = 0;
for (const i of fp.cells) cost += MAP.advanceCost(s, i, wl, 1);
close(cost, 0.75, 'footprint cost');
const expectDn = LAW.displacement(dnMax, drive, cost);
const total0 = MAP.total(s);
const r = WATER.erodeSection(s, fp, wl, kappa, speed, dnMax, dt, undefined);
close(r.dn, expectDn, 'chain dn');
close(r.factor, r.dn / dnMax, 'chain factor');
close(r.material, r.dn * cost, 'chain material');
assert.ok(r.material <= drive + 1e-12, 'stays within drive budget');
close(total0 - MAP.total(s), r.material, 'ledger equals material');
assert.equal(r.rejected, 0, 'chain accepted');
close(s.heights[10], 0.3 - r.dn * 0.25, 'cell carved by dn*unit');

// halve-and-retry: a refused candidate shrinks until the validator accepts; amounts scale with it
const s2 = MAP.create(d);
for (const i of fp.cells) s2.heights[i] = 0.3;
const total1 = MAP.total(s2);
const limit = 0.03;
// the halving count follows the rate constants, so derive it from the same candidate the solver starts with
let retriedDn = LAW.displacement(dnMax, drive, cost);
while (retriedDn > limit) retriedDn *= 0.5;
const r2 = WATER.erodeSection(s2, fp, wl, kappa, speed, dnMax, dt, dn => dn <= limit);
close(r2.dn, retriedDn, 'retried dn');
close(r2.factor, retriedDn / dnMax, 'retry factor');
close(r2.material, r2.dn * cost, 'retry amounts scale with factor');
close(total1 - MAP.total(s2), r2.material, 'retry ledger');
assert.equal(r2.rejected, 0, 'retry accepted');

// final failure commits nothing and counts the step
const s3 = MAP.create(d);
for (const i of fp.cells) s3.heights[i] = 0.3;
const total2 = MAP.total(s3);
const hBefore = s3.heights[10];
const rBefore = s3.reserve[10];
const r3 = WATER.erodeSection(s3, fp, wl, kappa, speed, dnMax, dt, () => false);
assert.equal(r3.rejected, 1, 'rejected step counted');
close(r3.dn, 0, 'rejected dn');
close(r3.material, 0, 'rejected material');
close(MAP.total(s3), total2, 'rejected keeps ledger');
assert.equal(s3.heights[10], hBefore, 'rejected keeps heights');
assert.equal(s3.reserve[10], rBefore, 'rejected keeps reserve');

// no drive is a no-op, not a rejection; an exhausted footprint takes the cap and moves nothing
const r4 = WATER.erodeSection(s3, fp, wl, 0, speed, dnMax, dt, () => false);
assert.equal(r4.rejected, 0, 'no drive is not a rejection');
close(r4.dn, 0, 'no drive dn');
const s4 = MAP.create(d);
for (const i of fp.cells) {
	s4.heights[i] = 0.05;
	s4.reserve[i] = 0;
}
const total3 = MAP.total(s4);
const r5 = WATER.erodeSection(s4, fp, wl, kappa, speed, dnMax, dt, undefined);
close(r5.dn, dnMax, 'generic zero-cost solve takes its cap');
close(r5.material, 0, 'exhausted footprint yields no material');
close(MAP.total(s4), total3, 'exhausted ledger');
const regularized = WATER.erodeSection(s4, fp, wl, kappa, speed, dnMax, dt, undefined, undefined, 1e-4, 0.25);
const regularizedDn = regularized.dn;
assert.ok(regularizedDn > 0 && regularizedDn < dnMax * 0.01, 'depleted banks advance in proportion to the drive, not the displacement cap');
close(regularized.material, 0, 'regularization does not invent sediment');
const moreDrive = WATER.erodeSection(s4, fp, wl, kappa, speed, dnMax, dt, undefined, undefined, 2e-4, 0.25);
assert.ok(moreDrive.dn > regularizedDn, 'depleted-bank advance still responds to bend drive');
// Material cost rises with bank headroom; the same bend drive moves a high bank ever less, without a cutoff.
const headroomDn = [];
for (const head of [0.01, 0.1, 1, 100]) {
	const bank = MAP.create(0.05);
	bank.heights[10] = head;
	bank.reserve[10] = 0;
	const swept = WATER.erodeSection(bank, { cells: Int32Array.of(10), cov: Float32Array.of(1), n: 1 }, 0, kappa, speed,
		dnMax, dt, undefined, undefined, 1e-4, 0.25);
	headroomDn.push(swept.dn);
	assert.ok(swept.dn > 0 && swept.material <= 1e-4 + 1e-8, `head ${head} responds smoothly within offered material`);
}
assert.ok(headroomDn[0] > headroomDn[1] && headroomDn[1] > headroomDn[2] && headroomDn[2] > headroomDn[3], 'higher bank head asymptotically slows erosion');
assert.ok(headroomDn[3] < headroomDn[0] * 0.01, 'large opposing bank head tends toward zero motion');
const empty = { cells: new Int32Array(0), cov: new Float32Array(0), n: 0 };
close(WATER.erodeSection(s4, empty, wl, kappa, speed, dnMax, dt, undefined).dn, 0, 'empty footprint');

console.log('section_step_fixtures=pass');
