// owns: regression checks for reach splits, sediment transfer, and graph-coupled steps
// edit for: split rollback, series transport, and discharge split scenarios

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
global.RIVER = require('../prototypes/river.js');
global.NODE = require('../prototypes/node.js');
const WATER = require('../prototypes/water.js');
const LAW = global.LAW, SHORE = global.SHORE, RIVER = global.RIVER, NODE = global.NODE;

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + ' != ' + b);
LAW.p.supply = 1;
assert.equal(RIVER.cutoffEvery, 0);

function line(x0, y0, x1, y1, q, width, amp = 0) {
	const len = Math.hypot(x1 - x0, y1 - y0);
	const reach = RIVER.create(Math.max(64, Math.ceil(len / SHORE.opts.ds) * 4 + 32), q);
	assert.ok(RIVER.initLine(reach, x0, y0, x1, y1, width, amp, 2));
	return reach;
}

// discharge and load follow conductance; bound reaches ignore LAW.p.supply
const splitG = NODE.create();
const source = NODE.addNode(splitG, 'source', 18, 9);
const lake = NODE.addNode(splitG, 'lake');
const sinkA = NODE.addNode(splitG, 'sink');
const sinkB = NODE.addNode(splitG, 'sink');
const narrow = line(0, 40, 0, 140, 20, 4);
const wide = line(20, 40, 20, 140, 20, 8);
NODE.addReach(splitG, source, lake, 10, 1, 0.02, 40);
NODE.addReach(splitG, lake, sinkA, 1, 1, 1, 1, narrow);
NODE.addReach(splitG, lake, sinkB, 1, 1, 1, 1, wide);
assert.equal(NODE.compile(splitG), true);
assert.equal(WATER.step('graph', splitG), true);
close(narrow.shore.q, 6); close(wide.shore.q, 12);
close(narrow.sumIn, 3); close(wide.sumIn, 6);
close(narrow.stat.residual, 0); close(wide.stat.residual, 0);
for (let i = 0; i < 20; i++) assert.equal(NODE.step(splitG), true);
close(narrow.shore.q + wide.shore.q, 18);
assert.ok(narrow.shore.q > 0 && wide.shore.q > narrow.shore.q);
assert.equal(RIVER.cutoffEvery, 0);
console.log('scenario=node_reach_splitq q0_narrow=6 q0_wide=12 q_narrow=' + narrow.shore.q.toFixed(3) +
	' q_wide=' + wide.shore.q.toFixed(3) + ' q_sum=' + (narrow.shore.q + wide.shore.q).toFixed(3));

// series transport: downstream inlet is this step's upstream export, not a second copy of source load
const series = NODE.create();
const src = NODE.addNode(series, 'source', 20, 1);
const mid = NODE.addNode(series, 'lake');
const sink = NODE.addNode(series, 'sink');
const upper = line(0, 0, 80, 0, 20, 10);
const lower = line(80, 0, 160, 0, 20, 10);
NODE.addReach(series, src, mid, 1, 1, 1, 1, upper);
NODE.addReach(series, mid, sink, 1, 1, 1, 1, lower);
assert.equal(NODE.compile(series), true);
for (let i = 0; i < 200; i++) assert.equal(NODE.step(series), true);
close(upper.sumIn, 200);
close(lower.sumIn, upper.sumOut);
assert.ok(lower.sumIn > 0, 'lower inlet=' + lower.sumIn);
assert.ok(upper.stat.drift < 1e-9 && lower.stat.drift < 1e-9);
assert.equal(upper.shore.rejected, 0);
assert.equal(lower.shore.rejected, 0);
console.log('scenario=node_reach_series steps=200 in=' + upper.sumIn.toFixed(3) +
	' out=' + upper.sumOut.toFixed(6) + ' lowerIn=' + lower.sumIn.toFixed(6) +
	' drift=' + upper.stat.drift.toExponential(1));

// straight split conserves sediment; a failed compile restores the graph and the parent load
const parent = line(0, 0, 200, 0, 20, 10);
const n = parent.shore.spine.n;
const at = (n / 2) | 0;
let upstream = 0, downstream = 0;
for (let i = 20; i < 40; i++) { parent.m[i] = 1; upstream += 1; }
for (let i = at; i < at + 30; i++) { parent.m[i] = 2; downstream += 2; }
parent.sumIn = upstream + downstream;
RIVER.measure(parent);
const held = parent.stat.suspended;
const graph = NODE.create();
const head = NODE.addNode(graph, 'source', 20, 0);
const tail = NODE.addNode(graph, 'sink');
const edge = NODE.addReach(graph, head, tail, 1, 1, 1, 1, parent);
assert.equal(NODE.compile(graph), true);
const mBefore = Float64Array.from(parent.m);
assert.equal(NODE.split(graph, edge, 0), false);
assert.equal(graph.edges.length, 1);
assert.equal(parent.sumSent, 0);
for (let i = 0; i < parent.m.length; i++) assert.equal(parent.m[i], mBefore[i]);

const compile = NODE.compile;
NODE.compile = () => false;
assert.equal(NODE.split(graph, edge, at), false);
NODE.compile = compile;
assert.equal(graph.nodes.length, 2);
assert.equal(graph.edges.length, 1);
assert.equal(graph.edges[0], edge);
assert.equal(edge.from.outgoing.includes(edge), true);
assert.equal(edge.to.incoming.includes(edge), true);
assert.equal(parent.sumSent, 0);
for (let i = 0; i < parent.m.length; i++) assert.equal(parent.m[i], mBefore[i]);
assert.equal(NODE.compile(graph), true);

const cut = parent.shore.spine;
const cutX = cut.x[at], cutY = cut.y[at];
const parts = NODE.split(graph, edge, at);
assert.ok(parts);
const up = parts.up.reach, down = parts.down.reach;
close(up.sumIn, upstream);
close(down.sumIn, downstream);
close(up.stat.suspended, upstream);
close(down.stat.suspended, downstream);
close(parent.sumSent, held);
close(parent.stat.suspended, 0);
close(parent.stat.residual, 0);
close(up.stat.residual, 0);
close(down.stat.residual, 0);
assert.ok(Math.hypot(up.shore.spine.x[up.shore.spine.n - 1] - cutX, up.shore.spine.y[up.shore.spine.n - 1] - cutY) < 1);
assert.ok(Math.hypot(down.shore.spine.x[0] - cutX, down.shore.spine.y[0] - cutY) < 1);
assert.ok(Math.abs(up.shore.stat.wMean - 10) < 1e-6);
assert.ok(Math.abs(down.shore.stat.wMean - 10) < 1e-6);
assert.equal(graph.edges.length, 2);
assert.equal(parts.node.kind, 'lake');
assert.equal(RIVER.cutoffEvery, 0);

const curved = line(0, 0, 160, 0, 20, 10, 1.2);
const cg = NODE.create();
const cs = NODE.addNode(cg, 'source', 20, 0);
const ck = NODE.addNode(cg, 'sink');
const ce = NODE.addReach(cg, cs, ck, 1, 1, 1, 1, curved);
for (let i = 30; i < 50; i++) curved.m[i] = 0.5;
curved.sumIn = 10;
RIVER.measure(curved);
const curvedHeld = curved.stat.suspended;
const curvedAt = (curved.shore.spine.n / 2) | 0;
const curvedParts = NODE.split(cg, ce, curvedAt);
assert.ok(curvedParts, 'curved split');
close(curvedParts.up.reach.stat.suspended + curvedParts.down.reach.stat.suspended, curvedHeld);
close(curved.stat.residual, 0);
assert.equal(curved.shore.spine.n > 2, true);

console.log('scenario=node_reach split=pass rollback=pass series=pass splitq=pass cutoff=off');
