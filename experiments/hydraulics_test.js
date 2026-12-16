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
// Bend response stays proportional through its low-curvature knee and softens without a dead zone.
const knee = law.BEND_CURVATURE_KNEE;
const scale = law.BEND_CURVATURE_SCALE;
close(law.bendCurvature(0), 0);
close(law.bendCurvature(knee * 0.5), knee * 0.5);
close(law.bendCurvature(knee), knee);
const atScale = law.bendCurvature(scale);
assert.ok(atScale > knee && atScale < scale, 'response eases toward its scale');
assert.ok(law.bendCurvature(scale * 2) > atScale, 'tight bends retain an increasing drive');
assert.ok(law.bendCurvature(scale * 100) > 0, 'tight bends never enter a hard zero zone');
assert.equal(law.bendCurvature(NaN), 0, 'NaN input is safe');
const turnScale = law.BEND_DEPOSITION_SCALE;
close(law.bendResponse(0), 0);
close(law.bendResponse(turnScale), 0.5);
assert.ok(law.bendResponse(turnScale * 0.1) < law.bendResponse(turnScale));
assert.ok(law.bendResponse(turnScale * 100) < 1 && law.bendResponse(turnScale * 100) > 0.99, 'bend activity approaches but never hard-caps at one');
assert.equal(law.bendResponse(NaN), 0, 'invalid bend response is safe');
console.log('hydraulic_fixtures=pass');
