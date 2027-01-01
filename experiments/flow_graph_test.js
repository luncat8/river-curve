// contracts of FLOWGRAPH: water balance, equal head on parallel branches, resistance from the heightmap,
// springs that survive a cut, and old curves that take water again
// usage: node experiments/flow_graph_test.js [--steps=600]
const assert = require('node:assert/strict');
const MAP = global.MAP = require('../map.js');
const LAW = global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = global.RIVER = require('../river.js');
const FLOWGRAPH = global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

const arg = process.argv.find(a => a.startsWith('--steps='));
const STEPS = arg ? Number(arg.slice(8)) : 600;
const Q = 0.02;
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} vs ${b}`);

const flat = (tilt = 0.2) => {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = tilt;
	return map;
};

const line = (map, points, extra = {}) => {
	const samples = [];
	for (let i = 0; i + 1 < points.length; i++) {
		const [x0, y0] = points[i];
		const [x1, y1] = points[i + 1];
		const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
		for (let k = i ? 1 : 0; k <= n; k++) samples.push({ x: x0 + (x1 - x0) * k / n, y: y0 + (y1 - y0) * k / n, w: 4 });
	}
	return { samples: samples.map(s => Object.assign(RIVER.section(s.x, s.y), { d: RIVER.DEPTH, w: s.w, wRef: s.w })), roughness: RIVER.ROUGHNESS, discharge: Q, closed: false, dock: null, ...extra };
};

const ready = (map, reaches) => {
	const river = { reaches };
	for (const reach of reaches) {
		RIVER.refresh(map, reach, false);
		for (const s of reach.samples) s.bed = s.w = 4;
	}
	// a dock is one cross-section: the mouth's end station is the host station it joined
	for (const reach of reaches) {
		const dock = reach.dock;
		if (!dock) continue;
		for (const last of [false, true]) {
			const hostIdx = last ? RIVER.dockLast(dock) : RIVER.dockFirst(dock);
			const host = reaches[hostIdx];
			if (!host) continue;
			const end = reach.samples[last ? reach.samples.length - 1 : 0];
			const at = RIVER.dockLanding(map, host.samples, end);
			if (at >= 0) RIVER.dockEnd(map, river, reach, last, hostIdx, host.samples[at]);
		}
	}
	return river;
};

const docked = (first, last) => ({ to: first >= 0 ? first : last, first: first >= 0, last: last >= 0, toFirst: first, toLast: last });

const main = map => line(map, [[32, 4], [32, 120]]);
const loop = (map, y0, y1, out, extra) => line(map, [[32, y0], [32 + out, y0 + 2], [32 + out, y1 - 2], [32, y1]], { closed: true, discharge: 0, dock: docked(0, 0), ...extra });

const balance = (river, label) => {
	const G = FLOWGRAPH;
	const net = new Float64Array(G.nodes);
	for (let v = 0; v < G.nodes; v++) net[v] = G.spring[v];
	for (let e = 0; e < G.edges; e++) {
		net[G.a[e]] -= G.carried[e];
		net[G.b[e]] += G.carried[e];
	}
	let out = 0;
	for (let v = 0; v < G.nodes; v++) {
		if (G.outlet[v]) out += net[v];
		else near(net[v], 0, 1e-15, `${label}: node ${v}`);
	}
	near(out, G.total, 1e-15, `${label}: outflow`);
	assert.equal(G.lost, 0, `${label}: lost`);
};

// level at the upper end of an edge, without the module's own walk
const climb = (e, reaches) => {
	const G = FLOWGRAPH;
	const reach = reaches[G.reachOf[e]];
	const forward = G.flow[e] > 0;
	const q = Math.abs(G.flow[e]);
	const list = reach.samples;
	let H = G.level[forward ? G.b[e] : G.a[e]];
	const from = forward ? G.i1[e] - 1 : G.i0[e] + 1;
	const end = forward ? G.i0[e] - 1 : G.i1[e] + 1;
	for (let i = from; i !== end; i += forward ? -1 : 1) {
		const c = G.drag[G.base[G.reachOf[e]] + (forward ? i : i - 1)] * q * Math.hypot(q, G.total * G.SLOW);
		const z = list[i].ground - list[i].d;
		let lo = 1e-9;
		let hi = 10;
		for (let k = 0; k < 200; k++) {
			const h = (lo + hi) / 2;
			if (z + h - H - c / Math.pow(h, 10 / 3) > 0) hi = h;
			else lo = h;
		}
		H = z + (lo + hi) / 2;
	}
	return H;
};

const consistent = (river, label) => {
	const G = FLOWGRAPH;
	assert.ok(G.converged, `${label}: converged in ${G.iterations}`);
	for (let e = 0; e < G.edges; e++) {
		if (!G.active[e] || Math.abs(G.flow[e]) <= G.total * 1e-3) continue;
		near(climb(e, river.reaches), G.level[G.flow[e] > 0 ? G.a[e] : G.b[e]], 1e-5, `${label}: head along edge ${e}`);
	}
};

const solved = (map, reaches, label) => {
	const river = ready(map, reaches);
	// a reach stored backward is turned round by the first pass; the second starts from its result
	FLOWGRAPH.route(map, river);
	FLOWGRAPH.route(map, river);
	consistent(river, label);
	balance(river, label);
	return river;
};

{
	const map = flat();
	const river = solved(map, [main(map), loop(map, 40, 80, 10)], 'one loop');
	const share = river.reaches[1].routeQ / Q;
	assert.ok(share > 0.25 && share < 0.5, `longer loop gets somewhat less than half: ${share}`);
	const further = solved(flat(), [main(map), loop(map, 40, 80, 25)], 'long loop').reaches[1].routeQ / Q;
	assert.ok(further < share, 'a longer way takes less');
	console.log(`ok   parallel branches share one head (${share.toFixed(3)}, longer ${further.toFixed(3)})`);
}

{
	const share = height => {
		const map = flat();
		for (let y = 38; y < 83; y++) for (let x = 38; x < 48; x++) map.heights[y * map.nx + x] += height;
		return solved(map, [main(map), loop(map, 40, 80, 10)], `ground +${height}`).reaches[1].routeQ / Q;
	};
	const level = share(0);
	const silted = share(0.03);
	const blocked = share(0.3);
	const dug = share(-0.03);
	assert.ok(silted < level * 0.8 && blocked < silted * 0.2 && dug >= level, `${dug} ${level} ${silted} ${blocked}`);
	console.log(`ok   raised ground takes water away (${level.toFixed(3)} -> ${silted.toFixed(3)} -> ${blocked.toExponential(1)})`);
}

{
	const map = flat();
	const river = solved(map, [main(map), loop(map, 30, 90, 14), loop(map, 45, 70, 8), line(map, [[46, 40], [58, 42], [58, 75], [46, 78]], { closed: true, discharge: 0, dock: docked(1, 1) })], 'nested');
	assert.ok(river.reaches.every(r => r.routeQ > 0.01 * Q));
	console.log(`ok   nested and overlapping loops, ${FLOWGRAPH.nodes} nodes, ${FLOWGRAPH.iterations} iterations`);
}

{
	const map = flat();
	const side = line(map, [[8, 10], [30, 50], [32, 60]], { cutLast: true, dock: docked(-1, 0) });
	const river = solved(map, [main(map), side], 'tributary');
	near(river.reaches[1].routeQ, Q, 1e-15, 'tributary keeps its spring');
	near(river.reaches[0].samples[river.reaches[0].samples.length - 1].settled, 2 * Q, 1e-15, 'both springs reach the outlet');
	console.log('ok   a tributary adds its water to the river');
}

{
	const map = flat();
	const twin = line(map, [[8, 4], [8, 120]]);
	const link = line(map, [[32, 30], [8, 60]], { closed: true, discharge: 0, dock: docked(0, 1) });
	const river = solved(map, [main(map), twin, link], 'link');
	const q = river.reaches[2].routeQ;
	assert.ok(q > 0.05 * Q, `link carries ${q}`);
	const end = r => river.reaches[r].samples[river.reaches[r].samples.length - 1].settled;
	near(end(0) + end(1), 2 * Q, 1e-15, 'two outlets');
	near(end(1), Q + q, 1e-15, 'the link crosses over');
	console.log('ok   a curve between two rivers moves water across');
}

{
	const map = flat();
	const backward = loop(map, 80, 40, 10);
	const river = solved(map, [main(map), backward], 'backward');
	const list = river.reaches[1].samples;
	assert.ok(list[0].y < list[list.length - 1].y, 'turned round');
	assert.ok(river.reaches[1].routeQ > 0.2 * Q);
	const stub = line(map, [[32, 50], [50, 60]], { closed: true, discharge: 0, dock: docked(0, -1) });
	solved(map, [main(map), stub], 'stub');
	assert.equal(stub.routeQ, 0, 'a dead end carries nothing');
	console.log('ok   loops run downhill whichever way they were stored; a dead end stays still');
}

{
	const map = flat();
	const river = ready(map, [main(map)]);
	FLOWGRAPH.route(map, river);
	assert.equal(river.reaches[0].routeQ, undefined, 'a river alone is left to its own flow');
	console.log('ok   an undocked river is not routed');
}

// an old curve left on the map takes water again once the river comes back to both its ends
{
	const old = points => line(flat(), points, {}).samples.map(s => ({ x: s.x, y: s.y, w: 3, bed: 3, speed: 0, load: 0, kappa: 0 }));
	const revive = (reaches, points, label) => {
		const map = flat();
		const river = ready(map, reaches(map));
		river.remnants = [{ samples: old(points), ready: true }];
		RIVER.resolveTopology(map, river);
		const back = river.reaches.find(r => r.recaptured);
		assert.ok(back, `${label}: revived`);
		assert.equal(river.remnants.length, 0);
		assert.ok(back.routeQ > 0.05 * Q, `${label}: share ${back.routeQ / Q}`);
		assert.ok(back.samples.every(s => s.settled > 0.05 * Q), `${label}: its share along the whole curve`);
		WATER.seedSediment(river);
		WATER.ledgerStart(map, river);
		for (let t = 0; t < STEPS; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		assert.ok(river.reaches.includes(back) && back.routeQ > 0.05 * Q, `${label}: still wet after ${STEPS} steps (${back.routeQ / Q})`);
		near(WATER.ledgerReconcile(map, river).residual, 0, 1e-9, `${label}: ledger`);
		return back.routeQ / Q;
	};
	const same = revive(map => [main(map)], [[32.6, 40], [44, 44], [44, 74], [32.6, 78]], 'same river');
	const upward = revive(map => [main(map)], [[32.6, 78], [44, 74], [44, 44], [32.6, 40]], 'stored backward');
	const across = revive(map => [main(map), line(map, [[8, 4], [8, 120]])], [[31.4, 40], [20, 50], [8.6, 66]], 'between rivers');
	console.log(`ok   old curves take water again (${same.toFixed(2)}, backward ${upward.toFixed(2)}, between rivers ${across.toFixed(2)})`);
}

// running water keeps its bed when its line moves onto higher ground; a dry bed goes back to the ground
{
	const map = flat();
	const river = solved(map, [main(map), loop(map, 40, 80, 10)], 'before the hump');
	const [through, side] = river.reaches;
	const before = side.routeQ / Q;
	const hump = 2 * RIVER.DEPTH;
	for (let i = 55; i < 60; i++) through.samples[i].ground += hump;
	const settle = speed => {
		for (const s of through.samples) s.speed = speed;
		for (let t = 0; t < 400; t++) WATER.holdBed(through.samples, 1);
		FLOWGRAPH.route(map, river);
		FLOWGRAPH.route(map, river);
		return side.routeQ / Q;
	};
	const running = settle(100 * LAW.MIN_SPEED);
	const dry = settle(0);
	near(running, before, 0.1, 'the river cuts through the hump');
	// the river ponds behind the hump and a little spills over it
	assert.ok(dry > 0.9 && dry <= 1, `a dry bed lies on the hump: ${dry}`);
	console.log(`ok   running water keeps its bed over a hump (loop ${before.toFixed(3)} -> ${running.toFixed(3)}, dry ${dry.toFixed(3)})`);
}

// a small piece between two curves stays only while another curve hangs on it
{
	const map = flat();
	const link = () => line(map, [[32, 60], [27, 62]], { closed: true, discharge: 0, dock: docked(0, 1) });
	const river = ready(map, [main(map), line(map, [[27, 4], [27, 120]]), link()]);
	river.reaches[2].routeQ = 0.2 * Q;
	assert.equal(RIVER.isLink(river, river.reaches[2]), false, 'nothing hangs on it');
	river.reaches.push(line(map, [[30, 61], [20, 80], [27, 100]], { closed: true, discharge: 0, dock: docked(2, 1) }));
	assert.equal(RIVER.isLink(river, river.reaches[2]), true, 'a curve hangs on it');
	river.reaches[2].routeQ = 0;
	assert.equal(RIVER.isLink(river, river.reaches[2]), false, 'a dry piece feeds nothing');
	console.log('ok   a small piece stays while it feeds another curve');
}

// a tributary cut by the river: the half with the spring feeds the river from then on
{
	const map = flat();
	const river = ready(map, [main(map), line(map, [[8.3, 20.4], [56.2, 90.1]])]);
	RIVER.resolveTopology(map, river);
	assert.equal(river.reaches.length, 3);
	const upper = river.reaches.find(r => r.cutLast);
	const lower = river.reaches.find(r => r.cutFirst);
	assert.ok(upper && lower && !upper.closed && !lower.closed);
	WATER.seedSediment(river);
	for (const recycle of [false, true]) {
		WATER.ledgerStart(map, river);
		for (let t = 0; t < STEPS; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle });
		near(upper.routeQ, Q, 1e-15, 'the spring keeps its water');
		const out = [river.reaches[0], lower].reduce((sum, r) => sum + r.samples[r.samples.length - 1].settled, 0);
		// the main stem's free tail grows to the sink row, which shifts the outlet split
		// and leaves the tail stations' applied flow lagging the routed flow by ~1e-6;
		// the routed balance itself stays exact
		near(out, 2 * Q, 1e-6, 'everything the springs give leaves the map');
		balance(river, 'cut tributary');
		near(WATER.ledgerReconcile(map, river).residual, 0, 1e-9, 'cut tributary: ledger');
	}
	console.log('ok   a cut tributary keeps its spring');
}

// more water at the spring travels down as a wave; a new share holds along a curve at once
{
	const map = flat();
	const river = ready(map, [line(map, [[32, 4], [32, 40]]), loop(map, 12, 28, 8)]);
	const [through, side] = river.reaches;
	// start from the steady amount profile of the settled shares, not a uniform prescription
	FLOWGRAPH.route(map, river);
	for (const r of river.reaches) {
		const sReach = RIVER.reachSlope(r.samples);
		r.samples.forEach((st, i) => {
			const c = WATER.celerityAt(r, st, sReach);
			const span = WATER.sectionLength(r.samples, i);
			st.vol = st.settled > 0 && c > 0 && span > 0 ? st.settled / c * span : 0;
			st.volLive = true;
		});
		RIVER.applyReachFlow(r);
	}
	// captured before stepping: growth appends past it, but the station itself stays
	// in the through path and still reports the wave passing it
	const last = through.samples[through.samples.length - 1];
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	near(last.settled, Q, 1e-12, 'settled');
	near(side.samples[0].settled, side.samples[side.samples.length - 1].settled, 1e-12, 'one share along the loop');
	RIVER.setReachQ(map, through, 2 * Q);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	near(through.samples[0].settled, 2 * Q, 1e-12, 'the spring share doubles at once');
	assert.ok(through.samples[0].q > Q, 'the head station starts filling at once');
	assert.ok(last.q < 1.01 * Q, `the outlet waits (${last.q})`);
	let before = last.q;
	for (let t = 0; t < 6000; t++) {
		WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		const now = last.q;
		assert.ok(now > before - 1e-2 * Q, `step ${t}: fell ${before} -> ${now}`);
		before = now;
	}
	near(before, 2 * Q, 0.15 * Q, 'the wave has passed');
	console.log('ok   a change at the spring travels down as a wave');
}

// sediment splits with the water
// sediment divides with the water: both arms of a junction draw from the one station they
// share, so nothing is handed between two cells and nothing is counted twice
{
	const map = flat();
	const river = ready(map, [main(map), loop(map, 40, 80, 10)]);
	FLOWGRAPH.route(map, river);
	const [through, side] = river.reaches;
	const vertex = side.samples[0];
	const at = through.samples.indexOf(vertex);
	assert.ok(at >= 0, 'the side mouth is the through reach\'s own station');
	for (const r of river.reaches) {
		RIVER.refresh(map, r, false);
		for (const s of r.samples) s.load = 0;
		LAW.updateReach(r);
	}
	vertex.load = 1;
	const held = WATER.suspendedLoad(river);
	assert.ok(Math.abs(held - 1) < 1e-12, `one vertex, one load: ${held}`);
	WATER.advectReach(through, 0.02);
	WATER.advectReach(side, 0.02);
	const inSide = side.samples.reduce((sum, s, i) => sum + (i === 0 ? 0 : s.load), 0);
	const inThrough = through.samples.reduce((sum, s, i) => sum + (i === at ? 0 : s.load), 0);
	const kept = WATER.suspendedLoad(river);
	assert.ok(inSide > 0 && inThrough > 0, `both arms draw from the vertex (${inSide}, ${inThrough})`);
	assert.ok(Math.abs(kept - 1) < 1e-12, `the junction makes no load: ${kept}`);
	assert.ok(kept - (inSide + inThrough) > 0, 'the vertex keeps what neither arm drew');
	// the draw each arm got is its own junction share of the vertex, the same number the
	// amount transport scales its outflow by
	const load = inSide / (inSide + inThrough);
	const ts = side.take && side.take[0] >= 0 ? side.take[0] : -1;
	const tt = through.take && through.take[at] >= 0 ? through.take[at] : -1;
	if (ts > 0 && tt > 0) near(load, ts / (ts + tt), 0.2, `sediment share follows the junction take (${load} of ${ts}/${tt})`);
	console.log(`ok   sediment splits with the water at one vertex (${load.toFixed(3)} of the load)`);
}

// a lifted ring is a seam pair: no union, no level edge, no invented drain
{
	const map = MAP.create(0.05, 16, 32);
	map.tilt = 0.2;
	map.wrapY = true;
	map.heights.fill(0);
	const column = (y0, y1, extra) => {
		const samples = [];
		for (let y = y0; y <= y1; y++) samples.push(Object.assign(RIVER.section(8, y), { d: RIVER.DEPTH, w: 4, wRef: 4 }));
		return { samples, roughness: RIVER.ROUGHNESS, discharge: 0, closed: false, dock: null, ...extra };
	};
	const stem = column(4, 20, { discharge: Q, dock: docked(-1, 1) });
	const loop = column(20, 36, { closed: true, dock: docked(0, 0) });
	const river = ready(map, [stem, loop]);
	// a closed loop across the seam still carries the spring to its own tail
	assert.equal(RIVER.endFacts(map, loop, true).kind, 'ring', 'a lifted closed reach is a ring');
	assert.ok(WATER.endTarget(map, river, loop, true), 'the ring tail resolves its paired station');
	FLOWGRAPH.route(map, river);
	FLOWGRAPH.route(map, river);
	const G = FLOWGRAPH;
	assert.equal(G.seamCount, 1, 'one seam pair');
	const tail = G.seamTail[0];
	const head = G.seamHead[0];
	assert.equal(tail, G.nodeAt[G.base[1] + loop.samples.length - 1], 'the tail is the ring end one lap down');
	assert.equal(head, G.nodeAt[G.base[1]], 'the head is the paired station one lap home');
	assert.notEqual(tail, head, 'tail and head are never unioned');
	assert.equal(G.edges, 2, 'one edge per reach, no level edge across the seam');
	assert.equal(G.hasCycle, false, 'no level cycle');
	assert.equal(G.outlet[tail], 1, 'the tail is the recovery boundary');
	for (let v = 0; v < G.nodes; v++) assert.equal(G.drains[v], 0, `node ${v} has no pinned drain`);
	near(G.carried[1], Q, 1e-12, 'the whole spring reaches the tail');
	consistent(river, 'seam pair');
	balance(river, 'seam pair');
	console.log('ok   a lifted ring is a seam pair, not a level edge or an invented drain');
}

// random curves on random ground: the balance is exact even where the solve is not
{
	let seed = 11;
	const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	let missed = 0;
	let most = 0;
	const cases = 300;
	for (let c = 0; c < cases; c++) {
		const map = flat(0.05 + rnd() * 0.3);
		for (let i = 0; i < map.heights.length; i++) map.heights[i] += rnd() * 0.06;
		const reaches = [main(map)];
		const count = 1 + Math.floor(rnd() * 6);
		for (let k = 0; k < count; k++) {
			const y0 = 10 + rnd() * 90;
			const y1 = 10 + rnd() * 90;
			const a = Math.floor(rnd() * reaches.length);
			const b = Math.floor(rnd() * reaches.length);
			const p = reaches[a].samples[Math.floor(rnd() * reaches[a].samples.length)];
			const q = reaches[b].samples[Math.floor(rnd() * reaches[b].samples.length)];
			reaches.push(line(map, [[p.x, p.y], [6 + rnd() * 50, y0], [6 + rnd() * 50, y1], [q.x, q.y]], { closed: true, discharge: 0, dock: docked(a, b) }));
		}
		const river = ready(map, reaches);
		FLOWGRAPH.route(map, river);
		most = Math.max(most, FLOWGRAPH.iterations);
		if (!FLOWGRAPH.converged) missed++;
		balance(river, `random ${c}`);
	}
	console.log(`ok   ${cases} random networks balance; ${missed} unconverged, at most ${most} iterations`);
	assert.ok(missed <= cases * 0.01, `${missed} unconverged`);
}
