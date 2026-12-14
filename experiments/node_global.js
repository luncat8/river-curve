// owns: global ledger run over a multi-lake network with a crossing, a detach, and a settled ring
// edit for: network layout, run length, and the conservation identity

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
global.RIVER = require('../prototypes/river.js');
global.NODE = require('../prototypes/node.js');
const SHORE = global.SHORE, RIVER = global.RIVER, NODE = global.NODE, LAW = global.LAW;
LAW.p.supply = 1;

// 5000 is the fast default; the plan's full ledger bar runs at 50000 (~17 min).
const STEPS = Number(process.argv[2]) || 5000;
const DS = 0.5;

function line(x0, y0, x1, y1, q, width) {
	const len = Math.hypot(x1 - x0, y1 - y0);
	const reach = RIVER.create(Math.max(64, Math.ceil(len / DS) * 4 + 32), q);
	assert.ok(RIVER.initLine(reach, x0, y0, x1, y1, width, 0, 2));
	return reach;
}

// hairpin whose throat sits between the two legs: inlet and outlet one gap apart
function oxbow(gap, leg, width) {
	const nLeg = Math.round(leg / DS), nArc = Math.max(8, Math.round(Math.PI * gap / 2 / DS));
	const xs = [], ys = [];
	for (let k = nLeg; k >= 1; k--) { xs.push(0); ys.push(-k * DS); }
	xs.push(0); ys.push(0);
	for (let k = 1; k <= nArc; k++) { const a = Math.PI - Math.PI * k / nArc; xs.push(gap / 2 + gap / 2 * Math.cos(a)); ys.push(gap / 2 * Math.sin(a)); }
	for (let k = 1; k <= nLeg; k++) { xs.push(gap); ys.push(-k * DS); }
	const n = xs.length, x = new Float64Array(n), y = new Float64Array(n), w = new Float64Array(n).fill(width);
	for (let k = 0; k < n; k++) { x[k] = xs[k]; y[k] = ys[k]; }
	return { x, y, w, n };
}

// L1 and L2 sit one oxbow gap apart, so the reach spans them after the shift
function oxbowReach(gap, leg, width, q, dx, dy) {
	const poly = oxbow(gap, leg, width);
	for (let k = 0; k < poly.n; k++) { poly.x[k] += dx; poly.y[k] += dy; }
	const reach = RIVER.create(poly.n + 4000, q);
	assert.ok(SHORE.fromCenterline(reach.shore, poly.x, poly.y, poly.w, poly.n));
	return reach;
}

const g = NODE.create();
const s1 = NODE.addNode(g, 'source', 20, 1);
const s2 = NODE.addNode(g, 'source', 14, 0.5);
const s3 = NODE.addNode(g, 'source', 9, 0.8);
const s5 = NODE.addNode(g, 'source', 6, 0.3);
const L1 = NODE.addNode(g, 'lake'); L1.x = 60; L1.y = 60;
const L2 = NODE.addNode(g, 'lake'); L2.x = 70.7; L2.y = 60;
const L3 = NODE.addNode(g, 'lake'); L3.x = 60; L3.y = -40;
const k1 = NODE.addNode(g, 'sink');
const k2 = NODE.addNode(g, 'sink');
const k3 = NODE.addNode(g, 'sink');
const k4 = NODE.addNode(g, 'sink');
const k5 = NODE.addNode(g, 'sink');
const r1 = line(0, 60, 60, 60, 20, 8);
const r2 = line(0, 0, 60, 60, 20, 8);
const r3 = line(130, 60, 70.7, 60, 10, 8);
const ox = oxbowReach(10.7, 60, 10, 10, 60, 120);
const r5 = line(60, 60, 60, -40, 10, 8);
const r7 = line(70.7, 60, 140, 140, 10, 8);
const r8 = line(70.7, 60, 60, 140, 10, 8);
const r9 = line(60, -40, 120, -40, 10, 8);
const r10 = line(60, -40, 120, -100, 10, 8);
const r11 = line(90, -20, 90, -55, 10, 8);
const e1 = NODE.addReach(g, s1, L1, 1, 1, 1, 1, r1);
const e2 = NODE.addReach(g, s2, L1, 1, 1, 1, 1, r2);
const e3 = NODE.addReach(g, s3, L2, 1, 1, 1, 1, r3);
const eox = NODE.addReach(g, L1, L2, 1, 1, 1, 1, ox);
const e5 = NODE.addReach(g, L1, L3, 1, 1, 1, 1, r5);
const e7 = NODE.addReach(g, L2, k1, 1, 1, 1, 1, r7);
const e8 = NODE.addReach(g, L2, k2, 1, 1, 1, 1, r8);
const e9 = NODE.addReach(g, L3, k3, 1, 1, 1, 1, r9);
const e10 = NODE.addReach(g, L3, k4, 1, 1, 1, 1, r10);
const e11 = NODE.addReach(g, s5, k5, 1, 1, 1, 1, r11);
assert.equal(NODE.compile(g), true);
assert.equal(g.edges.length, 10);
assert.equal(g.nodes.length, 12);

// The declared widths are the fixture's answer; syncing shore.q to the routed q stops setQ
// from rescaling them. The hairpin is the sharp case: growing its 10 width into its 10.7 gap
// pinches the banks, validate fails every step, and the cadence never advances to a detach.
NODE.route(g);
for (const e of g.edges) if (e.reach) e.reach.shore.q = e.q;

// the only contact in the layout is the intended crossing; feeder pairs sit outside the band
const first = NODE.crossScan(g);
assert.ok(first, 'the crossing must be found');
assert.ok(first.edgeA === e9 || first.edgeA === e11, 'unexpected contact edgeA');
assert.ok(first.edgeB === e9 || first.edgeB === e11, 'unexpected contact edgeB');
assert.ok(first.gap < 1e-6, 'gap=' + first.gap);

let income = 0, shed = 0, maxSettled = 0;
const started = Date.now();
for (let t = 0; t < STEPS; t++) {
	for (let i = 0; i < g.nodes.length; i++) income += g.nodes[i].sourceLoad;
	assert.ok(NODE.step(g), 'step ' + t);
	for (let i = 0; i < g.nodes.length; i++) {
		const nd = g.nodes[i];
		if (nd.settled > maxSettled) maxSettled = nd.settled;
		if (nd.kind !== 'sink') continue;
		for (let k = 0; k < nd.incoming.length; k++) shed += nd.incoming[k].sent;
	}
}
const ms = Date.now() - started;

let suspended = 0, sumEro = 0, sumDep = 0, settled = 0, retired = 0, maxDrift = 0;
for (const e of g.edges) {
	if (!e.reach) continue;
	RIVER.measure(e.reach);
	suspended += e.reach.stat.suspended;
	sumEro += e.reach.shore.sumEro;
	sumDep += e.reach.shore.sumDep;
	retired += e.reach.sumRetired;
	if (e.reach.stat.drift > maxDrift) maxDrift = e.reach.stat.drift;
}
for (const nd of g.nodes) settled += nd.settled;
const totalIncome = income + sumEro + g.eroPast;
const outflow = sumDep + g.depPast + shed + retired;
const residual = totalIncome - outflow - suspended - settled;
const rel = Math.abs(residual) / Math.max(1e-9, totalIncome);

assert.equal(retired, 0, 'graph mode never retires');
assert.ok(g.edges.some(e => e.loop), 'the oxbow must detach into a ring');
assert.ok(maxSettled > 0, 'a ring must settle');
assert.ok(g.edges.length >= 14, 'edges=' + g.edges.length);
assert.ok(g.nodes.length >= 14, 'nodes=' + g.nodes.length);
assert.ok(rel < 1e-3, 'global residual rel=' + rel);
assert.ok(maxDrift < 1e-3, 'maxDrift=' + maxDrift);
console.log('scenario=node_global steps=' + STEPS + ' edges=' + g.edges.length + ' nodes=' + g.nodes.length +
	' rings=' + g.edges.filter(e => e.loop).length + ' maxSettled=' + maxSettled.toFixed(3) +
	' income=' + totalIncome.toFixed(3) + ' shed=' + shed.toFixed(3) + ' storage=' + (suspended + settled).toFixed(3) +
	' residual=' + residual.toExponential(2) + ' rel=' + rel.toExponential(2) +
	' maxDrift=' + maxDrift.toExponential(2) + ' ms=' + ms);
