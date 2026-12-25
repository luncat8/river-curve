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
global.WATER = WATER;
const BED = require('../bed.js');
global.BED = BED;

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

// the seam is one lap of an endless ramp: every lap reads the same stored tile one global
// lapDrop lower, so water re-entering the top always falls at least one row below the bottom
// it left, in every column, while the stored relief keeps its shape lap after lap
{
	const seam = MAP.create(0.05, 8, 8);
	seam.wrapY = true;
	seam.tilt = 0.1;
	const step = MAP.rowStep(seam);
	close(step, 2 * 0.1 / 7, 'a flat tile falls one row of the tilt ramp per row');
	const drop = MAP.lapDrop(seam);
	close(drop, 2 * 0.1 + step, 'the lap drop is the whole tilt span plus one row');
	close(MAP.flowGround(seam, 3, 7, 0, drop) - MAP.flowGround(seam, 3, 0, drop, drop), step, 'the seam falls exactly one row');
	close(MAP.flowGround(seam, 3, 7, drop, drop) - MAP.flowGround(seam, 3, 0, 2 * drop, drop), step, 'the next lap entry falls below this lap bottom by the same row');
	// a flat ramp repeats exactly: lap n is lap zero, n whole lapDrops lower
	close(MAP.flowGround(seam, 3, 0, 3 * drop, drop), MAP.flowGround(seam, 3, 0, 0, drop) - 3 * drop, 'laps are whole copies of the tile');
	close(MAP.flowGround(seam, 3, 8, 0, drop), MAP.flowGround(seam, 3, 0, 0, drop), 'the row folds into the tile; the caller shift carries the lap');
	for (let x = 0; x < seam.nx; x++) close(MAP.flowGround(seam, x, 7, 0, drop) - MAP.flowGround(seam, x, 0, drop, drop), step, 'every column enters one row below the bottom it left');
	// real relief at the border: the top keeps its hill, the entry is a whole lap down and still
	// falls at least one row, instead of being dug down to the bottom row's level
	for (let i = 0; i < seam.heights.length; i++) seam.heights[i] = 0.2 * MAP.hash(i, 3, 11);
	seam.heights[3] = 0.5;
	const deep = MAP.lapDrop(seam);
	const entry = MAP.flowGround(seam, 3, 0, deep, deep);
	assert.ok(entry < MAP.sampleGround(seam, 3, 0) - 2 * 0.1, `a top cliff still enters a whole tilt span lower: ${entry}`);
	assert.ok(entry <= MAP.flowGround(seam, 3, 7, 0, deep) - MAP.rowStep(seam) + 1e-9, 'the cliff column re-enters at least one row below its bottom');
	close(MAP.flowGround(seam, 3, 3, deep, deep), MAP.sampleGround(seam, 3, 3) - deep, 'the shifted tile keeps its own relief');
	seam.wrapY = false;
	close(MAP.flowGround(seam, 3, 7.75, deep, deep), MAP.sampleGround(seam, 3, 7), 'unwrapped flow ground ignores the lap');
}

{
	const lap = MAP.create(0.05, 8, 8);
	lap.wrapY = true;
	lap.tilt = 0.1;
	const drop = MAP.lapDrop(lap);
	// a reading just past the bottom row interpolates into the next lap: the bottom row at
	// this lap's shift blends toward the top row one lapDrop lower
	const top = MAP.ground(lap, 3);
	const bottom = MAP.ground(lap, 3 + 7 * lap.nx);
	close(MAP.flowGround(lap, 3, 7.25, 0, drop), bottom * 0.75 + (top - drop) * 0.25, 'fractional exit interpolates into the lowered next lap');
	close(bottom - MAP.flowGround(lap, 3, 0, drop, drop), MAP.rowStep(lap), 'the next lap top sits one row below the bottom it left');
	assert.ok(MAP.flowGround(lap, 3, 7.25, 0, drop) <= MAP.flowGround(lap, 3, 7, 0, drop) + 1e-9, 'fractional exit never rises into the next lap');
}

// one global lapDrop per tile: on random relief every column re-enters at least one row below
// its own bottom row, the drop is floored by one row step, and border readings stay finite
{
	for (let k = 0; k < 200; k++) {
		const map = MAP.create(0.05, 16, 32);
		map.wrapY = true;
		map.tilt = (k % 7) * 0.03;
		for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, k, 17) * 0.2;
		const step = MAP.rowStep(map);
		const drop = MAP.lapDrop(map);
		assert.ok(Number.isFinite(drop) && drop >= step, 'lap drop is floored by one row step');
		for (let x = 0; x < map.nx; x++) {
			const fall = MAP.flowGround(map, x, map.ny - 1, 0, drop) - MAP.flowGround(map, x, 0, drop, drop);
			assert.ok(fall >= step - 1e-7, `random seam column ${x} must not rise: ${fall} < ${step}`);
		}
	}
	// the last bottom-cell fraction is numerically singular; the reading must stay finite
	for (let k = 0; k < 20; k++) {
		const map = MAP.create(0.05, 16, 32);
		map.wrapY = true;
		map.tilt = (k % 7) * 0.03;
		for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, k, 17) * 0.2;
		const step = MAP.rowStep(map);
		const drop = MAP.lapDrop(map);
		const v = MAP.flowGround(map, 3, map.ny - 1e-10, 0, drop);
		assert.ok(Number.isFinite(v) && drop < 1000, 'border lap reading stays well conditioned');
		assert.ok(MAP.flowGround(map, 3, map.ny - 1, 0, drop) - MAP.flowGround(map, 3, 0, drop, drop) >= step - 1e-7, 'border seam must not rise');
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

const seamIndex = (map, reach) => reach.samples.findIndex(s => s.y >= map.ny);

// a bottom-exiting channel grows appended continuation stations one lap down: the source stays
// station zero, the waterline keeps falling across the seam, and the mouth water recirculates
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
	const n0 = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	mouth.load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = waterOn(river);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed, 'a bottom exit feeds a continuation');
	assert.equal(RIVER.sourceIndex(reach), 0, 'the user source stays station zero');
	assert.equal(reach.samples[0], head, 'the original head is still the source station');
	assert.equal(head.shift, 0, 'the source lap reads the stored tile');
	const at = seamIndex(map, reach);
	assert.ok(at > 0 && at < reach.samples.length, 'continuation stations are appended after the mouth');
	assert.equal(reach.samples[at - 1], mouth, 'the continuation starts right after the original mouth');
	assert.ok(reach.samples.length > n0, 'the continuation adds stations');
	for (let i = at; i < reach.samples.length; i++) close(reach.samples[i].shift, MAP.lapDrop(map), 'continuation stations read one lap down', 1e-9);
	assert.ok(reach.samples.every(s => Number.isFinite(s.ground) && Number.isFinite(s.wl)), 'wrapped geometry remains finite');
	for (let i = 1; i < reach.samples.length; i++) assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'the pooled waterline never rises across the seam');
	assert.ok(reach.samples[at].wl <= mouth.wl - MAP.rowStep(map) + 1e-6, 'the next lap enters below the mouth');
	assert.ok(reach.wrapIn > 0, 'mouth water is moved onto the continuation');
	assert.ok(head.qBase > q0, 'the original head receives source plus returning water');
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped mouth exports no sediment off the map');
	assert.ok(Math.abs(led.residual) < 1e-9, `wrapped ledger closes: ${led.residual}`);
	run(map, river, 800);
	assert.ok(reach.samples[0].qBase > q0, `the re-entered water reaches the source: ${reach.samples[0].qBase} vs ${q0}`);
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
	RIVER.refresh(map, reach, false);
	assert.equal(reach.samples.filter(s => s.y >= map.ny).length, 0, 'turning wrap off removes the continuation');
	assert.ok(reach.samples.every(s => s.shift === 0), 'turning wrap off restores the plain tile');
	assert.equal(reach.wrapIn, 0, 'turning wrap off stops the recirculation');
	RIVER.WRAP_Y = false;
}

// the user source is station zero under every geometry pass: remesh, migration and elastic
// relaxation keep it first, and a source change still lands on it
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, 0, RIVER.BAND));
	const reach = river.reaches[0];
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.equal(RIVER.sourceIndex(reach), 0, 'wrapped source is station zero');
	assert.ok(seamIndex(map, reach) > 0, 'fixture has continuation stations after the source');
	RIVER.remesh(reach.samples);
	assert.equal(RIVER.sourceIndex(reach), 0, 'remesh keeps the source first');
	const source = reach.samples[0];
	const x = source.x;
	const y = source.y;
	source.dnL = 1;
	source.dnR = 0;
	WATER.migrateReach(reach, 1);
	close(source.x, x, 'source stays fixed during bank migration', 1e-9);
	close(source.y, y, 'source stays fixed during bank migration', 1e-9);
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
		if (reach.samples.length > 2) {
			reach.samples[1].x = source.x + 2;
			reach.samples[1].y = source.y - 1;
			reach.samples[reach.samples.length - 1].x = source.x - 2;
			reach.samples[reach.samples.length - 1].y = source.y + 1;
		}
		WATER.elasticReach(reach);
		close(reach.samples[0].x, beforeElastic.x, 'elastic relaxation keeps the source fixed', 1e-9);
		close(reach.samples[0].y, beforeElastic.y, 'elastic relaxation keeps the source fixed', 1e-9);
	} finally {
		WATER.elasticActivity = activity;
		WATER.ELASTIC_SCALE = scale;
		WATER.ELASTIC_TANGENT = tangent;
		WATER.ELASTIC_KINK = kink;
	}
	assert.equal(RIVER.sourceIndex(reach), 0, 'elastic relaxation keeps the source first');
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

// a meandering source below the top must re-enter at the mouth's x, not at the source column:
// the continuation traces the heightmap one lap down from the seam entry at the mouth's x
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
	const at = seamIndex(map, host);
	assert.ok(at > 0, 'the meandering continuation crosses the top border');
	const entry = host.samples[at];
	assert.ok(Math.abs(MAP.deltaX(map, entry.x - mouth.x)) < 3, 'the continuation enters near the mouth x, not the source column');
	assert.equal(host.samples[RIVER.sourceIndex(host)], head, 'the meandering source remains at its original head');
	for (let i = 1; i < host.samples.length; i++) assert.ok(host.samples[i].wl <= host.samples[i - 1].wl + 1e-9, 'the meandering seam never rises');
	const entryCol0 = MAP.mod(Math.round(entry.x), map.nx);
	assert.ok(MAP.flowGround(map, entryCol0, 0, MAP.lapDrop(map), MAP.lapDrop(map)) <= MAP.flowGround(map, entryCol0, map.ny - 1, 0, MAP.lapDrop(map)) - MAP.rowStep(map) + 1e-9, 'the meandering next lap top sits a row below the bottom it left');
	// only the traced channel is dug into the stored tile; the rest of the top row is untouched
	const dugCols = host.samples.slice(at).map(s => MAP.mod(Math.round(s.x), map.nx));
	for (let x = 0; x < map.nx; x++) {
		const near = dugCols.some(c => { const d = Math.min(Math.abs(x - c), map.nx - Math.abs(x - c)); return d <= RIVER.BAND; });
		if (!near) assert.equal(map.heights[x], topBefore[x], 'wrapping digs only the traced channel');
	}
	assert.ok(entry.fpOutL.n > 0 || entry.fpOutR.n > 0, 'continuation stations own bank footprints');
	assert.ok(host.wrapIn > 0, 'the meandering mouth keeps feeding the top');
	assert.equal(host.discharge, 0.02, 're-entry does not rewrite the user source');
	close(entry.w, mouth.w, 'the continuation starts at the mouth width', 1e-6);
	run(map, river, 400);
	// a rim on the next-lap route is dug through like any local minimum, never a row-zero sink
	const dugColsLater = host.samples.slice(seamIndex(map, host)).map(s => MAP.mod(Math.round(s.x), map.nx));
	for (let x = 0; x < map.nx; x++) {
		const near = dugColsLater.some(c => { const d = Math.min(Math.abs(x - c), map.nx - Math.abs(x - c)); return d <= RIVER.BAND; });
		if (!near) assert.equal(map.heights[x], topBefore[x], 'the bottom footprint cannot dig the stored top row away from the channel');
	}
	assert.ok(host.wrapIn > 0, 'the meandering mouth keeps feeding the top after steps');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'the meandering wrapped mouth exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-6, `meandering ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, host, false);
	assert.equal(host.samples.filter(s => s.y >= map.ny).length, 0, 'turning wrap off removes the meandering continuation');
	assert.ok(host.samples.every(s => s.shift === 0), 'the plain meandering tile is restored');
	RIVER.WRAP_Y = false;
}

// stripping the continuation returns its suspended load to the mouth, so the ledger keeps
// every grain across a wrap toggle
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, 0, RIVER.BAND));
	const reach = river.reaches[0];
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed, 'fixture starts wrapped');
	const at = seamIndex(map, reach);
	assert.ok(at > 0, 'fixture has continuation stations');
	const segIn = { x: reach.samples[at].x - reach.samples[at - 1].x, y: reach.samples[at].y - reach.samples[at - 1].y };
	const segOut = { x: reach.samples[at + 1].x - reach.samples[at].x, y: reach.samples[at + 1].y - reach.samples[at].y };
	assert.ok(segIn.x * segOut.x + segIn.y * segOut.y > 0, 'the seam join does not fold back');
	for (let i = 0; i < reach.samples.length; i++) reach.samples[i].load = 0.1 + i * 0.01;
	WATER.ledgerStart(map, river);
	const load = RIVER.massOf(reach.samples);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	assert.ok(Math.abs(RIVER.massOf(reach.samples) - load) < 1e-8, 'strip returns the continuation load to the mouth');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'strip closes the ledger');
	RIVER.WRAP_Y = false;
}

// random-terrain crossings: the continuation is dug one lap down from the mouth exit, the
// seam never rises, and the ledger closes
for (const seed of [3, 8]) {
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	for (let i = 0; i < map.heights.length; i++) map.heights[i] = MAP.hash(i, seed, 17) * 0.2;
	const path = BED.curvePath(map, 4, 12, 0);
	BED.dig(map, path, 1);
	const river = RIVER.create(map, path);
	const reach = river.reaches[0];
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed, 'random crossing starts wrapped');
	const at = seamIndex(map, reach);
	assert.ok(at > 0, 'random crossing has a continuation');
	for (let i = 1; i < reach.samples.length; i++) assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'random seam never rises');
	assert.ok(reach.samples[at].wl <= reach.samples[at - 1].wl - MAP.rowStep(map) + 1e-6, 'random next lap enters a row below the mouth');
	assert.ok(reach.wrapFed, 'the random crossing remains wrapped');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'random crossing closes the ledger');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

console.log('wrap_fixtures=pass');
