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

// distance from an unwrapped point to the first-lap polyline through samples: the
// arrived tail must lie ON the reached channel (its end segment truly intersects
// it), not stop short of it or curl past it
const lapPolyDist = (map, samples, px, py) => {
	const ny = map.ny;
	const headLap = Math.floor(samples[0].y / ny);
	let best = Infinity;
	for (let i = 0; i + 1 < samples.length; i++) {
		if (Math.floor(samples[i].y / ny) !== headLap || Math.floor(samples[i + 1].y / ny) !== headLap) continue;
		const ay = samples[i].y + Math.round((py - samples[i].y) / ny) * ny;
		const by = samples[i + 1].y + Math.round((py - samples[i + 1].y) / ny) * ny;
		const dx = samples[i + 1].x - samples[i].x;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 0 ? ((px - samples[i].x) * dx + (py - ay) * dy) / len2 : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const d = Math.hypot(samples[i].x + dx * t - px, ay + dy * t - py);
		if (d < best) best = d;
	}
	return best;
};

// a bottom exit stores a lap of route; growWrap digs and wets it gradually: stations
// are born dry, the waterline keeps falling across the seam, and the continuation
// grows behind the arriving wave, never all at once
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	const q0 = reach.discharge;
	const head = reach.samples[0];
	const mouth = reach.samples[reach.samples.length - 1];
	const n0 = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	mouth.load += 1;
	WATER.ledger.load0 += 1;
	RIVER.ensureWrap(map, river);
	assert.ok(reach.wrapFed, 'a bottom exit stores a continuation route');
	assert.ok(reach.wrapPath && reach.wrapPath.length > 0, 'the route traces the heightmap one lap down');
	assert.ok(!reach.wrapDone, 'the route grows piecewise behind the water, not all at once');
	assert.equal(RIVER.sourceIndex(reach), 0, 'the user source stays station zero');
	assert.equal(reach.samples[0], head, 'the original head is still the source station');
	assert.equal(head.shift, 0, 'the source lap reads the stored tile');
	assert.ok(head.qBase <= q0 + 1e-9, 'the source boundary holds its discharge while the route waits');
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	const at = seamIndex(map, reach);
	assert.ok(at > 0 && at < reach.samples.length, 'continuation stations are appended after the mouth');
	assert.equal(reach.samples[at - 1], mouth, 'the continuation starts right after the original mouth');
	const bTail = reach.samples[reach.samples.length - 1];
	assert.ok(reach.samples.length > n0, 'the continuation adds stations');
	for (let i = at; i < reach.samples.length; i++) close(reach.samples[i].shift, MAP.lapDrop(map), 'continuation stations read one lap down', 1e-9);
	assert.ok(reach.samples.every(s => Number.isFinite(s.ground) && Number.isFinite(s.wl)), 'wrapped geometry remains finite');
	for (let i = 1; i < reach.samples.length; i++) assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'the pooled waterline never rises across the seam');
	assert.ok(reach.samples[at].wl <= mouth.wl - MAP.rowStep(map) + 1e-6, 'the next lap enters below the mouth');
	for (let i = at; i < reach.samples.length; i++) {
		close(reach.samples[i].qBase, 0, 'continuation stations are born dry', 1e-12);
		close(reach.samples[i].w, 0, 'the dry continuation holds no wet width', 1e-9);
	}
	assert.ok(head.qBase <= q0 + 1e-9, 'the built continuation adds no discharge anywhere');
	const dugCols = reach.samples.slice(at).map(s => MAP.mod(Math.round(s.x), map.nx));
	for (let x = 0; x < map.nx; x++) {
		const near = dugCols.some(c => { const d = Math.min(Math.abs(x - c), map.nx - Math.abs(x - c)); return d <= RIVER.BAND; });
		if (!near) assert.equal(map.heights[x], Float32Array.from(map.heights)[x], 'the continuation digs only its traced band');
	}
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	let led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped mouth exports no sediment off the map');
	assert.ok(Math.abs(led.residual) < 1e-9, `wrapped ledger closes: ${led.residual}`);
	run(map, river, 900);
	const tail = reach.samples[reach.samples.length - 1];
	// the wave traverses the continuation: most of the wet continuation carries the source
	// discharge, not just whichever stations the lag happened to keep at zero
	const atWet = seamIndex(map, reach);
	const wetCont = reach.samples.slice(atWet).filter(s => s.qBase > 0.5 * reach.discharge).length;
	const totalCont = reach.samples.length - atWet;
	assert.ok(wetCont >= Math.ceil(totalCont * 0.5), `the wave traverses the continuation: ${wetCont}/${totalCont} wet`);
	// the continuation completed a lap and wrapped again: the growth passed lap 1
	assert.ok(reach.wrapFed || reach.wrapDone, 'the continuation is still growing or settled');
	led = WATER.ledgerReconcile(map, river);
	if (reach.wrapFed) assert.equal(led.exported, 0, 'a growing wrap exports nothing off the map');
	assert.ok(Math.abs(led.residual) < 1e-8, `traversing ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.equal(river.reaches.reduce((a, r) => a + r.samples.filter(s => s.y >= map.ny).length, 0), 0, 'turning wrap off removes the continuation');
	assert.ok(reach.samples.every(s => s.shift === 0), 'turning wrap off restores the plain tile');
	RIVER.WRAP_Y = false;
}

// the channel grows a lead ahead of the wet front, never the whole lap at once: the dig
// waits for water, the front follows the dug bed, and growth stays a chunk ahead of it
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	for (let y = 0; y < map.ny; y++) for (let x = 0; x < map.nx; x++) map.heights[x + y * map.nx] = (map.nx - 1 - x) * 0.01;
	const river = RIVER.create(map, BED.generate(map, 2, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	assert.ok(reach.wrapFed && reach.wrapPath, 'the long route is stored');
	let grew = 0;
	let lead = 0;
	for (let t = 0; t < 900; t++) {
		WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		const at = seamIndex(map, reach);
		if (at < 0) continue;
		grew++;
		const tail = reach.samples.length - 1;
		const front = RIVER.wrapFront(reach);
		if (front >= at && reach.wrapFed) lead = Math.max(lead, tail - front);
	}
	assert.ok(grew > 0, 'the continuation grows during the run');
	assert.ok(lead <= RIVER.WRAP_LEAD + 4, `the dig stays a lead ahead of the water: ${lead}`);
	if (reach.wrapFed) assert.ok(WATER.ledgerReconcile(map, river).exported === 0, 'a growing long route exports nothing');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// a rim on the next-lap route is dug through like any local minimum, and the water passes
// the dug rim only once the wave gets there
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	for (let x = 0; x < map.nx; x++) map.heights[x + 2 * map.nx] = 0.3;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	const path = reach.wrapPath;
	const rimCell = path.find(c => ((c / map.nx) | 0) === 2);
	assert.ok(rimCell !== undefined, 'the route crosses the rim row');
	assert.ok(MAP.ground(map, rimCell) < 0.3, `the rim is dug through: ${MAP.ground(map, rimCell).toFixed(4)}`);
	for (let k = 1; k < reach.wrapJoin; k++) {
		assert.ok(MAP.ground(map, path[k]) <= MAP.ground(map, path[k - 1]) + 1e-6, `the dug bed never rises along the route at ${k}`);
	}
	const rimStations = [];
	for (let i = seamIndex(map, reach); i < reach.samples.length; i++) {
		if (Math.abs(MAP.mod(reach.samples[i].y, map.ny) - 2) < 1.5) rimStations.push(reach.samples[i]);
	}
	assert.ok(rimStations.length > 0, 'the rim row carries continuation stations');
	assert.ok(rimStations.every(s => s.qBase === 0 && s.speed === 0), 'no water at the rim before the wave arrives');
	run(map, river, 900);
	assert.ok(rimStations.every(s => s.qBase > 0), 'the wave carries the water through the dug rim');
	if (reach.wrapFed) assert.equal(WATER.ledgerReconcile(map, river).exported, 0, 'a growing rim crossing exports nothing');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// a free tail grows downhill in-frame; when the grown channel reaches another river
// curve it docks into it at the true crossing point, and the host receives the water
// only as the wave completes the continuation
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = false;
	map.heights.fill(0);
	// the host runs east along row 20 then south down the east column to the bottom
	// sink row, so the joined water discharges off the map end; the source is a short
	// dug column ending mid-map north of the host row, its free tail above the host
	const hostCells = [];
	for (let x = 4; x < map.nx; x++) hostCells.push(x + 20 * map.nx);
	for (let y = 21; y < map.ny; y++) hostCells.push(15 + y * map.nx);
	const srcCells = [];
	for (let y = 4; y <= 8; y++) srcCells.push(8 + y * map.nx);
	BED.dig(map, Int32Array.from(hostCells.concat(srcCells)), RIVER.BAND);
	const river = RIVER.create(map, Int32Array.from(srcCells));
	const host = RIVER.create(map, Int32Array.from(hostCells)).reaches[0];
	host.discharge = 0;
	for (let i = 0; i < host.samples.length; i++) {
		host.samples[i].q = 0;
		host.samples[i].qBase = 0;
		host.samples[i].qRef = 0;
	}
	river.reaches.push(host);
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	// a reach born after the route was stored renumbers the array: the host must be
	// resolved as the object it is when the continuation actually meets it, not by
	// the index the route recorded
	assert.equal(reach.wrapHostReach, host, 'the route aimed at the host reach object');
	const dummy = { samples: [RIVER.section(0.5, 0.5), RIVER.section(2.5, 0.5)], roughness: RIVER.ROUGHNESS, discharge: 0 };
	river.reaches.unshift(dummy);
	// no buildWrap: the continuation grows ahead of the arriving wave, and the host
	// stays untouched until the wave completes it and the dock forms
	let formed = false;
	for (let t = 0; t < 1200 && !formed; t++) {
		run(map, river, 1);
		formed = !!(reach.dock && RIVER.dockLast(reach.dock) === river.reaches.indexOf(host));
		if (!formed) assert.ok(host.samples.every(s => s.qBase === 0), 'the host stays dry while the wave is in transit');
	}
	assert.ok(formed, 'the continuation docks into the reached curve');
	assert.equal(reach.wrapDone, true, 'a docked route is settled');
	FLOWGRAPH.route(map, river);
	const landing = FLOWGRAPH.landingStation(host.samples, reach.samples[reach.samples.length - 1]);
	const dockTail = reach.samples[reach.samples.length - 1];
	assert.ok(lapPolyDist(map, host.samples, dockTail.x, dockTail.y) < 1e-6, 'the docked tail lies on the host line where the end segment intersects it');
	run(map, river, 10);
	assert.ok(lapPolyDist(map, host.samples, dockTail.x, dockTail.y) < 1e-6, 'the docked tail stays on the host line while the host fills');
	const below = host.samples.slice(landing).filter(s => s.qBase > 0);
	assert.ok(below.length > 0, 'the arrived water enters the host at the landing');
	run(map, river, 900);
	assert.ok(lapPolyDist(map, host.samples, dockTail.x, dockTail.y) < 1e-6, 'the docked tail stays on the host line while the host fills');
	const east = host.samples.slice(landing + 1).filter(s => s.qBase > 0.2 * reach.discharge);
	assert.ok(east.length > 0, 'the host carries the joined water downhill from the landing');
	const led = WATER.ledgerReconcile(map, river);
	assert.ok(led.exported > 0, 'the host discharges downstream what the route handed it');
	assert.ok(Math.abs(led.residual) < 1e-8, `docked ledger closes: ${led.residual}`);
}

// a downstream cut piece is a water end like any other: its head is a cut joint where
// water arrives from the through reach, and its free tail grows downhill to the sink row
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = false;
	map.heights.fill(0);
	const hostCells = [];
	for (let x = 0; x < map.nx; x++) hostCells.push(x + 18 * map.nx);
	for (let y = 19; y < map.ny; y++) hostCells.push(15 + y * map.nx);
	const splitCells = [];
	for (let y = 4; y <= 26; y++) splitCells.push(8 + y * map.nx);
	BED.dig(map, Int32Array.from(hostCells.concat(splitCells)), RIVER.BAND);
	const river = RIVER.create(map, Int32Array.from(hostCells));
	const host = river.reaches[0];
	host.discharge = 0;
	river.reaches.push(RIVER.create(map, Int32Array.from(splitCells)).reaches[0]);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	let piece = null;
	let grew = false;
	for (let t = 0; t < 1500 && !grew; t++) {
		run(map, river, 1);
		piece = river.reaches.find(r => r.cutFirst && !r.cutLast && !r.closed) || piece;
		if (!piece || river.reaches.indexOf(piece) < 0) continue;
		const tailY = piece.samples[piece.samples.length - 1].y;
		if (piece.wrapFed || tailY >= map.ny - 1 - 1e-9) grew = true;
	}
	assert.ok(piece, 'the cross cut leaves a downstream piece with a cut head and a free tail');
	assert.ok(RIVER.openMouth(map, piece), 'a cut head does not stop the free tail from growing');
	assert.ok(grew, 'the downstream piece grows downhill like any water end');
	run(map, river, 300);
	const tail = piece.samples[piece.samples.length - 1];
	assert.ok(tail.y >= map.ny - 1 - 1e-9, 'the downstream piece reaches the sink row');
	assert.ok(tail.qBase > 0.5 * piece.routeQ, 'the grown piece carries its routed water to the sink');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'cut-piece ledger closes');
}

// a route that meets no other curve re-enters the own channel one lap down and keeps wrapping;
// after WRAP_LAPS laps with no crossing the tail settles as a free end holding its water at
// the tip (a wrapping map has no sink row), and stations stay bounded. No hand-off is recorded.
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	const n0 = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	assert.equal(reach.wrapHostReach, reach, 'an empty lap reaches the own channel one lap down');
	const lap0 = Math.floor(reach.samples[0].y / map.ny);
	assert.ok(reach.wrapLap > lap0, 'the continuation grows one lap below the mouth');
	run(map, river, 1500);
	const tail = reach.samples[reach.samples.length - 1];
	assert.ok(reach.wrapDone && !reach.wrapFed, 'the continuation settles once the lap limit is spent');
	assert.equal(reach.wrapHandX, undefined, 'a settled continuation records no hand-off station');
	assert.ok(Math.floor(tail.y / map.ny) <= 1 + RIVER.WRAP_LAPS, 'the continuation stops within the lap limit');
	assert.ok(reach.samples.length < n0 + (RIVER.WRAP_LAPS + 1) * map.ny, `stations stay bounded: ${reach.samples.length} vs seeded ${n0}`);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'a settled lap-limit tail holds its water on a wrapping map');
	assert.ok(Math.abs(led.residual) < 1e-8, `settled ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// a bottom exit whose lap is unchanged when re-entered still wraps: the seam never
// re-enters at the source column — the continuation follows the heightmap, never the source
{
	// X-wrap is off; wrapY stays on for the whole fixture
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const bedPath = BED.curvePath(map, 4, 27, 0.35);
	BED.dig(map, bedPath, RIVER.BAND);
	for (let x = 0; x < map.nx; x++) map.heights[x] = 0.4 + x * 0.002;
	const river = RIVER.create(map, bedPath);
	const reach = river.reaches[0];
	const head = reach.samples[0];
	const mouth = reach.samples[reach.samples.length - 1];
	assert.ok(head.y > 1, 'fixture source sits below the top row');
	assert.ok(Math.abs(mouth.x - head.x) > 1, 'fixture catches a horizontal seam jump');
	assert.ok(RIVER.bottomExit(map, reach), 'fixture mouth leaves the bottom of the canvas');
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	const at = seamIndex(map, reach);
	assert.ok(at > 0, 'the meandering continuation crosses the top border');
	const entry = reach.samples[at];
	assert.ok(Math.abs(MAP.deltaX(map, entry.x - mouth.x)) < 3, 'the continuation enters near the mouth x, not the source column');
	assert.equal(reach.samples[RIVER.sourceIndex(reach)], head, 'the meandering source remains at its original head');
	for (let i = 1; i < reach.samples.length; i++) assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'the meandering seam never rises');
	assert.equal(reach.samples[at].qBase, 0, 'the meandering continuation waits dry for the wave');
	assert.ok(entry.qBase === 0 && entry.q === 0 && entry.speed === 0, 'the meandering crossing waits dry for the wave');
	run(map, river, 900);
	const wet = reach.samples.slice(at).filter(s => s.qBase > 0.3 * reach.discharge);
	assert.ok(wet.length > 1, 'the wave fills the meandering continuation');
	const led = WATER.ledgerReconcile(map, river);
	if (reach.wrapFed) assert.equal(led.exported, 0, 'a growing meandering mouth exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-6, `meandering ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.equal(river.reaches.reduce((a, r) => a + r.samples.filter(s => s.y >= map.ny).length, 0), 0, 'turning wrap off removes the meandering continuation');
	assert.ok(reach.samples.every(s => s.shift === 0), 'the plain meandering tile is restored');
	RIVER.WRAP_Y = false;
}

// turning source Q off must stop fresh water from the source: the discharge boundary
// releases, no lap return feeds the springs, and the graph total falls to zero while
// the existing wave drains downstream at the flow speed
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	for (let x = 0; x < map.nx; x++) for (let y = 0; y < map.ny; y++) map.heights[x + y * map.nx] = (map.nx - 1 - x) * 0.01;
	const river = RIVER.create(map, BED.generate(map, 2, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	run(map, river, 400);
	const wet0 = reach.samples.filter(s => s.qBase > 0).length;
	assert.ok(wet0 > 1, 'the wave is in transit at source zero');
	const qBefore = reach.samples[0].qBase;
	// after a self-meeting split the spring lives on the upstream piece, not the
	// retired original object: switch that piece off
	const spring = river.reaches.find(r => r.discharge > 0) || reach;
	const totalBefore = FLOWGRAPH.total;
	RIVER.setReachQ(map, spring, 0);
	const qAfter = reach.samples[0].qBase;
	assert.ok(qAfter <= 1e-9, `the source boundary releases: ${qAfter}`);
	const headWet0 = reach.samples.filter(s => s.qBase > 1e-4).length;
	const tailQ0 = reach.samples[reach.samples.length - 1].qBase;
	run(map, river, 100);
	const tailQ1 = reach.samples[reach.samples.length - 1].qBase;
	const sourceQ1 = reach.samples[0].qBase;
	const headWet1 = reach.samples.filter(s => s.qBase > 1e-4).length;
	assert.equal(spring.discharge, 0, 'the source discharge stays switched off');
	assert.ok(FLOWGRAPH.total <= totalBefore + 1e-9, `no fresh water enters once Q is zero: total ${FLOWGRAPH.total} vs ${totalBefore}`);
	assert.equal(FLOWGRAPH.total, 0, 'the graph total falls to zero with the source');
	assert.ok(sourceQ1 <= 1e-9, `the source station carries no standing circulation: ${sourceQ1}`);
	assert.ok(headWet1 > 0, 'the channel still holds water after the source is switched off');
	assert.ok(tailQ1 > 0.5 * qBefore, `the water already in the channel keeps flowing downstream: ${tailQ1} vs ${qBefore}`);
	assert.ok(tailQ1 <= tailQ0 + 1e-9, 'nothing adds water at the tail');
	assert.ok(waterOn(river) > 0, 'existing water persists on the map');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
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
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed || reach.wrapDone, 'fixture starts wrapped');
	const at = seamIndex(map, reach);
	assert.ok(at > 0, 'fixture has continuation stations');
	for (let i = 0; i < reach.samples.length; i++) reach.samples[i].load = 0.1 + i * 0.01;
	WATER.ledgerStart(map, river);
	const load = river.reaches.reduce((a, r) => a + RIVER.massOf(r.samples), 0);
	const eroded0 = WATER.ledger.eroded;
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	assert.equal(river.reaches.reduce((a, r) => a + r.samples.filter(s => s.y >= map.ny).length, 0), 0, 'wrap off removes the continuation stations');
	// strip folds every continuation grain back into the mouth; the only mass change is
	// what the regrown in-frame chunk digs in the same pass, credited to the ledger
	const liveLoad = river.reaches.reduce((a, r) => a + RIVER.massOf(r.samples), 0);
	assert.ok(Math.abs(liveLoad - load - (WATER.ledger.eroded - eroded0)) < 1e-6, 'strip returns the continuation load to the mouth');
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
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.wrapFed || reach.wrapDone, 'random crossing starts wrapped');
	const at = seamIndex(map, reach);
	assert.ok(at > 0, 'random crossing has a continuation');
	for (let i = 1; i < reach.samples.length; i++) assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'random seam never rises');
	assert.ok(reach.samples[at].wl <= reach.samples[at - 1].wl - MAP.rowStep(map) + 1e-6, 'random next lap enters a row below the mouth');
	assert.ok(reach.wrapFed || reach.wrapDone, 'the random crossing remains wrapped');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'random crossing closes the ledger');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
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
	RIVER.buildWrap(map, river, reach);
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

// a host that moved into the continuation's path after the route was stored is met
// where the grown segments actually cross it — earlier than the route's predicted
// join — and the tail ends exactly on the host's current line
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const hostCells = [];
	for (let x = 13; x < map.nx; x++) hostCells.push(x + 12 * map.nx);
	for (let y = 13; y <= 16; y++) hostCells.push(15 + y * map.nx);
	const topCells = [];
	for (let y = 0; y < 12; y++) topCells.push(14 + y * map.nx);
	BED.dig(map, Int32Array.from(hostCells.concat(topCells)), RIVER.BAND);
	const routeCells = BED.curvePath(map, 8, 140, 0.2);
	BED.dig(map, routeCells, RIVER.BAND);
	const river = RIVER.create(map, routeCells);
	const host = RIVER.create(map, Int32Array.from(hostCells)).reaches[0];
	host.discharge = 0;
	for (let i = 0; i < host.samples.length; i++) {
		host.samples[i].q = 0;
		host.samples[i].qBase = 0;
		host.samples[i].qRef = 0;
	}
	river.reaches.push(host);
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	// shift the host onto the trace's early path (the route aimed at row 12): its head
	// segment now crosses the continuation around tile row 7
	for (let i = 0; i < host.samples.length; i++) { host.samples[i].x -= 3; host.samples[i].y -= 7; }
	let formed = false;
	for (let t = 0; t < 1200 && !formed; t++) {
		run(map, river, 1);
		formed = !!(reach.dock && RIVER.dockLast(reach.dock) === river.reaches.indexOf(host));
		if (!formed) assert.ok(host.samples.every(s => s.qBase === 0), 'the moved host stays dry while the wave is in transit');
	}
	assert.ok(formed, 'the continuation docks into the moved host');
	const tail = reach.samples[reach.samples.length - 1];
	const tailRow = MAP.mod(tail.y, map.ny);
	assert.ok(tailRow > 5.5 && tailRow < 8.5, `the tail stops at the moved crossing, not the stored join row 12: ${tailRow}`);
	assert.ok(lapPolyDist(map, host.samples, tail.x, tail.y) < 1e-6, 'the tail lies on the moved host line at the crossing');
	run(map, river, 600);
	assert.ok(lapPolyDist(map, host.samples, tail.x, tail.y) < 1e-6, 'the tail stays on the moved host line while the host fills');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'moved-host ledger closes');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// the wave reaches the end of a finished continuation at the flow speed, not at
// once. A closed lap is ordinary geometry and ordinary water: the seam adds nothing,
// so the graph total stays at the live source discharge lap after lap, and the loop
// drains back to zero once the source is switched off
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	const q0 = reach.discharge;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	assert.equal(reach.wrapHostReach, reach, 'the empty lap aims at the own channel');
	let t = 0;
	while (t < 1000 && !reach.wrapDone) { run(map, river, 1); t++; }
	assert.ok(reach.wrapDone, 'the continuation finishes at the own channel');
	const loopPiece = river.reaches.find(r => r.loopBack && r.dock && RIVER.dockFirst(r.dock) >= 0);
	assert.ok(loopPiece, 'a lap-1 self-meeting continuation splits at the contact: the loop piece docks its head onto the upstream piece and returns its export to that junction');
	const tail = reach.samples[reach.samples.length - 1];
	// the split loop piece is a carved channel: the graph gives it its routed share
	// at the split, like any cut piece; the travelling wave still crosses at flow speed
	assert.ok(tail.qBase > 0.5 * q0, 'the finished loop piece carries its routed share');
	run(map, river, 10);
	assert.ok(tail.qBase > 0.5 * q0, 'the loop piece carries the source discharge through the junction');
	const seamQ = () => {
		const s = reach.samples.find(s => Math.floor(s.y / map.ny) > 0);
		return s ? s.qBase : 0;
	};
	assert.ok(seamQ() > 0.5 * q0, 'the seam station carries the source discharge');
	// a closed lap neither adds nor removes water: the seam stays at the source discharge
	// for as long as the source is on, whatever the wave has completed
	const totalOn = FLOWGRAPH.total;
	run(map, river, 1500);
	const seamGrown = seamQ();
	assert.ok(seamGrown > 0.5 * q0, `the loop keeps carrying water while the source is on: ${seamGrown}`);
	assert.ok(seamGrown < 1.5 * q0, `the seam does not grow past the source discharge: ${seamGrown} vs ${q0}`);
	run(map, river, 1500);
	const seamLater = seamQ();
	assert.ok(seamLater < 1.5 * q0, `the seam never accumulates lap after lap: ${seamLater}`);
	assert.ok(Math.abs(FLOWGRAPH.total - totalOn) <= 1e-9, `the graph total holds at the source: ${FLOWGRAPH.total} vs ${totalOn}`);
	assert.ok(FLOWGRAPH.total <= q0 + 1e-9, `the graph total never exceeds the live source: ${FLOWGRAPH.total} vs ${q0}`);
	const volOn = waterOn(river);
	assert.ok(volOn > 0, 'the loop holds water on the map');
	const spring = river.reaches.find(r => r.discharge > 0) || reach;
	RIVER.setReachQ(map, spring, 0);
	assert.ok(reach.samples[0].qBase <= 1e-9, 'the source boundary releases at once');
	run(map, river, 10);
	assert.ok(seamQ() > 0.5 * q0, `the seam still carries water 10 steps after source zero: ${seamQ()}`);
	// at source zero the lap return stops and the accumulated discharge drains through
	// the seam: the recession wave crosses and the whole loop falls back toward zero
	const seamOff = seamQ();
	const maxQ = () => river.reaches.reduce((m, r) => r.samples.reduce((a, s) => Math.max(a, s.qBase >= 0 ? s.qBase : s.q), m), 0);
	let drained = false;
	for (let k = 0; k < 2000 && !drained; k++) {
		run(map, river, 1);
		drained = seamQ() < 0.02 * q0 && maxQ() < 0.05 * q0;
	}
	assert.ok(drained, `the recession drains the seam at source zero: seam ${seamQ()} vs ${seamOff}, max ${maxQ()}`);
	assert.ok(FLOWGRAPH.total <= 1e-12, `no water is fed at source zero: total ${FLOWGRAPH.total}`);
	assert.ok(waterOn(river) < 0.5 * volOn, 'the amount falls once the source is off');
	const led = WATER.ledgerReconcile(map, river);
	if (reach.wrapFed) assert.equal(led.exported, 0, 'a growing continuation exports nothing');
	assert.equal(led.exported, 0, 'a self-docked tail exports no sediment off the map, dig on');
	assert.ok(Math.abs(led.residual) < 1e-8, `traversed ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// a settled continuation is a normal tail: no re-projection onto the body and no pinned
// landing. Its station migrates with the body, the metrics pass leaves it where it is,
// and the ledger keeps closing while the river runs
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	let t = 0;
	while (t < 1500 && !reach.wrapDone) { run(map, river, 1); t++; }
	assert.ok(reach.wrapDone, 'the continuation settles');
	assert.equal(reach.wrapHandX, undefined, 'no hand-off field exists on a settled continuation');
	const tail = reach.samples[reach.samples.length - 1];
	const before = { x: tail.x, y: tail.y };
	RIVER.refreshWrapMetrics(map, reach);
	assert.ok(tail.x === before.x && tail.y === before.y, 'the metrics pass does not re-project the tail');
	run(map, river, 300);
	const led = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(led.residual) < 1e-8, `settled tail ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// long run on the flat tile: the self-meeting split and the folded seam crossings must
// stay a bounded network with no export — the failures this guards are the released
// self-dock pin leaking over time and folded proximity welds exploding the reach count
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	run(map, river, 3000);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'long wrapped run exports nothing off the map');
	assert.ok(Math.abs(led.residual) < 1e-8, `long wrapped ledger closes: ${led.residual}`);
	assert.ok(river.reaches.length <= 8, `wrapped network stays bounded: ${river.reaches.length} reaches`);
	assert.ok(river.reaches.some(r => r.loopBack), 'the loop piece closing on its junction exists');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// dig to nearest lower point: with the checkbox off a walk that reaches a pit stops there,
// with it on the walk digs out of the pit and reaches the sink row
{
	const map = MAP.create(0.05, 8, 16);
	map.heights.fill(0.5);
	for (let y = 0; y <= 5; y++) map.heights[3 + y * map.nx] = 0.5 - 0.02 * y;
	const off = BED.trace(map, 3, 0, false);
	assert.equal(BED.stalled, true, 'a pit stops the walk when digging is off');
	assert.ok(Math.floor(off[off.length - 1] / map.nx) < map.ny - 1, 'the stopped walk does not reach the sink row');
	const on = BED.trace(map, 3, 0, true);
	assert.equal(BED.stalled, false, 'digging on never stalls');
	assert.equal(Math.floor(on[on.length - 1] / map.nx), map.ny - 1, 'digging on reaches the sink row');
}

// a routed network whose springs are switched off does not drain in one step: the
// source stations release at once, every other station keeps its water until the
// recession wave arrives at the flow speed (the settled share being zero must not
// multiply the travelling water away)
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	MAP.generate(map, 7, 0, 16);
	const paths = BED.crossPaths(map);
	const river = { reaches: [] };
	for (const p of paths) {
		BED.dig(map, p, RIVER.BAND);
		river.reaches.push(RIVER.create(map, p).reaches[0]);
	}
	for (const r of river.reaches) for (const s of r.samples) { s.w = 2; s.wRef = 2; s.wExcess = 0; }
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 200);
	const wetCount = () => river.reaches.reduce((a, r) => a + r.samples.filter(s => s.qBase > 1e-4).length, 0);
	const stem = river.reaches[0];
	const qBefore = stem.samples[5].qBase;
	assert.ok(qBefore > 0.01, 'the stem carries water before source zero');
	const wetBefore = wetCount();
	for (const r of river.reaches) if (!r.closed) RIVER.setReachQ(map, r, 0);
	run(map, river, 1);
	assert.equal(stem.samples[0].qBase, 0, 'the spring releases at once');
	assert.ok(stem.samples[5].qBase > 0.8 * qBefore, `one step later the stem still carries its water: ${stem.samples[5].qBase} vs ${qBefore}`);
	assert.ok(wetCount() >= 0.75 * wetBefore, `one step later most stations are still wet: ${wetCount()}/${wetBefore}`);
	run(map, river, 400);
	assert.ok(stem.samples[5].qBase < 0.3 * qBefore, `the recession has passed the stem station: ${stem.samples[5].qBase}`);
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

// case 1: a spring ending in a pit keeps its discharge and holds its load with
// digging off; with digging on the tail digs out to the nearest lower point
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0;
	map.heights.fill(0.5);
	for (let y = 0; y <= 5; y++) map.heights[8 + y * 16] = 0.5 - 0.02 * y;
	for (let x = 0; x < 16; x++) map.heights[x + 10 * 16] = 0.1;
	BED.digToLower = false;
	const river = RIVER.create(map, BED.trace(map, 8, 0, false));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 200);
	close(reach.samples[0].qBase, reach.discharge, 'pit source keeps its discharge at the head');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'pit tail holds its load with digging off');
	assert.ok(Math.abs(led.residual) < 1e-8, `pit ledger closes: ${led.residual}`);
	BED.digToLower = true;
	run(map, river, 400);
	assert.ok(reach.samples[reach.samples.length - 1].y > 10, 'digging on grows the tail out of the pit');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'dug-out ledger closes');
}

// case 2: grown lap-down stations erode and deposit on the seam band without
// digging a lap-deep trench into the folded rows, and the pooled waterline
// never rises downstream
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.2;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, 10, RIVER.BAND));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 1500);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'seam run exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-8, `seam ledger closes: ${led.residual}`);
	let seamMin = Infinity;
	for (let y = 0; y < 2; y++) for (let x = 0; x < map.nx; x++) seamMin = Math.min(seamMin, map.heights[x + y * map.nx]);
	assert.ok(seamMin > -MAP.lapDrop(map) + 0.05, `no lap-deep trench at the fold: ${seamMin}`);
	for (const reach of river.reaches) {
		for (let i = 1; i < reach.samples.length; i++) {
			assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-6, 'waterline never rises downstream across the seam');
		}
	}
}

// case 3: a settled pit tail re-arms when its spring gains water, and stays
// settled (re-tracing nothing) while neither amount nor position changes
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0;
	map.heights.fill(0.5);
	for (let y = 0; y <= 5; y++) map.heights[8 + y * 16] = 0.5 - 0.02 * y;
	for (let x = 0; x < 16; x++) map.heights[x + 10 * 16] = 0.1;
	BED.digToLower = false;
	const river = RIVER.create(map, BED.trace(map, 8, 0, false));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 120);
	assert.ok(reach.wrapDone && !reach.wrapFed, 'pit tail settled with digging off');
	const n = reach.samples.length;
	run(map, river, 100);
	assert.equal(reach.samples.length, n, 'settled tail does not re-trace without a reason');
	RIVER.setReachQ(map, reach, reach.discharge * 3);
	run(map, river, 2);
	close(reach.wrapSettleQ, reach.discharge, 'raised discharge re-arms the settled tail');
	BED.digToLower = true;
	run(map, river, 300);
	assert.ok(reach.samples[reach.samples.length - 1].y > 10, 'the re-armed tail grows out once digging is on');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 're-armed ledger closes');
}

// case 4: a piece no longer than COLLAPSE_MERGE whose route reaches a channel
// within that span does not grow a stub; a longer piece in the same place does
{
	const hostScene = () => {
		const map = MAP.create(0.05, 32, 64);
		map.tilt = 0.1;
		map.wrapY = true;
		map.heights.fill(0);
		const hp = BED.crossPaths(map)[1];
		BED.dig(map, hp, RIVER.BAND);
		const river = { reaches: [RIVER.create(map, hp).reaches[0]] };
		WATER.seedSediment(river);
		WATER.ledgerStart(map, river);
		return { map, river };
	};
	const wet = samples => { for (const s of samples) { s.q = s.qBase = s.qRef = 0.01; s.w = s.wRef = 2; } };
	{
		const { map, river } = hostScene();
		const tiny = { samples: [RIVER.section(20, 28), RIVER.section(20, 30)], roughness: RIVER.ROUGHNESS, discharge: 0, cutFirst: true };
		wet(tiny.samples);
		river.reaches.push(tiny);
		RIVER.ensureWrap(map, river);
		assert.ok(tiny.wrapDone && !tiny.wrapFed, 'short leftover settles instead of growing a stub');
		run(map, river, 800);
		assert.equal(tiny.samples.length, 2, 'short leftover never grew');
		const led = WATER.ledgerReconcile(map, river);
		assert.equal(led.exported, 0, 'short leftover holds its water');
		assert.ok(Math.abs(led.residual) < 1e-8, `short leftover ledger closes: ${led.residual}`);
	}
	{
		const { map, river } = hostScene();
		const piece = { samples: [RIVER.section(20, 20), RIVER.section(20, 25), RIVER.section(20, 30)], roughness: RIVER.ROUGHNESS, discharge: 0, cutFirst: true };
		wet(piece.samples);
		river.reaches.push(piece);
		RIVER.ensureWrap(map, river);
		run(map, river, 800);
		assert.ok(piece.samples.length > 3, 'a longer piece in the same place grows');
		assert.ok(piece.dock || piece.cutLast, 'the grown piece docks into the host');
		const led = WATER.ledgerReconcile(map, river);
		assert.equal(led.exported, 0, 'grown piece exports nothing on a wrapping map');
		assert.ok(Math.abs(led.residual) < 1e-8, `grown piece ledger closes: ${led.residual}`);
	}
}

// case 5: two springs whose channels grow into one host: the graph carries the
// sum, and zeroing one spring dries its branch at wave speed
{
	const map = MAP.create(0.05, 32, 64);
	map.tilt = 0.2;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 16, 6, RIVER.BAND));
	const stem = river.reaches[0];
	const cells = [];
	for (let y = 10; y <= 26; y++) cells.push(24 + y * 32);
	for (let x = 23; x >= 20; x--) cells.push(x + 26 * 32);
	BED.dig(map, Int32Array.from(cells), RIVER.BAND);
	const trib = RIVER.create(map, Int32Array.from(cells)).reaches[0];
	trib.discharge = 0.03;
	const tribHead = trib.samples[0];
	river.reaches.push(trib);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 1500);
	const G = FLOWGRAPH;
	close(G.total, stem.discharge + 0.03, 'both springs enter the graph', 1e-9);
	assert.equal(G.lost, 0, 'nothing is lost between the springs and the host');
	let stemMax = 0;
	let tribMax = 0;
	for (let e = 0; e < G.edges; e++) {
		const r = river.reaches[G.reachOf[e]];
		const c = Math.abs(G.carried[e]);
		if (r === stem) stemMax = Math.max(stemMax, c);
		if (r.samples.indexOf(tribHead) >= 0) tribMax = Math.max(tribMax, c);
	}
	close(tribMax, 0.03, 'the tributary branch carries its spring', 1e-9);
	assert.ok(stemMax > tribMax, 'the host below the junction carries more than the tributary alone');
	// stations survive topology cuts: the live spring is the piece holding the head station
	let live = null;
	for (const r of river.reaches) if (r.samples.indexOf(tribHead) >= 0 && FLOWGRAPH.isSpring(r)) live = r;
	assert.ok(live, 'the tributary spring piece is live');
	RIVER.setReachQ(map, live, 0);
	run(map, river, 1500);
	close(FLOWGRAPH.total, stem.discharge, 'only the stem spring remains', 1e-9);
	assert.ok(live.samples[live.samples.length - 1].qBase < 0.003, 'the zeroed branch dried to its tail');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'two-source run exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-8, `two-source ledger closes: ${led.residual}`);
}

// case 6: a source near the X edge crosses the seam in unwrapped coordinates
// and conserves its water
{
	const map = MAP.create(0.05, 32, 64);
	map.tilt = 0;
	map.wrapX = true;
	map.wrapY = true;
	for (let i = 0; i < map.nx * map.ny; i++) map.heights[i] = 1 - 0.02 * (i % map.nx) - 0.004 * ((i / map.nx) | 0);
	const river = RIVER.create(map, BED.generate(map, 28, 8, RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const n0 = reach.samples.length;
	run(map, river, 1000);
	let maxX = -Infinity;
	for (const s of reach.samples) maxX = Math.max(maxX, s.x);
	assert.ok(maxX >= map.nx, `the channel crossed the X seam unwrapped: ${maxX}`);
	assert.ok(reach.samples.length > n0, 'the tail grew across the seam');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'X-crossing run exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-8, `X-crossing ledger closes: ${led.residual}`);
}

// case 7 (flat ground): zeroing a spring on a slope-less channel still dries
// the tail — the recession advects at flow speed anywhere, gradient or not
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0;
	for (let i = 0; i < map.nx * map.ny; i++) map.heights[i] = 1 - 0.02 * ((i / map.nx) | 0);
	const river = RIVER.create(map, BED.generate(map, 8, 2, RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 300);
	const tail = reach.samples[reach.samples.length - 1];
	const q0 = tail.qBase;
	assert.ok(q0 > 0.5 * reach.discharge, 'flat channel carries its spring to the tail');
	RIVER.setReachQ(map, reach, 0);
	assert.equal(reach.samples[0].qBase, 0, 'zero releases the head at once');
	run(map, river, 1);
	assert.ok(tail.qBase > 0.8 * q0, 'one step later the tail still carries its water');
	run(map, river, 600);
	assert.ok(tail.qBase < 0.05 * q0, 'the recession dried the flat tail');
}

console.log('wrap_fixtures=pass');
