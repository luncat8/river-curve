// owns: regression checks for inter-reach contacts — crossing, confluence, bifurcation, joins
// edit for: contact fixtures, join transaction, refusal, and post-join flow scenarios

const assert = require('node:assert/strict');
global.LAW = require('../prototypes/law.js');
global.SPINE = require('../prototypes/spine.js');
global.SHORE = require('../prototypes/shore.js');
global.RIVER = require('../prototypes/river.js');
global.NODE = require('../prototypes/node.js');
const LAW = global.LAW, SHORE = global.SHORE, RIVER = global.RIVER, NODE = global.NODE;

const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, a + ' != ' + b);
const qsum = list => { let s = 0; for (const e of list) s += e.q; return s; };
LAW.p.supply = 1;

function line(x0, y0, x1, y1, q, width) {
	const len = Math.hypot(x1 - x0, y1 - y0);
	const reach = RIVER.create(Math.max(64, Math.ceil(len / SHORE.opts.ds) * 4 + 32), q);
	assert.ok(RIVER.initLine(reach, x0, y0, x1, y1, width, 0, 2));
	return reach;
}

function bound(g, from, to, reach) {
	return NODE.addReach(g, from, to, 1, 1, 1, 1, reach);
}

function assertLedger(g) {
	for (const e of g.edges) {
		if (!e.reach) continue;
		RIVER.measure(e.reach);
		assert.ok(e.reach.stat.drift < 1e-9, 'drift=' + e.reach.stat.drift);
		assert.ok(e.reach.shore.stat.wMean > 1, 'width=' + e.reach.shore.stat.wMean);
	}
}

// two rivers crossing: both halves split around one new lake, 2 in and 2 out
const g = NODE.create();
const s1 = NODE.addNode(g, 'source', 10, 2);
const k1 = NODE.addNode(g, 'sink');
const s2 = NODE.addNode(g, 'source', 6, 1);
const k2 = NODE.addNode(g, 'sink');
const ra = line(0, 0, 100, 0, 20, 8);
const rb = line(50, -50, 50, 50, 20, 8);
const ea = bound(g, s1, k1, ra);
const eb = bound(g, s2, k2, rb);
assert.equal(NODE.compile(g), true);
const hit = NODE.crossScan(g);
assert.ok(hit, 'the crossing must be found');
assert.ok(hit.edgeA === eb && hit.edgeB === ea);
assert.ok(hit.gap < 1e-6, 'gap=' + hit.gap);
assert.equal(NODE.contactKind(hit.edgeA, hit.i), 'mid');
assert.equal(NODE.contactKind(hit.edgeB, hit.j), 'mid');
const foundGap = hit.gap;
const cross = NODE.intersect(g, hit.edgeA, hit.i, hit.edgeB, hit.j);
assert.ok(cross, 'the crossing must join');
assert.equal(g.edges.length, 4);
assert.equal(g.nodes.length, 5);
assert.equal(cross.node.incoming.length, 2);
assert.equal(cross.node.outgoing.length, 2);
assert.equal(NODE.step(g), true);
close(qsum(cross.node.incoming), 16);
close(qsum(cross.node.outgoing), 16);
assert.ok(cross.node.outgoing[0].q > 0 && cross.node.outgoing[1].q > 0);
for (let i = 0; i < 30; i++) assert.equal(NODE.step(g), true);
assertLedger(g);
console.log('scenario=node_cross_crossing edges=' + g.edges.length + ' in=' +
	qsum(cross.node.incoming).toFixed(3) + ' out=' + qsum(cross.node.outgoing).toFixed(3) +
	' gap=' + foundGap.toExponential(1));

// a river ending on another: the mouth node becomes the junction, 2 in and 1 out
const tg = NODE.create();
const ts1 = NODE.addNode(tg, 'source', 10, 0.5);
const tk1 = NODE.addNode(tg, 'sink');
const ts2 = NODE.addNode(tg, 'source', 6, 0.2);
const tk2 = NODE.addNode(tg, 'sink');
const t1 = line(0, 0, 100, 0, 20, 8);
const t2 = line(100, -50, 100, 50, 20, 8);
const te1 = bound(tg, ts1, tk1, t1);
const te2 = bound(tg, ts2, tk2, t2);
assert.equal(NODE.compile(tg), true);
const thit = NODE.crossScan(tg);
assert.ok(thit);
assert.equal(NODE.contactKind(thit.edgeA, thit.i), 'mid');
assert.equal(NODE.contactKind(thit.edgeB, thit.j), 'tail');
const meet = NODE.intersect(tg, thit.edgeA, thit.i, thit.edgeB, thit.j);
assert.ok(meet);
assert.equal(meet.node, tk1, 'the end reach keeps its outlet node as the junction');
assert.equal(tk1.kind, 'lake', 'an outlet that continues downstream is a lake');
assert.equal(tg.edges.length, 3);
assert.equal(tk1.incoming.length, 2);
assert.equal(tk1.outgoing.length, 1);
assert.equal(tg.nodes.length, 4);
assert.equal(NODE.step(tg), true);
close(qsum(tk1.incoming), 16);
close(qsum(tk1.outgoing), 16);
for (let i = 0; i < 30; i++) assert.equal(NODE.step(tg), true);
assertLedger(tg);
console.log('scenario=node_cross_confluence edges=' + tg.edges.length + ' junction=' + tk1.kind +
	' in=' + qsum(tk1.incoming).toFixed(3) + ' out=' + qsum(tk1.outgoing).toFixed(3));

// a river starting on another: the spring node becomes the junction, 1 in and 2 out
const bg = NODE.create();
const bs1 = NODE.addNode(bg, 'source', 10, 0.4);
const bk1 = NODE.addNode(bg, 'sink');
const bs2 = NODE.addNode(bg, 'source', 6, 0.1);
const bk2 = NODE.addNode(bg, 'sink');
const b1 = line(100, 0, 200, 0, 20, 8);
const b2 = line(100, -50, 100, 50, 20, 8);
const be1 = bound(bg, bs1, bk1, b1);
const be2 = bound(bg, bs2, bk2, b2);
assert.equal(NODE.compile(bg), true);
const bhit = NODE.crossScan(bg);
assert.ok(bhit);
assert.equal(NODE.contactKind(bhit.edgeA, bhit.i), 'mid');
assert.equal(NODE.contactKind(bhit.edgeB, bhit.j), 'head');
const fork = NODE.intersect(bg, bhit.edgeA, bhit.i, bhit.edgeB, bhit.j);
assert.ok(fork);
assert.equal(fork.node, bs1, 'the head reach keeps its spring as the junction');
assert.equal(bs1.sourceQ, 10, 'the spring feed stays with the junction');
assert.equal(bg.edges.length, 3);
assert.equal(bs1.incoming.length, 1);
assert.equal(bs1.outgoing.length, 2);
assert.equal(bg.nodes.length, 4);
assert.equal(NODE.step(bg), true);
close(qsum(bs1.incoming) + bs1.sourceQ, 16);
close(qsum(bs1.outgoing), 16);
// the split is head drop x width (S*L*w): the branch spanning the bigger height difference takes more
assert.ok(bs1.outgoing[0].q > bs1.outgoing[1].q, 'the bigger height difference takes more');
for (let i = 0; i < 30; i++) assert.equal(NODE.step(bg), true);
assertLedger(bg);
console.log('scenario=node_cross_bifurcation edges=' + bg.edges.length +
	' sourceQ=' + bs1.sourceQ + ' in=' + (qsum(bs1.incoming) + bs1.sourceQ).toFixed(3) +
	' out=' + qsum(bs1.outgoing).toFixed(3));

// a head touching a body joins on the feeder node: the end reach is left alone
const fg = NODE.create();
const fL = NODE.addNode(fg, 'lake');
const fS = NODE.addNode(fg, 'source', 5, 1);
const fk1 = NODE.addNode(fg, 'sink');
const fk2 = NODE.addNode(fg, 'sink');
const f1 = line(0, 0, 50, 0, 10, 8);
const f2 = line(25, 0, 25, 40, 10, 8);
const fe1 = bound(fg, fS, fk1, f1);
const fe2 = bound(fg, fL, fk2, f2);
assert.equal(NODE.compile(fg), true);
const fhit = NODE.crossScan(fg);
assert.ok(fhit);
const feeder = NODE.intersect(fg, fhit.edgeA, fhit.i, fhit.edgeB, fhit.j);
assert.ok(feeder);
assert.equal(feeder.node, fL, 'the feeder lake is the junction');
assert.equal(fg.edges.includes(fe2), true);
assert.equal(fe2.from, fL);
assert.equal(fe2.to, fk2, 'the end reach is untouched');
assert.equal(fg.edges.length, 3);
assert.equal(fL.outgoing.length, 2);
assert.equal(NODE.step(fg), true);
close(qsum(fL.incoming), 5);
close(qsum(fL.outgoing), 5);
assertLedger(fg);
console.log('scenario=node_cross_feeder edges=' + fg.edges.length + ' out=' + qsum(fL.outgoing).toFixed(3));

// two mouths at one point share a sink; the displaced outlet leaves the table
const mg = NODE.create();
const ms1 = NODE.addNode(mg, 'source', 10, 1);
const mk1 = NODE.addNode(mg, 'sink');
const ms2 = NODE.addNode(mg, 'source', 6, 0.5);
const mk2 = NODE.addNode(mg, 'sink');
const m1 = line(0, 0, 100, 0, 20, 8);
const m2 = line(200, 0, 100, 0, 20, 8);
const me1 = bound(mg, ms1, mk1, m1);
const me2 = bound(mg, ms2, mk2, m2);
assert.equal(NODE.compile(mg), true);
const mhit = NODE.crossScan(mg);
assert.ok(mhit);
const mouth = NODE.intersect(mg, mhit.edgeA, mhit.i, mhit.edgeB, mhit.j);
assert.ok(mouth, 'two mouths join at one outlet');
assert.equal(mg.edges.length, 2);
assert.equal(mg.nodes.length, 3);
assert.equal(mg.nodes.includes(mk1), false, 'the displaced outlet leaves');
assert.equal(me1.to, mouth.node);
assert.equal(me2.to, mouth.node);
assert.equal(mouth.node.kind, 'sink', 'a shared outlet is still an outlet');
assert.equal(NODE.step(mg), true);
close(mouth.node.q, 16);
close(mouth.node.retainedQ, 16);
assertLedger(mg);
console.log('scenario=node_cross_mouth edges=' + mg.nodes.length + ' q=' + mouth.node.q.toFixed(3));

// refusals: shared nodes, the same reach, and an out-of-range section
const sg = NODE.create();
const ss = NODE.addNode(sg, 'source', 10, 0);
const sm = NODE.addNode(sg, 'lake');
const sk = NODE.addNode(sg, 'sink');
const sA = line(0, 0, 80, 0, 20, 8);
const sB = line(80, 0, 160, 0, 20, 8);
const seA = bound(sg, ss, sm, sA);
const seB = bound(sg, sm, sk, sB);
assert.equal(NODE.compile(sg), true);
assert.equal(NODE.crossScan(sg), null, 'reaches that share a node are not candidates');
assert.equal(NODE.intersect(sg, seA, 40, seB, 40), null);
assert.equal(NODE.intersect(sg, seA, 40, seA, 60), null);
assert.equal(NODE.intersect(sg, seA, 9999, seB, 40), null);
assert.equal(sg.edges.length, 2);
assert.equal(sg.nodes.length, 3);

// a failed compile unwires the whole join and leaves both parents byte-for-byte
const rg = NODE.create();
const rs1 = NODE.addNode(rg, 'source', 10, 1);
const rk1 = NODE.addNode(rg, 'sink');
const rs2 = NODE.addNode(rg, 'source', 6, 1);
const rk2 = NODE.addNode(rg, 'sink');
const r1 = line(0, 0, 100, 0, 20, 8);
const r2 = line(50, -50, 50, 50, 20, 8);
const re1 = bound(rg, rs1, rk1, r1);
const re2 = bound(rg, rs2, rk2, r2);
assert.equal(NODE.compile(rg), true);
const rhit = NODE.crossScan(rg);
const m1Snapshot = Float64Array.from(r1.m);
const m2Snapshot = Float64Array.from(r2.m);
const compile = NODE.compile;
NODE.compile = () => false;
assert.equal(NODE.intersect(rg, rhit.edgeA, rhit.i, rhit.edgeB, rhit.j), null);
NODE.compile = compile;
assert.equal(rg.edges.length, 2);
assert.equal(rg.nodes.length, 4);
assert.ok(rg.edges[0] === re1, 'edge order restored');
assert.ok(rg.edges[1] === re2, 'edge order restored');
assert.ok(re1.from.outgoing.includes(re1), 'parent reattached');
assert.ok(re1.to.incoming.includes(re1), 'parent reattached');
assert.equal(r1.sumSent, 0);
assert.equal(r2.sumSent, 0);
for (let i = 0; i < r1.m.length; i++) assert.equal(r1.m[i], m1Snapshot[i]);
for (let i = 0; i < r2.m.length; i++) assert.equal(r2.m[i], m2Snapshot[i]);
assert.equal(NODE.compile(rg), true);

// the cadence path: one step finds the contact, the next routes through it
const cg = NODE.create();
const cs1 = NODE.addNode(cg, 'source', 10, 1);
const ck1 = NODE.addNode(cg, 'sink');
const cs2 = NODE.addNode(cg, 'source', 6, 1);
const ck2 = NODE.addNode(cg, 'sink');
const c1 = line(0, 0, 100, 0, 20, 8);
const c2 = line(50, -50, 50, 50, 20, 8);
bound(cg, cs1, ck1, c1);
bound(cg, cs2, ck2, c2);
assert.equal(NODE.compile(cg), true);
assert.equal(NODE.step(cg), true);
assert.equal(cg.edges.length, 4, 'the scan joins on its first cadence tick');
const cj = cg.nodes.find(n => n.incoming.length === 2);
assert.ok(cj);
assert.equal(NODE.step(cg), true);
close(cj.q, 16);
for (let i = 0; i < 30; i++) assert.equal(NODE.step(cg), true);
assertLedger(cg);
console.log('scenario=node_cross cadence=pass refuse=pass rollback=pass steps=32 q=' + cj.q.toFixed(3));
