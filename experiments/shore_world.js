// owns: headless two-shores scenes and the shore validity check for tests and dumps
// edit for: scene list, script load order

const assert = require('node:assert/strict');

const WORLD = {};
for (const [name, file] of [['MAP', 'map'], ['LAW', 'law'], ['CURVE', 'curve'], ['BED', 'bed'], ['RIVER', 'river'],
	['WATER', 'water'], ['SHORE', 'shores'], ['SHORESOLVER', 'shore_solver'], ['SHOREFLOW', 'shore_flow'], ['SHORESPILL', 'shore_spill'], ['TWOSHORES', 'two_shores']])
	WORLD[name] = global[name] = require(`../${file}.js`);
const { MAP, BED, RIVER, SHORE, TWOSHORES } = WORLD;

// mirrors buildWorld in main.js
function build(scene, { nx = 64, ny = 128, fraction = 0 } = {}) {
	const shaped = scene === 'cross' || scene === 'rings';
	const map = MAP.create(0.05, nx, ny);
	map.tilt = 0.2;
	MAP.generate(map, 7, shaped || scene === 'wave' ? 0 : 0.1);
	const sy = Math.round((ny - 1) * 0.2);
	const paths = scene === 'rings' ? BED.ringPaths(map)
		: scene === 'cross' ? BED.crossPaths(map)
		: scene === 'curved' ? [BED.curvePath(map, 16 * nx / MAP.NX, 120 * ny / MAP.NY, 0.2)]
		: scene === 'wave' ? [BED.curvePath(map, 0, 60, 0.08)]
		: [BED.trace(map, nx >> 1, sy)];
	const seedAmplitude = RIVER.SEED_AMPLITUDE;
	if (shaped || scene === 'wave') RIVER.SEED_AMPLITUDE = 0;
	const river = { reaches: [] };
	for (const path of paths) BED.dig(map, path, RIVER.BAND);
	for (const path of paths) river.reaches.push(...RIVER.create(map, path).reaches);
	RIVER.SEED_AMPLITUDE = seedAmplitude;
	if (shaped) for (const reach of river.reaches) for (const sample of reach.samples) sample.w = sample.wRef = 2;
	TWOSHORES.seed(map, river, fraction);
	return { map, river };
}

// every shore has water on its left and land on its right, so none can run through water
function assertShores(label) {
	const { x, y, next } = SHORE;
	for (let i = 0; i < SHORE.size; i++) {
		const j = next[i];
		if (j < 0 || SHORE.isEdge(i)) continue;
		assert.ok(Number.isFinite(x[i]) && Number.isFinite(y[i]), `${label}: node ${i} is finite`);
		const mx = (x[i] + x[j]) * 0.5;
		const my = (y[i] + y[j]) * 0.5;
		const dx = (x[j] - x[i]) * 1e-3;
		const dy = (y[j] - y[i]) * 1e-3;
		assert.equal(SHORE.winding(mx - dy, my + dx), 1, `${label}: water left of the shore at ${mx},${my}`);
		assert.equal(SHORE.winding(mx + dy, my - dx), 0, `${label}: land right of the shore at ${mx},${my}`);
	}
}

module.exports = { WORLD, build, assertShores };
