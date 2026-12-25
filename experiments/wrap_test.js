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

{
	const lap = MAP.create(0.05, 8, 8);
	lap.wrapY = true;
	lap.tilt = 0.1;
	const drop = MAP.seamDrop(lap, 3, 0, 3, 7.25);
	const bottom = MAP.ground(lap, 3 + 7 * lap.nx);
	const top = MAP.ground(lap, 3);
	const expected = bottom * 0.75 + (top - drop) * 0.25;
	close(MAP.flowGround(lap, 3, 7.25, 0, drop), expected, 'fractional bottom interpolation lowers the next lap');
	close(MAP.flowGround(lap, 3, 7.25, 0, drop) - MAP.flowGround(lap, 3, 0, drop, drop), MAP.rowStep(lap), 'fractional exit keeps the seam downhill');
	close(MAP.flowGround(lap, 3, 8, drop, drop), top - drop, 'the next lap starts at the lowered top row');
}

// A rising exit may require a larger lap drop. Never accept an uphill seam, but require the
// exact one-row ramp whenever the relief does not hit that lower bound.
{
	let clamped = 0;
	for (let k = 0; k < 200; k++) {
		const map = MAP.create(0.05, 16, 32);
		map.wrapY = true;
		map.tilt = (k % 7) * 0.03;
		for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, k, 17) * 0.2;
		const x = MAP.hash(k, 2, 9) * 16;
		const y = 31 - MAP.hash(k, 3, 10) * 3;
		const step = MAP.rowStep(map);
		const raw = MAP.sampleGround(map, 3, 0) - MAP.sampleGround(map, x, y) + step;
		const drop = MAP.seamDrop(map, 3, 0, x, y);
		const actual = MAP.flowGround(map, x, y, 0, drop) - MAP.flowGround(map, 3, 0, drop, drop);
		assert.ok(actual >= step - 1e-7, `random seam must not rise: ${actual} < ${step}`);
		if (raw > step) close(actual, step, 'unclamped random seam is one row', 1e-7);
		else clamped++;
	}
	assert.ok(clamped > 0, 'the random fixture exercises the downhill lower bound');
	// The last bottom-cell fraction is numerically singular. The border reading must still
	// produce a finite, downhill lap rather than falling back to an uphill raw relief value.
	for (let k = 0; k < 20; k++) {
		const map = MAP.create(0.05, 16, 32);
		map.wrapY = true;
		map.tilt = (k % 7) * 0.03;
		for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, k, 17) * 0.2;
		const x = MAP.hash(k, 2, 9) * 16;
		const y = map.ny - 1e-10;
		const step = MAP.rowStep(map);
		const drop = MAP.seamDrop(map, 3, 0, x, y);
		const actual = MAP.seamDifference(map, 3, 0, x, y, drop);
		assert.ok(Number.isFinite(drop) && drop < 1000, 'border seam drop stays well conditioned');
		assert.ok(actual >= step - 1e-7, `border seam must not rise: ${actual} < ${step}`);
	}
}

const waterOn = river => {
	let volume = 0;
	for (const reach of river.reaches) {
		for (let i = 0; i < reach.samples.length; i++) {
			const s = reach.samples[i];
			const q = s.qBase >= 0 ? s.qBase : s.q;
			if (!(q > 0) || !(s.w > 0) || !(s.d > 0)) continue;
			volume += s.w * s.d * WATER.sectionLength(reach.samples, i);
		}
	}
	return volume;
};

const run = (map, river, steps) => {
	for (let t = 0; t < steps; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	return river;
};

// a top-starting channel gets a continuous previous-mouth run and keeps its source at the head
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 0, RIVER.BAND));
	const reach = river.reaches[0];
	const q0 = reach.discharge;
	const head = reach.samples[0];
	const mouth = reach.samples[reach.samples.length - 1];
	const headPlain = MAP.sampleGround(map, head.x, head.y);
	const topBefore = Float32Array.from(map.heights.slice(0, map.nx));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	mouth.load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = waterOn(river);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	const border = reach.samples.find(s => s.y === 0);
	assert.ok(border, 'the continuation has an explicit top-border station');
	assert.ok(reach.samples[0].y < 0, 'the run starts at the previous mouth, not at an artificial row-zero sink');
	assert.equal(reach.samples[RIVER.sourceIndex(reach)], head, 'the user source stays at the original head');
	assert.ok(head.shift > 0, 'the current lap is below the stored tile');
	close(head.ground, headPlain - head.shift, 'the head keeps its stored relief in the lap reading', 1e-9);
	close(reach.samples[0].ground - border.ground, MAP.rowStep(map), 'the previous mouth falls one row into the top lap', 1e-6);
	close(mouth.ground - MAP.flowGround(map, border.x, border.y, mouth.shift + reach.wrapDrop), MAP.rowStep(map), 'the next lap enters one row below the mouth', 1e-6);
	assert.ok(reach.samples.every(s => Number.isFinite(s.ground) && Number.isFinite(s.wl)), 'wrapped geometry remains finite');
	assert.deepEqual(Array.from(map.heights.slice(0, map.nx)), Array.from(topBefore), 'wrapping does not dig the stored top row');
	assert.ok(reach.wrapIn > 0, 'mouth water is moved onto the continuation');
	assert.equal(reach.wrapFeed, reach.samples[0], 'mouth load follows the continuous previous-mouth station');
	assert.ok(head.qBase > q0, 'the original head receives source plus returning water');
	const periodic = reach.samples;
	const pn = periodic.length;
	const firstPeriodic = periodic[0];
	const lastPeriodic = periodic[pn - 1];
	const wrapX = lastPeriodic.x - firstPeriodic.x;
	const wrapY = lastPeriodic.y - firstPeriodic.y;
	const tangentX = periodic[1].x - (periodic[pn - 2].x - wrapX);
	const tangentY = periodic[1].y - (periodic[pn - 2].y - wrapY);
	const tangentLength = Math.hypot(tangentX, tangentY);
	close(firstPeriodic.tx, tangentX / tangentLength, 'the first periodic tangent uses the translated previous station');
	close(firstPeriodic.ty, tangentY / tangentLength, 'the first periodic tangent uses the translated previous station');
	close(lastPeriodic.tx, firstPeriodic.tx, 'the mouth tangent matches the previous mouth');
	close(lastPeriodic.ty, firstPeriodic.ty, 'the mouth tangent matches the previous mouth');
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(reach.samples[0].load > 0, 'mouth sediment re-enters with the water');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped mouth exports no sediment off the map');
	assert.ok(Math.abs(led.residual) < 1e-9, `wrapped ledger closes: ${led.residual}`);
	run(map, river, 800);
	assert.ok(mouth.qBase > q0, `the re-entered water reaches the mouth: ${mouth.qBase} vs ${q0}`);
	assert.ok(waterOn(river) > sum0, `water on the map grows while the source adds: ${sum0} -> ${waterOn(river)}`);
	run(map, river, 1000);
	const held = waterOn(river);
	RIVER.setReachQ(map, reach, 0);
	run(map, river, 500);
	assert.ok(reach.samples[0].qBase > 0 && mouth.qBase > 0, 'at source zero the circulating water persists');
	assert.ok(waterOn(river) > 0.9 * held, `source zero keeps the water already on the map: ${waterOn(river)} vs ${held}`);
	assert.ok(waterOn(river) < held * 1.1, 'source zero stops the growth');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	assert.equal(reach.samples.filter(s => s.wrapSeg).length, 0, 'turning wrap off removes the run');
	assert.ok(reach.samples.every(s => s.shift === 0), 'turning wrap off restores the plain tile');
	RIVER.WRAP_Y = false;
}

// The continuation stations precede the inlet. Geometry passes must keep that actual source,
// not merely pin array index zero, and must not fold it away beside a joint.
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, 0, RIVER.BAND));
	const reach = river.reaches[0];
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	const source = reach.samples[RIVER.sourceIndex(reach)];
	assert.ok(reach.samples.indexOf(source) > 0, 'fixture has virtual stations before its source');
	let at = reach.samples.indexOf(source);
	const previous = reach.samples[at - 1];
	const next = reach.samples[at + 1];
	previous.x = source.x - 0.1;
	previous.y = source.y;
	next.x = source.x + 0.1;
	next.y = source.y;
	next.joint = true;
	RIVER.remesh(reach.samples);
	assert.ok(reach.samples.includes(source), 'short-span folding preserves the wrapped source');
	const x = source.x;
	const y = source.y;
	source.dnL = 1;
	source.dnR = 0;
	WATER.migrateReach(reach, 1);
	close(source.x, x, 'wrapped source stays fixed during bank migration', 1e-9);
	close(source.y, y, 'wrapped source stays fixed during bank migration', 1e-9);
	at = reach.samples.indexOf(source);
	assert.ok(at > 0 && at < reach.samples.length - 1, 'source remains an interior wrapped station');
	const beforeElastic = { x: source.x, y: source.y };
	const activity = WATER.elasticActivity;
	const scale = WATER.ELASTIC_SCALE;
	const tangent = WATER.ELASTIC_TANGENT;
	const kink = WATER.ELASTIC_KINK;
	try {
		WATER.elasticActivity = () => 1;
		WATER.ELASTIC_SCALE = 1;
		WATER.ELASTIC_TANGENT = 1;
		WATER.ELASTIC_KINK = 0;
		reach.samples[at - 1].x = source.x - 2;
		reach.samples[at - 1].y = source.y + 1;
		reach.samples[at + 1].x = source.x + 2;
		reach.samples[at + 1].y = source.y - 1;
		WATER.elasticReach(reach);
		close(source.x, beforeElastic.x, 'elastic relaxation keeps the wrapped source fixed', 1e-9);
		close(source.y, beforeElastic.y, 'elastic relaxation keeps the wrapped source fixed', 1e-9);
	} finally {
		WATER.elasticActivity = activity;
		WATER.ELASTIC_SCALE = scale;
		WATER.ELASTIC_TANGENT = tangent;
		WATER.ELASTIC_KINK = kink;
	}
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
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

// a meandering source below the top must re-enter at the mouth's x, not at the source column
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.heights.fill(0);
	const bedPath = BED.curvePath(map, 4, 12, 0.25);
	BED.dig(map, bedPath, RIVER.BAND);
	for (let x = 0; x < map.nx; x++) map.heights[x] = 0.4 + x * 0.002;
	map.wrapY = true;
	const river = RIVER.create(map, bedPath);
	const host = river.reaches[0];
	const head = host.samples[0];
	const mouth = host.samples[host.samples.length - 1];
	assert.ok(head.y > 1, 'fixture source sits below the top row');
	assert.ok(Math.abs(mouth.x - head.x) > 1, 'fixture catches a horizontal seam jump');
	assert.ok(RIVER.bottomExit(map, host), 'fixture mouth leaves the bottom of the canvas');
	const topBefore = Float32Array.from(map.heights.slice(0, map.nx));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, host, false);
	const first = host.samples[0];
	const border = host.samples.find(s => s.y === 0);
	assert.ok(border, 'the meandering continuation crosses the top border');
	assert.ok(Math.abs(border.x - mouth.x) > 1e-6, 'fixture has an x offset at the border');
	close(first.x, mouth.x, 'Y-only wrap preserves the mouth x coordinate', 1e-9);
	close(first.y, mouth.y - map.ny, 'the run starts one lap above the mouth', 1e-9);
	assert.equal(host.samples[RIVER.sourceIndex(host)], head, 'the meandering source remains at its original head');
	close(host.samples[0].ground - border.ground, MAP.rowStep(map), 'the meandering seam still falls by one row', 1e-6);
	close(mouth.ground - MAP.flowGround(map, border.x, border.y, mouth.shift + host.wrapDrop), MAP.rowStep(map), 'the next meandering lap is below the mouth', 1e-6);
	assert.deepEqual(Array.from(map.heights.slice(0, map.nx)), Array.from(topBefore), 'the virtual run does not carve the cliff');
	assert.ok(host.samples.every(s => !s.wrapSeg || (s.fpOutL.n === 0 && s.fpOutR.n === 0)), 'virtual stations own no bank footprints');
	run(map, river, 400);
	assert.deepEqual(Array.from(map.heights.slice(0, map.nx)), Array.from(topBefore), 'the bottom footprint cannot dig the stored top row');
	assert.ok(host.wrapIn > 0, 'the meandering mouth keeps feeding the top');
	assert.equal(host.wrapFeed, host.samples[0], 'the meandering load follows the same continuous station');
	assert.equal(host.discharge, 0.02, 're-entry does not rewrite the user source');
	assert.ok(host.samples.every(s => !s.wrapSeg || (s.fpOutL.n === 0 && s.fpOutR.n === 0)), 'the virtual run never cuts during migration');
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, host, false);
	const currentHead = host.samples[RIVER.sourceIndex(host)];
	const currentMouth = host.samples[host.samples.length - 1];
	close(host.samples[0].w, currentMouth.w, 'the previous mouth keeps the bottom-exit width', 1e-6);
	close(host.samples[RIVER.sourceIndex(host) - 1].w, currentHead.w, 'the continuation meets the head width', 1e-6);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'the meandering wrapped mouth exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-6, `meandering ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	assert.equal(host.samples.filter(s => s.wrapSeg).length, 0, 'turning wrap off removes the meandering run');
	assert.ok(host.samples.every(s => s.shift === 0), 'the plain meandering tile is restored');
	RIVER.WRAP_Y = false;
}

{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, 0, RIVER.BAND));
	const reach = river.reaches[0];
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	const mouth = reach.samples[reach.samples.length - 1];
	const beforeX = mouth.x;
	const beforeY = mouth.y;
	mouth.dnL = 1;
	mouth.dnR = 0;
	WATER.migrateReach(reach, 1);
	assert.ok(Math.hypot(mouth.x - beforeX, mouth.y - beforeY) > 1e-6, 'a wrapped mouth migrates freely');
	mouth.y = map.ny + 2;
	reach.samples[0].load += 0.75;
	mouth.load += 0.25;
	WATER.ledgerStart(map, river);
	const load = RIVER.massOf(reach.samples);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed, 'a border crossing keeps the continuation wrapped');
	assert.equal(reach.wrapFeed, reach.samples[0], 'the crossing feeds the previous-mouth station');
	const samples = reach.samples;
	const first = samples[0];
	const last = samples[samples.length - 1];
	const previous = samples[samples.length - 2];
	const next = samples[1];
	const dx = last.x - first.x;
	const dy = last.y - first.y;
	const inX = last.x - previous.x;
	const inY = last.y - previous.y;
	const outX = next.x + dx - last.x;
	const outY = next.y + dy - last.y;
	const dot = inX * outX + inY * outY;
	assert.ok(first.wrapSeg, 'the crossing has a virtual continuation');
	assert.ok(dot > 0.5 * Math.hypot(inX, inY) * Math.hypot(outX, outY), 'the seam join does not fold back');
	close(last.y - first.y, reach.wrapLaps * map.ny, 'the continuation closes by whole laps', 1e-6);
	assert.ok(Math.abs(RIVER.massOf(samples) - load) < 1e-8, 'connector rebuild conserves suspended load');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'connector rebuild closes the ledger');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// A lap rebased without a row-zero station must find the next entry on the actual periodic
// polyline. This random-terrain crossing used to read the wrong x and could make the seam rise.
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, 3, 17) * 0.2;
	const path = BED.curvePath(map, 4, 12, 0);
	BED.dig(map, path, 1);
	const river = RIVER.create(map, path);
	const reach = river.reaches[0];
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed, 'random crossing starts wrapped');
	reach.samples[reach.samples.length - 1].y = map.ny + 2;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	const entry = RIVER.wrapEntry(map, reach);
	assert.ok(entry, 'the rebased periodic path has a next-lap entry');
	const mouth = reach.samples[reach.samples.length - 1];
	const seam = mouth.ground - MAP.flowGround(map, entry.x, entry.y, mouth.shift + reach.wrapDrop);
	close(seam, MAP.rowStep(map), 'rebased seam uses the actual next-lap entry', 1e-6);
	assert.ok(reach.wrapFed, 'the random crossing remains wrapped');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'rebased crossing closes the ledger');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// This crossing clamps the lap drop to one row. Its terrain relief makes the actual fall
// larger than rowStep; that is downhill and valid, while the old row-zero entry used a larger drop.
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, 8, 17) * 0.2;
	const path = BED.curvePath(map, 4, 12, 0);
	BED.dig(map, path, 1);
	const river = RIVER.create(map, path);
	const reach = river.reaches[0];
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	reach.samples[reach.samples.length - 1].y = map.ny + 2;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	const entry = RIVER.wrapEntry(map, reach);
	assert.ok(entry, 'clamped crossing has a next-lap entry');
	const mouth = reach.samples[reach.samples.length - 1];
	const seam = mouth.ground - MAP.flowGround(map, entry.x, entry.y, mouth.shift + reach.wrapDrop);
	close(reach.wrapDrop, MAP.rowStep(map), 'clamped crossing uses the one-row lower bound', 1e-6);
	assert.ok(seam >= MAP.rowStep(map) - 1e-6, 'clamped crossing never rises at the seam');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'clamped crossing closes the ledger');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

console.log('wrap_fixtures=pass');
