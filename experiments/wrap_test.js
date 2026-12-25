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


// the border step stays downhill: continued tilt, plus the heightmap, and still down when the top is a cliff
{
	const seam = MAP.create(0.05, 8, 8);
	seam.wrapY = true;
	seam.tilt = 0.1;
	const flatDrop = MAP.flowGround(seam, 3, 7, 0) - MAP.flowGround(seam, 3, 0, 1);
	close(flatDrop, 2 * 0.1 / 7, 'flat seam drops one row of tilt', 1e-9);
	assert.ok(flatDrop > 0, 'flat seam is downhill onto the top');
	for (let i = 0; i < seam.heights.length; i++) seam.heights[i] = 0;
	seam.heights[3] = 0.5;
	const cliff = MAP.flowGround(seam, 3, 7, 0) - MAP.flowGround(seam, 3, 0, 1);
	assert.ok(cliff >= MAP.WRAP_DROP - 1e-12, `a high top still sits below the bottom: ${cliff}`);
	seam.heights[3 + 6 * 8] = 0.04;
	seam.heights[3 + 7 * 8] = 0;
	seam.heights[3] = 0.2;
	const felt = MAP.flowGround(seam, 3, 7, 0) - MAP.flowGround(seam, 3, 0, 1);
	const tiltSlope = 2 * 0.1 / 7;
	close(felt, 0.04 + tiltSlope, 'seam drop includes the heightmap slope and the tilt', 1e-9);
	// the whole lap is shifted, not just its first row: a continuation that only lowered
	// row 0 would climb straight back to the high top and pool there instead of flowing
	const lapDrop = MAP.flowGround(seam, 3, 0, 0) - MAP.flowGround(seam, 3, 0, 1);
	close(MAP.flowGround(seam, 3, 3, 1), MAP.sampleGround(seam, 3, 3) - lapDrop, 'lap shift applies below the top row too', 1e-9);
	const next = MAP.flowGround(seam, 3, 7, 1) - MAP.flowGround(seam, 3, 0, 2);
	close(next, felt, 'the next lap entry falls below the lap bottom by the same border step', 1e-9);
	seam.wrapY = false;
	close(MAP.flowGround(seam, 3, 7.75, 1), MAP.sampleGround(seam, 3, 7), 'unwrapped flow ground ignores the lap');
}

const waterOn = river => {
	let sum = 0;
	for (const reach of river.reaches) {
		for (const s of reach.samples) sum += s.qBase >= 0 ? s.qBase : s.q;
	}
	return sum;
};

// channel already on the top band: bottom exit re-enters at that top station, not as a shared spring bonus
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 0, RIVER.BAND));
	const reach = river.reaches[0];
	const n = reach.samples.length;
	const q0 = reach.discharge;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	reach.samples[n - 1].load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = waterOn(river);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.equal(river.reaches.length, 1, 'a top-starting channel wraps inside its own reach');
	assert.equal(reach.samples[0].lap, 1, 'the wrapped head reads one lap down');
	assert.ok(reach.samples[0].ground < MAP.sampleGround(map, reach.samples[0].x, reach.samples[0].y), 'head sits below the plain top tile');
	const mx = reach.samples[n - 1].x;
	assert.ok(MAP.flowGround(map, mx, 0, 2) < MAP.flowGround(map, mx, map.ny - 1, 1), 'next lap entry still falls below the lap bottom');
	assert.ok(reach.wrapIn > 0, 'mouth water is moved onto the top station');
	assert.ok(reach.samples[0].qBase > q0, 'the top station carries the re-entered water plus the source');
	for (let t = 0; t < 600; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(reach.samples[n - 1].qBase > 2 * q0, `wrapped mouth keeps the grown flow: ${reach.samples[n - 1].qBase}`);
	assert.ok(waterOn(river) > 2 * sum0, `water on the map grows: ${sum0} -> ${waterOn(river)}`);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped mouth exports no sediment off the map');
	assert.ok(reach.samples[0].load > 0, 'mouth load re-enters at the top with the water');
	assert.ok(Math.abs(led.residual) < 1e-9, `wrapped ledger closes: ${led.residual}`);
	const held = waterOn(river);
	RIVER.setReachQ(map, reach, 0);
	for (let t = 0; t < 400; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(reach.samples[0].qBase > 2 * q0 && reach.samples[n - 1].qBase > 2 * q0, 'at source zero the circulating water persists');
	assert.ok(waterOn(river) > 2 * sum0, 'circulation keeps the accumulated water');
	assert.ok(waterOn(river) < held * 1.05, 'source zero does not keep adding water');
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

// source below the top: the exit water re-enters at y=0 as the head of the same reach,
// one lap down, and glides down the top strip into the channel — no separate conduit pool
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.heights.fill(0);
	map.heights[8] = 0.4;
	map.wrapY = true;
	const river = RIVER.create(map, BED.generate(map, 8, 8, RIVER.BAND));
	const host = river.reaches[0];
	assert.ok(host.samples[0].y > 1, 'fixture source sits below the top row');
	assert.ok(RIVER.bottomExit(map, host), 'fixture mouth leaves the bottom of the canvas');
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	host.samples[host.samples.length - 1].load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = waterOn(river);
	const q0 = host.discharge;
	const mouthPlain = MAP.sampleGround(map, host.samples[host.samples.length - 1].x, host.samples[host.samples.length - 1].y);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.equal(river.reaches.length, 1, 'wrapped water stays in the host reach');
	const seg = host.samples.filter(s => s.wrapSeg);
	assert.ok(seg.length > 0, 'a top segment is prepended to the channel');
	assert.equal(host.samples[0].y, 0, 'segment enters at the top of the map');
	assert.equal(host.samples[0].lap, 1, 'segment is the next lap, not the high top');
	const segHead = host.samples[seg.length];
	assert.equal(segHead.lap, 1, 'the channel head the segment feeds is one lap down too');
	assert.ok(host.samples[0].ground < mouthPlain, 'entry sits below the plain-tile bottom it came from');
	assert.ok(host.samples[0].ground > host.samples[host.samples.length - 1].ground, 'entry stands above the lap bottom it flows to');
	assert.ok(seg[seg.length - 1].ground < host.samples[0].ground, 'segment falls toward the channel head');
	assert.ok(host.wrapIn > 0, 'mouth discharge is fed back at the top');
	assert.equal(host.discharge, q0, 're-entry does not rewrite the user source');
	assert.ok(host.samples[0].load > 0, 'mouth sediment is moved to the top with the water');
	for (let t = 0; t < 500; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	for (const s of host.samples) assert.ok(s.qBase > 0, 'every station carries the circulating flow, segment included');
	assert.ok(host.samples[host.samples.length - 1].qBase > q0, 'mouth carries more than the source alone');
	assert.ok(waterOn(river) > 2 * sum0, `water on the map grows while the source is on: ${sum0} -> ${waterOn(river)}`);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped export stays on the map');
	assert.ok(Math.abs(led.residual) < 1e-6, `wrapped ledger closes: ${led.residual}`);
	const held = waterOn(river);
	RIVER.setReachQ(map, host, 0);
	for (let t = 0; t < 300; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(waterOn(river) > 2 * sum0, 'source zero keeps the water that already wrapped');
	assert.ok(waterOn(river) < held * 1.15, 'source zero stops the growth');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	assert.equal(host.samples.filter(s => s.wrapSeg).length, 0, 'turning wrap off removes the segment');
	assert.ok(host.samples.every(s => !(s.lap > 0)), 'turning wrap off restores the plain tile');
	RIVER.WRAP_Y = false;
}

console.log('wrap_fixtures=pass');
