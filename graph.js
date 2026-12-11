// owns: persistent source/reach/lake network, live discharge routing, junction policy, map regeneration.
// edit for: node caps, junction placement, conductance law, sediment feed.
(function () {
	const MAX_NODES = 64;
	const MAX_REACHES = 96;
	const MAX_LINKS = 8;

	// Junction tuning, in map cells. A contact becomes a lake whose radius covers
	// roughly two thirds of a channel width.
	const NODE_REUSE_FACTOR = 1.5;
	const SINK_REUSE_DIST = 10;
	const POT_EPS = 1e-5;

	const graph = {
		MAX_NODES,
		MAX_REACHES,
		nodes: [],
		reaches: [],
		nodeCount: 0,
		reachCount: 0,
		stepCount: 0,
		lastSinkQ: 0,
		lastSinkLoad: 0,
		initialMass: 0,
		mergeCount: 0,
		oxbowCount: 0,
		initReach,
		spawnSource,
		setSourceDischarge,
		refreshPotentials,
		regenerate,
		step,
		solveFlow,
		nodeAt,
		reachById,
		findNode,
		totalLoad,
		systemMass,
		pieceState: {
			n: 0, x: contacts.buffers.x, y: contacts.buffers.y,
			w: contacts.buffers.w, load: contacts.buffers.load, Q: 1,
			sourceX: 0, sourceY: 0, sinkX: 0, sinkY: 0,
		},
		addReach,
		dropReach,
		onContact,
		nearNode,
		junctionAt,
		wasReused: false,
	};

	const nodePool = [];
	const reachPool = [];
	const orderScratch = new Int32Array(MAX_NODES);

	for (let i = 0; i < MAX_NODES; i++) nodePool.push(makeNode(i));
	for (let i = 0; i < MAX_REACHES; i++) reachPool.push(makeReach(i));

	function makeNode(id) {
		return {
			id, index: id, active: false, kind: 'lake',
			x: 0, y: 0, r: 2.5, pot: 0,
			qSrc: 0, qTotal: 0, loadIn: 0, loadTotal: 0,
			inCount: 0, outCount: 0,
			inReaches: new Int32Array(MAX_LINKS),
			outReaches: new Int32Array(MAX_LINKS),
		};
	}

	function makeReach(id) {
		return {
			id, index: id, active: false,
			nodeIn: -1, nodeOut: -1,
			Q: 1, loadIn: 0, loadOut: 0, engineOut: 0, conductance: 1,
			sibling: -1, generation: 0,
			channel: null,
		};
	}

	// ------------------------------------------------------------ pools

	function freeNodeSlot() {
		for (let i = 0; i < MAX_NODES; i++) if (!nodePool[i].active) return nodePool[i];
		return null;
	}

	function freeReachSlot() {
		for (let i = 0; i < MAX_REACHES; i++) if (!reachPool[i].active) return reachPool[i];
		return null;
	}

	function addNode(kind, x, y, qSrc) {
		const node = freeNodeSlot();
		if (!node) return null;
		node.active = true;
		node.kind = kind;
		node.x = clampX(x);
		// Edge sinks live on the boundary row so the reach spans the full map like
		// the standalone runner — one cell short flips the meander phase.
		node.y = kind === 'sink' ? Math.max(1, Math.min(terrain.H - 1, y)) : clampY(y);
		node.r = 2.5;
		node.qSrc = qSrc;
		node.qTotal = 0;
		node.loadIn = 0;
		node.loadTotal = 0;
		node.inCount = 0;
		node.outCount = 0;
		node.pot = potential(node.x, node.y);
		graph.nodeCount++;
		graph.nodes.push(node);
		return node;
	}

	function addReach(nodeIn, nodeOut) {
		const reach = freeReachSlot();
		if (!reach) return null;
		reach.active = true;
		reach.nodeIn = nodeIn.index;
		reach.nodeOut = nodeOut.index;
		reach.Q = 0;
		reach.loadIn = 0;
		reach.loadOut = 0;
		reach.engineOut = 0;
		reach.conductance = 1;
		reach.sibling = -1;
		reach.generation = 0;
		if (!reach.channel) reach.channel = createChannel();
		if (nodeIn.outCount < MAX_LINKS) nodeIn.outReaches[nodeIn.outCount++] = reach.index;
		if (nodeOut.inCount < MAX_LINKS) nodeOut.inReaches[nodeOut.inCount++] = reach.index;
		graph.reachCount++;
		graph.reaches.push(reach);
		return reach;
	}

	// Only a split or a failed junction replaces geometry: flow never removes a curve.
	function dropReach(reach) {
		if (!reach.active) return;
		const from = nodePool[reach.nodeIn];
		const to = nodePool[reach.nodeOut];
		if (from) from.outCount = shrink(from.outReaches, from.outCount, reach.index);
		if (to) to.inCount = shrink(to.inReaches, to.inCount, reach.index);
		reach.active = false;
		reach.nodeIn = -1;
		reach.nodeOut = -1;
		reach.Q = 0;
		reach.loadIn = 0;
		reach.loadOut = 0;
		reach.engineOut = 0;
		reach.sibling = -1;
		graph.reachCount--;
		const at = graph.reaches.indexOf(reach);
		if (at >= 0) graph.reaches.splice(at, 1);
	}

	function dropNode(node) {
		if (!node.active) return;
		node.active = false;
		node.kind = 'lake';
		node.qSrc = 0;
		node.qTotal = 0;
		node.loadIn = 0;
		node.loadTotal = 0;
		graph.nodeCount--;
		const at = graph.nodes.indexOf(node);
		if (at >= 0) graph.nodes.splice(at, 1);
	}

	function shrink(list, count, value) {
		for (let i = 0; i < count; i++) {
			if (list[i] !== value) continue;
			for (let j = i; j < count - 1; j++) list[j] = list[j + 1];
			return count - 1;
		}
		return count;
	}

	// --------------------------------------------------------- scalars

	function clampX(value) {
		return Math.max(1, Math.min(terrain.W - 2, value));
	}

	function clampY(value) {
		return Math.max(1, Math.min(terrain.H - 2, value));
	}

	function potential(x, y) {
		const bed = terrain.bedMode === 'dynamic' ? terrain.sampleHeight(x, y) : 0;
		return -terrain.slope * y + bed;
	}

	function stampLake(node) {
		// Lake basins are excavated from the bed; the spoil is booked to the source as
		// initial load so systemMass() stays invariant through node creation.
		const before = terrain.totalMass();
		stampLakeBasin(node);
		node.excavated = Math.max(0, before - terrain.totalMass());
	}

	function stampLakeBasin(node) {
		const depth = terrain.depthForDischarge(Math.max(0.05, node.qSrc + 0.2));
		const hBed = terrain.hWater - 0.6 * depth;
		const cx = node.x;
		const cy = node.y;
		const r = Math.max(1.5, node.r);
		const minX = Math.max(0, Math.floor(cx - r));
		const maxX = Math.min(terrain.W - 1, Math.ceil(cx + r));
		const minY = Math.max(0, Math.floor(cy - r));
		const maxY = Math.min(terrain.H - 1, Math.ceil(cy + r));
		for (let py = minY; py <= maxY; py++) {
			const dy = (py - cy) / r;
			const row = py * terrain.W;
			for (let px = minX; px <= maxX; px++) {
				const dx = (px - cx) / r;
				const d2 = dx * dx + dy * dy;
				if (d2 > 1) continue;
				const idx = row + px;
				const target = hBed + (terrain.hPlain - hBed) * d2;
				if (terrain.heights[idx] > target) terrain.heights[idx] = Math.fround(target);
			}
		}
	}

	// ------------------------------------------------------------ setup

	function initReach() {
		resetGraph();
		hydro.ownsFeed = true;
		const source = addNode('source', 64, 24, 1.0);
		stampLake(source);
		const sink = addNode('sink', 64, terrain.H - 1, 0);
		stampLake(sink);
		const reach = addReach(source, sink);
		reach.channel.initReach(source.x, source.y, sink.x, sink.y, 1.0, 0.15);
		reach.Q = 1.0;
		graph.initialMass = systemMass();
		return graph;
	}

	function resetGraph() {
		for (let i = 0; i < MAX_NODES; i++) {
			const node = nodePool[i];
			node.active = false;
			node.kind = 'lake';
			node.qSrc = 0;
			node.qTotal = 0;
			node.loadIn = 0;
			node.loadTotal = 0;
			node.inCount = 0;
			node.outCount = 0;
		}
		for (let i = 0; i < MAX_REACHES; i++) {
			const reach = reachPool[i];
			reach.active = false;
			reach.nodeIn = -1;
			reach.nodeOut = -1;
			reach.Q = 0;
			reach.loadIn = 0;
			reach.loadOut = 0;
			reach.engineOut = 0;
			reach.sibling = -1;
		}
		graph.nodes.length = 0;
		graph.reaches.length = 0;
		graph.nodeCount = 0;
		graph.reachCount = 0;
		graph.stepCount = 0;
		graph.lastSinkQ = 0;
		graph.lastSinkLoad = 0;
		graph.mergeCount = 0;
		graph.oxbowCount = 0;
	}

	// Regenerating the heightmap keeps the watershed: every shore curve is stamped
	// into the new terrain, so the map's noise can change under a live river.
	function regenerate(seed) {
		terrain.reset(seed);
		for (let i = 0; i < graph.nodes.length; i++) stampLake(graph.nodes[i]);
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active) continue;
			reach.channel.restamp();
		}
		refreshPotentials();
		graph.initialMass = systemMass();
		return graph;
	}

	function setSourceDischarge(node, discharge) {
		if (!node || !node.active || node.kind !== 'source') return false;
		node.qSrc = Math.max(0, Number(discharge) || 0);
		return true;
	}

	function findNode(x, y, maxDist) {
		let best = null;
		let bestDist = maxDist * maxDist;
		for (let i = 0; i < graph.nodes.length; i++) {
			const node = graph.nodes[i];
			const dx = node.x - x;
			const dy = node.y - y;
			const d2 = dx * dx + dy * dy;
			if (d2 < bestDist) {
				bestDist = d2;
				best = node;
			}
		}
		return best;
	}

	function sinkAt(x, y) {
		const existing = findNode(x, y, SINK_REUSE_DIST);
		if (existing && existing.kind === 'sink') return existing;
		const sink = addNode('sink', x, y, 0);
		stampLake(sink);
		return sink;
	}

	// A source with a pioneer reach aimed at (targetX, targetY), defaulting to the
	// downstream map edge.
	function spawnSource(x, y, qSrc, targetX, targetY) {
		const source = addNode('source', x, y, qSrc);
		if (!source) return null;
		stampLake(source);
		const tx = targetX === undefined ? x : targetX;
		const ty = targetY === undefined ? terrain.H - 1 : targetY;
		const ex = clampX(tx);
		const ey = Math.max(1, Math.min(terrain.H - 1, ty));
		qSrc = Math.max(0, qSrc);
		source.qSrc = qSrc;
		const joined = findPathHit(source.x, source.y, ex, ey, qSrc, source);
		const end = joined || sinkAt(ex, ey);
		if (!end) {
			dropNode(source);
			return null;
		}
		const reach = addReach(source, end);
		if (!reach) {
			dropNode(source);
			return null;
		}
		reach.channel.initReach(source.x, source.y, end.x, end.y, qSrc, 0.15);
		reach.Q = qSrc;
		// Carving the pioneer reach moved bed material into the channel; re-baseline so
		// the drift metric measures the simulation, not the initial excavation.
		graph.initialMass = systemMass();
		return source;
	}

	// The pioneer march ends at the first existing reach — joined through a
	// lake node — before it ever considers an interior sink.
	function findPathHit(sx, sy, ex, ey, qSrc, source) {
		const wPath = hydro.equilibriumWidth(qSrc);
		const dx = ex - sx;
		const dy = ey - sy;
		const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / spline.DS));
		for (let s = 0; s < steps; s++) {
			const t0 = s / steps;
			const t1 = (s + 1) / steps;
			const ax = sx + dx * t0;
			const ay = sy + dy * t0;
			const bx = sx + dx * t1;
			const by = sy + dy * t1;
			for (let r = 0; r < graph.reaches.length; r++) {
				const reach = graph.reaches[r];
				if (!reach.active || reach.nodeIn === reach.nodeOut) continue;
				const limit = 0.45 * (wPath + contacts.reachWidth(reach));
				const view = reach.channel.view;
				const n = reach.channel.n;
				for (let j = 0; j + 1 < n; j++) {
					const d = contacts.closestSegments(ax, ay, bx, by,
						view.x[j], view.y[j], view.x[j + 1], view.y[j + 1]);
					if (d > limit) continue;
					const scratch = contacts.scratch;
					const node = joinAt(reach, j, scratch[5],
						0.5 * (scratch[0] + scratch[2]),
						0.5 * (scratch[1] + scratch[3]), source);
					if (node) return node;
				}
			}
		}
		return null;
	}

	// Reuse whatever node already sits at the contact, else insert a lake and split
	// the crossed reach through it.
	function joinAt(reach, seg, t, px, py, source) {
		const a = nodePool[reach.nodeIn];
		const b = nodePool[reach.nodeOut];
		if (withinNode(a, px, py)) return a;
		if (withinNode(b, px, py)) return b;
		const w = contacts.reachWidth(reach);
		const reused = findNode(px, py, NODE_REUSE_FACTOR * Math.max(2.5, 0.65 * w));
		if (reused && reused !== source) {
			t = contacts.segmentParameter(reused.x, reused.y, reach.channel.view, seg);
			return contacts.splitReach(graph, reach, seg, t, reused) ? reused : null;
		}
		const lake = addNode('lake', px, py, 0);
		if (!lake) return null;
		lake.r = Math.max(2.5, 0.65 * w);
		stampLake(lake);
		if (!contacts.splitReach(graph, reach, seg, t, lake)) {
			dropNode(lake);
			return null;
		}
		return lake;
	}

	// --------------------------------------------------------------- flow

	// Feed only adds: the previous step's loopSediment reservoir sits in node.loadIn
	// until solveFlow distributes and clears it, so never zero it here.
	function feedSources() {
		if (hydro.params.sourceFeed !== 'graded') return;
		const totalSrc = sumSourceQ();
		for (let i = 0; i < graph.nodes.length; i++) {
			const node = graph.nodes[i];
			if (node.kind !== 'source') continue;
			const share = totalSrc > 1e-9 ? node.qSrc / totalSrc : 0;
			node.loadIn += hydro.equilibriumLoad(node.qSrc) * share;
		}
	}

	// The closed sediment loop hands each channel's own boundary outflow back to the
	// sources, in the same step it was measured. Feeding a lagged reservoir let stale
	// (larger) values round-trip and the map gained sediment every step.
	function loopSediment(totalOut) {
		if (hydro.params.sourceFeed !== 'loop' || !(totalOut > 0)) return;
		const totalSrc = sumSourceQ();
		if (!(totalSrc > 1e-9)) return;
		let allocated = 0;
		let last = null;
		for (let i = 0; i < graph.nodes.length; i++) {
			const node = graph.nodes[i];
			if (node.kind !== 'source') continue;
			node.loadIn += totalOut * (node.qSrc / totalSrc);
			allocated += node.loadIn;
			last = node;
		}
		if (last) last.loadIn += totalOut - allocated;
	}

	function sumSourceQ() {
		let sum = 0;
		for (let i = 0; i < graph.nodes.length; i++) {
			if (graph.nodes[i].kind === 'source') sum += graph.nodes[i].qSrc;
		}
		return sum;
	}

	function solveFlow() {
		const count = graph.nodes.length;
		for (let i = 0; i < count; i++) orderScratch[i] = i;
		for (let i = 0; i < count; i++) {
			for (let j = i + 1; j < count; j++) {
				if (graph.nodes[orderScratch[j]].pot > graph.nodes[orderScratch[i]].pot) {
					const t = orderScratch[i];
					orderScratch[i] = orderScratch[j];
					orderScratch[j] = t;
				}
			}
		}
		for (let s = 0; s < count; s++) {
			const node = graph.nodes[orderScratch[s]];
			let q = node.kind === 'source' ? node.qSrc : 0;
			let load = node.loadIn;
			for (let k = 0; k < node.inCount; k++) {
				const reach = reachPool[node.inReaches[k]];
				if (reach.nodeIn === node.index) continue;
				q += reach.Q;
				load += reach.loadOut;
			}
			node.qTotal = q;
			node.loadTotal = load;
			if (node.outCount === 0) {
				node.loadIn = 0;
				continue;
			}
			let gSum = 0;
			for (let k = 0; k < node.outCount; k++) {
				const reach = reachPool[node.outReaches[k]];
				reach.conductance = conductance(reach);
				gSum += reach.conductance;
			}
			if (gSum <= 1e-12) {
				node.loadIn = load;
				for (let k = 0; k < node.outCount; k++) {
					reachPool[node.outReaches[k]].Q = 0;
					reachPool[node.outReaches[k]].loadIn = 0;
				}
				for (let k = 0; k < node.inCount; k++) reachPool[node.inReaches[k]].loadOut = 0;
				continue;
			}
			for (let k = 0; k < node.outCount; k++) {
				const reach = reachPool[node.outReaches[k]];
				const share = reach.conductance / gSum;
				reach.Q = q * share;
				reach.loadIn = load * share;
			}
			node.loadIn = 0;
			for (let k = 0; k < node.inCount; k++) reachPool[node.inReaches[k]].loadOut = 0;
		}
	}

	function conductance(reach) {
		const from = nodePool[reach.nodeIn];
		const to = nodePool[reach.nodeOut];
		const length = contacts.reachLength(reach);
		const drop = from.pot - to.pot;
		if (drop <= POT_EPS) return 0;
		const seedQ = Math.max(reach.Q, from.qTotal);
		const width = Math.max(contacts.reachWidth(reach), Math.min(0.5, hydro.equilibriumWidth(seedQ)));
		const slope = drop / length;
		const depth = terrain.depthForDischarge(seedQ);
		if (width <= 0 || depth <= 0) return 0;
		return width * depth * Math.sqrt(slope) / Math.max(length, width);
	}

	// --------------------------------------------------------------- step

	function step(dt) {
		graph.stepCount++;
		feedSources();
		solveFlow();
		stepReaches(dt);
		collectOutflow();
		if (graph.stepCount % contacts.interval === 0) contacts.sweep(graph);
	}

	function isSinkTerminated(reach) {
		const to = nodePool[reach.nodeOut];
		return !!to && to.kind === 'sink';
	}

	function stepReaches(dt) {
		const reaches = graph.reaches;
		for (let i = 0; i < reaches.length; i++) {
			const reach = reaches[i];
			if (!reach.active) continue;
			reach.channel.Q = Math.max(0, reach.Q);
			if (reach.loadIn > 0) reach.channel.externalInflow = reach.loadIn;
			reach.loadIn = 0;
			reach.channel.stepReach(dt);
			reach.engineOut = reach.channel.loadOut || 0;
		}
	}

	// A channel's boundary outflow leaves it in the same step: sink
	// outflow goes through the closed loop back to the sources, the rest waits on
	// its out node for the next solveFlow pass.
	function collectOutflow() {
		let q = 0;
		let sinkLoad = 0;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active) continue;
			const out = reach.engineOut;
			reach.engineOut = 0;
			if (isSinkTerminated(reach)) {
				q += reach.Q;
				sinkLoad += out;
				continue;
			}
			reach.loadOut = out;
		}
		graph.lastSinkQ = q;
		graph.lastSinkLoad = sinkLoad;
		graph.reservoirLoad = sinkLoad;
		loopSediment(sinkLoad);
	}

	// -------------------------------------------------- junction seams

	function onContact(merges) {
		graph.mergeCount += merges;
		graph.initialMass = systemMass();
		refreshPotentials();
	}

	function nearNode(reach, x, y, width) {
		return withinNode(nodePool[reach.nodeIn], x, y, width) ||
			withinNode(nodePool[reach.nodeOut], x, y, width);
	}

	function withinNode(node, x, y, width) {
		if (!node) return false;
		const limit = Math.max(4, 2 * node.r, node.r + NODE_REUSE_FACTOR * (width || 0));
		const dx = node.x - x;
		const dy = node.y - y;
		return dx * dx + dy * dy < limit * limit;
	}

	// The lake a contact reports: reuse a junction within about a channel width, or
	// excavate a new one. Its radius covers the channel it bridges.
	function junctionAt(x, y, width) {
		const existing = findNode(x, y, NODE_REUSE_FACTOR * Math.max(2.5, 0.65 * width));
		graph.wasReused = !!existing;
		if (existing) return existing;
		const lake = addNode('lake', x, y, 0);
		if (!lake) return null;
		lake.r = Math.max(2.5, 0.65 * width);
		stampLake(lake);
		return lake;
	}

	function reachById(id) {
		return reachPool[id] && reachPool[id].active ? reachPool[id] : null;
	}

	function refreshPotentials() {
		for (let i = 0; i < graph.nodes.length; i++) {
			const node = graph.nodes[i];
			node.pot = potential(node.x, node.y);
		}
	}

	// -------------------------------------------------------------- state

	function totalLoad() {
		let sum = 0;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active) continue;
			sum += reach.channel.totalLoad() + reach.loadOut;
		}
		// Staged node reservoir counts as in-transit sediment; the closed-loop
		// accounting in findings requires it in the mass total.
		for (let i = 0; i < graph.nodes.length; i++) sum += graph.nodes[i].loadIn;
		return sum;
	}

	function systemMass() {
		return terrain.totalMass() + totalLoad();
	}

	function nodeAt(index) {
		return nodePool[index] || null;
	}

	globalThis.graph = graph;

	if (typeof module !== 'undefined') module.exports = graph;
})();
