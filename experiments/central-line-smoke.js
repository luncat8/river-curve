const assert = require('node:assert/strict');
global.map = require('../map.js');
global.curve = require('../curve.js');
global.water = require('../water.js');

const reset = () => water.reset();
const terrainSum = () => map.heights.reduce((sum, height) => sum + height, 0);
const snapshot = () => map.heights.slice();

reset();
const baseline = snapshot();
const originalX = curve.points.map(point => point.x);
const initialSpan = Math.max(...originalX) - Math.min(...originalX);
water.erosion = 0;
for (let i = 0; i < 300; i++) water.tick();
assert.equal(terrainSum(), baseline.reduce((sum, height) => sum + height, 0), 'zero erosion must preserve the heightmap');
assert.equal(curve.points[0].x, 0.5, 'source stays pinned');
assert.equal(curve.points.at(-1).x, 0.5, 'sink stays pinned');
let length = 0, displacement = 0;
for (let i = 0; i < curve.count; i++) {
	const point = curve.points[i];
	assert.ok(Number.isFinite(point.x + point.y + point.width + point.speed), 'curve state stays finite');
	if (i > 0 && i < curve.count - 1) assert.ok(point.y > 0 && point.y < 1, 'interior points stay inside the map');
	displacement += Math.abs(point.x - originalX[i]);
	if (i) length += Math.hypot(point.x - curve.points[i - 1].x, point.y - curve.points[i - 1].y);
}
const finalSpan = Math.max(...curve.points.map(point => point.x)) - Math.min(...curve.points.map(point => point.x));
assert.ok(displacement > 0.1, 'height gradients must steer the curve');
assert.ok(finalSpan > initialSpan * 1.15, 'meander amplitude must grow visibly');
assert.ok(length < 2, 'meander remains a single smooth-scale curve');

for (const rule of ['elastic', 'sin', 'damp']) {
	curve.rule = rule;
	assert.ok(curve.gain(0) >= 0 && curve.gain(0) <= 1, 'rule gain is bounded');
	assert.ok(Math.abs(curve.gain(100 * Math.PI / 180) - (rule === 'damp' ? Math.exp(-3.5) : 0)) < 1e-7, 'tight-angle limit is explicit');
}
assert.ok(curve.gain(60 * Math.PI / 180) > curve.gain(100 * Math.PI / 180), 'Sin law tapers after its peak');

water.erosion = 0.000035;
water.sourceFlow = 1;
reset();
const before = snapshot();
for (let i = 0; i < 30; i++) water.tick();
assert.ok(terrainSum() < before.reduce((sum, height) => sum + height, 0), 'active banks cut the heightmap');
const eroded = snapshot();
reset();
assert.deepEqual(map.heights, before, 'reset regenerates identical terrain');
for (let i = 0; i < 30; i++) water.tick();
assert.deepEqual(map.heights, eroded, 'same seed and controls reproduce the erosion');

water.sourceFlow = 2;
curve.update(map, water.sourceFlow);
const wide = curve.points[80].width;
water.sourceFlow = 0.3;
curve.update(map, water.sourceFlow);
assert.ok(wide > curve.points[80].width, 'discharge changes virtual width');
console.log('central-line smoke: ok');
