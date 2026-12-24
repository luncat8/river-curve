// owns: single-reach sediment transport fixtures
// edit for: sender flux, CFL subdivision, open sink conservation

const assert = require('node:assert/strict');
global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
const WATER = require('../water.js');
const section = (x, q, load) => ({ x, y: 0, q, load, w: 1, d: 1 });
const samples = [];
const reach = { samples };
assert.equal(WATER.advectReach(reach, 1), 0);
samples.push(section(0, 2, 8));
assert.equal(WATER.advectReach(reach, 1), 0);
samples.push(section(4, 1, 0), section(6, 0, 0));
assert.equal(WATER.advectReach(reach, 0.5), 0);
assert.deepEqual(samples.map(a => a.load), [4, 4, 0]);
assert.equal(samples[2].s, 6);
assert.equal(WATER.advectReach(reach, 10), 0);
assert.ok(samples[2].load > 7);
samples[2].q = 4;
const exported = WATER.advectReach(reach, 5);
assert.ok(exported > 7);
assert.ok(samples.every(a => a.load >= 0));
assert.ok(Math.abs(samples.reduce((sum, a) => sum + a.load, exported) - 8) < 1e-12);
samples[0].w = 0;
samples[1].x = samples[2].x;
samples[0].load = samples[1].load = 1;
assert.equal(WATER.advectReach(reach, 1), 0);
assert.equal(samples[0].load, 1);
assert.equal(samples[1].load, 1);

// A loop shrunk to a hair has a meaningless speed: it must not ask for endless substeps.
const hair = { samples: [section(0, 1e-12, 1), section(1, 1e-12, 0), section(2, 1e-12, 0)] };
for (const a of hair.samples) a.w = 1e-23;
const began = Date.now();
const left = WATER.advectReach(hair, 0.25);
assert.ok(Date.now() - began < 1000, 'the speed cap bounds the substeps');
assert.ok(Math.abs(hair.samples.reduce((sum, a) => sum + a.load, left) - 1) < 1e-12);
