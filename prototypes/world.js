// owns: the interactive river graph, source placement, deterministic reset, and frame stepping
// edit for: scenario seed, source lifecycle, graph initialization, and live parameter updates

var WORLD = {
	graph: null,
	sink: null,
	seed: 1729,
	geometry: 'shores',
	paused: false,
	frames: 0,
	lastStatus: 0,
	defaultSource: null,

	reset() {
		WORLD.graph = NODE.create();
		WORLD.sink = NODE.addNode(WORLD.graph, 'sink');
		WORLD.sink.x = MAP.width / 2;
		WORLD.sink.y = MAP.height - 5;
		WORLD.seed = 1729;
		MAP.tilt = 0.025;
		MAP.reset(WORLD.seed);
		MAP.setNoise(0.08);
		LAW.p.migK = 0.1;
		LAW.p.turnMax = 120;
		LAW.p.turnMode = 1;
		LAW.p.supply = 0;
		SHORE.opts.resist = MAP.resist;
		WORLD.geometry = 'shores';
		WORLD.paused = false;
		WORLD.frames = 0;
		WORLD.lastStatus = 0;
		WORLD.defaultSource = WORLD.addSource(MAP.width * 0.43, 12, 20, 5, false);
		NODE.compile(WORLD.graph);
	},

	addSource(x, y, q, amplitude = 0, compile = true) {
		x = Math.max(5, Math.min(MAP.width - 5, x));
		y = Math.max(5, Math.min(MAP.height - 24, y));
		const from = NODE.addNode(WORLD.graph, 'source', q, LAW.p.supply > 0 ? q * 0.25 : 0);
		from.x = x; from.y = y;
		const reach = RIVER.create(Math.ceil((MAP.height - y) / SHORE.opts.ds) * 3 + 96, q);
		const outletX = Math.max(5, Math.min(MAP.width - 5, x + (x < MAP.width / 2 ? 9 : -9)));
		if (!RIVER.initLine(reach, x, y, outletX, MAP.height - 5, undefined, amplitude, 2)) {
			WORLD.graph.nodes.pop();
			return null;
		}
		const edge = NODE.addReach(WORLD.graph, from, WORLD.sink, 1, 1, LAW.p.slope, MAP.height - y, reach);
		edge.sourceNode = from;
		if (compile) NODE.compile(WORLD.graph);
		return from;
	},

	removeSource(node) {
		if (!node || node.kind !== 'source') return false;
		for (let i = node.outgoing.length - 1; i >= 0; i--) NODE.removeEdge(WORLD.graph, node.outgoing[i]);
		const removed = NODE.removeNode(WORLD.graph, node);
		if (removed) NODE.compile(WORLD.graph);
		return removed;
	},

	pickSource(x, y) {
		let best = null, bestDistance = 5.5;
		for (let i = 0; i < WORLD.graph.nodes.length; i++) {
			const node = WORLD.graph.nodes[i];
			if (node.kind !== 'source') continue;
			const distance = Math.hypot(node.x - x, node.y - y);
			if (distance < bestDistance) { best = node; bestDistance = distance; }
		}
		return best;
	},

	placeSource(x, y, q) {
		const existing = WORLD.pickSource(x, y);
		if (existing) {
			WORLD.removeSource(existing);
			return false;
		}
		if (WORLD.addSource(x, y, q, 3)) return NODE.compile(WORLD.graph);
		return false;
	},

	setParameter(key, value) {
		if (key === 'Q') {
			for (let i = 0; i < WORLD.graph.nodes.length; i++) {
				const node = WORLD.graph.nodes[i];
				if (node.kind !== 'source') continue;
				node.sourceQ = value;
				if (LAW.p.supply > 0) node.sourceLoad = value * 0.25;
			}
			return;
		}
		if (key === 'tilt') { MAP.tilt = value; return; }
		if (key === 'noise') { MAP.setNoise(value); return; }
		if (key === 'migK') { LAW.p.migK = value; return; }
		if (key === 'turnMax') { LAW.p.turnMax = value; return; }
		if (key === 'turnMode') { LAW.p.turnMode = value === 'elastic' ? 1 : value === 'sin' ? 2 : 3; return; }
		if (key === 'supply') {
			LAW.p.supply = value === 'graded' ? 1 : 0;
			for (let i = 0; i < WORLD.graph.nodes.length; i++) {
				const node = WORLD.graph.nodes[i];
				if (node.kind === 'source') node.sourceLoad = LAW.p.supply > 0 ? node.sourceQ * 0.25 : 0;
			}
			return;
		}
		if (key === 'speed') WORLD.speed = value;
	},

	toggleGeometry() {
		WORLD.geometry = WORLD.geometry === 'shores' ? 'centerline' : 'shores';
	},

	togglePause() {
		WORLD.paused = !WORLD.paused;
	},

	stepFrame() {
		if (!WORLD.paused) {
			for (let i = 0; i < WORLD.speed; i++) if (!WATER.step('graph', WORLD.graph)) break;
		}
		WORLD.frames++;
		if (WORLD.frames - WORLD.lastStatus >= 20) {
			WORLD.lastStatus = WORLD.frames;
			WORLD.status();
		}
	},

	status() {
		let sources = 0, reaches = 0, settled = 0;
		for (let i = 0; i < WORLD.graph.nodes.length; i++) {
			const node = WORLD.graph.nodes[i];
			if (node.kind === 'source') sources++;
			settled += node.settled;
		}
		for (let i = 0; i < WORLD.graph.edges.length; i++) if (WORLD.graph.edges[i].reach) reaches++;
		UI.setStatus((WORLD.paused ? 'Paused' : 'Running') + '  ·  ' + sources + ' sources  ·  ' + reaches + ' reaches  ·  retained ' + settled.toFixed(2));
	},

	frame() {
		WORLD.stepFrame();
		RENDER.draw(WORLD.graph, UI.values.view, WORLD.geometry);
		requestAnimationFrame(WORLD.frame);
	}
};

WORLD.speed = 2;

if (typeof module !== 'undefined') module.exports = WORLD;
