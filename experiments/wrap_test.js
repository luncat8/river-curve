// owns: X/Y wrap fixtures — seam sampling, unwrapped migration, and Y-wrap re-entry at the top
// edit for: wrap flags, minimum-image deltas, seam height, bottom-exit continuation

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
const BED = require('../bed.js');

const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// ground sampling folds unwrapped coordinates home on wrapped axes and clamps on plain ones
const m = MAP.create(0.05, 8, 8);
for (let y = 0; y < m.ny; y++) for (let x = 0; x < m.nx; x++) m.heights[x + y * m.nx] = x;
m.wrapX = true;
close(MAP.sampleGround(m, 7.75, 0), 1.75, 'east edge interpolates across the seam');
close(MAP.sampleGround(m, 8.25, 0), 0.25, 'past the edge reads the west cells');
close(MAP.sampleGround(m, -0.25, 0), 1.75, 'west of the edge folds to the east cells');
m.wrapX = false;
close(MAP.sampleGround(m, 7.75, 0), 7, 'unwrapped axis keeps the border clamp');
for (let y = 0; y < m.ny; y++) for (let x = 0; x < m.nx; x++) m.heights[x + y * m.nx] = y;
m.wrapY = true;
close(MAP.sampleGround(m, 0, 7.75), 1.75, 'south edge interpolates across the seam');
close(MAP.sampleGround(m, 0, -0.25), 1.75, 'north of the edge folds to the south cells');
assert.equal(MAP.cellAt(m, 8, 0), -1, 'unwrapped Y still rejects the south border');
m.wrapX = true;
assert.equal(MAP.cellAt(m, 8, 1), 8, 'wrapped X folds the east neighbour home');
assert.equal(MAP.cellAt(m, -1, 1), 15, 'wrapped X folds the west neighbour home');
assert.equal(MAP.deltaX(m, 9), 1, 'minimum image across the seam');
assert.equal(MAP.deltaY(m, 9), 1, 'minimum image across the seam');
m.wrapX = false;
m.wrapY = false;
assert.equal(MAP.deltaX(m, 9), 9, 'plain axis keeps the raw delta');

// migration moves a station across the border instead of pinning it there
const migrateCase = wrapX => {
	RIVER.MAP_NX = 8;
	RIVER.MAP_NY = 8;
	RIVER.WRAP_X = wrapX;
	RIVER.WRAP_Y = false;
	const samples = [];
	for (let i = 0; i < 8; i++) {
		const s = RIVER.section(7, i);
		s.nx = 1;
		s.ny = 0;
		s.dnL = 4;
		samples.push(s);
	}
	WATER.migrateReach({ samples });
	return samples;
};
close(migrateCase(true)[3].x, 7.5, 'wrapped station crosses the east border', 1e-6);
close(migrateCase(false)[3].x, 7, 'unwrapped station stays on the border', 1e-9);
RIVER.WRAP_X = false;

// bank footprints wrap their cells across the seam instead of ending at the border
const fm = MAP.create(0.05, 8, 8);
fm.wrapX = true;
RIVER.MAP_NX = 8;
RIVER.MAP_NY = 8;
RIVER.WRAP_X = true;
const edgeSample = RIVER.section(7.6, 4);
edgeSample.tx = 0;
edgeSample.ty = 1;
edgeSample.nx = -1;
edgeSample.ny = 0;
edgeSample.ds = 2;
edgeSample.w = 4;
RIVER.buildFootprints(fm, { samples: [edgeSample] });
assert.ok(edgeSample.fpOutR.cells.slice(0, edgeSample.fpOutR.n).some(cell => cell % 8 === 0), 'east strip owns the wrapped west cells');
fm.wrapX = false;
RIVER.WRAP_X = false;
RIVER.buildFootprints(fm, { samples: [edgeSample] });
assert.ok(!edgeSample.fpOutR.cells.slice(0, edgeSample.fpOutR.n).some(cell => cell % 8 === 0), 'unwrapped east strip ends at the border');

// the downhill trace crosses the seam when the terrain falls across it, and seeding unwraps the path
const tm = MAP.create(0.05, 16, 16);
for (let y = 0; y < tm.ny; y++) {
	const xc = (12 + y) % 16;
	for (let x = 0; x < tm.nx; x++) {
		const d = Math.min(Math.abs(x - xc), 16 - Math.abs(x - xc));
		tm.heights[x + y * tm.nx] = -5 * y + 10 * d;
	}
}
const cellX = cell => cell % 16;
const crosses = path => {
	for (let i = 1; i < path.length; i++) if (cellX(path[i - 1]) === 15 && cellX(path[i]) === 0) return true;
	return false;
};
tm.wrapX = true;
const wrappedPath = BED.trace(tm, 12, 0);
assert.ok(crosses(wrappedPath), 'trace steps across the east seam');
assert.equal((wrappedPath[wrappedPath.length - 1] / 16) | 0, 15, 'wrapped trace still ends on the sink row');
tm.wrapX = false;
assert.ok(!crosses(BED.trace(tm, 12, 0)), 'unwrapped trace keeps the border');
tm.wrapX = true;
const seeded = RIVER.create(tm, BED.generate(tm, 12, 0, RIVER.BAND));
const seededSamples = seeded.reaches[0].samples;
assert.ok(Math.max(...seededSamples.map(s => s.x)) > 15, 'seeded stations stay unwrapped past the seam');
assert.ok(seededSamples.every(s => Number.isFinite(s.ds) && s.ds > 0 && s.ds < 3.5), 'seeded spacing never jumps across the map');
tm.wrapX = false;
RIVER.WRAP_X = false;


// the seam is one lap of an endless ramp: the tile repeats one row-step lower, so water entering
// the top always falls and the top keeps its own relief instead of being levelled to the bottom
{
	const seam = MAP.create(0.05, 8, 8);
	seam.wrapY = true;
	seam.tilt = 0.1;
	const step = MAP.rowStep(seam);
	close(step, 2 * 0.1 / 7, 'a flat tile falls one row of tilt');
	const drop = MAP.seamDrop(seam, 3, 0, 3, 7);
	close(drop, 2 * 0.1 + step, 'the lap drop is the whole tilt span plus one row');
	close(MAP.flowGround(seam, 3, 7, 0) - MAP.flowGround(seam, 3, 0, drop), step, 'the seam falls exactly one row');
	close(MAP.flowGround(seam, 3, 7, drop) - MAP.flowGround(seam, 3, 0, 2 * drop), step, 'the next lap entry falls below this lap bottom by the same row');
	// a flat ramp repeats exactly: lap n is lap zero, n whole spans lower
	close(MAP.flowGround(seam, 3, 0, 3 * drop), MAP.flowGround(seam, 3, 0, 0) - 3 * drop, 'laps are whole copies of the tile');
	for (let x = 0; x < seam.nx; x++) close(MAP.flowGround(seam, x, 0, MAP.seamDrop(seam, x, 0, x, 7)), MAP.flowGround(seam, x, 7, 0) - step, 'every column enters one row below the bottom it left');
	// real relief at the border: the top keeps its hill, the entry is a whole lap down and still
	// falls, instead of being dug down to the bottom row's level
	for (let i = 0; i < seam.heights.length; i++) seam.heights[i] = 0.2 * MAP.hash(i, 3, 11);
	seam.heights[3] = 0.5;
	const deep = MAP.seamDrop(seam, 3, 0, 3, 7);
	const entry = MAP.flowGround(seam, 3, 0, deep);
	assert.ok(entry < MAP.sampleGround(seam, 3, 0) - 2 * 0.1, `a top cliff still enters a whole tilt span lower: ${entry}`);
	close(entry, MAP.flowGround(seam, 3, 7, 0) - MAP.rowStep(seam), 'the entry is one row below the bottom it left');
	close(MAP.flowGround(seam, 3, 3, deep), MAP.sampleGround(seam, 3, 3) - deep, 'the shifted tile keeps its own relief');
	seam.wrapY = false;
	close(MAP.flowGround(seam, 3, 7.75, deep), MAP.sampleGround(seam, 3, 7), 'unwrapped flow ground ignores the lap');
}

const waterOn = river => {
	let sum = 0;
	for (const reach of river.reaches) {
		for (const s of reach.samples) sum += s.qBase >= 0 ? s.qBase : s.q;
	}
	return sum;
};

const run = (map, river, steps) => {
	for (let t = 0; t < steps; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	return river;
};

// a channel that already starts on the top band takes the bottom exit in at its own head: the
// whole reach reads one lap down, so the tile repeats and no water leaves the map
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 0, RIVER.BAND));
	const reach = river.reaches[0];
	const q0 = reach.discharge;
	const head = reach.samples[0];
	const mouth = reach.samples[reach.samples.length - 1];
	const headPlain = MAP.sampleGround(map, head.x, head.y);
	const mouthPlain = MAP.sampleGround(map, mouth.x, mouth.y);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	mouth.load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = waterOn(river);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.equal(river.reaches.length, 1, 'a top-starting channel wraps inside its own reach');
	assert.equal(reach.samples.filter(s => s.wrapSeg).length, 0, 'a head on the border needs no top run');
	assert.ok(reach.samples.every(s => s.shift === head.shift), 'one lap shift covers the whole reach');
	close(head.shift, MAP.seamDrop(map, head.x, head.y, mouth.x, mouth.y), 'the shift spans the seam from the head to the mouth', 1e-9);
	close(head.ground, headPlain - head.shift, 'the head reads its own tile one lap down', 1e-9);
	assert.ok(head.ground < headPlain, 'head sits below the plain top tile');
	close(MAP.flowGround(map, head.x, head.y, 2 * head.shift), mouth.ground - MAP.rowStep(map), 'the next lap entry falls one row below the lap bottom it left', 1e-9);
	assert.ok(reach.wrapIn > 0, 'mouth water is moved onto the top station');
	assert.equal(reach.wrapFeed, reach.samples[0], 'the mouth load lands on the station the water re-enters at');
	assert.ok(head.qBase > q0, 'the top station carries the re-entered water plus the source');
	assert.ok(head.load > 0, 'mouth load re-enters at the top with the water');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped mouth exports no sediment off the map');
	assert.ok(Math.abs(led.residual) < 1e-9, `wrapped ledger closes: ${led.residual}`);
	run(map, river, 400);
	assert.ok(mouth.qBase > q0, `the re-entered water reaches the mouth: ${mouth.qBase} vs ${q0}`);
	assert.ok(waterOn(river) > sum0, `water on the map grows while the source adds: ${sum0} -> ${waterOn(river)}`);
	const held = waterOn(river);
	RIVER.setReachQ(map, reach, 0);
	run(map, river, 300);
	assert.ok(reach.samples[0].qBase > 0 && mouth.qBase > 0, 'at source zero the circulating water persists');
	assert.ok(waterOn(river) > 0.95 * held, `source zero keeps the water already on the map: ${waterOn(river)} vs ${held}`);
	assert.ok(waterOn(river) < held * 1.05, 'source zero stops the growth');
}

// the same reach unwrapped is a sink: source in, mouth out, nothing grows
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 0, RIVER.BAND));
	const reach = river.reaches[0];
	const n = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	for (let t = 0; t < 200; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	close(reach.samples[0].qBase, reach.discharge, 'unwrapped head is the source discharge');
	close(reach.samples[n - 1].qBase, reach.discharge, 'unwrapped mouth leaves at the source discharge');
}

// source below the top: the exit water re-enters at the border and runs down the top strip into
// the channel head, a whole lap below the mouth it left
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.heights.fill(0);
	const bedPath = BED.generate(map, 8, 8, RIVER.BAND);
	// a cliff on the border: the run enters under it, a whole lap down, and the run never cuts it
	for (let x = 0; x < map.nx; x++) map.heights[x] = 0.4;
	map.wrapY = true;
	const river = RIVER.create(map, bedPath);
	const host = river.reaches[0];
	assert.ok(host.samples[0].y > 1, 'fixture source sits below the top row');
	assert.ok(RIVER.bottomExit(map, host), 'fixture mouth leaves the bottom of the canvas');
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const mouth = host.samples[host.samples.length - 1];
	const mouthPlain = MAP.sampleGround(map, mouth.x, mouth.y);
	const q0 = host.discharge;
	mouth.load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = waterOn(river);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.equal(river.reaches.length, 1, 'wrapped water stays in the host reach');
	const seg = host.samples.filter(s => s.wrapSeg);
	const head = host.samples[seg.length];
	assert.ok(seg.length > 0, 'a top run is prepended to the channel');
	assert.equal(host.samples[0].y, 0, 'the run enters at the top of the map');
	assert.ok(host.samples.every(s => s.shift === host.samples[0].shift), 'the run and the channel read the same lap');
	close(host.samples[0].shift, MAP.seamDrop(map, host.samples[0].x, 0, mouth.x, mouth.y), 'the shift spans the seam from the border to the mouth', 1e-9);
	close(host.samples[0].ground, MAP.sampleGround(map, host.samples[0].x, 0) - host.samples[0].shift, 'the entry reads its own top tile a lap down', 1e-9);
	assert.ok(host.samples[0].ground < mouthPlain, 'entry sits below the plain-tile bottom it came from');
	close(MAP.flowGround(map, host.samples[0].x, 0, 2 * host.samples[0].shift), host.samples[host.samples.length - 1].ground - MAP.rowStep(map), 'the next lap entry falls one row below this lap bottom', 1e-9);
	assert.ok(seg[seg.length - 1].ground < host.samples[0].ground, 'the run falls toward the channel head');
	run(map, river, 40);
	assert.ok(host.samples.every(s => !s.wrapSeg || s.fpOutL.n === 0), 'the run owns no bank, so it never cuts the border');
	assert.ok(host.wrapIn > 0, 'mouth discharge is fed back at the top');
	assert.equal(host.wrapFeed, host.samples[0], 'the mouth load lands on the border entry, not on the channel head');
	assert.equal(host.discharge, q0, 're-entry does not rewrite the user source');
	assert.ok(host.samples[0].load > 0, 'mouth sediment is moved to the top with the water');
	run(map, river, 400);
	for (const s of host.samples) assert.ok(s.qBase > 0, 'every station carries the circulating flow, the run included');
	assert.ok(mouth.qBase > q0, `mouth carries more than the source alone: ${mouth.qBase}`);
	assert.ok(waterOn(river) > sum0, `water on the map grows while the source is on: ${sum0} -> ${waterOn(river)}`);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped export stays on the map');
	assert.ok(Math.abs(led.residual) < 1e-6, `wrapped ledger closes: ${led.residual}`);
	const held = waterOn(river);
	RIVER.setReachQ(map, host, 0);
	run(map, river, 300);
	assert.ok(waterOn(river) > 0.95 * held, 'source zero keeps the water that already wrapped');
	assert.ok(waterOn(river) < held * 1.05, 'source zero stops the growth');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	assert.equal(host.samples.filter(s => s.wrapSeg).length, 0, 'turning wrap off removes the run');
	assert.ok(host.samples.every(s => !(s.shift > 0)), 'turning wrap off restores the plain tile');
	RIVER.WRAP_Y = false;
}

console.log('wrap_fixtures=pass');
