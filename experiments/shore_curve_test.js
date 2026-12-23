// owns: shore curve contract — seeding a union, joining, parting, uncrossing
// edit for: contact rules, remesh band, loop cleanup

const assert = require('node:assert/strict');
const { WORLD, build, assertShores } = require('./shore_world.js');
const { MAP, SHORE } = WORLD;

const map = MAP.create(0.05, 64, 64);
const channel = (...points) => ({ samples: points.map(([x, y, w = 2]) => ({ x, y, w })) });
const never = () => false;
const always = () => true;
const area = () => {
	SHORE.collect();
	let sum = 0;
	for (let k = 0; k < SHORE.loopCount; k++) sum += SHORE.loops[k].area;
	return sum;
};

// crossing channels are one body of water with one outline
SHORE.seed(map, [channel([10, 32], [54, 32]), channel([32, 10], [32, 54])]);
assert.equal(SHORE.loopCount, 1, 'a cross seeds one outline');
assertShores('cross');
assert.ok(Math.abs(area() - (4 * 44 - 4 + 2 * Math.PI)) < 3, `cross area ${area()}`);

// a ring is an outline of water around an island
SHORE.seed(map, [channel(...Array.from({ length: 41 }, (_, k) => [32 + 15 * Math.cos(k * Math.PI / 20), 32 + 15 * Math.sin(k * Math.PI / 20)]))]);
assert.deepEqual([SHORE.loops[0].area > 0, SHORE.loops[1].area < 0].sort(), [true, true], 'a ring is water around an island');
assertShores('ring');

// land thinner than NECK is gone: two rivers become one
SHORE.seed(map, [channel([10, 30], [54, 30]), channel([10, 34], [54, 34])]);
assert.equal(SHORE.loopCount, 2, 'separate rivers have separate outlines');
for (let i = 0; i < SHORE.size; i++) if (SHORE.y[i] > 32) SHORE.y[i] -= 1.6;
for (let k = 0; k < 40; k++) {
	SHORE.touch(never);
	SHORE.uncross();
	SHORE.clean(1, []);
	SHORE.remesh();
}
assert.ok(SHORE.stats.joined > 0, 'thin land joins two waters');
assert.equal(SHORE.countCrossings(), 0);
assertShores('joined rivers');
let outlines = 0;
for (let k = 0; k < SHORE.loopCount; k++) if (SHORE.loops[k].area > 0) outlines++;
assert.equal(outlines, 1, 'joined rivers share one outline');

// water thinner than PINCH parts, unless the flow holds it
for (const [held, expected] of [[always, 1], [never, 2]]) {
	SHORE.seed(map, [channel([12, 32, 4], [30, 32, 4], [32, 32, 4], [34, 32, 4], [52, 32, 4])]);
	for (let i = 0; i < SHORE.size; i++) {
		if (SHORE.next[i] < 0) continue;
		const squeeze = 1 - 0.97 * Math.exp(-((SHORE.x[i] - 32) ** 2) / 6);
		SHORE.y[i] = 32 + (SHORE.y[i] - 32) * squeeze;
	}
	for (let k = 0; k < 3; k++) SHORE.touch(held);
	SHORE.clean(0, []);
	assert.equal(SHORE.loopCount, expected, held === always ? 'flow keeps a strait open' : 'a dry strait parts into two pools');
	assertShores('strait');
}

// a fold driven through itself is repaired, its inverted remains are dropped
SHORE.seed(map, [channel([12, 32, 4], [52, 32, 4])]);
for (let i = 0; i < SHORE.size; i++) {
	if (SHORE.next[i] >= 0 && Math.abs(SHORE.x[i] - 32) < 3 && SHORE.y[i] > 32) SHORE.y[i] = 28;
}
assert.ok(SHORE.countCrossings() > 0, 'fixture crosses');
SHORE.clean(SHORE.uncross(), []);
assert.equal(SHORE.countCrossings(), 0, 'crossings are reconnected');
assertShores('uncrossed');

// spacing settles inside the band
build('curved');
for (let k = 0; k < 4; k++) SHORE.remesh();
for (let i = 0; i < SHORE.size; i++) {
	const j = SHORE.next[i];
	if (j < 0 || SHORE.isEdge(i)) continue;
	const d = Math.hypot(SHORE.x[j] - SHORE.x[i], SHORE.y[j] - SHORE.y[i]);
	assert.ok(d < SHORE.MAX_EDGE + 0.05, `edge ${d} over the band`);
}
console.log('shore_curve=pass');
