// owns: mesh topology & flow acceptance test — four crossings, two seam crossings, tilt ± and dynamic tilt flip
// edit for: planarity (0 crossings raw & folded), finite widths, no dry reaches, node balance, and seam continuity
const assert = require('node:assert/strict');
const M = require('./mesh_scene.js');

const close = (a, b, msg, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

// check Kirchhoff balance on the steady edge shares at every internal node (neither spring nor outlet)
const checkNodes = (tag) => {
	const G = FLOWGRAPH;
	const net = new Float64Array(G.nodes);
	for (let v = 0; v < G.nodes; v++) net[v] = G.spring[v];
	for (let e = 0; e < G.edges; e++) {
		if (!G.active[e]) continue;
		const q = G.flow[e] >= 0 ? G.steady[e] : -G.steady[e];
		net[G.a[e]] -= q;
		net[G.b[e]] += q;
	}
	for (let v = 0; v < G.nodes; v++) {
		if (G.outlet[v]) continue;
		close(net[v], 0, `${tag} node v${v} flow balance`, 1e-7);
	}
};

// check zero raw/folded crossings, finite positive widths/flows, and heights above zero
const checkInvariants = (tag, map, river) => {
	const cross = RIVER.findAllCrossings(map, river);
	assert.equal(cross.length, 0, `${tag}: expected 0 curve crossings, got ${cross.length}`);
	let minH = Infinity;
	for (let i = 0; i < map.heights.length; i++) if (map.heights[i] < minH) minH = map.heights[i];
	assert.ok(minH > 0, `${tag}: baseline terrain height stays above 0 (min=${minH})`);
	for (let r = 0; r < river.reaches.length; r++) {
		const list = river.reaches[r].samples;
		for (let i = 0; i < list.length; i++) {
			const s = list[i];
			assert.ok(Number.isFinite(s.w) && Number.isFinite(s.q) && Number.isFinite(s.d) && Number.isFinite(s.wl), `${tag}: reach ${r}[${i}] non-finite`);
			assert.ok(s.w < 60, `${tag}: reach ${r}[${i}] width blew up (${s.w})`);
		}
		const minQ = list.reduce((m, s) => Math.min(m, M.q(s)), Infinity);
		assert.ok(minQ > 0, `${tag}: reach ${r} has dry station (minQ=${minQ})`);
	}
};

// check that the mesh has 4 crossings (8 reaches), 4 springs totaling 0.20, no crossings,
// no dry segment, and the big 0.16 arm distributes across downstream edges
const checkBoot = (tilt) => {
	const { map, river } = M.build(tilt);
	M.wet(map, river);
	assert.equal(river.reaches.length, 8, `tilt=${tilt}: 4 crossings cut the 4 curves into 8 reaches`);
	close(FLOWGRAPH.total, 0.20, `tilt=${tilt}: four springs total 0.20`, 1e-9);
	assert.equal(FLOWGRAPH.lost, 0, `tilt=${tilt}: no water lost at boot`);
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-9, `tilt=${tilt}: boot ledger closes`);
	checkNodes(`boot tilt=${tilt}`);
	// topology-cut end visits are born amount-free; a short settle lets transport fill them
	M.run(map, river, 60);
	checkInvariants(`boot tilt=${tilt}`, map, river);

	// the 0.16 spring feeds its host crossing node, which splits the flow across 2+ outgoing edges
	const bigSpring = river.reaches.find(r => Math.abs(r.discharge - 0.16) < 1e-9);
	assert.ok(bigSpring, `tilt=${tilt}: 0.16 spring reach exists`);
	const bigEdge = [...Array(FLOWGRAPH.edges).keys()].find(e => river.reaches[FLOWGRAPH.reachOf[e]] === bigSpring);
	assert.ok(bigEdge !== undefined, `tilt=${tilt}: 0.16 spring has a graph edge`);
	const joinNode = FLOWGRAPH.flow[bigEdge] > 0 ? FLOWGRAPH.b[bigEdge] : FLOWGRAPH.a[bigEdge];
	const hostReach = FLOWGRAPH.reachOf[[...Array(FLOWGRAPH.edges).keys()].find(e => e !== bigEdge && (FLOWGRAPH.a[e] === joinNode || FLOWGRAPH.b[e] === joinNode))];
	const outs = [...Array(FLOWGRAPH.edges).keys()].filter(e => {
		const r = river.reaches[FLOWGRAPH.reachOf[e]];
		return r !== bigSpring && FLOWGRAPH.carried[e] !== 0 && Math.abs(FLOWGRAPH.carried[e]) > 0.001 && (FLOWGRAPH.reachOf[e] === hostReach || r.cutFirst);
	});
	assert.ok(outs.length >= 2, `tilt=${tilt}: 0.16 arm divides across downstream arms (${outs.length})`);
	console.log(`ok   boot tilt=${tilt}: 8 reaches, 0 crossings, gTot=0.20, all wet, node balance exact`);
	return { map, river };
};

// run 600 steps: remains 8 connected reaches with 0 crossings, 2 seam crossings on the
// downhill Y border, no dry reaches, finite widths, exact Kirchhoff balance, and closed ledger
const checkRun = (tilt) => {
	const { map, river } = checkBoot(tilt);
	M.run(map, river, 600);
	assert.equal(river.reaches.length, 8, `tilt=${tilt} after 600: stays 8 reaches`);
	close(FLOWGRAPH.total, 0.20, `tilt=${tilt} after 600: graph total stays 0.20`, 1e-9);
	assert.equal(FLOWGRAPH.lost, 0, `tilt=${tilt} after 600: lost stays 0`);
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-9, `tilt=${tilt} after 600: ledger closes`);
	checkNodes(`run tilt=${tilt}`);
	checkInvariants(`run tilt=${tilt}`, map, river);

	const seamReaches = river.reaches.filter(r => MAP.lapOf(map, M.tail(r).y) - MAP.lapOf(map, M.head(r).y) >= 1);
	assert.ok(seamReaches.length >= 2, `tilt=${tilt}: at least two curves cross the Y seam (${seamReaches.length})`);
	for (const r of seamReaches) {
		const list = r.samples;
		for (let i = 1; i < list.length; i++) {
			assert.ok(list[i].wl <= list[i - 1].wl + 1e-9, `tilt=${tilt}: waterline never rises across seam`);
		}
		if (tilt < 0) assert.ok(M.tail(r).y < 0, `tilt=${tilt}: negative tilt crosses the top edge (y=${M.tail(r).y})`);
		else assert.ok(M.tail(r).y >= map.ny, `tilt=${tilt}: positive tilt crosses the bottom edge (y=${M.tail(r).y})`);
	}
	console.log(`ok   run tilt=${tilt}: 8 reaches, ${seamReaches.length} seam crossings, 0 intersections, all wet, lost=0, ledger=0`);
};

checkRun(0.2);
checkRun(-0.2);

// live tilt flip: changing tilt from +0.2 to -0.2 keeps the graph planar, wet, and balanced
{
	const { map, river } = M.build(0.2);
	M.wet(map, river);
	assert.equal(MAP.lapSign(map), 1, 'initial tilt +0.2 slopes toward +Y');
	for (const r of river.reaches) RIVER.setTilt(map, r, -0.2);
	assert.equal(MAP.lapSign(map), -1, 'flipped tilt -0.2 slopes toward -Y');
	FLOWGRAPH.route(map, river);
	close(FLOWGRAPH.total, 0.20, 'tilt flip: graph total stays 0.20', 1e-9);
	assert.equal(FLOWGRAPH.lost, 0, 'tilt flip: lost stays 0');
	checkNodes('tilt flip +0.2 -> -0.2');
	M.run(map, river, 60);
	checkInvariants('tilt flip +0.2 -> -0.2', map, river);
	assert.ok(Math.abs(WATER.ledgerReconcile(map, river).residual) < 1e-9, 'tilt flip: ledger closes');
	console.log('ok   live tilt flip +0.2 -> -0.2: gradient flips, 0 crossings, lost=0');
}

console.log('mesh_flow_fixtures=pass');
