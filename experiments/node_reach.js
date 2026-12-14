// owns: regression checks for reach splits, neck detaches, sediment transfer, and graph-coupled steps
// edit for: split rollback, series transport, discharge split, loop settling, and scan scenarios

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

const DS = 0.5;
// two limbs joined by a hairpin: an oxbow whose throat is section 0, where the limbs part.
function oxbow(gap, leg, width) {
	const nLeg = Math.round(leg / DS), nArc = Math.max(8, Math.round(Math.PI * gap / 2 / DS));
	const xs = [], ys = [];
	for (let k = nLeg; k >= 1; k--) { xs.push(0); ys.push(-k * DS); }
	xs.push(0); ys.push(0);
	for (let k = 1; k <= nArc; k++) { const a = Math.PI - Math.PI * k / nArc; xs.push(gap / 2 + gap / 2 * Math.cos(a)); ys.push(gap / 2 * Math.sin(a)); }
	for (let k = 1; k <= nLeg; k++) { xs.push(gap); ys.push(-k * DS); }
	const n = xs.length, x = new Float64Array(n), y = new Float64Array(n), w = new Float64Array(n).fill(width);
	for (let k = 0; k < n; k++) { x[k] = xs[k]; y[k] = ys[k]; }
	return { x, y, w, n, leg };
}

function fromPolyline(poly, q) {
	const reach = RIVER.create(poly.n + 4000, q);
	assert.ok(SHORE.fromCenterline(reach.shore, poly.x, poly.y, poly.w, poly.n));
	return reach;
}

function nearest(spine, tx, ty) {
	let best = -1, bestD = Infinity;
	for (let k = 0; k < spine.n; k++) {
		const d = Math.hypot(spine.x[k] - tx, spine.y[k] - ty);
		if (d < bestD) { bestD = d; best = k; }
	}
	return best;
}

function line(x0, y0, x1, y1, q, width, amp = 0) {
	const len = Math.hypot(x1 - x0, y1 - y0);
	const reach = RIVER.create(Math.max(64, Math.ceil(len / SHORE.opts.ds) * 4 + 32), q);
	assert.ok(RIVER.initLine(reach, x0, y0, x1, y1, width, amp, 2));
	return reach;
}

// discharge and load follow head drop x width; bound reaches ignore LAW.p.supply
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

// neck detach: the loop hangs off the lake with zero drop, so its water stops and its load settles
// into the node, then leaves with the node's next routed inlet. Nothing is spliced into one spine.
RIVER.cutoffEvery = 0;
const oxGap = 10.7, oxLeg = 60, oxWidth = 10;
const bend = fromPolyline(oxbow(oxGap, oxLeg, oxWidth), 20);
assert.equal(SHORE.neckScan(bend.shore), true);
const rawNeck = { ...bend.shore.neck };
assert.ok((rawNeck.j - rawNeck.i) / (bend.shore.spine.n - 1) < 0.75, 'equal gaps must favor the interior throat');
const bs = bend.shore.spine;
const oxN = bs.n;
for (let k = 2; k < oxN; k++) bend.m[k] = 1;
bend.sumIn = oxN - 2;
RIVER.measure(bend);
const bendHeld = bend.stat.suspended;
const oxGraph = NODE.create();
const oxSrc = NODE.addNode(oxGraph, 'source', 20, 5);
const oxSink = NODE.addNode(oxGraph, 'sink');
const oxEdge = NODE.addReach(oxGraph, oxSrc, oxSink, 1, 1, 0.02, 1, bend);
assert.equal(NODE.compile(oxGraph), true);
assert.equal(NODE.step(oxGraph), true);
assert.equal(NODE.detach(oxGraph, oxEdge), null, 'no detach before the scan cadence is hit');
NODE.cutoffEvery = 10;
assert.equal(NODE.detach(oxGraph, oxEdge), null, 'no detach before the scan cadence is hit');
const throatI = nearest(bs, 0, -oxLeg / 2), throatJ = nearest(bs, oxGap, -oxLeg / 2);
const throat = Math.hypot(bs.x[throatJ] - bs.x[throatI], bs.y[throatJ] - bs.y[throatI]);
assert.ok(Math.abs(throat - oxGap) < 0.5, 'throat gap=' + throat);
assert.equal(RIVER.cutoffEvery, 0, 'the graph path must not depend on the splice scan');
const oxHeldBefore = Float64Array.from(bend.m);
const oxSuspended = bend.stat.suspended;
const compileOx = NODE.compile;
NODE.compile = () => false;
assert.equal(NODE.cut(oxGraph, oxEdge, throatI, throatJ, throat), null, 'a failed compile must refuse the detach');
NODE.compile = compileOx;
assert.equal(oxGraph.edges.length, 1);
assert.equal(oxGraph.nodes.length, 2);
assert.equal(bend.sumSent, 0);
for (let k = 0; k < bend.m.length; k++) assert.equal(bend.m[k], oxHeldBefore[k]);

assert.equal(NODE.cut(oxGraph, oxEdge, 2, oxN - 2, throat), null, 'a whole-reach pinch must be refused');
assert.equal(oxGraph.edges.length, 1);
assert.equal(bend.sumSent, 0);
const wideBend = fromPolyline(oxbow(oxGap, oxLeg, oxWidth), 20);
const wideSpine = wideBend.shore.spine;
const wideI = nearest(wideSpine, 0, -45), wideJ = nearest(wideSpine, oxGap, -45);
assert.ok((wideJ - wideI) / (wideSpine.n - 1) > 0.75);
const wideGraph = NODE.create();
const wideEdge = NODE.addReach(wideGraph, NODE.addNode(wideGraph, 'source', 20), NODE.addNode(wideGraph, 'sink'), 1, 1, 0.02, 1, wideBend);
assert.equal(NODE.compile(wideGraph), true);
assert.ok(NODE.cut(wideGraph, wideEdge, wideI, wideJ, oxGap), 'a wide interior loop is not a free-end pinch');
const ox = NODE.cut(oxGraph, oxEdge, throatI, throatJ, throat);
assert.ok(ox, 'neck detach');
const oxUp = ox.up.reach, oxLoop = ox.loop.reach, oxDown = ox.down.reach;
const oxSplit = bend.sumSent;
close(oxUp.sumIn + oxLoop.sumIn + oxDown.sumIn, oxSplit);
close(oxUp.stat.suspended + oxLoop.stat.suspended + oxDown.stat.suspended, oxSplit);
close(bend.stat.suspended, 0);
close(bend.sumSent, oxSuspended);
close(bend.stat.residual, 0);
assert.equal(oxLoop.shore.spine.n > 2, true);
assert.ok(ox.loop.from === ox.node && ox.loop.to === ox.node, 'the loop must hang off the lake');
assert.equal(ox.loop.slope, 0);
assert.equal(ox.up.slope, 0.02);
assert.equal(ox.down.slope, 0.02);
assert.equal(oxGraph.edges.length, 3);

const loopHeld = oxLoop.stat.suspended;
assert.equal(NODE.step(oxGraph), true);
close(ox.loop.q, 0);
close(oxLoop.stat.suspended, 0);
close(oxLoop.sumSent, loopHeld);
close(oxLoop.stat.residual, 0);
close(ox.node.settled, loopHeld);
const settled = loopHeld;
const hold = NODE.holdFraction;
assert.ok(hold > 0 && hold < 1, 'holdFraction=' + hold);
const downBefore = oxDown.sumIn;
assert.equal(NODE.step(oxGraph), true);
assert.ok(oxDown.sumIn > downBefore, 'the settled load must reach the outlet');
close(ox.down.load, ox.up.sent + loopHeld * (1 - hold));
close(oxDown.sumIn - downBefore, ox.down.load);
close(ox.node.settled, loopHeld * hold);
close(ox.node.settledTotal, loopHeld * (1 - hold));
assert.equal(NODE.step(oxGraph), true);
close(ox.node.settled, loopHeld * hold * hold);
close(ox.node.settledTotal, loopHeld * (1 - hold * hold));
assert.equal(ox.loop.slope, 0, 'pull must not give the ring a drop');
assert.ok(ox.loop.pull === undefined);
for (let k = 0; k < 30; k++) assert.equal(NODE.step(oxGraph), true);
close(ox.loop.q, 0);
assert.ok(oxLoop.stat.drift < 1e-9 && oxUp.stat.drift < 1e-9 && oxDown.stat.drift < 1e-9);
close(ox.loop.sent, 0);
assert.ok(ox.node.settled < loopHeld * 1e-6, 'settled must decay to zero, settled=' + ox.node.settled);
assert.equal(oxGraph.edges.filter(e => e.loop).length, 1);
RIVER.cutoffEvery = 0;

// the scan path: the same throat is found and cut after NODE.cutoffEvery steps, with no splice
NODE.cutoffEvery = 10;
const auto = fromPolyline(oxbow(oxGap, oxLeg, oxWidth), 20);
const autoN = auto.shore.spine.n;
for (let k = 2; k < autoN; k++) auto.m[k] = 1;
auto.sumIn = autoN - 2;
RIVER.measure(auto);
const autoGraph = NODE.create();
NODE.addReach(autoGraph, NODE.addNode(autoGraph, 'source', 20, 0), NODE.addNode(autoGraph, 'sink'), 1, 1, 0.02, 1, auto);
assert.equal(NODE.compile(autoGraph), true);
for (let k = 0; k < 9; k++) assert.equal(NODE.step(autoGraph), true);
assert.equal(autoGraph.edges.length, 1, 'the scan must wait for its cadence');
assert.equal(NODE.step(autoGraph), true);
assert.equal(autoGraph.edges.length, 3);
const autoLoop = autoGraph.edges.find(e => e.loop);
assert.ok(autoLoop && autoLoop.from === autoLoop.to);
close(autoLoop.q, 0);
assert.equal(RIVER.cutoffEvery, 0);
NODE.cutoffEvery = 20;

console.log('scenario=node_reach split=pass rollback=pass series=pass splitq=pass cutoff=off');
console.log('scenario=node_reach_auto steps=10 loops=' + autoGraph.edges.filter(e => e.loop).length +
	' loopQ=' + autoLoop.q.toFixed(1) + ' loopArc=' + autoLoop.reach.shore.spine.L.toFixed(1));
console.log('scenario=node_reach_detach throat=' + throat.toFixed(2) + ' loopQ=' + ox.loop.q.toFixed(1) +
	' loopIn=' + loopHeld.toFixed(2) + ' settled=' + settled.toFixed(2) +
	' loopDrift=' + oxLoop.stat.drift.toExponential(1) + ' upIn=' + oxUp.sumIn.toFixed(1) +
	' downIn=' + oxDown.sumIn.toFixed(1) + ' loopN=' + oxLoop.shore.spine.n);
