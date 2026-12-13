// owns: regression checks for shore cutoff transaction and sediment accounting
// edit for: splice remapping and rejected geometry scenarios

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
const RIVER = require('../prototypes/river.js');

const reach = RIVER.create(1000, 20), sh = reach.shore;
assert.ok(RIVER.initLine(reach, 0, 0, 100, 0, 2));
for (let i = 2; i < sh.n; i++) reach.m[i] = 1;
reach.sumIn = sh.n - 2;
const before = reach.sumIn, n = sh.n;
const scan = SHORE.neckScan, validate = SHORE.validate;
SHORE.neckScan = s => { s.neck.i = 50; s.neck.j = 90; return true; };
SHORE.validate = () => 0;
assert.equal(RIVER.cutoff(reach), false);
assert.equal(sh.n, n);
assert.equal(reach.sumRetired, 0);
assert.equal(reach.m[60], 1);
SHORE.validate = validate;
assert.equal(RIVER.cutoff(reach), true);
assert.equal(sh.n, n);
assert.equal(reach.sumRetired, 39);
assert.ok(Math.abs(reach.stat.suspended + reach.sumRetired - before) < 1e-9);
assert.ok(Math.abs(reach.stat.residual) < 1e-9);
assert.ok(sh.spine.valid);
assert.equal(RIVER.step(reach), true);
assert.ok(reach.stat.drift < 1e-9);
SHORE.neckScan = scan;
console.log('scenario=shore_cutoff splice=pass rejection=pass retired=39 drift=' + reach.stat.drift.toExponential(1));
