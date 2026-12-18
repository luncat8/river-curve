// owns: closed shore-loop and transactional validation fixtures
// edit for: bank orientation, endpoint joins and crossing guards

const assert = require('node:assert/strict');
const SHORE = require('../shores.js');

function bank(leftX, leftY, rightX, rightY) {
	return { leftX: Float64Array.from(leftX), leftY: Float64Array.from(leftY), rightX: Float64Array.from(rightX), rightY: Float64Array.from(rightY), n: leftX.length };
}

const sourceLeftX = Float64Array.from([0, 0, 0]);
const sourceLeftY = Float64Array.from([0, 4, 9]);
const sourceRightX = Float64Array.from([4, 4, 4]);
const sourceRightY = Float64Array.from([0, 4, 9]);
const paired = SHORE.resamplePair(sourceLeftX, sourceLeftY, sourceRightX, sourceRightY, 2);
assert.equal(paired.n, 6, 'shared medial arc resamples to a uniform station grid');
assert.equal(paired.leftY[0], 0, 'resampling keeps the source cross-section');
assert.equal(paired.leftY[paired.n - 1], 9, 'resampling keeps the sink cross-section');
for (let i = 1; i < paired.n; i++) assert.ok(Math.abs((paired.leftY[i] - paired.leftY[i - 1]) - 1.8) < 1e-10);

const contact = { t: 0, x: 0, y: 0, endpoint: false };
assert.equal(SHORE.projectContact(0.2, 0.4, 0, 0, 10, 0, 0.5, contact), true);
assert.equal(contact.t, 0, 'endpoint hits inside tolerance snap to the exact endpoint');
assert.equal(contact.x, 0);
assert.equal(contact.y, 0);
assert.equal(contact.endpoint, true);
assert.equal(SHORE.projectContact(5, 0.4, 0, 0, 10, 0, 0.5, contact), true);
assert.equal(contact.t, 0.5, 'interior contacts retain their exact segment parameter');
assert.equal(contact.y, 0, 'contact projection does not shift by a weld offset');
assert.equal(SHORE.projectContact(5, 1, 0, 0, 10, 0, 0.5, contact), false, 'out-of-tolerance points do not weld');

const valid = { reaches: [bank([0, 0], [0, 10], [4, 4], [0, 10])] };
assert.equal(SHORE.commit(valid), true, 'parallel banks joined at their endpoint cross-sections form a simple closed loop');
assert.equal(SHORE.crosses(valid.reaches[0]), false);

const rejected = { reaches: [bank([0, 1], [0, 1], [1, 0], [0, 1])] };
assert.equal(SHORE.commit(rejected), false, 'a crossing closed loop is rejected');
assert.equal(SHORE.current, valid, 'failed geometry validation preserves the previous committed loop');

const touching = { reaches: [bank([0, 1], [0, 1], [1, 0], [0, 1])] };
touching.reaches[0].rightX[0] = 0;
touching.reaches[0].rightY[0] = 0;
assert.equal(SHORE.crosses(touching.reaches[0]), false, 'endpoint contact is not classified as a strict crossing');
console.log('shore_geometry_fixtures=pass');
