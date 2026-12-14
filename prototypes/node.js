// owns: directed reach topology, conservative node flow, transactional splits, neck detaches,
// and inter-reach contact joins
// edit for: graph validation, junction split, reach binding, split rewiring, loop settling, joins

var NODE = {
	// Scans for a throat every N steps per reach. Separate from RIVER.cutoffEvery, which still owns
	// the single-spine splice: a graph reach is cut by detaching a ring, never by splicing one spine.
	cutoffEvery: 20,
	// The retained fraction makes a dead ring's sediment drain over multiple routed steps.
	holdFraction: 0.05,
	// Sections this close to a spine end attach their reach instead of splitting it: the half
	// beyond the end does not exist, and a split this close would leave a stub that cannot step.
	crossEndMargin: 2,
	// Scan scratch: the pair scan runs inside the step, so results land in preallocated slots.
	pair: { i: -1, j: -1 },
	cross: { edgeA: null, edgeB: null, i: -1, j: -1, gap: 0 },

	create() {
		// eroPast/depPast hold the erosion history of reaches a split or detach removed; a global
		// ledger reads them so topology changes do not erase income that already flowed.
		return { nodes: [], edges: [], order: new Int32Array(0), ready: false, tick: 0, eroPast: 0, depPast: 0 };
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

	removeNode(graph, node) {
		if (node.incoming.length || node.outgoing.length) return false;
		const i = graph.nodes.indexOf(node);
		if (i < 0) return false;
		graph.nodes.splice(i, 1);
		graph.ready = false;
		return true;
	},

	// The node a reach's end already sits on: heads are fed from it, tails drain into it.
	endpoint(edge, kind) {
		return kind === 'head' ? edge.from : edge.to;
	},

	// Move one end of an edge onto another node. `solo` reports whether the old node is left with
	// no edges, which is when its spring feed or lake storage has to follow the junction.
	retarget(graph, edge, side, node) {
		const old = side === 'from' ? edge.from : edge.to;
		const list = side === 'from' ? old.outgoing : old.incoming;
		const at = list.indexOf(edge);
		const solo = old.incoming.length + old.outgoing.length === 1;
		if (at >= 0) list.splice(at, 1);
		if (side === 'from') { edge.from = node; node.outgoing.push(edge); }
		else { edge.to = node; node.incoming.push(edge); }
		graph.ready = false;
		return { edge, side, old, solo };
	},

	// Junction split is the draft's rule: an outlet draws in proportion to the height difference
	// it spans (slope * length) times its width, so a zero-drop ring or flat outlet takes nothing.
	drive(edge) {
		return Math.max(0, edge.slope) * edge.length * edge.width;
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

	// Ring export is already parked in settled; routing its self-edge again would duplicate it.
	// The algebraic route path never releases storage: a query must not drain the lake it reads.
	walk(graph, useSent) {
		if (!graph.ready) throw new Error('compile an acyclic graph before routing');
		for (let i = 0; i < graph.order.length; i++) {
			const node = graph.nodes[graph.order[i]];
			let q = node.sourceQ, load = node.sourceLoad, total = 0;
			for (let k = 0; k < node.incoming.length; k++) {
				const edge = node.incoming[k];
				if (edge.from === node) continue;
				q += edge.q;
				load += useSent ? edge.sent : edge.load;
			}
			for (let k = 0; k < node.outgoing.length; k++) total += NODE.drive(node.outgoing[k]);
			const routed = total > 0 && q > 0;
			const released = useSent && routed ? node.settled * (1 - NODE.holdFraction) : 0;
			load += released;
			node.q = q; node.load = load;
			// Lake input without a conducting route becomes storage; route-only queries stay pure.
			if (useSent && node.kind === 'lake' && !routed && load > 0) node.settled += load;
			// No conducting outlet retains the input instead of losing it or dividing by zero.
			node.retainedQ = total > 0 ? 0 : q;
			node.retainedLoad = routed ? 0 : load;
			if (routed) { node.settledTotal += released; node.settled -= released; }
			for (let k = 0; k < node.outgoing.length; k++) {
				const edge = node.outgoing[k];
				const fraction = total > 0 ? NODE.drive(edge) / total : 0;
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
		NODE.detachAll(graph);
		NODE.crossAll(graph);
		return true;
	},

	// A cut splices its edge out in place, so `end` tracks how many of the pass's originals
	// remain: fresh halves sit behind it, scanned next pass, and no original is skipped.
	detachAll(graph) {
		if (NODE.cutoffEvery === 0) return true;
		let end = graph.edges.length;
		for (let i = 0; i < end;) {
			if (NODE.detach(graph, graph.edges[i])) end--;
			else i++;
		}
		NODE.drainLoops(graph);
		return true;
	},

	unwire(graph, created, removed) {
		for (let i = 0; i < created.length; i++) if (created[i]) NODE.removeEdge(graph, created[i]);
		if (removed && !graph.edges.includes(removed)) {
			graph.edges.push(removed);
			removed.from.outgoing.push(removed);
			removed.to.incoming.push(removed);
		}
	},

	restore(graph, lake, created, removed) {
		NODE.unwire(graph, created, removed);
		const ni = graph.nodes.indexOf(lake);
		if (ni >= 0) graph.nodes.splice(ni, 1);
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
		if (!s.valid || !(i >= 0) || !(j > i) || j >= n) return null;
		if (i < SHORE.opts.neckEndMargin && j > n - 1 - SHORE.opts.neckEndMargin) return null;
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
		graph.eroPast += src.shore.sumEro;
		graph.depPast += src.shore.sumDep;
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

	// The spine a split would cut, or null when the span cannot hold two halves.
	span(edge, at) {
		if (!edge.reach || at !== (0 | at)) return null;
		const s = edge.reach.shore.spine;
		return s.valid && at >= 1 && at <= s.n - 2 ? s : null;
	},

	// Build both halves of `edge` at section `at` around an existing junction and wire them in.
	// The parent's sediment stays put until the caller commits with `RIVER.take`, which is what
	// makes a multi-edge transaction rollback-safe.
	splice(graph, edge, at, junction) {
		if (!graph.edges.includes(edge)) return null;
		const s = NODE.span(edge, at);
		if (!s) return null;
		const src = edge.reach;
		const up = RIVER.create(src.shore.nmax, src.shore.q);
		const down = RIVER.create(src.shore.nmax, src.shore.q);
		up.slope = src.slope; down.slope = src.slope;
		if (!RIVER.copySlice(up, src, 0, at) || !RIVER.copySlice(down, src, at, s.n - 1)) return null;
		const upIn = RIVER.place(up, src, 0, at, 2, at - 1);
		const downIn = RIVER.place(down, src, at, s.n - 1, Math.max(2, at), s.n - 1);
		if (upIn < 0 || downIn < 0) return null;
		RIVER.measure(src);
		if (Math.abs(upIn + downIn - src.stat.suspended) > 1e-6) return null;
		let upEdge = null, downEdge = null, removed = false;
		try {
			upEdge = NODE.addReach(graph, edge.from, junction, 1, 1, 0, 1, up);
			downEdge = NODE.addReach(graph, junction, edge.to, 1, 1, 0, 1, down);
			NODE.removeEdge(graph, edge);
			removed = true;
		} catch {
			NODE.unwire(graph, [upEdge, downEdge], removed ? edge : null);
			NODE.pull(graph);
			NODE.compile(graph);
			return null;
		}
		upEdge.q = downEdge.q = edge.q;
		upEdge.load = 0; downEdge.load = 0;
		upEdge.sent = 0; downEdge.sent = 0;
		return { up: upEdge, down: downEdge };
	},

	// Insert a lake at spine index `at` and replace one edge with two. Sediment moves only after compile.
	split(graph, edge, at) {
		const s = NODE.span(edge, at);
		if (!graph.edges.includes(edge) || !s) return false;
		const lake = NODE.addNode(graph, 'lake');
		lake.x = s.x[at]; lake.y = s.y[at];
		const parts = NODE.splice(graph, edge, at, lake);
		if (!parts) { NODE.removeNode(graph, lake); return false; }
		if (!NODE.pull(graph) || !NODE.compile(graph)) {
			NODE.restore(graph, lake, [parts.up, parts.down], edge);
			return false;
		}
		const src = edge.reach;
		RIVER.take(src, 2, s.n - 1);
		graph.eroPast += src.shore.sumEro;
		graph.depPast += src.shore.sumDep;
		return { node: lake, up: parts.up, down: parts.down };
	},

	// What a contact at section `i` does to `edge`: split it, or read the section as the reach's
	// end, where the endpoint node already sits. Null when the section cannot hold a contact.
	contactKind(edge, i) {
		if (!edge.reach || i !== (0 | i)) return null;
		const s = edge.reach.shore.spine;
		if (!s.valid || i < 0 || i >= s.n) return null;
		if (i <= NODE.crossEndMargin) return 'head';
		if (i >= s.n - 1 - NODE.crossEndMargin) return 'tail';
		return 'mid';
	},

	// Closest qualifying contact between two reaches, or Infinity. Every section pair is exact;
	// bounding boxes reject distant pairs first and the running best skips the rest.
	pairGap(ea, eb) {
		const sA = ea.reach.shore.spine, sB = eb.reach.shore.spine;
		if (!sA.valid || !sB.valid) return Infinity;
		const nA = sA.n, nB = sB.n;
		let maxA = 0, maxB = 0;
		for (let i = 0; i < nA; i++) if (sA.w[i] > maxA) maxA = sA.w[i];
		for (let i = 0; i < nB; i++) if (sB.w[i] > maxB) maxB = sB.w[i];
		// Bounding boxes may only reject when even the widest possible contact lies outside.
		const band = SHORE.opts.cutoffK * 0.5 * (maxA + maxB);
		let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity;
		let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
		for (let i = 0; i < nA; i++) {
			if (sA.x[i] < ax0) ax0 = sA.x[i];
			if (sA.x[i] > ax1) ax1 = sA.x[i];
			if (sA.y[i] < ay0) ay0 = sA.y[i];
			if (sA.y[i] > ay1) ay1 = sA.y[i];
		}
		for (let i = 0; i < nB; i++) {
			if (sB.x[i] < bx0) bx0 = sB.x[i];
			if (sB.x[i] > bx1) bx1 = sB.x[i];
			if (sB.y[i] < by0) by0 = sB.y[i];
			if (sB.y[i] > by1) by1 = sB.y[i];
		}
		if (ax1 + band < bx0 || bx1 + band < ax0 || ay1 + band < by0 || by1 + band < ay0) return Infinity;
		const k2 = 0.25 * SHORE.opts.cutoffK * SHORE.opts.cutoffK;
		let bi = 0, bj = 0, bd = Infinity;
		for (let i = 0; i < nA; i++) {
			for (let j = 0; j < nB; j++) {
				const dx = sA.x[i] - sB.x[j], dy = sA.y[i] - sB.y[j];
				const d2 = dx * dx + dy * dy;
				if (d2 >= bd) continue;
				const dw = sA.w[i] + sB.w[j];
				if (d2 < k2 * dw * dw) { bd = d2; bi = i; bj = j; }
			}
		}
		if (bd === Infinity) return Infinity;
		NODE.pair.i = bi; NODE.pair.j = bj;
		return Math.sqrt(bd);
	},

	// Best contact across every eligible pair. Reaches that already share a node are never
	// candidates — their spines meet at that node by construction — and ring throats belong to
	// the neck scan. Closest gap wins; ties keep the first.
	crossScan(graph) {
		const edges = graph.edges, n = edges.length;
		const out = NODE.cross;
		out.edgeA = null; out.edgeB = null; out.i = -1; out.j = -1; out.gap = Infinity;
		for (let a = 0; a < n; a++) {
			const ea = edges[a];
			if (!ea.reach || ea.loop) continue;
			for (let b = 0; b < a; b++) {
				const eb = edges[b];
				if (!eb.reach || eb.loop) continue;
				if (ea.from === eb.from || ea.from === eb.to || ea.to === eb.from || ea.to === eb.to) continue;
				const gap = NODE.pairGap(ea, eb);
				if (gap >= out.gap) continue;
				const i = NODE.pair.i, j = NODE.pair.j;
				if (!NODE.contactKind(ea, i) || !NODE.contactKind(eb, j)) continue;
				out.edgeA = ea; out.edgeB = eb; out.i = i; out.j = j; out.gap = gap;
			}
		}
		return out.edgeA ? out : null;
	},

	// One join per cadence: a join rewrites edges, so the scan starts fresh next pass.
	crossAll(graph) {
		if (NODE.cutoffEvery === 0) return true;
		if (graph.tick++ % NODE.cutoffEvery !== 0) return true;
		const hit = NODE.crossScan(graph);
		if (hit) NODE.intersect(graph, hit.edgeA, hit.i, hit.edgeB, hit.j);
		return true;
	},

	// Join two reaches at one junction. A mid contact splits its reach around the junction; an end
	// contact does not split — that end already sits on its endpoint node, which becomes the
	// junction itself. Two end contacts share one node: the second endpoint moves onto the first,
	// and a displaced node left with no edges sends its feed or storage along. Sediment moves only
	// after the whole chain compiles.
	intersect(graph, edgeA, iA, edgeB, jB) {
		if (edgeA === edgeB || !graph.edges.includes(edgeA) || !graph.edges.includes(edgeB)) return null;
		if (edgeA.from === edgeB.from || edgeA.from === edgeB.to || edgeA.to === edgeB.from || edgeA.to === edgeB.to) return null;
		const kA = NODE.contactKind(edgeA, iA), kB = NODE.contactKind(edgeB, jB);
		if (!kA || !kB) return null;
		const bothMid = kA === 'mid' && kB === 'mid';
		const endEdge = kA === 'mid' ? edgeB : edgeA;
		const endKind = kA === 'mid' ? kB : kA;
		let junction = null, created = false;
		if (bothMid) {
			const sA = edgeA.reach.shore.spine, sB = edgeB.reach.shore.spine;
			junction = NODE.addNode(graph, 'lake');
			junction.x = (sA.x[iA] + sB.x[jB]) / 2;
			junction.y = (sA.y[iA] + sB.y[jB]) / 2;
			created = true;
		} else {
			junction = NODE.endpoint(endEdge, endKind);
		}
		const posA = graph.edges.indexOf(edgeA), posB = graph.edges.indexOf(edgeB);
		const made = [], parents = [], moves = [];
		let failed = false;
		if (kA === 'mid') {
			const r = NODE.splice(graph, edgeA, iA, junction);
			if (r) { made.push(r.up, r.down); parents.push({ edge: edgeA, pos: posA }); }
			else failed = true;
		}
		if (!failed && kB === 'mid') {
			const r = NODE.splice(graph, edgeB, jB, junction);
			if (r) { made.push(r.up, r.down); parents.push({ edge: edgeB, pos: posB }); }
			else failed = true;
		}
		if (!failed && kA !== 'mid' && kB !== 'mid') {
			moves.push(NODE.retarget(graph, edgeB, kB === 'head' ? 'from' : 'to', junction));
		}
		if (!failed && (!NODE.pull(graph) || !NODE.compile(graph))) failed = true;
		if (failed) {
			for (let i = moves.length - 1; i >= 0; i--) {
				const m = moves[i];
				NODE.retarget(graph, m.edge, m.side, m.old);
			}
			NODE.unwire(graph, made, null);
			// Descending positions: each insert fills its own hole in the original order.
			const back = parents.slice().sort((a, b) => b.pos - a.pos);
			for (let i = 0; i < back.length; i++) {
				const p = back[i].edge;
				if (graph.edges.includes(p)) continue;
				graph.edges.splice(back[i].pos, 0, p);
				p.from.outgoing.push(p);
				p.to.incoming.push(p);
			}
			if (created) NODE.removeNode(graph, junction);
			NODE.pull(graph);
			NODE.compile(graph);
			return null;
		}
		for (let i = 0; i < parents.length; i++) {
			const src = parents[i].edge.reach;
			RIVER.take(src, 2, src.shore.spine.n - 1);
			graph.eroPast += src.shore.sumEro;
			graph.depPast += src.shore.sumDep;
		}
		let dropped = false;
		for (let i = 0; i < moves.length; i++) {
			const m = moves[i];
			if (!m.solo) continue;
			junction.sourceQ += m.old.sourceQ;
			junction.sourceLoad += m.old.sourceLoad;
			junction.settled += m.old.settled;
			junction.settledTotal += m.old.settledTotal;
			NODE.removeNode(graph, m.old);
			dropped = true;
		}
		// An outlet that now continues downstream is a lake; the label feeds views, not flow.
		if (junction.kind === 'sink' && junction.outgoing.length) junction.kind = 'lake';
		if (dropped) NODE.compile(graph);
		return { node: junction, created: made };
	}
};

if (typeof module !== 'undefined') module.exports = NODE;
