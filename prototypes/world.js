// owns: the interactive river mesh and graph, source placement, deterministic reset, and frame stepping
// edit for: scenario seed, source lifecycle, mesh/graph initialization, and live parameter updates

var WORLD = {
	mesh: null,
	meshSink: null,
	graph: null,
	sink: null,
	seed: 1729,
	geometry: 'shores',
	paused: false,
	frames: 0,
	lastStatus: 0,
	defaultSource: null,

	reset() {
		WORLD.mesh = TOPO.create();
		WORLD.meshSink = FACES.addSink(WORLD.mesh, MAP.width / 2, MAP.height - 5);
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
		FACES.sync(WORLD.mesh);
		FACES.route(WORLD.mesh, FACES.heightOf(WORLD.mesh));
		NODE.compile(WORLD.graph);
	},

	addSource(x, y, q, amplitude = 0, compile = true) {
		x = Math.max(5, Math.min(MAP.width - 5, x));
		y = Math.max(5, Math.min(MAP.height - 24, y));
		const load = LAW.p.supply > 0 ? q * 0.25 : 0;
		const cap = Math.ceil((MAP.height - y) / SHORE.opts.ds) * 3 + 96;
		const outletX = Math.max(5, Math.min(MAP.width - 5, x + (x < MAP.width / 2 ? 9 : -9)));
		const meshReach = RIVER.create(cap, q);
		if (!RIVER.initLine(meshReach, x, y, outletX, MAP.height - 5, undefined, amplitude, 2)) return null;
		const sv = FACES.addSource(WORLD.mesh, x, y, q, load);
		FACES.addReach(WORLD.mesh, sv, WORLD.meshSink, meshReach);
		const from = NODE.addNode(WORLD.graph, 'source', q, load);
		from.x = x; from.y = y;
		const graphReach = RIVER.create(cap, q);
		RIVER.initLine(graphReach, x, y, outletX, MAP.height - 5, undefined, amplitude, 2);
		const edge = NODE.addReach(WORLD.graph, from, WORLD.sink, 1, 1, LAW.p.slope, MAP.height - y, graphReach);
		edge.sourceNode = from;
		sv.node = from;
		from.vert = sv;
		if (compile) {
			FACES.sync(WORLD.mesh);
			FACES.route(WORLD.mesh, FACES.heightOf(WORLD.mesh));
			NODE.compile(WORLD.graph);
		}
		return sv;
	},

	removeSource(src) {
		if (!src || src.kind !== 'source') return false;
		const node = src.node || src;
		const vert = src.vert || src;
		FACES.removeSource(WORLD.mesh, vert);
		if (node && node.outgoing) {
			for (let i = node.outgoing.length - 1; i >= 0; i--) NODE.removeEdge(WORLD.graph, node.outgoing[i]);
			if (NODE.removeNode(WORLD.graph, node)) NODE.compile(WORLD.graph);
		}
		return true;
	},

	pickSource(x, y) {
		let best = null, bestDistance = 5.5;
		const list = WORLD.geometry === 'shores' ? WORLD.mesh.sources : WORLD.graph.nodes;
		for (let i = 0; i < list.length; i++) {
			const node = list[i];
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
		return !!WORLD.addSource(x, y, q, 3, true);
	},

	setParameter(key, value) {
		if (key === 'Q') {
			for (let i = 0; i < WORLD.mesh.sources.length; i++) {
				const v = WORLD.mesh.sources[i];
				v.sourceQ = value;
				if (LAW.p.supply > 0) v.sourceLoad = value * 0.25;
			}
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
			for (let i = 0; i < WORLD.mesh.sources.length; i++) {
				const v = WORLD.mesh.sources[i];
				v.sourceLoad = LAW.p.supply > 0 ? v.sourceQ * 0.25 : 0;
			}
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
			const state = WORLD.geometry === 'shores' ? WORLD.mesh : WORLD.graph;
			for (let i = 0; i < WORLD.speed; i++) if (!WATER.step(WORLD.geometry, state)) break;
		}
		WORLD.frames++;
		if (WORLD.frames - WORLD.lastStatus >= 20) {
			WORLD.lastStatus = WORLD.frames;
			WORLD.status();
		}
	},

	status() {
		if (WORLD.geometry === 'shores') {
			const sources = WORLD.mesh.sources.length;
			const bodies = WORLD.mesh.reaches.length;
			const settled = WORLD.mesh.settled || 0;
			UI.setStatus((WORLD.paused ? 'Paused' : 'Running') + '  ·  ' + sources + ' sources  ·  ' + bodies + ' reaches  ·  retained ' + settled.toFixed(2));
			return;
		}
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
		RENDER.draw(WORLD.geometry === 'shores' ? WORLD.mesh : WORLD.graph, UI.values.view, WORLD.geometry);
		requestAnimationFrame(WORLD.frame);
	}
};

WORLD.speed = 2;

if (typeof module !== 'undefined') module.exports = WORLD;
