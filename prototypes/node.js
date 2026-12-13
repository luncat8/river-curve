// owns: directed reach topology, conservative node flow, transactional splits and neck detaches
// edit for: graph validation, conductance, reach binding, split rewiring, loop settling

var NODE = {
	// Scans for a throat every N steps per reach. Separate from RIVER.cutoffEvery, which still owns
	// the single-spine splice: a graph reach is cut by detaching a ring, never by splicing one spine.
	cutoffEvery: 20,
	loopSpanMax: 0.75,

	create() {
		return { nodes: [], edges: [], order: new Int32Array(0), ready: false };
	},

	addNode(graph, kind, q = 0, load = 0) {
		if (!['source', 'lake', 'sink'].includes(kind) || !Number.isFinite(q) || q < 0 || !Number.isFinite(load) || load < 0) throw new RangeError('invalid node');
		const node = { kind, sourceQ: q, sourceLoad: load, q: 0, load: 0, retainedQ: 0, retainedLoad: 0, settled: 0, settledTotal: 0, incoming: [], outgoing: [] };
		graph.nodes.push(node);
		graph.ready = false;
		return node;
	},

	addReach(graph, from, to, width, depth, slope, length, reach = null) {
		if (!graph.nodes.includes(from) || !graph.nodes.includes(to)) throw new RangeError('node is not in graph');
		if (reach) {
			const g = RIVER.geometry(reach);
			if (!g) throw new RangeError('invalid reach geometry');
			width = g.width; depth = g.depth; slope = g.slope; length = g.length;
			reach.coupled = true;
		}
		if (![width, depth, slope, length].every(Number.isFinite) || width <= 0 || depth <= 0 || length <= 0) throw new RangeError('invalid reach geometry');
		const edge = { from, to, width, depth, slope, length, q: 0, load: 0, sent: 0, reach };
		graph.edges.push(edge);
		from.outgoing.push(edge); to.incoming.push(edge);
		graph.ready = false;
		return edge;
	},

	removeEdge(graph, edge) {
		const ei = graph.edges.indexOf(edge);
		if (ei < 0) return false;
		graph.edges.splice(ei, 1);
		const oi = edge.from.outgoing.indexOf(edge);
		if (oi >= 0) edge.from.outgoing.splice(oi, 1);
		const ii = edge.to.incoming.indexOf(edge);
		if (ii >= 0) edge.to.incoming.splice(ii, 1);
		graph.ready = false;
		return true;
	},

	conductance(edge) {
		return edge.width * edge.depth * Math.sqrt(Math.max(0, edge.slope)) / Math.max(edge.length, edge.width);
	},

	pull(graph) {
		const edges = graph.edges;
		for (let i = 0; i < edges.length; i++) {
			const edge = edges[i];
			if (!edge.reach || edge.loop) continue;
			const g = RIVER.geometry(edge.reach);
			if (!g) return false;
			edge.width = g.width; edge.depth = g.depth; edge.slope = g.slope; edge.length = g.length;
		}
		return true;
	},

	// A ring edge constrains no ordering: it counts once as incoming and once as outgoing, so a plain
	// Kahn pass would leave its node forever at one. Its zero drop is what keeps it out of the flow.
	compile(graph) {
		const nodes = graph.nodes, count = nodes.length;
		const indegree = new Int32Array(count), order = new Int32Array(count);
		const indices = new Map();
		for (let i = 0; i < count; i++) {
			const node = nodes[i];
			let incoming = 0;
			for (let k = 0; k < node.incoming.length; k++) if (node.incoming[k].from !== node) incoming++;
			indices.set(node, i); indegree[i] = incoming;
		}
		let head = 0, tail = 0;
		for (let i = 0; i < count; i++) if (!indegree[i]) order[tail++] = i;
		while (head < tail) {
			const node = nodes[order[head++]];
			for (let k = 0; k < node.outgoing.length; k++) {
				const target = node.outgoing[k].to;
				if (target === node) continue;
				const i = indices.get(target);
				if (--indegree[i] === 0) order[tail++] = i;
			}
		}
		graph.ready = tail === count;
		if (graph.ready) graph.order = order;
		return graph.ready;
	},

	// useSent feeds each node from upstream export. edge.load is the inlet assigned this pass.
	// A node's settled load joins this pass's inlet, so detached sediment drains downstream in one
	// move instead of piling up at the lake.
	walk(graph, useSent) {
		if (!graph.ready) throw new Error('compile an acyclic graph before routing');
		for (let i = 0; i < graph.order.length; i++) {
			const node = graph.nodes[graph.order[i]];
			let q = node.sourceQ, load = node.sourceLoad + node.settled, total = 0;
			for (let k = 0; k < node.incoming.length; k++) {
				const edge = node.incoming[k];
				q += edge.q;
				load += useSent ? edge.sent : edge.load;
			}
			for (let k = 0; k < node.outgoing.length; k++) total += NODE.conductance(node.outgoing[k]);
			node.q = q; node.load = load;
			// No conducting outlet retains the input instead of losing it or dividing by zero.
			node.retainedQ = total > 0 ? 0 : q;
			node.retainedLoad = total > 0 && q > 0 ? 0 : load;
			const routed = total > 0 && q > 0;
			if (routed) { node.settledTotal += node.settled; node.settled = 0; }
			for (let k = 0; k < node.outgoing.length; k++) {
				const edge = node.outgoing[k];
				const fraction = total > 0 ? NODE.conductance(edge) / total : 0;
				edge.q = q * fraction;
				edge.load = q > 0 ? load * fraction : 0;
				if (!useSent) continue;
				if (!edge.reach) { edge.sent = edge.load; continue; }
				NODE.deliver(edge);
			}
		}
		return true;
	},

	route(graph) {
		if (!graph.ready) throw new Error('compile an acyclic graph before routing');
		if (!NODE.pull(graph)) throw new Error('reach geometry is not routable');
		return NODE.walk(graph, false);
	},

	deliver(edge) {
		const reach = edge.reach;
		if (!(edge.q > 0)) { edge.sent = 0; reach.pending = 0; return; }
		if (edge.q !== reach.shore.q) RIVER.setQ(reach, edge.q);
		const beforeOut = reach.sumOut, beforeIn = reach.sumIn;
		reach.coupled = true;
		reach.pending = edge.load;
		RIVER.step(reach);
		reach.pending = 0;
		const placed = reach.sumIn - beforeIn;
		edge.sent = reach.sumOut - beforeOut + Math.max(0, edge.load - placed);
	},

	step(graph) {
		if (!graph.ready) throw new Error('compile an acyclic graph before routing');
		if (!NODE.pull(graph)) return false;
		if (!NODE.walk(graph, true)) return false;
		NODE.drainLoops(graph);
		return NODE.detachAll(graph);
	},

	// Only the edges present when the pass starts are scanned: a fresh half can share the throat and
	// would otherwise be cut again in the same pass.
	detachAll(graph) {
		if (NODE.cutoffEvery === 0) return true;
		const count = graph.edges.length;
		for (let i = 0; i < count; i++) NODE.detach(graph, graph.edges[i]);
		NODE.drainLoops(graph);
		return true;
	},

	restore(graph, lake, created, removed) {
		for (let i = 0; i < created.length; i++) if (created[i]) NODE.removeEdge(graph, created[i]);
		const ni = graph.nodes.indexOf(lake);
		if (ni >= 0) graph.nodes.splice(ni, 1);
		if (removed && !graph.edges.includes(removed)) {
			graph.edges.push(removed);
			removed.from.outgoing.push(removed);
			removed.to.incoming.push(removed);
		}
		NODE.pull(graph);
		NODE.compile(graph);
	},

	detach(graph, edge) {
		if (!graph.edges.includes(edge) || !edge.reach || edge.loop) return null;
		if (typeof SHORE === 'undefined' || NODE.cutoffEvery === 0) return null;
		const sh = edge.reach.shore;
		if (sh.steps % NODE.cutoffEvery !== 0 || !SHORE.neckScan(sh)) return null;
		return NODE.cut(graph, edge, sh.neck.i, sh.neck.j, sh.neck.gap);
	},

	// A neck leaves three spans: upstream to the approach point, the loop between the points, and the
	// rest downstream. The node sits at the throat and both the loop and the rest leave it, so the loop
	// cannot conduct (zero drop) and its water stops while the reach's load settles into the node.
	// Sections i and j are the cut sections; the loop keeps all of i..j so its banks close.
	cut(graph, edge, i, j, bridge) {
		if (!graph.edges.includes(edge) || !edge.reach) return null;
		const src = edge.reach, s = src.shore.spine, n = s.n;
		// The scan also reports the reach's own free ends as a closest pair when a bend's head sits
		// near its inlet. Cutting there would turn the whole reach into one dead ring.
		if (!s.valid || !(i >= 0) || !(j > i) || j >= n || j - i > NODE.loopSpanMax * (n - 1)) return null;
		const up = RIVER.create(src.shore.nmax, src.shore.q);
		const loop = RIVER.create(src.shore.nmax, src.shore.q);
		const down = RIVER.create(src.shore.nmax, src.shore.q);
		if (!RIVER.copySlice(up, src, 0, i) || !RIVER.copySlice(loop, src, i, j) || !RIVER.copySlice(down, src, j, n - 1)) return null;
		const upIn = RIVER.place(up, src, 0, i, 2, i - 1);
		const loopIn = RIVER.place(loop, src, i, j, i, j - 1);
		const downIn = RIVER.place(down, src, j, n - 1, Math.max(2, j), n - 1);
		if (upIn < 0 || loopIn < 0 || downIn < 0) return null;
		RIVER.measure(src);
		if (Math.abs(upIn + loopIn + downIn - src.stat.suspended) > 1e-6) return null;
		// Both continuing halves keep the parent's slope; only the ring is flat, and flat is what
		// makes it stop conducting once it hangs off a shared node.
		const slope = src.slope === undefined ? LAW.p.slope : src.slope;
		up.slope = slope; down.slope = slope; loop.slope = 0;
		let lake = null, upEdge = null, loopEdge = null, downEdge = null, removed = false;
		try {
			lake = NODE.addNode(graph, 'lake');
			lake.x = s.x[i]; lake.y = s.y[i];
			upEdge = NODE.addReach(graph, edge.from, lake, 1, 1, 0, 1, up);
			loopEdge = NODE.attachLoop(graph, lake, loop, bridge, NODE.heading(s, j, j - 2));
			downEdge = NODE.addReach(graph, lake, edge.to, 1, 1, 0, 1, down);
			NODE.removeEdge(graph, edge);
			removed = true;
			if (!NODE.compile(graph)) throw new RangeError('neck chain does not compile');
		} catch {
			NODE.restore(graph, lake, [upEdge, loopEdge, downEdge], removed ? edge : null);
			return null;
		}
		RIVER.take(src, 0, n - 1);
		upEdge.q = downEdge.q = edge.q;
		loopEdge.q = 0;
		upEdge.load = downEdge.load = loopEdge.load = 0;
		upEdge.sent = downEdge.sent = loopEdge.sent = 0;
		return { node: lake, up: upEdge, down: downEdge, loop: loopEdge };
	},

	// The loop gets one edge, self to self, whose geometry is the throat, not the reach. A drop on the
	// bridge turns the whole ring into one slope, so keeping it zero is what stops the loop conducting.
	attachLoop(graph, lake, reach, bridge, heading) {
		if (!(bridge > 0) || !Number.isFinite(heading)) throw new RangeError('loop bridge is not routable');
		const edge = NODE.addReach(graph, lake, lake, 1, 1, 0, 1, reach);
		edge.slope = 0; edge.loop = true; edge.heading = heading;
		return edge;
	},

	heading(s, from, to) {
		return Math.atan2(s.y[to] - s.y[from], s.x[to] - s.x[from]);
	},

	// A ring that has stopped flowing holds load it can never deliver. It leaves as the loop's export,
	// so the loop ledger closes, and waits at its node as `settled`. Moving it anywhere else would
	// either lose the sediment or turn a dead loop into a source.
	drainLoops(graph) {
		const edges = graph.edges;
		for (let i = 0; i < edges.length; i++) {
			const edge = edges[i];
			if (!edge.loop || !edge.reach || edge.q > 0) continue;
			const reach = edge.reach;
			RIVER.measure(reach);
			const amount = reach.stat.suspended;
			if (!(amount > 0)) continue;
			RIVER.take(reach, 0, reach.shore.spine.n - 1);
			edge.sent = amount;
			edge.to.settled += amount;
			RIVER.measure(reach);
		}
	},

	// Insert a lake at spine index `at` and replace one edge with two. Sediment moves only after compile.
	split(graph, edge, at) {
		if (!graph.edges.includes(edge) || !edge.reach || at !== (0 | at)) return false;
		const src = edge.reach, s = src.shore.spine;
		if (!s.valid || at < 1 || at > s.n - 2) return false;
		const up = RIVER.create(src.shore.nmax, src.shore.q);
		const down = RIVER.create(src.shore.nmax, src.shore.q);
		if (!RIVER.copySlice(up, src, 0, at) || !RIVER.copySlice(down, src, at, s.n - 1)) return false;
		const upIn = RIVER.place(up, src, 0, at, 2, at - 1);
		const downIn = RIVER.place(down, src, at, s.n - 1, Math.max(2, at), s.n - 1);
		if (upIn < 0 || downIn < 0) return false;
		RIVER.measure(src);
		if (Math.abs(upIn + downIn - src.stat.suspended) > 1e-6) return false;
		const lake = NODE.addNode(graph, 'lake');
		lake.x = s.x[at]; lake.y = s.y[at];
		let upEdge = null, downEdge = null;
		try {
			upEdge = NODE.addReach(graph, edge.from, lake, 1, 1, 0, 1, up);
			downEdge = NODE.addReach(graph, lake, edge.to, 1, 1, 0, 1, down);
		} catch {
			NODE.restore(graph, lake, [upEdge, downEdge], null);
			return false;
		}
		NODE.removeEdge(graph, edge);
		if (!NODE.pull(graph) || !NODE.compile(graph)) {
			NODE.restore(graph, lake, [upEdge, downEdge], edge);
			return false;
		}
		RIVER.take(src, 2, s.n - 1);
		upEdge.q = edge.q; downEdge.q = edge.q;
		upEdge.load = 0; downEdge.load = 0;
		upEdge.sent = 0; downEdge.sent = 0;
		return { node: lake, up: upEdge, down: downEdge };
	}
};

if (typeof module !== 'undefined') module.exports = NODE;
