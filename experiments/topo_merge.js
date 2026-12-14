// owns: regression checks for curve-mesh figure merging — touch, cross, graze, collapse, pop
// edit for: merge fixtures, expected degrees, collapse and pop guards

const assert = require('node:assert/strict');
global.FACES = require('../prototypes/faces.js');
const TOPO = require('../prototypes/topo.js');

const degree = (mesh, id) => mesh.edges.filter(e => e.v0 === id || e.v1 === id).length;
const edgeBetween = (mesh, a, b) => mesh.edges.find(e => (e.v0 === a && e.v1 === b) || (e.v0 === b && e.v1 === a));
const components = mesh => {
	const adj = TOPO.adjacency(mesh);
	const seen = new Set();
	let n = 0;
	for (const v of mesh.verts) {
		if (seen.has(v.id)) continue;
		n++;
		const stack = [v.id];
		seen.add(v.id);
		while (stack.length) {
			const id = stack.pop();
			for (const w of adj.get(id) ?? []) if (!seen.has(w)) { seen.add(w); stack.push(w); }
		}
	}
	return n;
};

// two foreign segments crossing: one shared degree-4 vertex, no crossing remains, sides carry over
{
	const mesh = TOPO.create();
	const a0 = TOPO.addVert(mesh, 0, 0), a1 = TOPO.addVert(mesh, 10, 10);
	const b0 = TOPO.addVert(mesh, 0, 10), b1 = TOPO.addVert(mesh, 10, 0);
	TOPO.addEdge(mesh, a0.id, a1.id, 1, 2);
	TOPO.addEdge(mesh, b0.id, b1.id, 3, 4);
	assert.ok(TOPO.firstCrossing(mesh), 'the fixture must cross');
	assert.equal(TOPO.merge(mesh), 1);
	assert.equal(TOPO.firstCrossing(mesh), null, 'no crossing remains');
	assert.equal(mesh.verts.length, 5);
	assert.equal(mesh.edges.length, 4);
	const junction = mesh.verts.find(v => v.id !== a0.id && v.id !== a1.id && v.id !== b0.id && v.id !== b1.id);
	assert.equal(degree(mesh, junction.id), 4);
	const halves = mesh.edges.filter(e => e.v0 === a0.id || e.v1 === a0.id);
	assert.ok(halves.every(e => e.sideA === 1 && e.sideB === 2), 'split halves keep their sides');
	console.log('scenario=topo_cross verts=5 edges=4 junction_degree=4');
}

// grazing contact: acute degree-4 resolves into two Y junctions joined by a bridge wall
{
	const mesh = TOPO.create();
	const origin = TOPO.addVert(mesh, 0, 0);
	const spoke = (deg, sideA, sideB) => {
		const rad = deg * Math.PI / 180;
		const tip = TOPO.addVert(mesh, 12 * Math.cos(rad), 12 * Math.sin(rad));
		return TOPO.addEdge(mesh, origin.id, tip.id, sideA, sideB);
	};
	const eMinus = spoke(-20, 1, 2);
	const ePlus = spoke(20, 3, 4);
	spoke(160, 5, 6);
	spoke(200, 7, 8);
	assert.equal(TOPO.resolveAcute4(mesh), 1);
	assert.equal(mesh.verts.length, 6);
	assert.equal(mesh.edges.length, 5);
	const j2 = mesh.verts.find(v => v.id !== origin.id && degree(mesh, v.id) === 3);
	assert.ok(j2, 'the second Y junction exists');
	const bridgeEdge = edgeBetween(mesh, origin.id, j2.id);
	assert.ok(bridgeEdge, 'the bridge exists');
	assert.equal(degree(mesh, origin.id), 3, 'the first junction is a Y');
	assert.equal(bridgeEdge.sideA, eMinus.sideB, 'bridge sideA is the wedge (p0, p1) body');
	assert.equal(bridgeEdge.sideB, ePlus.sideA, 'bridge sideB is the wedge (p1, p2) body');
	console.log('scenario=topo_graze junctions=2 bridge=1 degrees=3,3');
}

// touch mid: a vertex near a foreign edge mid joins it; the edge splits at the vertex
{
	const mesh = TOPO.create();
	const e0 = TOPO.addVert(mesh, 0, 0), e1 = TOPO.addVert(mesh, 10, 0);
	const v = TOPO.addVert(mesh, 5, 2), tail = TOPO.addVert(mesh, 5, 10);
	TOPO.addEdge(mesh, e0.id, e1.id, 5, 6);
	TOPO.addEdge(mesh, v.id, tail.id, -1, -1);
	assert.equal(TOPO.merge(mesh), 1);
	assert.equal(mesh.verts.length, 4);
	assert.equal(mesh.edges.length, 3);
	assert.equal(degree(mesh, v.id), 3);
	const halves = mesh.edges.filter(e => e.v0 === e0.id || e.v1 === e0.id || e.v0 === e1.id || e.v1 === e1.id);
	assert.ok(halves.length >= 2 && halves.every(e => e.sideA === 5 && e.sideB === 6), 'split halves keep their sides');
	assert.equal(TOPO.firstCrossing(mesh), null);
	console.log('scenario=topo_touch_mid degree=3 edges=3');
}

// touch end: a vertex near a foreign endpoint snaps into it instead of splitting
{
	const mesh = TOPO.create();
	const v = TOPO.addVert(mesh, 1, 1), tail = TOPO.addVert(mesh, 1, 5);
	const e0 = TOPO.addVert(mesh, 0, 0), e1 = TOPO.addVert(mesh, 10, 0);
	TOPO.addEdge(mesh, v.id, tail.id);
	TOPO.addEdge(mesh, e0.id, e1.id);
	assert.equal(TOPO.merge(mesh), 1);
	assert.equal(mesh.verts.length, 3);
	assert.equal(degree(mesh, e0.id), 2);
	assert.ok(edgeBetween(mesh, e0.id, tail.id), 'the snapped edge rewired to the endpoint');
	assert.ok(!edgeBetween(mesh, v.id, tail.id), 'the snapped vertex is gone');
	console.log('scenario=topo_touch_end verts=3 degree=2');
}

// a vertex near its own curve (within the hop guard) must not self-merge
{
	const mesh = TOPO.create();
	const a = TOPO.addVert(mesh, 0, 0), b = TOPO.addVert(mesh, 4, 0);
	const c = TOPO.addVert(mesh, 8, 0), d = TOPO.addVert(mesh, 12, 0);
	const e = TOPO.addVert(mesh, 12, 3), f = TOPO.addVert(mesh, 8, 3.2);
	TOPO.addEdge(mesh, a.id, b.id);
	TOPO.addEdge(mesh, b.id, c.id);
	TOPO.addEdge(mesh, c.id, d.id);
	TOPO.addEdge(mesh, d.id, e.id);
	TOPO.addEdge(mesh, e.id, f.id);
	assert.equal(TOPO.merge(mesh), 0);
	assert.equal(mesh.verts.length, 6);
	assert.equal(mesh.edges.length, 5);
	console.log('scenario=topo_hop_guard merged=0');
}

// a crossing near an edge's first endpoint reuses that endpoint and splits only the opposite edge
{
	const mesh = TOPO.create();
	const a = TOPO.addVert(mesh, 0, 0), b = TOPO.addVert(mesh, 10, 0);
	const c = TOPO.addVert(mesh, 1, -10), d = TOPO.addVert(mesh, 1, 10);
	TOPO.addEdge(mesh, a.id, b.id, 1, 2);
	TOPO.addEdge(mesh, c.id, d.id, 3, 4);
	const touchDist = TOPO.opts.touchDist;
	TOPO.opts.touchDist = 0.1;
	assert.equal(TOPO.merge(mesh), 1);
	TOPO.opts.touchDist = touchDist;
	assert.equal(TOPO.firstCrossing(mesh), null, 'the endpoint crossing is connected');
	assert.equal(mesh.edges.length, 3);
	assert.ok(mesh.edges.every(e => e.v0 !== e.v1), 'splitting cannot create a self-loop');
	assert.equal(degree(mesh, a.id), 3);
	const halves = mesh.edges.filter(e => e.sideA === 3 || e.sideB === 4);
	assert.equal(halves.length, 2);
	assert.ok(halves.every(e => e.sideA === 3 && e.sideB === 4), 'both split halves retain side labels');
	console.log('scenario=topo_cross_endpoint reused=1 self_loops=0');
}

// repeated bounded passes settle a dense grid of crossings into one connected planar mesh
{
	const mesh = TOPO.create();
	for (let i = 0; i < 5; i++) {
		const p = -40 + i * 20;
		const h0 = TOPO.addVert(mesh, -50, p), h1 = TOPO.addVert(mesh, 50, p);
		const v0 = TOPO.addVert(mesh, p, -50), v1 = TOPO.addVert(mesh, p, 50);
		TOPO.addEdge(mesh, h0.id, h1.id, i + 1, i + 11);
		TOPO.addEdge(mesh, v0.id, v1.id, i + 21, i + 31);
	}
	let passes = 0;
	while (TOPO.firstCrossing(mesh) && passes < 12) {
		TOPO.merge(mesh);
		passes++;
	}
	assert.equal(TOPO.firstCrossing(mesh), null, 'successive capped passes remove every crossing');
	assert.ok(passes > 1 && passes <= 12, 'the fixture exercises more than one bounded pass');
	assert.equal(mesh.verts.filter(v => degree(mesh, v.id) === 4).length, 25, 'each grid contact is a shared junction');
	assert.equal(mesh.edges.length, 60, 'each of the ten lines is split at all five crossings');
	assert.equal(components(mesh), 1, 'all curves form one connected mesh');
	assert.ok(mesh.edges.every(e =>
		(e.sideA >= 1 && e.sideA <= 5 && e.sideB === e.sideA + 10) ||
		(e.sideA >= 21 && e.sideA <= 25 && e.sideB === e.sideA + 10)
	), 'every split segment retains its source-side labels');
	console.log(`scenario=topo_contact_stress passes=${passes} junctions=25 edges=60 components=1 crossings=0`);
}

// two figures crossing at two points merge into one connected mesh with shared junctions
{
	const mesh = TOPO.create();
	const square = (x0, y0, s) => {
		const pts = [TOPO.addVert(mesh, x0, y0), TOPO.addVert(mesh, x0 + s, y0), TOPO.addVert(mesh, x0 + s, y0 + s), TOPO.addVert(mesh, x0, y0 + s)];
		for (let i = 0; i < 4; i++) TOPO.addEdge(mesh, pts[i].id, pts[(i + 1) % 4].id);
	};
	square(0, 0, 10);
	square(5, -5, 10);
	assert.ok(TOPO.firstCrossing(mesh), 'the figures must cross');
	assert.equal(TOPO.merge(mesh), 2);
	assert.equal(TOPO.firstCrossing(mesh), null, 'no crossing remains');
	assert.equal(mesh.verts.length, 10);
	assert.equal(components(mesh), 1, 'the figures form one mesh');
	console.log('scenario=topo_figures verts=10 crossings=2 components=1');
}

// collapse: short edges resolve with topology guards; triangles survive
{
	const mesh = TOPO.create();
	const a = TOPO.addVert(mesh, 0, 0), b = TOPO.addVert(mesh, 10, 0), c = TOPO.addVert(mesh, 13, 0), d = TOPO.addVert(mesh, 23, 0);
	TOPO.addEdge(mesh, a.id, b.id);
	TOPO.addEdge(mesh, b.id, c.id);
	TOPO.addEdge(mesh, c.id, d.id);
	assert.equal(TOPO.adapt(mesh), 1);
	assert.equal(mesh.verts.length, 3);
	assert.ok(!mesh.verts.some(v => v.id === c.id), 'the short chain edge merged at its midpoint');
	console.log('scenario=topo_collapse_chain verts=3');

	const tri = TOPO.create();
	const t0 = TOPO.addVert(tri, 0, 0), t1 = TOPO.addVert(tri, 4, 0), t2 = TOPO.addVert(tri, 0, 4);
	TOPO.addEdge(tri, t0.id, t1.id);
	TOPO.addEdge(tri, t1.id, t2.id);
	TOPO.addEdge(tri, t2.id, t0.id);
	assert.equal(TOPO.adapt(tri), 0);
	assert.equal(tri.verts.length, 3, 'a 3-vertex triangle never collapses to a 2-gon');
	console.log('scenario=topo_collapse_guard triangle=survives');

	const tipMesh = TOPO.create();
	const tip = TOPO.addVert(tipMesh, 0, 0), anchor = TOPO.addVert(tipMesh, 2, 0), far = TOPO.addVert(tipMesh, 2, 12);
	TOPO.addEdge(tipMesh, tip.id, anchor.id);
	TOPO.addEdge(tipMesh, anchor.id, far.id);
	assert.equal(TOPO.adapt(tipMesh), 1);
	assert.equal(tipMesh.verts.length, 2, 'a dangling tip pops');
	assert.ok(!tipMesh.verts.some(v => v.id === tip.id));
	console.log('scenario=topo_collapse_tip verts=2');
}

// junction-adjacent chain rewires into the junction without a duplicate edge
{
	const mesh = TOPO.create();
	const j = TOPO.addVert(mesh, 0, 0), s = TOPO.addVert(mesh, 2, 0), t = TOPO.addVert(mesh, 12, 0);
	const u = TOPO.addVert(mesh, -10, 0), w = TOPO.addVert(mesh, 0, -10);
	TOPO.addEdge(mesh, j.id, u.id);
	TOPO.addEdge(mesh, j.id, w.id);
	TOPO.addEdge(mesh, j.id, s.id);
	TOPO.addEdge(mesh, s.id, t.id);
	assert.equal(TOPO.adapt(mesh), 1);
	assert.equal(mesh.verts.length, 4);
	assert.equal(degree(mesh, j.id), 3);
	assert.ok(edgeBetween(mesh, j.id, t.id), 'the chain rewired into the junction');
	assert.ok(!edgeBetween(mesh, j.id, s.id), 'the short edge is gone');
	console.log('scenario=topo_collapse_junction degree=3');
}

// two junctions squeezed onto a sliver merge and dissolve only the duplicate sliver wall
{
	const mesh = TOPO.create();
	const j1 = TOPO.addVert(mesh, 0, 0), j2 = TOPO.addVert(mesh, 1, 0);
	const sliver = TOPO.addVert(mesh, 0.5, 12), a = TOPO.addVert(mesh, -10, 0), b = TOPO.addVert(mesh, 10, 0);
	TOPO.addEdge(mesh, j1.id, j2.id);
	TOPO.addEdge(mesh, j1.id, sliver.id);
	TOPO.addEdge(mesh, j2.id, sliver.id);
	TOPO.addEdge(mesh, j1.id, a.id);
	TOPO.addEdge(mesh, j2.id, b.id);
	assert.equal(TOPO.adapt(mesh), 1);
	assert.ok(!mesh.verts.some(v => v.id === j2.id), 'the squeezed junction merged');
	assert.ok(edgeBetween(mesh, j1.id, a.id) && edgeBetween(mesh, j1.id, b.id), 'both outer arms survive');
	assert.equal(mesh.edges.filter(e => e.v0 === sliver.id || e.v1 === sliver.id).length, 1, 'the duplicate sliver wall dissolved');
	console.log('scenario=topo_collapse_sliver walls=1');
}

// long edges subdivide; a tiny closed chain pops; a large loop and an open chain stay
{
	const mesh = TOPO.create();
	const a = TOPO.addVert(mesh, 0, 0), b = TOPO.addVert(mesh, 30, 0);
	TOPO.addEdge(mesh, a.id, b.id);
	assert.equal(TOPO.adapt(mesh), 1);
	assert.equal(mesh.verts.length, 3);
	assert.equal(mesh.edges.length, 2);
	console.log('scenario=topo_split_long verts=3 edges=2');

	const loops = TOPO.create();
	const sq = (x0, y0, s) => {
		const pts = [TOPO.addVert(loops, x0, y0), TOPO.addVert(loops, x0 + s, y0), TOPO.addVert(loops, x0 + s, y0 + s), TOPO.addVert(loops, x0, y0 + s)];
		for (let i = 0; i < 4; i++) TOPO.addEdge(loops, pts[i].id, pts[(i + 1) % 4].id);
	};
	sq(0, 0, 3);
	sq(50, 0, 20);
	const c0 = TOPO.addVert(loops, 100, 0), c1 = TOPO.addVert(loops, 110, 0), c2 = TOPO.addVert(loops, 120, 0);
	TOPO.addEdge(loops, c0.id, c1.id);
	TOPO.addEdge(loops, c1.id, c2.id);
	assert.equal(TOPO.popLoops(loops), 1);
	assert.equal(loops.verts.length, 7, 'the tiny loop popped; the large loop and open chain stay');
	assert.equal(TOPO.popLoops(loops), 0);
	console.log('scenario=topo_pop popped=1 remaining=7');
}

// parallel-edge fusion: merging two nodes that both touch a third fuses the doubled wall and
// keeps the two outer sides (chosen by the cross sign), dropping the squeezed wedge's two sides
{
	const mesh = TOPO.create();
	const p = TOPO.addVert(mesh, 0, 0), q = TOPO.addVert(mesh, 5, 0);
	const o = TOPO.addVert(mesh, 0, -10);
	const a = TOPO.addVert(mesh, -9, 0), b = TOPO.addVert(mesh, 14, 0);
	const x = TOPO.addVert(mesh, 7, 7), y = TOPO.addVert(mesh, 13, 8);
	TOPO.addEdge(mesh, p.id, q.id);
	TOPO.addEdge(mesh, p.id, a.id);
	TOPO.addEdge(mesh, p.id, x.id);
	TOPO.addEdge(mesh, q.id, b.id);
	TOPO.addEdge(mesh, q.id, y.id);
	TOPO.addEdge(mesh, p.id, o.id, 1, 2);
	TOPO.addEdge(mesh, q.id, o.id, 3, 4);
	assert.equal(TOPO.adapt(mesh), 1, 'the short p-q edge merges the two nodes');
	assert.equal(mesh.verts.length, 6, 'p and q became one; o, a, b, x, y remain');
	const fused = mesh.edges.filter(e => (e.v0 === o.id || e.v1 === o.id));
	assert.equal(fused.length, 1, 'the doubled wall o-p / o-q fused into one');
	const sides = [fused[0].sideA, fused[0].sideB].sort((u, v) => u - v);
	assert.deepEqual(sides, [2, 3], 'the two outer sides survive; the squeezed wedge sides 1 and 4 vanish');
	assert.equal(mesh.edges.length, 5, 'four outer arms plus the fused wall');
	console.log('scenario=topo_fusion edges=5 fused_sides=' + sides.join('/'));
}

// cubic midpoint: a long edge inside a bend subdivides off the chord, pulled by its neighbours
// (each delta / 16, clamped to 0.2 * len), so the curve stays smooth instead of kinked
{
	const mesh = TOPO.create();
	const a = TOPO.addVert(mesh, 0, 8), b = TOPO.addVert(mesh, 0, 0);
	const c = TOPO.addVert(mesh, 20, 0), d = TOPO.addVert(mesh, 20, 8);
	TOPO.addEdge(mesh, a.id, b.id);
	TOPO.addEdge(mesh, b.id, c.id);
	TOPO.addEdge(mesh, c.id, d.id);
	assert.equal(TOPO.adapt(mesh), 1);
	assert.equal(mesh.verts.length, 5);
	const mid = mesh.verts.find(v => v.id !== a.id && v.id !== b.id && v.id !== c.id && v.id !== d.id);
	assert.ok(mid, 'the long edge was split');
	assert.ok(Math.abs(mid.x - 10) < 1e-9 && Math.abs(mid.y + 1) < 1e-9, 'cubic midpoint at (10, -1), not the chord (10, 0); got ' + mid.x.toFixed(3) + ',' + mid.y.toFixed(3));
	console.log('scenario=topo_cubic_mid mid=10,-1');
}

console.log('scenario=topo_merge cross=pass graze=pass touch=pass hop=pass figures=pass collapse=pass pop=pass fusion=pass cubic_mid=pass');
