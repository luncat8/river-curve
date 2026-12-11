// owns: lake-node river graph — node/reach pools, pioneer sources, universal intersection
//        -> lake node, conductance flow/sediment split, oxbow retirement.
// edit for: node caps and radii, contact thresholds, conductance law, flow minimums.

(function () {
	const MAX_NODES = 64;
	const MAX_REACHES = 96;
	const MAX_LINKS = 8;

	// Contact tuning, in map cells.
	const CONTACT_FACTOR = 0.45;      // distinct reaches: d < f * (wA + wB)
	const SELF_CONTACT_FACTOR = 0.85; // self pinch: d < f * wAvg
	const SELF_MIN_SEPS = 4;          // self pinch needs |i - j| * ds > f * wAvg
	const NODE_REUSE_FACTOR = 1.5;    // reuse a junction within roughly one channel width
	const CONTACT_INTERVAL = 4;       // steps between intersection sweeps
	const MERGES_PER_SWEEP = 4;
	const SINK_REUSE_DIST = 10;
	const Q_MIN = 0.03;               // starved branch floor
	const STARVE_SHARE = 0.35;        // a starved branch survives only above this share
	const POT_EPS = 1e-5;

	// Segment grid: 8-cell buckets over the 128 x 256 map.
	const CELL = 8;
	const GRID_W = 16;
	const GRID_H = 32;
	const MAX_GRID_ENTRIES = MAX_REACHES * spline.MAX_PTS * 4;

	const graph = {
		MAX_NODES,
		MAX_REACHES,
		engine: 'centerline',
		nodes: [],
		reaches: [],
		nodeCount: 0,
		reachCount: 0,
		stepCount: 0,
		lastSinkQ: 0,
		lastSinkLoad: 0,
		initialMass: 0,
		uphillFlips: 0,
		mergeCount: 0,
		oxbowCount: 0,
		initReach,
		spawnSource,
		removeSource,
		setEngine,
		refreshPotentials,
		step,
		solveFlow,
		exportState,
		fromState,
		totalLoad,
		systemMass,
		nodeAt,
		findNode,
		seedOmega,
	};

	const nodePool = [];
	const reachPool = [];
	const orderScratch = new Int32Array(MAX_NODES);
	const gridHead = new Int32Array(GRID_W * GRID_H);
	const gridNext = new Int32Array(MAX_GRID_ENTRIES);
	const gridReach = new Int32Array(MAX_GRID_ENTRIES);
	const gridSeg = new Int32Array(MAX_GRID_ENTRIES);
	let gridCount = 0;
	let gridRadius = 2;
	const contactScratch = new Float64Array(6);

	const pieceX = new Float32Array(spline.MAX_PTS);
	const pieceY = new Float32Array(spline.MAX_PTS);
	const pieceW = new Float32Array(spline.MAX_PTS);
	const pieceLoad = new Float32Array(spline.MAX_PTS);
	const pieceState = {
		n: 0, x: pieceX, y: pieceY, w: pieceW, load: pieceLoad, Q: 1,
		nSpine: 0, nLeft: 0, nRight: 0, engine: 'centerline',
		sourceX: 0, sourceY: 0, sinkX: 0, sinkY: 0,
	};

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
			id, index: id, active: false, pioneer: false,
			nodeIn: -1, nodeOut: -1,
			Q: 1, loadIn: 0, loadOut: 0, engineOut: 0, conductance: 1,
			sibling: -1, generation: 0,
			channel: null, excavated: 0,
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
		reach.pioneer = false;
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

	function channelN(reach) {
		const view = reach.channel.view;
		return view.nSpine || view.n || 0;
	}

	function reachLength(reach) {
		const view = reach.channel.view;
		const n = channelN(reach);
		let length = 0;
		for (let i = 1; i < n; i++) {
			const dx = view.x[i] - view.x[i - 1];
			const dy = view.y[i] - view.y[i - 1];
			length += Math.sqrt(dx * dx + dy * dy);
		}
		return Math.max(1e-6, length);
	}

	function reachWidth(reach) {
		const view = reach.channel.view;
		const n = channelN(reach);
		let sum = 0;
		for (let i = 0; i < n; i++) sum += view.w[i];
		return sum / Math.max(1, n);
	}

	function reachDepth(reach) {
		const view = reach.channel.view;
		const n = channelN(reach);
		if (!view.d) return terrain.depthForDischarge(reach.Q);
		let sum = 0;
		for (let i = 0; i < n; i++) sum += view.d[i];
		return sum / Math.max(1, n);
	}

	function createChannel() {
		return graph.engine === 'banks' ? createBankChannel() : createCenterChannel();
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

	function initReach(engine) {
		graph.engine = engine || graph.engine;
		resetGraph();
		hydro.ownsFeed = true;
		const source = addNode('source', 64, 24, 1.0);
		source.r = 2.5;
		stampLake(source);
		const sink = addNode('sink', 64, terrain.H - 1, 0);
		sink.r = 2.5;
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

	// Test/seed helper: a channel that runs down, U-turns, and comes back up a parallel
	// leg `neckFactor` widths away. Where the two legs pass each other the sweep reads a
	// neck pinch, detaches the loop into an oxbow and bridges the throat with a lake node.
	function seedOmega(reach, neckFactor) {
		const view = reach.channel.view;
		const n = channelN(reach);
		if (n < 24) return false;
		const width = view.w[0];
		const neck = (neckFactor === undefined ? 2.2 : neckFactor) * width;
		const x0 = view.x[0];
		const y0 = view.y[0];
		const legLen = Math.max(4 * width, view.y[n - 1] - y0);
		for (let i = 0; i < n; i++) {
			const t = i / (n - 1);
			let x;
			let y;
			if (t < 0.45) {
				const f = t / 0.45;
				x = x0;
				y = y0 + legLen * f;
			} else if (t < 0.55) {
				const f = (t - 0.45) / 0.1;
				const angle = Math.PI * f;
				x = x0 + neck * 0.5 * (1 - Math.cos(angle));
				y = y0 + legLen + neck * 0.5 * Math.sin(angle);
			} else {
				const f = (t - 0.55) / 0.45;
				x = x0 + neck;
				y = y0 + legLen - legLen * f;
			}
			view.x[i] = clampX(x);
			view.y[i] = clampY(y);
		}
		view.sourceX = view.x[0];
		view.sourceY = view.y[0];
		view.sinkX = view.x[n - 1];
		view.sinkY = view.y[n - 1];
		return true;
	}

	function setEngine(engine) {
		if (engine !== 'centerline' && engine !== 'banks') return false;
		if (engine === graph.engine) return true;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active) continue;
			const state = reach.channel.exportState();
			reach.channel = engine === 'banks' ? createBankChannel() : createCenterChannel();
			reach.channel.fromState(state);
		}
		graph.engine = engine;
		return true;
	}

	function removeSource(node) {
		if (!node || !node.active || node.kind !== 'source') return false;
		node.qSrc = 0;
		node.kind = 'lake';
		node.pot = potential(node.x, node.y);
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
		if (sink) {
			sink.r = 2.5;
			stampLake(sink);
		}
		return sink;
	}

	// A source with a pioneer reach aimed at (targetX, targetY), defaulting to the
	// downstream map edge.
	function spawnSource(x, y, qSrc, targetX, targetY) {
		const source = addNode('source', x, y, qSrc);
		if (!source) return null;
		source.r = 2.5;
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
		reach.pioneer = true;
		reach.channel.initReach(source.x, source.y, end.x, end.y, qSrc, 0.15);
		reach.Q = qSrc;
		// Carving the pioneer reach moved bed material into the channel; re-baseline so
		// the drift metric measures the simulation, not the initial excavation.
		graph.initialMass = systemMass();
		return source;
	}

	// Plan 2: the pioneer march ends at the first existing reach — joined through a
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
				if (!reach.active) continue;
				const limit = 0.45 * (wPath + reachWidth(reach));
				const view = reach.channel.view;
				const n = channelN(reach);
					for (let j = 0; j + 1 < n; j++) {
						const d = closestSegments(ax, ay, bx, by,
							view.x[j], view.y[j], view.x[j + 1], view.y[j + 1]);
						if (d > limit) continue;
						const tReach = contactScratch[5];
					const px = 0.5 * (contactScratch[0] + contactScratch[2]);
					const py = 0.5 * (contactScratch[1] + contactScratch[3]);
					const node = joinAt(reach, j, tReach, px, py, source);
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
		const w = reachWidth(reach);
		const reused = findNode(px, py, NODE_REUSE_FACTOR * Math.max(2.5, 0.65 * w));
		if (reused && reused !== source) {
			t = segmentParameter(reused.x, reused.y, reach.channel.view, seg);
			return splitReach(reach, seg, t, reused) ? reused : null;
		}
		const lake = addNode('lake', px, py, 0);
		if (!lake) return null;
		lake.r = Math.max(2.5, 0.65 * w);
		stampLake(lake);
		if (!splitReach(reach, seg, t, lake)) {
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

	// The closed sediment loop hands each engine's own boundary outflow back to the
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
		const length = reachLength(reach);
		const drop = from.pot - to.pot;
		const width = reachWidth(reach);
		if (drop <= POT_EPS || width <= 0) return 0;
		const slope = drop / length;
		const depth = reachDepth(reach);
		return width * depth * Math.sqrt(slope) / Math.max(length, width);
	}

	// --------------------------------------------------------------- step

	function step(dt) {
		graph.stepCount++;
		feedSources();
		solveFlow();
		stepReaches(dt);
		collectOutflow();
		if (graph.stepCount % CONTACT_INTERVAL === 0) sweepContacts();
		enforceFlow();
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
			if (reach.loadIn > 0) {
				const state = reach.channel.spineState || reach.channel;
				state.externalInflow = (state.externalInflow || 0) + reach.loadIn;
			}
			reach.loadIn = 0;
			reach.channel.stepReach(dt);
			reach.engineOut = reach.channel.loadOut || 0;
		}
	}

	// Every engine's boundary outflow leaves its channel in the same step: sink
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

	function enforceFlow() {
		const reaches = graph.reaches;
		for (let i = 0; i < reaches.length; i++) {
			const reach = reaches[i];
			if (!reach.active) continue;
			const from = nodePool[reach.nodeIn];
			if (!from) continue;
			if (reach.Q >= Q_MIN) continue;
			// A single-outflow branch carries share 1 and survives any positive Q;
			// only a fully dry branch (retired source, zero-drop uphill stub) falls below.
			if (reach.Q / Math.max(1e-9, from.qTotal) >= STARVE_SHARE) continue;
			flushLoadToTerrain(reach);
			dropReach(reach);
			i--;
		}
		// Retired sources leave a link-less lake node once its reach dries up; the
		// carved basin stays in the terrain, the node itself should not linger.
		for (let i = graph.nodes.length - 1; i >= 0; i--) {
			const node = graph.nodes[i];
			if (node.kind !== 'source' && node.inCount === 0 && node.outCount === 0) dropNode(node);
		}
	}

	// Release a retired reach's sediment into the bed so mass is not lost.
	function flushLoadToTerrain(reach) {
		const view = reach.channel.view;
		const n = channelN(reach);
		if (n < 2) return;
		for (let i = 0; i < n; i++) {
			let amount = view.load[i];
			if (!(amount > 0)) continue;
			const cx = view.x[i];
			const cy = view.y[i];
			for (let py = -1; py <= 1 && amount > 1e-9; py++) {
				for (let px = -1; px <= 1 && amount > 1e-9; px++) {
					const x = Math.round(cx) + px;
					const y = Math.round(cy) + py;
					if (x < 0 || y < 0 || x >= terrain.W || y >= terrain.H) continue;
					const idx = y * terrain.W + x;
					const room = Math.max(0, terrain.hPlain - terrain.heights[idx]);
					if (room <= 0) continue;
					const add = Math.min(room, amount * 0.25);
					terrain.heights[idx] = Math.fround(terrain.heights[idx] + add);
					amount -= add;
				}
			}
			if (amount > 1e-9) {
				const x = Math.max(0, Math.min(terrain.W - 1, Math.round(cx)));
				const y = Math.max(0, Math.min(terrain.H - 1, Math.round(cy)));
				const idx = y * terrain.W + x;
				terrain.heights[idx] = Math.fround(terrain.heights[idx] + amount);
			}
			view.load[i] = 0;
		}
	}

	// ----------------------------------------------------------- contacts

	function buildGrid() {
		gridHead.fill(-1);
		gridCount = 0;
		let widest = 0;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active) continue;
			const view = reach.channel.view;
			const n = channelN(reach);
			for (let k = 0; k < n; k++) widest = Math.max(widest, view.w[k]);
			for (let seg = 0; seg < n - 1; seg++) {
				const x0 = view.x[seg];
				const y0 = view.y[seg];
				const x1 = view.x[seg + 1];
				const y1 = view.y[seg + 1];
				const gx0 = Math.max(0, Math.min(GRID_W - 1, Math.floor(Math.min(x0, x1) / CELL)));
				const gx1 = Math.max(0, Math.min(GRID_W - 1, Math.floor(Math.max(x0, x1) / CELL)));
				const gy0 = Math.max(0, Math.min(GRID_H - 1, Math.floor(Math.min(y0, y1) / CELL)));
				const gy1 = Math.max(0, Math.min(GRID_H - 1, Math.floor(Math.max(y0, y1) / CELL)));
				for (let gy = gy0; gy <= gy1; gy++) {
					for (let gx = gx0; gx <= gx1; gx++) {
						if (gridCount >= MAX_GRID_ENTRIES) return;
						const entry = gridCount++;
						const cell = gy * GRID_W + gx;
						gridReach[entry] = reach.index;
						gridSeg[entry] = seg;
						gridNext[entry] = gridHead[cell];
						gridHead[cell] = entry;
					}
				}
			}
		}
		gridRadius = Math.max(2, Math.ceil(0.9 * widest / CELL) + 1);
	}

	function sweepContacts() {
		if (graph.reaches.length < 1) return;
		buildGrid();
		let merges = 0;
		for (let pass = 0; pass < MERGES_PER_SWEEP; pass++) {
			if (!findAndApplyContact()) break;
			merges++;
			buildGrid();
		}
		if (merges === 0) return;
		graph.mergeCount += merges;
		graph.initialMass = systemMass();
		refreshPotentials();
	}

	function findAndApplyContact() {
		for (let cell = 0; cell < gridHead.length; cell++) {
			for (let a = gridHead[cell]; a !== -1; a = gridNext[a]) {
				const reachA = reachPool[gridReach[a]];
				if (!reachA.active) continue;
				for (let gx = -gridRadius; gx <= gridRadius; gx++) {
					for (let gy = -gridRadius; gy <= gridRadius; gy++) {
						const c = neighborCell(cell, gx, gy);
						if (c < 0) continue;
						for (let b = gridHead[c]; b !== -1; b = gridNext[b]) {
							if (b === a) continue;
							const reachB = reachPool[gridReach[b]];
							if (!reachB.active) continue;
							if (tryContact(reachA, reachB, gridReach[a], gridSeg[a], gridReach[b], gridSeg[b])) return true;
						}
					}
				}
			}
		}
		return false;
	}

	function neighborCell(cell, dx, dy) {
		const cx = cell % GRID_W;
		const cy = (cell - cx) / GRID_W;
		const nx = cx + dx;
		const ny = cy + dy;
		if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) return -1;
		return ny * GRID_W + nx;
	}

	function tryContact(reachA, reachB, idA, segA, idB, segB) {
		const self = reachA === reachB;
		if (self ? segA >= segB : idA > idB) return false;
		if (!self && reachA.sibling === reachB.index) return false;
		if (!self && reachA.nodeOut === reachB.nodeIn) return false;
		if (!self && reachB.nodeOut === reachA.nodeIn) return false;
		const viewA = reachA.channel.view;
		const viewB = reachB.channel.view;
		const dist = closestSegments(viewA.x[segA], viewA.y[segA], viewA.x[segA + 1], viewA.y[segA + 1],
			viewB.x[segB], viewB.y[segB], viewB.x[segB + 1], viewB.y[segB + 1]);
		const tA = contactScratch[4];
		const tB = contactScratch[5];
		const wA = reachWidth(reachA);
		const wB = self ? wA : reachWidth(reachB);
		if (self) {
			if (segB - segA < 2) return false;
			const sepCells = (segB - segA) * spline.DS;
			if (dist > SELF_CONTACT_FACTOR * wA) return false;
			if (sepCells < SELF_MIN_SEPS * wA) return false;
		} else if (dist > CONTACT_FACTOR * (wA + wB)) {
			return false;
		}
		const px = 0.5 * (contactScratch[0] + contactScratch[2]);
		const py = 0.5 * (contactScratch[1] + contactScratch[3]);
		const width = Math.max(wA, wB);
		if (nearNode(reachA, px, py, width)) return false;
		if (!self && nearNode(reachB, px, py, width)) return false;
		return applyContact(reachA, reachB, segA, tA, segB, tB, px, py, self, width);
	}

	function nearNode(reach, x, y, width) {
		const a = nodePool[reach.nodeIn];
		const b = nodePool[reach.nodeOut];
		return withinNode(a, x, y, width) || withinNode(b, x, y, width);
	}

	function withinNode(node, x, y, width) {
		if (!node) return false;
		const limit = Math.max(4, 2 * node.r, node.r + NODE_REUSE_FACTOR * (width || 0));
		const dx = node.x - x;
		const dy = node.y - y;
		return dx * dx + dy * dy < limit * limit;
	}

	function applyContact(reachA, reachB, segA, tA, segB, tB, px, py, self, maxWidth) {
		if (graph.reachCount + 3 > MAX_REACHES) return false;
		const existing = findNode(px, py, NODE_REUSE_FACTOR * Math.max(2.5, 0.65 * maxWidth));
		let node = existing;
		if (!node) {
			node = addNode('lake', px, py, 0);
			if (!node) return false;
			node.r = Math.max(2.5, 0.65 * maxWidth);
			stampLake(node);
		}
		if (existing) {
			tA = segmentParameter(node.x, node.y, reachA.channel.view, segA);
			if (!self) tB = segmentParameter(node.x, node.y, reachB.channel.view, segB);
		}
		if (!self) {
			if (!splitReach(reachA, segA, tA, node)) return false;
			if (reachB.active && !splitReach(reachB, segB, tB, node)) return false;
			return true;
		}
		const upstream = splitReach(reachA, segA, tA, node);
		if (!upstream) return false;
		const rest = upstream.downstream;
		if (!rest || !rest.active) return false;
		const restSeg = segB - segA - (tA >= 1 - 1e-6 ? 1 : 0);
		const loop = splitReach(rest, restSeg, tB, node);
		if (!loop) return false;
		const oxbow = loop.upstream;
		if (oxbow && oxbow.active && oxbow.nodeIn === oxbow.nodeOut) {
			flushLoadToTerrain(oxbow);
			dropReach(oxbow);
			graph.oxbowCount++;
		}
		return true;
	}

	function splitReach(reach, seg, t, node) {
		const n = channelN(reach);
		if (seg < 0 || seg >= n - 1) return null;
		t = Math.max(0, Math.min(1, t));
		const view = reach.channel.view;
		const insertAfter = t > 1e-6;
		const upCount = seg + 1 + (insertAfter ? 1 : 0);
		const downFrom = seg + 1 + (t >= 1 - 1e-6 ? 1 : 0);
		const downCount = n - downFrom + 1;
		if (upCount < 2 || downCount < 2) return null;
		const upstream = addReach(nodePool[reach.nodeIn], node);
		const downstream = addReach(node, nodePool[reach.nodeOut]);
		if (!upstream || !downstream) {
			if (upstream) dropReach(upstream);
			if (downstream) dropReach(downstream);
			return null;
		}
		upstream.Q = reach.Q;
		downstream.Q = reach.Q;
		const nodeW = view.w[seg] + (view.w[seg + 1] - view.w[seg]) * t;
		const nodeLoad = view.load[seg] + (view.load[seg + 1] - view.load[seg]) * t;
		for (let i = 0; i < upCount; i++) {
			if (i < upCount - 1) {
				pieceX[i] = view.x[i];
				pieceY[i] = view.y[i];
				pieceW[i] = view.w[i];
				pieceLoad[i] = view.load[i];
				continue;
			}
			pieceX[i] = node.x;
			pieceY[i] = node.y;
			pieceW[i] = nodeW;
			pieceLoad[i] = nodeLoad;
		}
		setPiece(upstream, upCount, nodePool[reach.nodeIn], node);
		pieceX[0] = node.x;
		pieceY[0] = node.y;
		pieceW[0] = nodeW;
		pieceLoad[0] = nodeLoad;
		for (let i = 1; i < downCount; i++) {
			const source = downFrom + i - 1;
			pieceX[i] = view.x[source];
			pieceY[i] = view.y[source];
			pieceW[i] = view.w[source];
			pieceLoad[i] = view.load[source];
		}
		setPiece(downstream, downCount, node, nodePool[reach.nodeOut]);
		upstream.sibling = downstream.index;
		downstream.sibling = upstream.index;
		upstream.generation = reach.generation + 1;
		downstream.generation = reach.generation + 1;
		dropReach(reach);
		return { upstream, downstream };
	}

	function setPiece(reach, count, source, sink) {
		pieceState.n = count;
		pieceState.nSpine = count;
		pieceState.Q = reach.Q;
		pieceState.engine = graph.engine;
		pieceState.sourceX = source.x;
		pieceState.sourceY = source.y;
		pieceState.sinkX = sink.x;
		pieceState.sinkY = sink.y;
		reach.channel.fromState(pieceState);
	}

	function segmentParameter(px, py, view, seg) {
		return pointSegmentParameter(px, py,
			view.x[seg], view.y[seg], view.x[seg + 1], view.y[seg + 1]);
	}

	function pointSegmentParameter(px, py, ax, ay, bx, by) {
		const dx = bx - ax;
		const dy = by - ay;
		const lengthSq = dx * dx + dy * dy;
		if (lengthSq < 1e-12) return 0;
		return Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
	}

	function closestSegments(ax, ay, bx, by, cx, cy, dx, dy) {
		const abX = bx - ax;
		const abY = by - ay;
		const cdX = dx - cx;
		const cdY = dy - cy;
		const denom = abX * cdY - abY * cdX;
		if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) && Math.abs(denom) > 1e-12) {
			const acX = cx - ax;
			const acY = cy - ay;
			const tA = (acX * cdY - acY * cdX) / denom;
			const tB = (acX * abY - acY * abX) / denom;
			const x = ax + abX * tA;
			const y = ay + abY * tA;
			contactScratch[0] = x;
			contactScratch[1] = y;
			contactScratch[2] = x;
			contactScratch[3] = y;
			contactScratch[4] = tA;
			contactScratch[5] = tB;
			return 0;
		}
		let bestSq = Infinity;
		let t = pointSegmentParameter(ax, ay, cx, cy, dx, dy);
		let qx = cx + cdX * t;
		let qy = cy + cdY * t;
		let ex = ax - qx;
		let ey = ay - qy;
		bestSq = ex * ex + ey * ey;
		contactScratch[0] = ax;
		contactScratch[1] = ay;
		contactScratch[2] = qx;
		contactScratch[3] = qy;
		contactScratch[4] = 0;
		contactScratch[5] = t;
		t = pointSegmentParameter(bx, by, cx, cy, dx, dy);
		qx = cx + cdX * t;
		qy = cy + cdY * t;
		ex = bx - qx;
		ey = by - qy;
		let d2 = ex * ex + ey * ey;
		if (d2 < bestSq) {
			bestSq = d2;
			contactScratch[0] = bx;
			contactScratch[1] = by;
			contactScratch[2] = qx;
			contactScratch[3] = qy;
			contactScratch[4] = 1;
			contactScratch[5] = t;
		}
		t = pointSegmentParameter(cx, cy, ax, ay, bx, by);
		qx = ax + abX * t;
		qy = ay + abY * t;
		ex = cx - qx;
		ey = cy - qy;
		d2 = ex * ex + ey * ey;
		if (d2 < bestSq) {
			bestSq = d2;
			contactScratch[0] = qx;
			contactScratch[1] = qy;
			contactScratch[2] = cx;
			contactScratch[3] = cy;
			contactScratch[4] = t;
			contactScratch[5] = 0;
		}
		t = pointSegmentParameter(dx, dy, ax, ay, bx, by);
		qx = ax + abX * t;
		qy = ay + abY * t;
		ex = dx - qx;
		ey = dy - qy;
		d2 = ex * ex + ey * ey;
		if (d2 < bestSq) {
			bestSq = d2;
			contactScratch[0] = qx;
			contactScratch[1] = qy;
			contactScratch[2] = dx;
			contactScratch[3] = dy;
			contactScratch[4] = t;
			contactScratch[5] = 1;
		}
		return Math.sqrt(bestSq);
	}

	function segSegDistance(ax, ay, bx, by, cx, cy, dx, dy) {
		return closestSegments(ax, ay, bx, by, cx, cy, dx, dy);
	}

	function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
		const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
		const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
		const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
		return abC * abD < 0 && cdA * cdB < 0;
	}

	function refreshPotentials() {
		for (let i = 0; i < graph.nodes.length; i++) {
			const node = graph.nodes[i];
			node.pot = potential(node.x, node.y);
		}
	}

	// -------------------------------------------------------------- state

	function exportState() {
		return graph;
	}

	function fromState(state) {
		if (!state) return graph;
		graph.engine = state.engine || graph.engine;
		hydro.ownsFeed = true;
		refreshPotentials();
		return graph;
	}

	function totalLoad() {
		let sum = 0;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active) continue;
			sum += reach.channel.totalLoad() + reach.loadOut;
		}
		// Staged node reservoir counts as in-transit sediment; findings-pitfalls.md
		// (closed-loop accounting) requires it in the mass total.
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
