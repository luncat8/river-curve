// owns: ramp direction fixtures — negative tilt, downhill on -Y, seam at the top edge
// edit for: lap sign, seam row, unwrapped readings, growth direction, dig edge
const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = global.BED = require('../bed.js');
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = global.WATER = require('../water.js');

const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

const tile = tilt => {
	const map = MAP.create(0.05, 16, 32);
	map.tilt = tilt;
	map.wrapY = true;
	map.heights.fill(0);
	return map;
};

// the ramp falls with the tilt: +Y for a positive tilt, -Y for a negative one
{
	for (const [tilt, sign, seam, entry] of [[0.2, 1, 31, 0], [0, 1, 31, 0], [-0.2, -1, 0, 31]]) {
		const map = tile(tilt);
		assert.equal(MAP.lapSign(map), sign, `tilt ${tilt} falls on Y ${sign > 0 ? '+' : '-'}`);
		assert.equal(MAP.seamRow(map), seam, `tilt ${tilt} leaves the tile at row ${seam}`);
		assert.equal(MAP.entryRow(map), entry, `tilt ${tilt} re-enters at row ${entry}`);
	}
	console.log('ok   lapSign, seam row and entry row follow the global tilt');
}

// a lap is one tile farther down the ramp whichever way the ramp falls
{
	const map = tile(0.2);
	assert.equal(MAP.lapOf(map, map.ny + 5), 1, 'positive ramp: a row past the tile is one lap down');
	assert.equal(MAP.lapOf(map, 5), 0, 'positive ramp: a row on the tile is lap zero');
	assert.equal(MAP.lapOf(map, -5), -1, 'positive ramp: a row above the tile is one lap up the ramp');
	const down = tile(-0.2);
	assert.equal(MAP.lapOf(down, -5), 1, 'negative ramp: a negative row is one lap down');
	assert.equal(MAP.lapOf(down, 5), 0, 'negative ramp: a row on the tile is lap zero');
	assert.equal(MAP.lapOf(down, down.ny + 5), -1, 'negative ramp: a row past the tile is one lap up the ramp');
	for (const [map2, lap] of [[map, 1], [map, 2], [down, 1], [down, 2]]) {
		for (const row of [0, 7, map.ny - 1]) {
			const y = MAP.lapRow(map2, lap, row);
			assert.equal(MAP.mod(y, map2.ny), row, `lapRow folds back to row ${row}`);
			assert.equal(MAP.lapOf(map2, y), lap, `lapRow is ${lap} laps down`);
		}
	}
	console.log('ok   lapOf and lapRow are inverse on either direction');
}

// one lap down is one lapDrop lower, and the waterline reading falls across the seam
{
	const up = tile(0.2);
	const down = tile(-0.2);
	for (const map of [up, down]) {
		const drop = MAP.lapDrop(map);
		const sign = MAP.lapSign(map);
		assert.ok(drop > 0, 'the lap drop is a positive amount');
		const row = MAP.entryRow(map);
		const base = MAP.flowGround(map, 8, row, 0, drop);
		const next = MAP.flowGround(map, 8, MAP.lapRow(map, 1, row), drop, drop);
		assert.ok(next < base - drop * 0.5, `one lap down reads lower (${next} vs ${base})`);
		const back = MAP.flowGround(map, 8, MAP.lapRow(map, 1, row), MAP.lapOf(map, MAP.lapRow(map, 1, row)) * drop, drop);
		close(back, next, 'a station reads its own lap', 1e-9);
		assert.ok(MAP.rowStep(map) > 0, 'the row step is positive on either direction');
		assert.equal(MAP.lapSign(map), sign, 'the sign is stable across reads');
	}
	console.log('ok   a lap down is lower on both directions, rowStep stays positive');
}

// on a ramp falling toward -Y the walk climbs the map toward row 0, and a wrapped tail
// leaves at the top edge and re-enters one lap down at the bottom edge
{
	const map = tile(-0.2);
	map.wrapX = false;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.8), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const ys = reach.samples.map(s => s.y);
	assert.ok(Math.min(...ys) < Math.max(...ys) + 1e-9, 'a sampled reach exists');
	assert.ok(reach.samples[reach.samples.length - 1].y < reach.samples[0].y, 'the seeded channel runs up the ramp');
	assert.ok(RIVER.endFacts(map, reach, true).seam, 'the mouth sits on the downhill edge (top row)');
	const before = reach.samples.length;
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	assert.ok(reach.samples.length > before, 'the continuation appends stations');
	const added = reach.samples.slice(before);
	assert.ok(added.every(s => s.y <= 0), `the continuation lies above the tile (${added[added.length - 1].y})`);
	assert.ok(added.every(s => MAP.lapOf(map, s.y) === 1), 'the continuation is one lap down the ramp');
	assert.ok(added.every(s => Math.abs(s.shift - MAP.lapDrop(map)) < 1e-9), 'continuation stations read one lap down');
	for (let i = 1; i < reach.samples.length; i++) {
		assert.ok(reach.samples[i].wl <= reach.samples[i - 1].wl + 1e-9, 'the waterline never rises across the seam');
	}
	console.log('ok   a negative ramp grows across the top seam one lap down');
}

// the same scene on a positive ramp still leaves at the bottom edge: the two directions
// are mirror images, nothing about the positive path changed
{
	const map = tile(0.2);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	assert.ok(RIVER.endFacts(map, reach, true).seam, 'the mouth sits on the bottom edge');
	const before = reach.samples.length;
	RIVER.ensureWrap(map, river);
	RIVER.buildWrap(map, river, reach);
	RIVER.refresh(map, reach, false);
	const added = reach.samples.slice(before);
	assert.ok(added.length > 0, 'the continuation appends stations');
	assert.ok(added.every(s => s.y >= map.ny - 1), 'the continuation lies below the tile');
	assert.equal(MAP.lapOf(map, added[added.length - 1].y), 1, 'the continuation tail is one lap down the ramp');
}

// a pit on a ramp has no sink row: the walk pools instead of trenching to an edge,
// on a wrapped axis and on a ramp that runs off the top
{
	const wrapped = tile(-0.2);
	const cells = BED.trace(wrapped, wrapped.nx >> 1, Math.round(wrapped.ny * 0.8), true);
	const lastRow = (cells[cells.length - 1] / wrapped.nx) | 0;
	assert.equal(lastRow, MAP.seamRow(wrapped), 'the walk ends on the downhill edge, not the bottom row');
	assert.ok(!BED.stalled, 'reaching the downhill edge is an exit, not a pit');
	const bowl = tile(-0.2);
	const cx = bowl.nx >> 1;
	const cy = bowl.ny >> 1;
	for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) bowl.heights[cx + dx + (cy + dy) * bowl.nx] = -0.6 + 0.1 * Math.hypot(dx, dy);
	const pit = BED.trace(bowl, cx, cy, true);
	assert.ok(BED.stalled, 'a wrapped pit holds the walk');
	assert.ok(pit.length <= 5, `the walk does not trench across the tile (${pit.length} cells)`);
	const plain = MAP.create(0.05, 16, 32);
	plain.tilt = -0.2;
	plain.heights.fill(0);
	for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) plain.heights[cx + dx + (cy + dy) * plain.nx] = -0.6 + 0.1 * Math.hypot(dx, dy);
	const trench = BED.trace(plain, cx, cy, true);
	assert.ok(!BED.stalled, 'a plain ramp has an edge to trench to');
	assert.equal((trench[trench.length - 1] / plain.nx) | 0, MAP.seamRow(plain), 'and it trenches to the top edge');
	const sinkPlain = MAP.create(0.05, 16, 32);
	sinkPlain.tilt = 0.2;
	sinkPlain.heights.fill(0);
	const run = BED.trace(sinkPlain, 8, 4, true);
	assert.ok(!BED.stalled, 'a positive plain ramp still runs to the sink row');
	assert.ok(run.length >= sinkPlain.ny - 4, 'and reaches it');
	console.log('ok   the walk ends at the downhill edge; a pit pools with no sink row');
}

// water on a negative ramp reaches the graph with its lap frame intact: the reach's
// stations fold to the level of the lap-0 chain and the ledger closes
{
	const map = tile(-0.2);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.8), RIVER.BAND));
	const reach = river.reaches[0];
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	for (let step = 0; step < 600; step++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, {});
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-8, 'negative-ramp ledger closes');
	assert.ok(FLOWGRAPH.total <= reach.discharge + 1e-9, `the graph adds nothing: ${FLOWGRAPH.total}`);
	assert.ok(reach.samples.every(s => Number.isFinite(s.wl) && Number.isFinite(s.ground)), 'readings stay finite');
	console.log('ok   a negative ramp steps with a closed ledger');
}

console.log('ramp_direction_fixtures=pass');
