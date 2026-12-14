// owns: regression checks for water bodies over the curve mesh — derivation, wall voting, junction routing
// edit for: face fixtures, conservation totals, junction split expectations

const assert = require('node:assert/strict');
const LAW = require('../prototypes/law.js');
const MAP = require('../prototypes/map.js');
const SPINE = require('../prototypes/spine.js');
const SHORE = require('../prototypes/shore.js');
const RIVER = require('../prototypes/river.js');
const TOPO = require('../prototypes/topo.js');
const FACES = require('../prototypes/faces.js');
const NODE = require('../prototypes/node.js');
const WATER = require('../prototypes/water.js');
const RENDER = require('../prototypes/render.js');
const WORLD = require('../prototypes/world.js');
Object.assign(global, { LAW, MAP, SPINE, SHORE, RIVER, TOPO, FACES, NODE, WATER, RENDER, WORLD });

const close = (a, b, eps = 1e-12, what = '') => assert.ok(Math.abs(a - b) <= eps, (what || 'value') + ' ' + a + ' != ' + b);
const sum = (list, key) => { let s = 0; for (const f of list) s += f[key]; return s; };
const byId = (list, id) => list.find(f => f.id === id);
const isOn = (mesh, face, vid) => { for (const h of face.hs) if (mesh.verts[mesh.heOrigin[h]].id === vid || mesh.verts[mesh.heOrigin[h ^ 1]].id === vid) return true; return false; };

// two channels joined by a neck; each channel's closed wall is a body, land outside
function loopPair() {
	const mesh = TOPO.create();
	const pts = [[0, 0], [10, 0], [20, 0], [20, 12], [0, 12]];
	const v = pts.map(p => TOPO.addVert(mesh, p[0], p[1]));
	for (let i = 0; i < v.length; i++) TOPO.addEdge(mesh, v[i].id, v[(i + 1) % v.length].id);
	return { mesh, pts };
}

// ---- derivation: every half-edge lands in exactly one face or is land; bodies have positive area
{
	const { mesh } = loopPair();
	const faces = FACES.build(mesh);
	FACES.claim(mesh);
	assert.equal(faces.length, 1, 'one closed wall bounds one body');
	assert.ok(faces[0].area > 0);
	let owned = 0, land = 0;
	for (let h = 0; h < mesh.edges.length * 2; h++) {
		if (mesh.heFace[h] >= 0) owned++;
		else if (mesh.heFace[h] === -1) land++;
	}
	assert.equal(owned, mesh.edges.length, 'each wall is walked once from the inside');
	assert.equal(land, mesh.edges.length, 'the other direction is the land outside');
	console.log('scenario=faces_derive faces=1 area=' + faces[0].area.toFixed(1) + ' walls=' + faces[0].hs.length);
}

// a figure crossed by another: the walls bound three bodies — the lens and each square's own part
{
	const mesh = TOPO.create();
	const square = (x0, y0, s) => {
		const p = [TOPO.addVert(mesh, x0, y0), TOPO.addVert(mesh, x0 + s, y0), TOPO.addVert(mesh, x0 + s, y0 + s), TOPO.addVert(mesh, x0, y0 + s)];
		for (let i = 0; i < 4; i++) TOPO.addEdge(mesh, p[i].id, p[(i + 1) % 4].id);
	};
	square(0, 0, 10);
	square(5, -5, 10);
	assert.ok(TOPO.merge(mesh) >= 1);
	assert.equal(TOPO.firstCrossing(mesh), null);
	const faces = FACES.build(mesh);
	assert.equal(faces.length, 3, 'lens plus the two square remnants');
	const total = sum(faces, 'area');
	close(total, 175, 1e-9, 'bodies tile the union of the two squares');
	let owned = 0, land = 0;
	for (let h = 0; h < mesh.edges.length * 2; h++) {
		if (mesh.heFace[h] >= 0) owned++;
		else if (mesh.heFace[h] === -1) land++;
		else assert.fail('dangling half-edge ' + h);
	}
	assert.ok(owned + land === mesh.edges.length * 2 && owned > land, 'every half-edge is classified');
	console.log('scenario=faces_cross faces=' + faces.length + ' area=' + total.toFixed(1) + ' landHalf=' + land);
}

// ---- wall voting: two bodies split one flow, and a merge hands both shares to one body
{
	const mesh = TOPO.create();
	const c = [[0, 0], [40, 0], [40, 12], [0, 12]].map(p => TOPO.addVert(mesh, p[0], p[1]));
	const mL = TOPO.addVert(mesh, 0, 6), mR = TOPO.addVert(mesh, 40, 6);
	TOPO.addEdge(mesh, c[0].id, mL.id);
	TOPO.addEdge(mesh, mL.id, c[3].id);
	TOPO.addEdge(mesh, mR.id, c[1].id);
	TOPO.addEdge(mesh, mR.id, c[2].id);
	TOPO.addEdge(mesh, c[2].id, c[3].id);
	TOPO.addEdge(mesh, c[0].id, c[1].id);
	const divider = TOPO.addEdge(mesh, mL.id, mR.id);
	const halves = FACES.build(mesh);
	FACES.claim(mesh);
	assert.equal(halves.length, 2, 'the divider bounds two bodies');
	halves[0].q = 11; halves[0].sed = 3;
	halves[1].q = 7; halves[1].sed = 1.75;
	TOPO.killEdge(mesh, divider.id);
	const back = FACES.build(mesh);
	assert.equal(back.length, 1, 'without the divider the walls bound one body');
	const stat = FACES.transfer(mesh, halves);
	close(sum(back, 'q'), 18, 1e-12, 'merge sum q');
	close(sum(back, 'sed'), 4.75, 1e-12, 'merge sum sed');
	assert.equal(stat.kept, 1, 'the merged body carries water');
	assert.equal(stat.lost, 0, 'every old body found a claimant');
	console.log('scenario=faces_vote before=' + halves.length + ' after=' + back.length + ' q=' + sum(back, 'q').toFixed(12) + ' sed=' + sum(back, 'sed').toFixed(12) + ' lost=' + stat.lost);

	TOPO.addEdge(mesh, mL.id, mR.id);
	const again = FACES.build(mesh);
	assert.equal(again.length, 2, 'the divider splits the body again');
	FACES.transfer(mesh, back);
	close(sum(again, 'q'), 18, 1e-12, 'split sum q');
	for (const f of again) close(f.q, 9, 1e-12, 'equal walls take equal water');
	console.log('scenario=faces_vote_split halves=' + again.length + ' each=' + again[0].q.toFixed(12) + ' total=' + sum(again, 'q').toFixed(12));
}

// ---- junction routing: one channel arrives at J, two depart; the wider mouth takes more
{
	const mesh = TOPO.create();
	const T = TOPO.addVert(mesh, 50, 0), J = TOPO.addVert(mesh, 50, 40), K1 = TOPO.addVert(mesh, 30, 90), K2 = TOPO.addVert(mesh, 66, 90);
	const a1 = TOPO.addVert(mesh, 40, 10), a2 = TOPO.addVert(mesh, 40, 30);
	const a3 = TOPO.addVert(mesh, 60, 30), a4 = TOPO.addVert(mesh, 60, 10);
	const b1 = TOPO.addVert(mesh, 38, 50), b2 = TOPO.addVert(mesh, 30, 70), b3 = TOPO.addVert(mesh, 38, 70), b4 = TOPO.addVert(mesh, 42, 50);
	const c1 = TOPO.addVert(mesh, 58, 50), c2 = TOPO.addVert(mesh, 58, 70), c3 = TOPO.addVert(mesh, 74, 70), c4 = TOPO.addVert(mesh, 74, 50);
	const wall = (a, b) => TOPO.addEdge(mesh, a.id, b.id);
	wall(T, a1); wall(a1, a2); wall(a2, J); wall(J, a3); wall(a3, a4); wall(a4, T);
	wall(J, b1); wall(b1, b2); wall(b2, K1); wall(K1, b3); wall(b3, b4); wall(b4, J);
	wall(J, c1); wall(c1, c2); wall(c2, K2); wall(K2, c3); wall(c3, c4); wall(c4, J);
	const faces = FACES.build(mesh);
	FACES.claim(mesh);
	assert.equal(faces.length, 3, 'three channels bound three bodies');
	const pos = FACES.index(mesh);
	const height = new Float64Array(mesh.verts.length);
	for (let i = 0; i < mesh.verts.length; i++) height[i] = 100 - mesh.verts[i].y;
	const feeder = faces.find(f => isOn(mesh, f, T.id));
	feeder.qin = 10;
	FACES.route(mesh, height);
	const outs = mesh.routeOutlets.get(pos.get(J.id));
	assert.ok(outs && outs.length === 2, 'the pool at J feeds its two outlets');
	const qOf = id => mesh.faces[id].q;
	const ida = outs[0], idb = outs[1];
	const wide = mesh.faces[ida].wOut >= mesh.faces[idb].wOut ? ida : idb;
	const narrow = wide === ida ? idb : ida;
	close(qOf(wide) + qOf(narrow), 10, 1e-12, 'the pool hands out exactly its input');
	close(qOf(wide) / qOf(narrow), mesh.faces[wide].wOut / mesh.faces[narrow].wOut, 1e-9, 'the split follows drop times width');
	assert.ok(qOf(wide) > qOf(narrow), 'the wider mouth takes more');
	assert.equal(mesh.poolsHeld, 2, 'both lower pools hold what spills into them');
	close(mesh.poolExitQ, 10, 1e-12, 'the junction pool hands out its input');
	close(mesh.poolRetainedQ, 10, 1e-12, 'the two lower pools hold what reached them');
	console.log('scenario=faces_route outlets=2 wide=' + qOf(wide).toFixed(6) + ' narrow=' + qOf(narrow).toFixed(6) + ' held=' + mesh.poolRetainedQ.toFixed(6));

	// a flat map spans no drop: the outlets draw nothing and the pool retains its input
	height.fill(50);
	for (const f of faces) { f.q = 0; f.sed = 0; }
	feeder.qin = 10;
	FACES.route(mesh, height);
	close(qOf(wide), 0, 1e-12, 'a zero-drop outlet draws nothing');
	close(qOf(narrow), 0, 1e-12, 'a zero-drop outlet draws nothing');
	close(mesh.poolRetainedQ, 10, 1e-12, 'the junction pool retains instead of dividing by zero');
	console.log('scenario=faces_route_flat wide=0 retained=' + mesh.poolRetainedQ.toFixed(6));
}

// ---- dry bubble pop vs a dry neck: the cell test keeps a dry island sheet, no test pops it
{
	const mesh = TOPO.create();
	const a = [TOPO.addVert(mesh, 0, 0), TOPO.addVert(mesh, 40, 0), TOPO.addVert(mesh, 40, 12), TOPO.addVert(mesh, 0, 12)];
	for (let i = 0; i < 4; i++) TOPO.addEdge(mesh, a[i].id, a[(i + 1) % 4].id);
	const b = [TOPO.addVert(mesh, 20, 2), TOPO.addVert(mesh, 22, 2), TOPO.addVert(mesh, 22, 4)];
	TOPO.addEdge(mesh, b[0].id, b[1].id);
	TOPO.addEdge(mesh, b[1].id, b[2].id);
	TOPO.addEdge(mesh, b[2].id, b[0].id);
	const wet = { inside: true, cell: (x, y) => x > 1 && x < 39 && y > 1 && y < 11, inner: [-1], outer: [1] };
	assert.equal(TOPO.popLoops(mesh, wet), 0, 'a dry bubble inside water stays: island sheet, not a pop');
	assert.equal(TOPO.popLoops(mesh, FACES), 0, 'FACES ray-cast also keeps an interior dry island');
	assert.equal(TOPO.popLoops(mesh), 1, 'without a water map the same dry triangle pops');
	console.log('scenario=faces_pop guarded=0 unguarded=1');
}

// ---- junction angles: three uneven spokes relax toward equal spacing, total length shrinks
{
	const mesh = TOPO.create();
	const c = TOPO.addVert(mesh, 0, 0);
	const tips = [[20, 0], [6, 14], [-14, -2]].map(p => TOPO.addVert(mesh, p[0], p[1]));
	for (const t of tips) TOPO.addEdge(mesh, c.id, t.id);
	const lengths = () => tips.reduce((s, t) => s + Math.hypot(t.x - c.x, t.y - c.y), 0);
	const gaps = () => {
		const angles = tips.map(t => Math.atan2(t.y - c.y, t.x - c.x)).sort((x, y) => x - y);
		return [0, 1, 2].map(i => {
			let d = angles[(i + 1) % 3] - angles[i];
			if (d <= 0) d += Math.PI * 2;
			return d;
		});
	};
	const before = lengths(), spreadBefore = Math.max(...gaps()) - Math.min(...gaps());
	for (let i = 0; i < 400; i++) TOPO.relax(mesh, 0.35, 0.6);
	const after = lengths(), spreadAfter = Math.max(...gaps()) - Math.min(...gaps());
	assert.ok(after < before * 0.99, 'equal tension shortens the walls: ' + before.toFixed(3) + ' -> ' + after.toFixed(3));
	assert.ok(spreadAfter < spreadBefore && spreadAfter < 0.35, 'spacing approaches 2*PI/3: ' + spreadBefore.toFixed(3) + ' -> ' + spreadAfter.toFixed(3));
	close(gaps().reduce((a, b) => a + b, 0), Math.PI * 2, 1e-9, 'the three gaps still close the circle');
	console.log('scenario=faces_relax len=' + before.toFixed(3) + '->' + after.toFixed(3) + ' spread=' + spreadBefore.toFixed(3) + '->' + spreadAfter.toFixed(3));
}

// ---- a full cycle: merge, adapt, relax, re-derive and vote every step, then route; nothing is created
// or lost, and the retained water of one step is the only water the next step does not find on a face
{
	const mesh = TOPO.create();
	const grid = (x0, y0, nx, ny, w, h) => {
		const rows = [];
		for (let j = 0; j <= ny; j++) {
			const row = [];
			for (let i = 0; i <= nx; i++) row.push(TOPO.addVert(mesh, x0 + i * w, y0 + j * h));
			rows.push(row);
		}
		return rows;
	};
	const a = grid(0, 0, 6, 3, 14, 12);
	const b = grid(70, 2, 3, 3, 14, 12);
	for (const g of [a, b]) {
		for (let j = 0; j < g.length - 1; j++) for (let i = 0; i < g[j].length - 1; i++) {
			TOPO.addEdge(mesh, g[j][i].id, g[j][i + 1].id);
			TOPO.addEdge(mesh, g[j + 1][i].id, g[j + 1][i + 1].id);
		}
		for (let j = 0; j < g.length - 1; j++) for (let i = 0; i < g[j].length; i++) {
			TOPO.addEdge(mesh, g[j][i].id, g[j + 1][i].id);
		}
	}
	TOPO.addEdge(mesh, a[1][6].id, b[1][0].id);
	const height = new Float64Array(mesh.verts.length + 1);
	const heightOf = () => { for (let i = 0; i < mesh.verts.length; i++) height[i] = -mesh.verts[i].y; };
	FACES.build(mesh);
	FACES.transfer(mesh, []);
	mesh.faces[0].q = 8;
	mesh.faces[0].sed = 2;
	let prev = mesh.faces;
	let held = 0, exit = 0, carried = 0, steps = 0, rounded = 0, starved = 0, fedCount = 0;
	for (let s = 0; s < 60; s++) {
		TOPO.merge(mesh);
		TOPO.adapt(mesh);
		TOPO.relax(mesh, 0.05, 0.4);
		const before = sum(prev, 'q');
		const faces = FACES.build(mesh);
		FACES.transfer(mesh, prev);
		const after = sum(faces, 'q');
		close(after, before, 1e-9, 'voting keeps the stored q at step ' + s);
		carried += after;
		heightOf();
		// one channel is fed; every pool either hands it on or holds it, and the step total must survive
		let top = null;
		let minY = Infinity;
		for (const v of mesh.verts) minY = Math.min(minY, v.y);
		for (let f = 0; f < faces.length; f++) {
			let edge = false;
			for (const v of faces[f].bv) if (mesh.verts[v].y <= minY + 0.5) edge = true;
			if (edge && faces[f].area > 200 && !top) top = faces[f];
		}
		if (top) { top.qin = 1; fedCount++; }
		FACES.route(mesh, height);
		if (top) {
			// what leaves the conveyor belt must be exactly what the pools handed out plus what they hold
			const out = mesh.poolExitQ + mesh.poolRetainedQ;
			if (Math.abs(out - 1) > 1e-12) starved++;
			held = mesh.poolRetainedQ;
			exit += mesh.poolExitQ;
			if (faces.some(f => f.bv.length < 3)) rounded++;
		}
		// the next step sees only the water a face holds plus the pool storage it was handed
		for (const f of faces) f.q += f.qin;
		if (held > 0 && faces.length) faces[0].q += held;
		prev = mesh.faces;
		steps++;
	}
	assert.ok(fedCount >= 10, 'the fixture feeds on many steps: fed=' + fedCount);
	assert.equal(starved, 0, 'no fed step loses water: starved=' + starved);
	assert.ok(carried > 0, 'water was carried across the rebuilds');
	assert.ok(sum(mesh.faces, 'q') + mesh.poolRetainedQ > 0, 'the fed channel is routed');
	assert.equal(TOPO.firstCrossing(mesh), null, 'the settled mesh has no crossing left');
	console.log('scenario=faces_cycle steps=' + steps + ' faces=' + mesh.faces.length + ' fed=' + fedCount + ' carried=' + carried.toFixed(3) +
		' held=' + held.toFixed(3) + ' exit=' + exit.toFixed(3) + ' starved=' + starved + ' rounded=' + rounded);
}

// ---- shores mode: sources spawn as mesh vertices, face Q routes through RIVER.setQ, and neck/crossing contacts resolve on the mesh
{
	WORLD.reset();
	assert.equal(WORLD.geometry, 'shores');
	assert.equal(WORLD.mesh.sources.length, 1);
	assert.equal(WORLD.mesh.reaches.length, 1);
	assert.ok(WORLD.mesh.faces.length >= 1);
	assert.ok(WORLD.mesh.reaches[0].faceId >= 0, 'reach binds to a mesh face');
	close(WORLD.mesh.reaches[0].shore.q, 20, 1e-9, 'routed face Q sets reach Q');
	WORLD.setParameter('Q', 32);
	assert.ok(WATER.step('shores', WORLD.mesh));
	close(WORLD.mesh.reaches[0].shore.q, 32, 1e-9, 'RIVER.setQ updates reach Q from routed face Q');
	const s2 = WORLD.addSource(MAP.width * 0.58, 12, 16, 4, true);
	assert.ok(s2 && s2.kind === 'source');
	assert.equal(WORLD.mesh.sources.length, 2);
	for (let t = 0; t < 20; t++) assert.ok(WATER.step('shores', WORLD.mesh));
	close(WORLD.mesh.poolRetainedQ, 48, 1e-6, 'two mesh sources conserve flow to terminal sinks');

	const cutMesh = TOPO.create();
	const gap = 10.7, leg = 60, ds = 0.5, nLeg = Math.round(leg / ds), nArc = Math.round(Math.PI * gap / 2 / ds);
	const xs = [], ys = [];
	for (let k = nLeg; k >= 1; k--) { xs.push(60); ys.push(120 - k * ds); }
	xs.push(60); ys.push(120);
	for (let k = 1; k <= nArc; k++) { const a = Math.PI - Math.PI * k / nArc; xs.push(60 + gap / 2 + gap / 2 * Math.cos(a)); ys.push(120 + gap / 2 * Math.sin(a)); }
	for (let k = 1; k <= nLeg; k++) { xs.push(60 + gap); ys.push(120 - k * ds); }
	const n = xs.length, cx = Float64Array.from(xs), cy = Float64Array.from(ys), w = new Float64Array(n).fill(10);
	const cutSrc = FACES.addSource(cutMesh, 60, 60, 10, 2);
	const cutSnk = FACES.addSink(cutMesh, 60 + gap, 60);
	const cutReach = RIVER.create(n + 512, 10);
	assert.ok(SHORE.fromCenterline(cutReach.shore, cx, cy, w, n));
	RIVER.measure(cutReach);
	cutReach.shore.steps = FACES.cutoffEvery - 1;
	FACES.addReach(cutMesh, cutSrc, cutSnk, cutReach);
	assert.ok(FACES.step(cutMesh));
	assert.equal(cutMesh.islands.length, 1, 'neck cutoff detaches an oxbow island on the mesh');
	assert.ok(cutMesh.reaches.some(r => r.loop), 'cutoff detaches an oxbow loop reach');
	close(cutMesh.poolRetainedQ, 10, 1e-9, 'cutoff reach keeps source Q');

	const crossMesh = TOPO.create();
	const sA = FACES.addSource(crossMesh, 20, 10, 20, 0);
	const sB = FACES.addSource(crossMesh, 100, 10, 16, 0);
	const kA = FACES.addSink(crossMesh, 100, 110);
	const kB = FACES.addSink(crossMesh, 20, 110);
	const rA = RIVER.create(160, 20), rB = RIVER.create(160, 16);
	assert.ok(RIVER.initLine(rA, 20, 10, 100, 110));
	assert.ok(RIVER.initLine(rB, 100, 10, 20, 110));
	FACES.addReach(crossMesh, sA, kA, rA);
	FACES.addReach(crossMesh, sB, kB, rB);
	assert.ok(FACES.step(crossMesh));
	assert.equal(crossMesh.reaches.length, 4, 'crossing splits both reaches at a mesh junction');
	close(crossMesh.poolRetainedQ, 36, 1e-6, 'crossing junction conserves total Q across faces');
	let fills = 0, strokes = 0;
	MAP.canvas = {};
	RENDER.canvas = { width: 128, height: 256 };
	RENDER.ctx = {
		save() {}, restore() {}, setTransform() {}, clearRect() {}, fillRect() {}, drawImage() {},
		beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
		fill() { fills++; }, stroke() { strokes++; }
	};
	for (const view of ['flow', 'velocity', 'depth', 'deposit', 'pressure']) {
		RENDER.draw(WORLD.mesh, view, 'shores');
		RENDER.draw(WORLD.graph, view, 'centerline');
	}
	assert.ok(fills > 0 && strokes > 0, 'shores mode renders face union and outer bank walls');
	console.log('scenario=faces_shores sources=' + WORLD.mesh.sources.length + ' cut_islands=' + cutMesh.islands.length + ' cross_reaches=' + crossMesh.reaches.length + ' exitQ=' + crossMesh.poolRetainedQ.toFixed(2));
}

console.log('scenario=faces_vote_plan derive=pass cross=pass vote=pass route=pass pop=pass relax=pass cycle=pass shores=pass');
