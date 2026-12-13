// owns: directed reach topology, conservative node flow, and transactional reach splits
// edit for: graph validation, conductance, reach binding, and split rewiring

var NODE = {
	create() {
		return { nodes: [], edges: [], order: new Int32Array(0), ready: false };
	},

	addNode(graph, kind, q = 0, load = 0) {
		if (!['source', 'lake', 'sink'].includes(kind) || !Number.isFinite(q) || q < 0 || !Number.isFinite(load) || load < 0) throw new RangeError('invalid node');
		const node = { kind, sourceQ: q, sourceLoad: load, q: 0, load: 0, retainedQ: 0, retainedLoad: 0, incoming: [], outgoing: [] };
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
			if (!edge.reach) continue;
			const g = RIVER.geometry(edge.reach);
			if (!g) return false;
			edge.width = g.width; edge.depth = g.depth; edge.slope = g.slope; edge.length = g.length;
		}
		return true;
	},

	compile(graph) {
		const nodes = graph.nodes, count = nodes.length;
		const indegree = new Int32Array(count), order = new Int32Array(count);
		const indices = new Map();
		for (let i = 0; i < count; i++) { indices.set(nodes[i], i); indegree[i] = nodes[i].incoming.length; }
		let head = 0, tail = 0;
		for (let i = 0; i < count; i++) if (!indegree[i]) order[tail++] = i;
		while (head < tail) {
			const node = nodes[order[head++]];
			for (let k = 0; k < node.outgoing.length; k++) {
				const i = indices.get(node.outgoing[k].to);
				if (--indegree[i] === 0) order[tail++] = i;
			}
		}
		graph.ready = tail === count;
		if (graph.ready) graph.order = order;
		return graph.ready;
	},

	// useSent feeds each node from upstream export. edge.load is the inlet assigned this pass.
	walk(graph, useSent) {
		if (!graph.ready) throw new Error('compile an acyclic graph before routing');
		for (let i = 0; i < graph.order.length; i++) {
			const node = graph.nodes[graph.order[i]];
			let q = node.sourceQ, load = node.sourceLoad, total = 0;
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
		return NODE.walk(graph, true);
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
		graph.ready = false;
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
