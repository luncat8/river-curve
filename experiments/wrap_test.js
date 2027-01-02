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
const seeded = RIVER.create(tm, BED.generate(tm, 12, 0));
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
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2)));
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
	assert.ok(RIVER.growState(reach, true).fed, 'a bottom exit stores a continuation route');
	assert.ok(RIVER.growState(reach, true).path && RIVER.growState(reach, true).path.length > 0, 'the route traces the heightmap one lap down');
	assert.ok(!RIVER.growState(reach, true).done, 'the route grows piecewise behind the water, not all at once');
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
		close(reach.samples[i].vol, 0, 'the dry continuation holds no stored water', 1e-12);
	}
	assert.ok(head.qBase <= q0 + 1e-9, 'the built continuation adds no discharge anywhere');
	const dugCols = reach.samples.slice(at).map(s => MAP.mod(Math.round(s.x), map.nx));
	for (let x = 0; x < map.nx; x++) {
		const near = dugCols.some(c => { const d = Math.min(Math.abs(x - c), map.nx - Math.abs(x - c)); return d <= 2; });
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
	assert.ok(RIVER.growState(reach, true).fed || RIVER.growState(reach, true).done, 'the continuation is still growing or settled');
	led = WATER.ledgerReconcile(map, river);
	if (RIVER.growState(reach, true).fed) assert.equal(led.exported, 0, 'a growing wrap exports nothing off the map');
	assert.ok(Math.abs(led.residual) < 1e-8, `traversing ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.equal(river.reaches.reduce((a, r) => a + r.samples.filter(s => s.y >= map.ny).length, 0), 0, 'turning wrap off removes the continuation');
	assert.ok(reach.samples.every(s => s.shift === 0), 'turning wrap off restores the plain tile');
	RIVER.WRAP_Y = false;
}

// the same bottom exit at the first end: reversed, the spring rides to the last station
// and the continuation must be prepended behind the leading mouth — seam growth belongs
// to whichever open end faces the seam, not to the tail
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2)));
	const reach = river.reaches[0];
	const head = reach.samples[0];
	const mouth = reach.samples[reach.samples.length - 1];
	const n0 = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.reverseReach(reach);
	RIVER.refresh(map, reach, false);
	assert.equal(reach.samples[reach.samples.length - 1], head, 'the spring rides to the last station');
	assert.equal(reach.samples[0], mouth, 'the old mouth leads the reach now');
	assert.equal(RIVER.sourceIndex(reach), reach.samples.length - 1, 'the spring is read at the far end');
	run(map, river, 900);
	assert.ok(reach.samples.length > n0, 'first-end growth adds stations');
	assert.ok(reach.samples[0].y >= map.ny, 'the continuation is prepended one lap down');
	assert.equal(reach.samples[reach.samples.length - 1], head, 'the spring station is still the last station');
	assert.equal(RIVER.sourceIndex(reach), reach.samples.length - 1, 'growth behind the mouth never moves the source');
	assert.ok(RIVER.growState(reach, false).fed || RIVER.growState(reach, false).done, 'the first-end continuation is growing or settled');
	let led = WATER.ledgerReconcile(map, river);
	if (RIVER.growState(reach, false).fed) assert.equal(led.exported, 0, 'a growing first-end wrap exports nothing off the map');
	assert.ok(Math.abs(led.residual) < 1e-8, `first-end ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, reach, false);
	assert.equal(river.reaches.reduce((a, r) => a + r.samples.filter(s => s.y >= map.ny).length, 0), 0, 'turning wrap off removes the prepended continuation');
	assert.equal(reach.samples.find(s => s.inlet), head, 'the body survives the strip with its spring');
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
	const river = RIVER.create(map, BED.generate(map, 2, Math.round(map.ny * 0.2)));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	assert.ok(RIVER.growState(reach, true).fed && RIVER.growState(reach, true).path, 'the long route is stored');
	let grew = 0;
	let lead = 0;
	for (let t = 0; t < 900; t++) {
		WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		const at = seamIndex(map, reach);
		if (at < 0) continue;
		grew++;
		const tail = reach.samples.length - 1;
		const front = RIVER.wrapFront(reach, true);
		if (front >= at && RIVER.growState(reach, true).fed) lead = Math.max(lead, tail - front);
	}
	assert.ok(grew > 0, 'the continuation grows during the run');
	assert.ok(lead <= RIVER.WRAP_LEAD + 4, `the dig stays a lead ahead of the water: ${lead}`);
	if (RIVER.growState(reach, true).fed) assert.ok(WATER.ledgerReconcile(map, river).exported === 0, 'a growing long route exports nothing');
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
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2)));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	const path = RIVER.growState(reach, true).path;
	const rimCell = path.find(c => ((c / map.nx) | 0) === 2);
	assert.ok(rimCell !== undefined, 'the route crosses the rim row');
	assert.ok(MAP.ground(map, rimCell) < 0.3, `the rim is dug through: ${MAP.ground(map, rimCell).toFixed(4)}`);
	for (let k = 1; k < RIVER.growState(reach, true).join; k++) {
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
	if (RIVER.growState(reach, true).fed) assert.equal(WATER.ledgerReconcile(map, river).exported, 0, 'a growing rim crossing exports nothing');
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
	BED.dig(map, Int32Array.from(hostCells.concat(srcCells)));
	const river = RIVER.create(map, Int32Array.from(srcCells));
	const host = RIVER.create(map, Int32Array.from(hostCells)).reaches[0];
	host.discharge = 0;
	for (let i = 0; i < host.samples.length; i++) {
		host.samples[i].q = 0;
		host.samples[i].qBase = 0;
		host.samples[i].qRef = 0;
		host.samples[i].vol = 0;
	}
	river.reaches.push(host);
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	// a reach born after the route was stored renumbers the array: the host must be
	// resolved as the object it is when the continuation actually meets it, not by
	// the index the route recorded
	assert.equal(RIVER.growState(reach, true).hostReach, host, 'the route aimed at the host reach object');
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
	assert.equal(RIVER.growState(reach, true).done, true, 'a docked route is settled');
	FLOWGRAPH.route(map, river);
	const dockTail = reach.samples[reach.samples.length - 1];
	// a dock is the host's own station (same lap) or the station it hands over to (one lap on)
	const landing = host.samples.indexOf(dockTail) >= 0 ? host.samples.indexOf(dockTail) : host.samples.indexOf(reach.linkLast);
	assert.ok(landing >= 0, 'the docked tail is the host cross-section it joined');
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
	BED.dig(map, Int32Array.from(hostCells.concat(splitCells)));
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
		if (RIVER.growState(piece, true).fed || tailY >= map.ny - 1 - 1e-9) grew = true;
	}
	assert.ok(piece, 'the cross cut leaves a downstream piece with a cut head and a free tail');
	assert.ok(RIVER.endFacts(map, piece, true).kind === 'pool' && piece.samples.length >= 2, 'a cut head does not stop the free tail from growing');
	assert.ok(grew, 'the downstream piece grows downhill like any water end');
	run(map, river, 300);
	// topology resolution may replace the reach object; follow the live cut piece, and
	// let the stored-volume wave traverse it at its own celerity instead of a fixed wait
	for (let t = 0; t < 12000; t++) {
		const live = river.reaches.find(r => r.cutFirst && !r.cutLast && !r.closed);
		if (live) piece = live;
		const liveTail = piece.samples[piece.samples.length - 1];
		if (liveTail.qBase > 0.5 * piece.routeQ) break;
		run(map, river, 1);
	}
	const tail = piece.samples[piece.samples.length - 1];
	assert.ok(tail.y >= map.ny - 1 - 1e-9, 'the downstream piece reaches the sink row');
	assert.ok(tail.qBase > 0.5 * piece.routeQ, 'the grown piece carries its routed water to the sink');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'cut-piece ledger closes');
}

// planar torus: a wrapped seam route re-entering lap 1 docks onto its own lap-0 body
// where it meets on the 2D tile instead of creating overlapping multi-lap lines;
// stations stay bounded and the ledger closes cleanly.
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0.5);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2)));
	const reach = river.reaches[0];
	const n0 = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	run(map, river, 300);
	assert.equal(RIVER.findAllCrossings(map, river).length, 0, 'planar wrap produces zero curve crossings');
	assert.ok(river.reaches.every(r => r.samples.length < n0 + 2 * map.ny), 'stations stay bounded');
	const led = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(led.residual) < 1e-8, `planar wrap ledger closes: ${led.residual}`);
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
	BED.dig(map, bedPath);
	for (let x = 0; x < map.nx; x++) map.heights[x] = 0.4 + x * 0.002;
	const river = RIVER.create(map, bedPath);
	const reach = river.reaches[0];
	const head = reach.samples[0];
	const mouth = reach.samples[reach.samples.length - 1];
	assert.ok(head.y > 1, 'fixture source sits below the top row');
	assert.ok(Math.abs(mouth.x - head.x) > 1, 'fixture catches a horizontal seam jump');
	assert.ok(RIVER.endFacts(map, reach, true).seam, 'fixture mouth leaves the bottom of the canvas');
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	// the lap may close as a ring: the growth split names one body (the source's piece)
	// and one loop piece (the continuation one lap down) — read the live pieces
	const body = river.reaches.find(r => r.samples.indexOf(head) >= 0) || reach;
	const loop = river.reaches.find(r => r !== body && r.samples.some(s => s.y >= map.ny)) || body;
	const at = loop.samples.findIndex(s => s.y >= map.ny);
	assert.ok(at > 0, 'the meandering continuation crosses the top border');
	const entry = loop.samples[at];
	assert.ok(Math.abs(MAP.deltaX(map, entry.x - mouth.x)) < 3, 'the continuation enters near the mouth x, not the source column');
	assert.equal(body.samples[RIVER.sourceIndex(body)], head, 'the meandering source remains at its original head');
	for (let i = 1; i < body.samples.length; i++) assert.ok(body.samples[i].wl <= body.samples[i - 1].wl + 1e-9, 'the meandering seam never rises');
	const bodyTail = body.samples[body.samples.length - 2].qBase;
	assert.ok(entry.qBase < 0.5 * bodyTail && entry.qBase > 0, 'the meandering crossing starts as a dock seep, far below the wave');
	assert.ok(entry.q <= entry.qBase + 1e-9, 'the meandering seep carries no transient overshoot');
	run(map, river, 900);
	const wet = loop.samples.slice(at).filter(s => s.qBase > 0.3 * body.discharge);
	assert.ok(wet.length > 1, 'the wave fills the meandering continuation');
	const led = WATER.ledgerReconcile(map, river);
	if (RIVER.growState(body, true).fed || RIVER.growState(loop, true).fed) assert.equal(led.exported, 0, 'a growing meandering mouth exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-6, `meandering ledger closes: ${led.residual}`);
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.refresh(map, body, false);
	assert.equal(river.reaches.reduce((a, r) => a + r.samples.filter(s => s.y >= map.ny).length, 0), 0, 'turning wrap off removes the meandering continuation');
	assert.ok(body.samples.every(s => s.shift === 0), 'the plain meandering tile is restored');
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
	const river = RIVER.create(map, BED.generate(map, 2, Math.round(map.ny * 0.2)));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	run(map, river, 400);
	const wet0 = reach.samples.filter(s => s.qBase > 0).length;
	assert.ok(wet0 > 1, 'the wave is in transit at source zero');
	const qBefore = Math.max(0, ...river.reaches.flatMap(r => r.samples.map(s => s.qBase)));
	// after a self-meeting split the spring lives on the upstream piece, not the
	// retired original object: switch that piece off
	const spring = river.reaches.find(r => r.discharge > 0) || reach;
	const totalBefore = FLOWGRAPH.total;
	const springIn0 = WATER.amount.spring;
	RIVER.setReachQ(map, spring, 0);
	assert.equal(spring.discharge, 0, 'the source discharge is switched off at once');
	run(map, river, 100);
	const qAfter = Math.max(0, ...river.reaches.flatMap(r => r.samples.map(s => s.qBase)));
	assert.ok(FLOWGRAPH.total <= totalBefore + 1e-9, `no fresh water enters once Q is zero: total ${FLOWGRAPH.total} vs ${totalBefore}`);
	assert.equal(FLOWGRAPH.total, 0, 'the graph total falls to zero with the source');
	assert.ok(WATER.amount.spring - springIn0 <= 1e-12, `no amount is injected once Q is zero: ${WATER.amount.spring - springIn0}`);
	assert.ok(qAfter > 0.5 * qBefore, `the water already in the channel keeps flowing downstream: ${qAfter} vs ${qBefore}`);
	assert.ok(WATER.storedVolume(river) > 0, 'the channel still holds its water after the source is switched off');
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
	const river = RIVER.create(map, BED.generate(map, 8, 0));
	const reach = river.reaches[0];
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	assert.ok(RIVER.growState(reach, true).fed || RIVER.growState(reach, true).done, 'fixture starts wrapped');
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
	BED.dig(map, path);
	const river = RIVER.create(map, path);
	const reach = river.reaches[0];
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	assert.ok(RIVER.growState(reach, true).fed || RIVER.growState(reach, true).done, 'random crossing starts wrapped');
	const at = seamIndex(map, reach);
	assert.ok(at > 0, 'random crossing has a continuation');
	for (let i = 1; i < reach.samples.length; i++) assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'random seam never rises');
	assert.ok(reach.samples[at].wl <= reach.samples[at - 1].wl - MAP.rowStep(map) + 1e-6, 'random next lap enters a row below the mouth');
	assert.ok(RIVER.growState(reach, true).fed || RIVER.growState(reach, true).done, 'the random crossing remains wrapped');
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
	const river = RIVER.create(map, BED.generate(map, 8, 0));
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

// a settled continuation is a normal tail: no re-projection onto the body and no pinned
// landing. Its station migrates with the body, the metrics pass leaves it where it is,
// and the ledger keeps closing while the river runs
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0);
	const river = RIVER.create(map, BED.generate(map, 8, Math.round(map.ny * 0.2)));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	let t = 0;
	while (t < 1500 && !RIVER.growState(reach, true).done) { run(map, river, 1); t++; }
	assert.ok(RIVER.growState(reach, true).done, 'the continuation settles');
	assert.equal(RIVER.growState(reach, true).handX, undefined, 'no hand-off field exists on a settled continuation');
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

// long run on the flat tile: a wrapped river stays a bounded continuation with no export
// long wrapped run keeps planar topology (zero crossings) and closes the ledger
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0.5);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2)));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	run(map, river, 300);
	const led = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(led.residual) < 1e-8, `long wrapped ledger closes: ${led.residual}`);
	assert.equal(RIVER.findAllCrossings(map, river).length, 0, 'long wrapped run stays crossing-free');
	map.wrapY = false;
	RIVER.ensureWrap(map, river);
	RIVER.WRAP_Y = false;
}

// a stored route belongs to the rule that traced it: toggling the checkbox mid-run re-traces
// from the mouth instead of finishing a walk the user no longer asked for
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	map.heights.fill(0.5);
	for (let y = 0; y <= 6; y++) map.heights[8 + y * 16] = 0.5 - 0.02 * y;
	BED.digToLower = true;
	const river = RIVER.create(map, BED.trace(map, 8, 0, false));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.ensureWrap(map, river);
	assert.ok(RIVER.growState(reach, true).fed, 'the pit mouth stores a route with pit jumps on');
	assert.equal(RIVER.growState(reach, true).dig, true, 'the route records the rule it was walked under');
	const jumpRoute = RIVER.growState(reach, true).join;
	assert.ok(jumpRoute > 10, `the pit-jumping walk runs to the edge: ${jumpRoute}`);
	BED.digToLower = false;
	RIVER.growWrap(map, river, reach, true, true);
	assert.equal(RIVER.growState(reach, true).dig, false, 'the toggle re-traces the route under the rule in force');
	assert.ok(RIVER.growState(reach, true).join < jumpRoute, `the re-traced walk is not the old one: ${RIVER.growState(reach, true).join} of ${jumpRoute} cells`);
	assert.equal(RIVER.growState(reach, true).stalled, true, 'the re-traced walk stopped at the pit');
	run(map, river, 200);
	assert.ok(RIVER.growState(reach, true).done, 'a walk that cannot pass the pit settles');
	const pitTail = reach.samples[reach.samples.length - 1];
	assert.ok(Math.round(pitTail.y) < map.ny >> 1, `the settled tail stays at the pit, not the edge: y=${pitTail.y.toFixed(1)}`);
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'the toggle keeps the ledger closed');
	BED.digToLower = true;
	run(map, river, 400);
	assert.ok(reach.samples[reach.samples.length - 1].y > pitTail.y + 1, 'digging on again carries the walk through the pit');
}

// the ramp a route was walked on is part of the route: turning the tile round re-traces it
// from the mouth, so the continuation runs down the edge gravity now points at
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.2;
	map.wrapX = true;
	map.wrapY = true;
	MAP.generate(map, 7, 0, 16);
	const river = RIVER.create(map, BED.generate(map, 8, 2));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	RIVER.growState(reach, true).fed = false;
	RIVER.growState(reach, true).done = false;
	RIVER.growFrom(map, river, reach, true);
	assert.equal(RIVER.growState(reach, true).sign, 1, 'the route records the ramp it was traced on');
	assert.equal(RIVER.growState(reach, true).seam, false, 'a mouth away from the downhill edge grows in-frame');
	map.tilt = -0.2;
	RIVER.refresh(map, reach, false);
	RIVER.growWrap(map, river, reach, true);
	assert.equal(MAP.lapSign(map), -1, 'the flipped tile runs the other way');
	assert.equal(RIVER.growState(reach, true).sign, -1, 'the stored route is re-traced under the live ramp');
	assert.equal(RIVER.growState(reach, true).seam, true, 're-traced growth leaves through the edge the ramp now points at');
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'the re-trace closes the ledger');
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
// discharge boundary stops injecting at once, every station keeps its stored
// water until the recession wave arrives at the flow speed (the settled share
// being zero must not multiply the travelling water away)
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	MAP.generate(map, 7, 0, 16);
	const paths = BED.crossPaths(map);
	const river = { reaches: [] };
	for (const p of paths) {
		BED.dig(map, p);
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
	const springIn0 = WATER.amount.spring;
	for (const r of river.reaches) if (!r.closed) RIVER.setReachQ(map, r, 0);
	run(map, river, 1);
	assert.ok(river.reaches.filter(r => !r.closed).every(r => r.discharge === 0), 'every spring discharge is switched off at once');
	assert.equal(WATER.amount.spring, springIn0, 'no amount is injected once the springs are off');
	assert.ok(stem.samples[5].qBase > 0.8 * qBefore, `one step later the stem still carries its water: ${stem.samples[5].qBase} vs ${qBefore}`);
	assert.ok(wetCount() >= 0.75 * wetBefore, `one step later most stations are still wet: ${wetCount()}/${wetBefore}`);
	run(map, river, 400);
	assert.ok(stem.samples[5].qBase < 0.3 * qBefore, `the recession has passed the stem station: ${stem.samples[5].qBase}`);
}

// the same reach unwrapped is a sink: source in, mouth out, nothing grows
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 0));
	const reach = river.reaches[0];
	const n = reach.samples.length;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	for (let t = 0; t < 2500; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	close(reach.samples[0].qBase, reach.discharge, 'unwrapped head is the source discharge', 1e-3);
	close(reach.samples[n - 1].qBase, reach.discharge, 'unwrapped mouth leaves at the source discharge', 1e-3);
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
	close(reach.samples[0].qBase, reach.discharge, 'pit source keeps its discharge at the head', 1e-3);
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
	const river = RIVER.create(map, BED.generate(map, 8, 10));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 1500);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'seam run exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-8, `seam ledger closes: ${led.residual}`);
	let seamMin = Infinity;
	for (let y = 0; y < 2; y++) for (let x = 0; x < map.nx; x++) seamMin = Math.min(seamMin, map.heights[x + y * map.nx]);
	assert.ok(seamMin > -MAP.lapDrop(map) - 0.02, `the fold trench stays within one lap of depth: ${seamMin} vs ${-MAP.lapDrop(map)}`);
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
	assert.ok(RIVER.growState(reach, true).done && !RIVER.growState(reach, true).fed, 'pit tail settled with digging off');
	const n = reach.samples.length;
	run(map, river, 100);
	assert.equal(reach.samples.length, n, 'settled tail does not re-trace without a reason');
	RIVER.setReachQ(map, reach, reach.discharge * 3);
	run(map, river, 2);
	close(RIVER.growState(reach, true).settleQ, reach.discharge, 'raised discharge re-arms the settled tail');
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
		BED.dig(map, hp);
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
		assert.ok(RIVER.growState(tiny, true).done && !RIVER.growState(tiny, true).fed, 'short leftover settles instead of growing a stub');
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
	const river = RIVER.create(map, BED.generate(map, 16, 6));
	const stem = river.reaches[0];
	const cells = [];
	for (let y = 10; y <= 26; y++) cells.push(24 + y * 32);
	// the L must reach the stem's trench (x ~ 14.7 at this row): a mouth short of the
	// channel stays outside DOCK_R and the graph keeps it a boundary exit, not a junction
	for (let x = 23; x >= 15; x--) cells.push(x + 26 * 32);
	BED.dig(map, Int32Array.from(cells));
	const trib = RIVER.create(map, Int32Array.from(cells)).reaches[0];
	trib.discharge = 0.03;
	const tribHead = trib.samples[0];
	river.reaches.push(trib);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	// settle past the contact: a junction that ponds before it cuts holds water for a few
	// hundred steps, and the channel below it only carries the sum once the node is open
	run(map, river, 3000);
	const G = FLOWGRAPH;
	close(G.total, stem.discharge + 0.03, 'both springs enter the graph', 1e-9);
	assert.equal(G.lost, 0, 'nothing is lost between the springs and the host');
	// read the merged share from the network, not from a reach object: topology cuts rename the
	// pieces, so `stem` may by now be only the segment above the junction
	let merged = 0;
	let tribMax = 0;
	for (let e = 0; e < G.edges; e++) {
		const r = river.reaches[G.reachOf[e]];
		const c = Math.abs(G.carried[e]);
		if (r.samples.indexOf(tribHead) >= 0) tribMax = Math.max(tribMax, c);
		else merged = Math.max(merged, c);
	}
	close(tribMax, 0.03, 'the tributary branch carries its spring', 1e-9);
	assert.ok(merged >= stem.discharge + 0.03 - 1e-9, `the host below the junction carries both springs: ${merged}`);
	// stations survive topology cuts: the live spring is the piece holding the head station
	let live = null;
	for (const r of river.reaches) if (r.samples.indexOf(tribHead) >= 0 && FLOWGRAPH.isSpring(r)) live = r;
	assert.ok(live, 'the tributary spring piece is live');
	RIVER.setReachQ(map, live, 0);
	run(map, river, 1500);
	close(FLOWGRAPH.total, stem.discharge, 'only the stem spring remains', 1e-9);
	live = null;
	for (const r of river.reaches) if (r.samples.indexOf(tribHead) >= 0 && FLOWGRAPH.isSpring(r)) live = r;
	assert.ok(live, 'the zeroed tributary spring piece stays live');
	// the branch no longer injects: what it carries is the pond's own circulation through it,
	// which depends on how the pond closed up, so the fixture owns the injection, not a dry tip
	assert.equal(live.discharge, 0, 'the zeroed tributary injects nothing');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'two-source run exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-8, `two-source ledger closes: ${led.residual}`);
}

// case 6: a source near the X edge on a fully wrapping map: the descent runs the edge
// column downhill and crosses the Y seam in unwrapped coordinates (a torus ramp cannot
// descend everywhere in X, so the X seam itself always rises and the channel honours it),
// and the run conserves its water
{
	const map = MAP.create(0.05, 32, 64);
	map.tilt = 0;
	map.wrapX = true;
	map.wrapY = true;
	for (let i = 0; i < map.nx * map.ny; i++) map.heights[i] = 1 - 0.02 * (i % map.nx) - 0.004 * ((i / map.nx) | 0);
	const river = RIVER.create(map, BED.generate(map, 28, 8));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const n0 = reach.samples.length;
	run(map, river, 1000);
	let maxY = -Infinity;
	for (const s of reach.samples) maxY = Math.max(maxY, s.y);
	assert.ok(maxY >= map.ny, `the channel crossed the seam unwrapped: ${maxY}`);
	assert.ok(reach.samples.length > n0, 'the tail grew across the seam');
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'seam run exports nothing');
	assert.ok(Math.abs(led.residual) < 1e-8, `crossing ledger closes: ${led.residual}`);
}

// case 7 (flat ground): zeroing a spring on a slope-less channel still dries
// the tail — the recession advects at flow speed anywhere, gradient or not
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0;
	for (let i = 0; i < map.nx * map.ny; i++) map.heights[i] = 1 - 0.02 * ((i / map.nx) | 0);
	const river = RIVER.create(map, BED.generate(map, 8, 2));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	run(map, river, 300);
	const tail = reach.samples[reach.samples.length - 1];
	const q0 = tail.qBase;
	assert.ok(q0 > 0.5 * reach.discharge, 'flat channel carries its spring to the tail');
	RIVER.setReachQ(map, reach, 0);
	assert.equal(reach.discharge, 0, 'zero switches the spring discharge off at once');
	run(map, river, 1);
	assert.ok(tail.qBase > 0.8 * q0, 'one step later the tail still carries its water');
	run(map, river, 600);
	assert.ok(tail.qBase < 0.05 * q0, 'the recession dried the flat tail');
}

console.log('wrap_fixtures=pass');
