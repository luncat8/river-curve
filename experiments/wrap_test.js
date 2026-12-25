// owns: X/Y wrap fixtures — seam sampling, unwrapped migration, footprints and the downhill trace
// edit for: wrap flags, minimum-image deltas, seam-crossing seed paths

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


// Y-wrap is not a sink: on a plain reach the mouth flow returns to the source, so the
// discharge on the map gains one source discharge per lap; at source zero the lap persists
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.1;
	map.wrapY = true;
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, 0, RIVER.BAND));
	const reach = river.reaches[0];
	const n = reach.samples.length;
	const q0 = reach.discharge;
	const sumQ = () => reach.samples.reduce((a, s) => a + (s.qBase >= 0 ? s.qBase : s.q), 0);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	reach.samples[n - 1].load += 1;
	WATER.ledger.load0 += 1;
	const sum0 = sumQ();
	for (let t = 0; t < 600; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(reach.samples[n - 1].qBase > 2 * q0, `wrapped mouth carries returned water: ${reach.samples[n - 1].qBase}`);
	assert.ok(reach.samples[0].qBase > reach.samples[n - 1].qBase, 'source head leads the returning wave');
	assert.ok(sumQ() > 2 * sum0, `water on the map grows lap by lap: ${sum0} -> ${sumQ()}`);
	const led = WATER.ledgerReconcile(map, river);
	assert.equal(led.exported, 0, 'wrapped mouth exports no sediment off the map');
	assert.ok(WATER.ledger.recycled > 0, 'mouth load returns to the source with the water');
	assert.ok(Math.abs(led.residual) < 1e-9, `wrapped ledger closes: ${led.residual}`);
	RIVER.setReachQ(map, reach, 0);
	for (let t = 0; t < 400; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(reach.samples[0].qBase > 2 * q0 && reach.samples[n - 1].qBase > 2 * q0, 'at source zero the circulating water persists');
	assert.ok(sumQ() > 2 * sum0, 'circulation keeps the accumulated water');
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

// routed network: returned mouth water joins the springs, the solve balances on the
// enlarged total, and the increase reaches the mouth a lap at a time
{
	const Q = 0.02;
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	const line = (points, extra = {}) => {
		const samples = [];
		for (let i = 0; i + 1 < points.length; i++) {
			const [x0, y0] = points[i];
			const [x1, y1] = points[i + 1];
			const nn = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
			for (let k = i ? 1 : 0; k <= nn; k++) samples.push({ x: x0 + (x1 - x0) * k / nn, y: y0 + (y1 - y0) * k / nn, w: 4 });
		}
		return { samples: samples.map(s => Object.assign(RIVER.section(s.x, s.y), { d: RIVER.DEPTH, w: s.w, wRef: s.w })), roughness: RIVER.ROUGHNESS, discharge: Q, closed: false, dock: null, ...extra };
	};
	const docked = (f, l) => ({ to: f >= 0 ? f : l, first: f >= 0, last: l >= 0, toFirst: f, toLast: l });
	const main = line([[32, 4], [32, 120]]);
	const loop = line([[32, 40], [42, 42], [42, 78], [32, 80]], { closed: true, discharge: 0, dock: docked(0, 0) });
	const river = { reaches: [main, loop] };
	for (const r of river.reaches) {
		RIVER.refresh(map, r, false);
		for (const s of r.samples) s.bed = s.w = 4;
	}
	map.wrapY = true;
	FLOWGRAPH.route(map, river);
	close(FLOWGRAPH.total, Q, 'first routed pass carries the source only');
	close(main.wrapQ, Q, 'mouth water is handed back');
	close(main.samples[main.samples.length - 1].qBase, Q, 'mouth stands at the source discharge');
	FLOWGRAPH.route(map, river);
	close(FLOWGRAPH.total, 2 * Q, 'returned water joins the spring inflow');
	close(main.samples[0].qBase, 2 * Q, 'source head takes the returned water at once');
	close(main.samples[main.samples.length - 1].qBase, Q, 'the mouth waits for its lap');
	FLOWGRAPH.route(map, river);
	close(FLOWGRAPH.total, 2 * Q, 're-solving alone does not invent water');
	{
		const G = FLOWGRAPH;
		const net = new Float64Array(G.nodes);
		for (let v = 0; v < G.nodes; v++) net[v] = G.spring[v];
		// the settled solve balances; carried lags it on purpose while the wave travels
		for (let e = 0; e < G.edges; e++) {
			net[G.a[e]] -= G.steady[e];
			net[G.b[e]] += G.steady[e];
		}
		let out = 0;
		for (let v = 0; v < G.nodes; v++) {
			if (G.outlet[v]) out += net[v];
			else close(net[v], 0, `wrapped balance node ${v}`, 1e-12);
		}
		close(out, G.total, 'wrapped solve drains exactly the enlarged total at the mouth', 1e-12);
		assert.equal(G.lost, 0, 'wrapped solve loses nothing');
	}
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	for (let t = 0; t < 3000; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(FLOWGRAPH.converged, 'wrapped solve converges');
	assert.ok(FLOWGRAPH.total > 2.9 * Q, `a lap later the total has gained again: ${FLOWGRAPH.total}`);
	assert.ok(main.samples[main.samples.length - 1].qBase > 1.9 * Q, 'returned water reached the mouth');
	{
		const led = WATER.ledgerReconcile(map, river);
		assert.equal(led.exported, 0, 'routed wrapped mouth exports nothing');
		assert.ok(Math.abs(led.residual) < 1e-9, `routed wrapped ledger closes: ${led.residual}`);
	}
	RIVER.setReachQ(map, main, 0);
	FLOWGRAPH.route(map, river);
	assert.ok(FLOWGRAPH.total > 1.9 * Q, `at source zero the springs still carry the circulation: ${FLOWGRAPH.total}`);
	assert.ok(main.samples[0].qBase > 1.9 * Q, 'source head is the returned water');
	for (let t = 0; t < 300; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	assert.ok(main.samples[main.samples.length - 1].qBase > 1.9 * Q, 'circulation persists at the mouth');
	RIVER.WRAP_Y = false;
}

console.log('wrap_fixtures=pass');
