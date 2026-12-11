// owns: persistent source/reach/lake network, head growth, live discharge routing, junction policy, map regeneration.
// edit for: node caps, growth rate/steering, junction placement, conductance law, sediment feed.
(function () {
	const MAX_NODES = 64;
	const MAX_REACHES = 96;
	const MAX_LINKS = 8;

	// Junction tuning, in map cells. A contact becomes a lake whose radius covers
	// roughly two thirds of a channel width.
	const NODE_REUSE_FACTOR = 1.5;
	const POT_EPS = 1e-5;

	// Head growth: how far a source is seeded from its head, how fast the head
	// advances per step, and the candidate turn/steering trade in potential units.
	const GROW_SEED = 14;
	const GROW_RATE = 0.12;
	const GROW_TURN = 0.0015;
	// The head slips laterally toward its target column (and the wave seed) at a
	// bounded rate; descent candidates stay pure slope, so the grown course is a
	// smooth sine instead of a turn-penalty zigzag.
	const GROW_SLIP = 0.06;
	const GROW_ATTACH = 1.5;
	// A sine on the grown course is the meander seed: a dead-straight line has
	// zero curvature and migration has nothing to amplify. The amplitude has to
	// dominate the grid-scale zigzag from birth or the bend budget reads the
	// zigzag's sign flips as short runs and tapers migration to a stall.
	const GROW_WAVE_AMP = 4;
	const GROW_WAVE = 2 * Math.PI / 77;
	const GROW_TURN_STEP = 7.5 * Math.PI / 180;
	const candSin = new Float64Array(9);
	const candCos = new Float64Array(9);
	for (let k = -4; k <= 4; k++) {
		candSin[k + 4] = Math.sin(k * GROW_TURN_STEP);
		candCos[k + 4] = Math.cos(k * GROW_TURN_STEP);
	}
	const growScratch = [];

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
		setMode,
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
		channelMode: 'shores',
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
			growing: false, targetX: 0, approach: null,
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
		node.kind = kind === 'mouth' ? 'mouth' : kind;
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
		node.growing = false;
		node.targetX = node.x;
		node.approach = null;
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
		if (!reach.channel) reach.channel = createChannel(graph.channelMode);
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
		node.growing = false;
		node.approach = null;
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
		return terrain.sampleHeight(x, y);
	}

	// A junction is where water meets, so its basin is relative to the ground it
	// sits on, not to a global waterline. Excavated volume is booked to the node's
	// staged load so systemMass() is invariant through node creation.
	// In shores mode a junction is bookkeeping only: the curves already meet, so
	// no basin is dug and no extra water surface appears. In the centerline mode
	// a junction still gets its basin, because there the lake is what the curves
	// read their level from.
	function stampLake(node) {
		if (graph.channelMode !== 'centerline') {
			node.excavated = 0;
			return;
		}
		const surface = terrain.sampleHeight(node.x, node.y);
		const depth = hydro.depthFor(Math.max(0.05, node.qSrc + 0.2));
		const result = terrain.digBowl(node.x, node.y, Math.max(1.5, node.r), surface, 0.6 * depth, Infinity);
		node.excavated = result.cut;
		node.loadIn += result.cut;
	}

	// Switching mode rebuilds the curves: shores mode reads its level from the
	// heightmap under the water, centerline mode carries a basin at junctions.
	function setMode(mode) {
		const next = mode === 'centerline' ? 'centerline' : 'shores';
		if (graph.channelMode === next) return graph;
		graph.channelMode = next;
		for (let i = 0; i < MAX_REACHES; i++) reachPool[i].channel = null;
		initReach();
		return graph;
	}

	// ------------------------------------------------------------ setup

	// The boot watershed is a source and a growing head: no line is drawn across
	// the map, the reach advances downhill and terminates on its own.
	function initReach() {
		resetGraph();
		hydro.ownsFeed = true;
		const source = addNode('source', 64, 24, 1.0);
		stampLake(source);
		const head = addHead(source.x, Math.min(terrain.H - 2, source.y + GROW_SEED), source.x);
		if (!head) {
			dropNode(source);
			return graph;
		}
		const reach = addReach(source, head);
		if (!reach) {
			dropNode(head);
			dropNode(source);
			return graph;
		}
		reach.channel.initReach(source.x, source.y, head.x, head.y, 1.0, 0.15);
		reach.Q = 1.0;
		// The channel's own restamp is a baseline for itself; the graph's baseline
		// has to be taken after every basin is stamped, or the first excavated bowl
		// reads as a loss.
		reach.channel.initialMass = reach.channel.systemMass();
		graph.initialMass = systemMass();
		return graph;
	}

	// A terminal head the reach can advance. Heads carry no basin of their own:
	// the channel carves the path, and a head that settles becomes a stamped lake.
	function addHead(x, y, targetX) {
		// In the two-shore model the growing end is just the open end of the curve,
		// not a lake: no basin, no water surface of its own. It still lives in the
		// node table because reaches are node-to-node, but it carries no water.
		const head = addNode(graph.channelMode === 'centerline' ? 'lake' : 'mouth', x, y, 0);
		if (!head) return null;
		head.growing = true;
		head.targetX = targetX;
		return head;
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
			node.growing = false;
			node.approach = null;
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

	// A source with a short downhill pioneer: it joins an existing river on contact,
	// otherwise it grows from the head, steering toward targetX (default: its column).
	function spawnSource(x, y, qSrc, targetX) {
		const source = addNode('source', x, y, qSrc);
		if (!source) return null;
		stampLake(source);
		qSrc = Math.max(0, qSrc);
		source.qSrc = qSrc;
		const column = targetX === undefined ? source.x : clampX(targetX);
		const seedY = Math.min(terrain.H - 2, source.y + GROW_SEED);
		const joined = findPathHit(source.x, source.y, source.x, seedY, qSrc, source);
		const end = joined || addHead(source.x, seedY, column);
		if (!end) {
			dropNode(source);
			return null;
		}
		const reach = addReach(source, end);
		if (!reach) {
			if (!joined) dropNode(end);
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

	// -------------------------------------------------------------- growth

	// Advance every terminal growing head that carries water.
	function growHeads() {
		let count = 0;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (growsNow(reach)) growScratch[count++] = reach;
		}
		for (let i = 0; i < count; i++) {
			const reach = growScratch[i];
			if (growsNow(reach)) stepHead(reach, nodePool[reach.nodeOut]);
		}
		growScratch.length = 0;
	}

	function growsNow(reach) {
		if (!reach.active || reach.Q <= 0) return false;
		const head = reach.nodeOut >= 0 ? nodePool[reach.nodeOut] : null;
		if (!head || !head.growing || head.outCount !== 0) return false;
		// A head that has turned past the soft limit settles where it stands.
		if (reach.channel.headOpen && !reach.channel.headOpen()) {
			becomePond(head);
			return false;
		}
		return true;
	}

	// One step of a head: walk to an attached node, stop at the map edge, pick the
	// best descent candidate, resolve a contact, or stall into a pond.
	function stepHead(reach, head) {
		if (head.approach) {
			if (head.approach.active) {
				walkToNode(reach, head, head.approach);
				return;
			}
			head.approach = null;
		}
		if (atMapEdge(head)) {
			becomeSink(reach, head);
			return;
		}
		const channel = reach.channel;
		const last = channel.n - 1;
		const tx = channel.tx[last];
		const ty = channel.ty[last];
		let bestScore = Infinity;
		let bestX = head.x;
		let bestY = head.y;
		for (let k = -4; k <= 4; k++) {
			const c = candCos[k + 4];
			const s = candSin[k + 4];
			const px = clampX(head.x + (tx * c - ty * s) * GROW_RATE);
			const py = clampY(head.y + (tx * s + ty * c) * GROW_RATE);
			// Global descent only: the bed's noise field dominates a single
			// step's descent and would kink the course, and the bend budget
			// counts raw-kappa spikes as turn, stalling meander growth.
			const score = -terrain.slope * py + GROW_TURN * Math.abs(k);
			if (score < bestScore) {
				bestScore = score;
				bestX = px;
				bestY = py;
			}
		}
		// Water never climbs: without a descent the head ponds where it stands.
		if (bestY <= head.y) {
			becomePond(head);
			return;
		}
		const target = head.targetX + GROW_WAVE_AMP * Math.sin(bestY * GROW_WAVE);
		const slip = Math.max(-GROW_SLIP, Math.min(GROW_SLIP, target - bestX));
		bestX = clampX(bestX + slip);
		const hit = findGrowthContact(reach, head.x, head.y, bestX, bestY);
		if (hit) {
			resolveGrowthContact(reach, head, hit);
			return;
		}
		moveHead(reach, head, bestX, bestY);
		if (atMapEdge(head)) becomeSink(reach, head);
	}

	const growHit = { reach: null, seg: 0, t: 0, px: 0, py: 0 };

	// The first river within the water the head carries, over the step it is about
	// to take. The head's own curve is left to the contact sweep.
	function findGrowthContact(reach, ax, ay, bx, by) {
		const ownWidth = contacts.reachWidth(reach);
		for (let r = 0; r < graph.reaches.length; r++) {
			const other = graph.reaches[r];
			if (!other.active || other === reach) continue;
			// Reach already joined to ours through a shared node: touching there is
			// the join itself, not a new junction (same rule as the contact sweep).
			if (other.nodeOut === reach.nodeIn || other.nodeIn === reach.nodeOut) continue;
			const limit = 0.45 * (ownWidth + contacts.reachWidth(other));
			const view = other.channel.view;
			const n = other.channel.n;
			for (let j = 0; j + 1 < n; j++) {
				const d = contacts.closestSegments(ax, ay, bx, by,
					view.x[j], view.y[j], view.x[j + 1], view.y[j + 1]);
				if (d > limit) continue;
				const scratch = contacts.scratch;
				growHit.reach = other;
				growHit.seg = j;
				growHit.t = scratch[5];
				growHit.px = 0.5 * (scratch[0] + scratch[2]);
				growHit.py = 0.5 * (scratch[1] + scratch[3]);
				return growHit;
			}
		}
		return null;
	}

	// Land the head on the contact: walk to a node that already sits there, or turn
	// the head into the junction and split the crossed reach through it.
	// In the two-shore model a head that reaches another curve sets the junction
	// as the meeting of the water: it stops, and the curves' own shores carry the
	// join. Only the centerline mode needs a node and a split there.
	function resolveGrowthContact(reach, head, hit) {
		if (graph.channelMode !== 'centerline') {
			becomePond(head);
			return;
		}
		const width = Math.max(contacts.reachWidth(hit.reach), contacts.reachWidth(reach));
		const reused = findNode(hit.px, hit.py, NODE_REUSE_FACTOR * Math.max(2.5, 0.65 * width));
		if (reused && reused !== head) {
			head.approach = reused;
			return;
		}
		moveHead(reach, head, clampX(hit.px), clampY(hit.py));
		if (!contacts.splitReach(graph, hit.reach, hit.seg, hit.t, head)) {
			// The hit sat on the crossed reach's end segment: walk to that node.
			const other = hit.reach;
			const a = nodePool[other.nodeIn];
			const b = nodePool[other.nodeOut];
			const da = a.active ? (a.x - head.x) * (a.x - head.x) + (a.y - head.y) * (a.y - head.y) : Infinity;
			const db = b.active ? (b.x - head.x) * (b.x - head.x) + (b.y - head.y) * (b.y - head.y) : Infinity;
			head.approach = da <= db ? a : b;
			return;
		}
		head.r = Math.max(2.5, 0.65 * width);
		stampLake(head);
		head.growing = false;
		graph.onContact(1);
	}

	function walkToNode(reach, head, target) {
		const dx = target.x - head.x;
		const dy = target.y - head.y;
		const dist = Math.hypot(dx, dy);
		if (dist <= GROW_ATTACH) {
			attachHead(reach, head, target);
			return;
		}
		const step = Math.min(GROW_RATE, dist);
		moveHead(reach, head, head.x + dx / dist * step, head.y + dy / dist * step);
	}

	// The head reaches an existing node: relink the reach to it and retire the
	// head, so the tail lands on the node without a jump.
	function attachHead(reach, head, target) {
		head.approach = null;
		// Attaching to the reach's own in-node would close a zero-drop self loop.
		if (target.index === reach.nodeIn || target.inCount >= MAX_LINKS) {
			becomePond(head);
			return;
		}
		target.inReaches[target.inCount++] = reach.index;
		head.inCount = shrink(head.inReaches, head.inCount, reach.index);
		// Staged outflow and settled sediment move with the reach to its new out node.
		target.loadIn += reach.loadOut + head.loadIn;
		reach.loadOut = 0;
		head.loadIn = 0;
		reach.nodeOut = target.index;
		reach.channel.growHead(target.x, target.y);
		dropNode(head);
	}

	function moveHead(reach, head, x, y) {
		head.x = x;
		head.y = y;
		head.pot = potential(x, y);
		reach.channel.growHead(x, y);
	}

	function atMapEdge(node) {
		return node.x <= 1 || node.x >= terrain.W - 2 ||
			node.y <= 1 || node.y >= terrain.H - 2;
	}

	// The river curve ends on its own last station. Moving the head to a boundary
	// row that the curve never reaches left the tail pinned off the channel, so
	// the curve kept growing along the edge while its sink sat beside it.
	function becomeSink(reach, head) {
		// (a mouth becomes the sink; in shores mode it never was a lake)
		if (head.y >= terrain.H - 2) head.y = terrain.H - 1;
		// Sediment staged behind the head parks at the sink it was waiting for.
		head.loadIn += reach.loadOut;
		reach.loadOut = 0;
		head.kind = 'sink';
		head.growing = false;
		head.approach = null;
		reach.channel.growHead(head.x, head.y);
		reach.channel.sinkX = head.x;
		reach.channel.sinkY = head.y;
	}

	function becomePond(head) {
		head.growing = false;
		head.approach = null;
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
				// A terminal node keeps its staged sediment: sink outflow already
				// looped to the sources, a pond settles what reaches it. The
				// consumed stage is cleared like the distribution path does, so
				// a mid-step rebaseline never captures a double count.
				node.loadIn = load;
				for (let k = 0; k < node.inCount; k++) {
					const back = reachPool[node.inReaches[k]];
					if (back.nodeIn !== node.index) back.loadOut = 0;
				}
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
		const slope = Math.max(1e-5, drop / length);
		const width = Math.max(contacts.reachWidth(reach), Math.min(0.5, hydro.equilibriumWidth(seedQ, slope)));
		const depth = hydro.depthFor(seedQ);
		if (width <= 0 || depth <= 0) return 0;
		return width * depth * Math.sqrt(slope) / Math.max(length, width);
	}

	// --------------------------------------------------------------- step

	function step(dt) {
		graph.stepCount++;
		feedSources();
		solveFlow();
		growHeads();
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
			// Outflow through a sink is looped, never staged: a stale loadOut would
			// be re-counted at the terminal node every solveFlow pass.
			reach.loadOut = 0;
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
			// Staged outflow is already inside the receiving node's loadIn once the
			// channel's loadOut was booked there; the two views of one grain must
			// not both be added.
			sum += reach.channel.totalLoad();
		}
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
