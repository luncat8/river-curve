// owns: isolated shared hydraulic contract fixtures
// edit for: speed, Manning reference and width response tests

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const law = require('../law.js');

const browserScope = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../law.js'), 'utf8'), browserScope);
assert.equal(vm.runInContext('LAW.speed(12, 3, 2)', browserScope), 2);

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

close(law.speed(12, 3, 2), 2);
close(law.speed(12, 6, 2), 1);
assert.ok(law.speed(12, 1e9, 2) > 0);
assert.equal(law.speed(12, 0, 2), 0);
assert.equal(law.speed(12, 3, 0), 0);
assert.equal(law.speed(0, 3, 2), 0);

const oldRef = law.referenceWidth(12, 2, 0.04, 0.03);
const newRef = law.referenceWidth(6, 2, 0.04, 0.03);
close(oldRef, 12 * 0.03 / (Math.pow(2, 5 / 3) * Math.sqrt(0.04)));
close(newRef, oldRef / 2);
const excess = 4;
close(law.widthAfterReferenceChange(oldRef + excess, oldRef, newRef, 0), oldRef + excess);
close(law.widthAfterReferenceChange(oldRef + excess, oldRef, newRef, 0.04), newRef + excess);
close(law.widthAfterReferenceChange(oldRef + excess, oldRef, 0, 0.04), excess);
assert.equal(law.widthAfterReferenceChange(1, 2, 0, 0.04), 0);
assert.equal(law.referenceWidth(0, 2, 0.04, 0.03), 0);
assert.equal(law.referenceWidth(12, 2, 0, 0.03), 0);
assert.equal(law.referenceWidth(12, 0, 0.04, 0.03), 0);
// bend curvature response: linear to the optimum, squared taper to zero at the tight limit
const kopt = law.CURV_OPT;
const klim = law.CURV_LIMIT;
close(law.bendCurvature(0), 0);
close(law.bendCurvature(kopt * 0.5), kopt * 0.5);
close(law.bendCurvature(kopt), kopt);
assert.ok(law.bendCurvature(klim * 0.5) > 0 && law.bendCurvature(klim * 0.5) < kopt, 'beyond optimum tapers');
assert.equal(law.bendCurvature(klim), 0, 'tight limit is zero');
assert.equal(law.bendCurvature(klim * 2), 0, 'past the limit stays zero');
assert.ok(law.bendCurvature(NaN) === 0 || Number.isNaN(law.bendCurvature(NaN)), 'NaN input is safe');
console.log('hydraulic_fixtures=pass');
