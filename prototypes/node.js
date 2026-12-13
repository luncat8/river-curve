// owns: directed reach topology and conservative node flow and load routing
// edit for: graph validation, conductance, and node distribution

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

	addReach(graph, from, to, width, depth, slope, length) {
		if (!graph.nodes.includes(from) || !graph.nodes.includes(to)) throw new RangeError('node is not in graph');
		if (![width, depth, slope, length].every(Number.isFinite) || width <= 0 || depth <= 0 || length <= 0) throw new RangeError('invalid reach geometry');
		const edge = { from, to, width, depth, slope, length, q: 0, load: 0 };
		graph.edges.push(edge);
		from.outgoing.push(edge); to.incoming.push(edge);
		graph.ready = false;
		return edge;
	},

	conductance(edge) {
		return edge.width * edge.depth * Math.sqrt(Math.max(0, edge.slope)) / Math.max(edge.length, edge.width);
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
			for (const edge of node.outgoing) {
				const i = indices.get(edge.to);
				if (--indegree[i] === 0) order[tail++] = i;
			}
		}
		graph.ready = tail === count;
		if (graph.ready) graph.order = order;
		return graph.ready;
	},

	route(graph) {
		if (!graph.ready) throw new Error('compile an acyclic graph before routing');
		for (let i = 0; i < graph.order.length; i++) {
			const node = graph.nodes[graph.order[i]];
			let q = node.sourceQ, load = node.sourceLoad, total = 0;
			for (const edge of node.incoming) { q += edge.q; load += edge.load; }
			for (const edge of node.outgoing) total += NODE.conductance(edge);
			node.q = q; node.load = load;
			// No conducting outlet retains the input instead of losing it or dividing by zero.
			node.retainedQ = total > 0 ? 0 : q;
			node.retainedLoad = total > 0 && q > 0 ? 0 : load;
			for (const edge of node.outgoing) {
				const fraction = total > 0 ? NODE.conductance(edge) / total : 0;
				edge.q = q * fraction; edge.load = q > 0 ? load * fraction : 0;
			}
		}
	}
};

if (typeof module !== 'undefined') module.exports = NODE;
