// owns: water split between connected central-line reaches — junction graph, sharing out the water, waves
// edit for: junction rules, which curves can carry water, what a reach gets back

const FLOWGRAPH = {
	// shares of all springs together: an edge below the first holds no water
	TRICKLE: 1e-7,
	// below this share friction is linear in q, so an idle curve can turn round smoothly
	SLOW: 1e-3,
	MIN_BED: 1e-3,
	MIN_SPAN: 0.25,
	// a mouth keeps its landing station until another is nearer by this many cells
	HOLD: 0.5,

	stations: 0,
	nodes: 0,
	edges: 0,
	iterations: 0,
	converged: true,
	total: 0,
	// water of the last sweep that found no way down; stays 0
	lost: 0,

	base: null,
	touched: null,
	root: null,
	nodeAt: null,
	z: null,
	drag: null,

	level: null,
	spring: null,
	outlet: null,
	drains: null,
	live: null,
	degree: null,
	order: null,
	inflow: null,
	held: null,
	outTotal: null,

	reachOf: null,
	i0: null,
	i1: null,
	a: null,
	b: null,
	// elevation shift from each node's frame into the edge's own unwrapped frame (Y-wrap torus)
	nodeShift: null,
	shiftA: null,
	shiftB: null,
	// ring continuations across the seam: tail node -> paired head node, never an edge
	seamTail: null,
	seamHead: null,
	seamCount: 0,
	hasCycle: false,
	flow: null,
	carried: null,
	steady: null,
	active: null,
	perEdge: null,

	// a head that a live source feeds: what a mouth may not be welded shut for
	fed(reach) {
		if (!(reach.discharge > 0)) return false;
		const i = RIVER.sourceIndex(reach);
		const n = reach.samples.length;
		if (i === 0) return !reach.cutFirst;
		if (i === n - 1) return !reach.cutLast;
		return true;
	},

	// a reach that takes water in at its head. Topology (`closed`) and inflow (`discharge`)
	// are separate facts: a ring that closes on itself can still carry a spring
	isSpring(reach) {
		if (FLOWGRAPH.fed(reach)) return true;
		if (reach.closed) return false;
		const i = RIVER.sourceIndex(reach);
		const n = reach.samples.length;
		if (i === 0) return !reach.cutFirst;
		if (i === n - 1) return !reach.cutLast;
		return true;
	},

	// the outlet is the end opposite the spring: a reach fed from its last end drains at its first
	isOutlet(reach) {
		if (reach.closed) return false;
		const i = RIVER.sourceIndex(reach);
		const n = reach.samples.length;
		return i === n - 1 && n > 1 ? !reach.cutFirst : !reach.cutLast;
	},

	// The solve is steady and owns proportions only: routeQ, settled shares and the divert
	// fractions at mouths. Stored amount travels by WATER's wave and splits at junctions by
	// those fractions; imposing the settled discharge on every station here would flood a
	// whole curve in one step and drain in-transit water at every junction pin.
	route(map, river) {
		this.wrapMap = map;
		const reaches = river.reaches;
		for (let r = 0; r < reaches.length; r++) {
			reaches[r].routed = reaches[r].routeQ !== undefined;
			reaches[r].routeQ = undefined;
			reaches[r].tailIn = 0;
			const list = reaches[r].samples;
			for (let i = 0; i < list.length; i++) list[i].pin = list[i].back = false;
		}
		if (!this.build(map, reaches)) return river;
		this.connect();
		if (this.total > 0) FLOWLEVELS.solve(this);
		for (let k = 0; k < this.seamCount; k++) this.drains[this.seamTail[k]] = 0;
		this.orient(reaches);
		this.sweep(reaches);
		for (let e = 0; e < this.edges; e++) this.steady[e] = Math.abs(this.carried[e]);
		this.apply(reaches);
		return river;
	},

	// ---- graph

	grow(stations, reaches) {
		if (!this.base || this.base.length < reaches + 1) {
			this.base = new Int32Array(reaches * 2 + 2);
			this.touched = new Uint8Array(reaches * 2 + 2);
		}
		if (this.root && this.root.length >= stations) return;
		const n = stations * 2;
		for (const key of ['root', 'nodeAt']) this[key] = new Int32Array(n);
		for (const key of ['z', 'drag']) this[key] = new Float64Array(n);
	},

	growGraph(nodes, edges) {
		if (!this.level || this.level.length < nodes) {
			const n = nodes * 2;
			for (const key of ['level', 'spring', 'inflow', 'held', 'nodeShift', 'outTotal']) this[key] = new Float64Array(n);
			for (const key of ['degree', 'order', 'seamTail', 'seamHead']) this[key] = new Int32Array(n);
			for (const key of ['outlet', 'drains', 'live']) this[key] = new Uint8Array(n);
		}
		if (this.flow && this.flow.length >= edges) return;
		const n = edges * 2;
		for (const key of ['reachOf', 'i0', 'i1', 'a', 'b']) this[key] = new Int32Array(n);
		for (const key of ['flow', 'carried', 'steady', 'shiftA', 'shiftB']) this[key] = new Float64Array(n);
		this.active = new Uint8Array(n);
		this.perEdge = [this.i0, this.i1, this.a, this.b, this.flow, this.active, this.shiftA, this.shiftB];
	},

	find(i) {
		const { root } = this;
		while (root[i] !== i) i = root[i] = root[root[i]];
		return i;
	},

	// Station of the host an end sits on. Being docked is the topology's word, so distance does not matter.
	landing(host, s) {
		let best = Infinity;
		let at = 0;
		const wm = this.wrapMap;
		for (let i = 0; i + 1 < host.length; i++) {
			const p = host[i];
			let dx = host[i + 1].x - p.x;
			let dy = host[i + 1].y - p.y;
			let sx = s.x - p.x;
			let sy = s.y - p.y;
			if (wm) { dx = MAP.deltaX(wm, dx); sx = MAP.deltaX(wm, sx); }
			const len2 = dx * dx + dy * dy;
			const t = len2 > 0 ? Math.max(0, Math.min(1, (sx * dx + sy * dy) / len2)) : 0;
			const ex = dx * t - sx;
			const ey = dy * t - sy;
			const d = ex * ex + ey * ey;
			if (d < best) {
				best = d;
				at = i + t;
			}
		}
		return at;
	},

	// That place as a station, kept from the step before while it still fits.
	landingStation(host, s) {
		return this.settleAt(host, s, this.landing(host, s));
	},

	settleAt(host, s, at) {
		let to = Math.round(at);
		const wm = this.wrapMap;
		const dxOf = v => wm ? MAP.deltaX(wm, v) : v;
		const reach = Math.hypot(dxOf(host[to].x - s.x), host[to].y - s.y) + this.HOLD;
		for (let i = Math.max(0, to - 2); i <= to + 2 && i < host.length; i++) {
			if (host[i] === s.land && Math.hypot(dxOf(host[i].x - s.x), host[i].y - s.y) <= reach) to = i;
		}
		s.land = host[to];
		return to;
	},

	dock(reaches, r, first, last) {
		const { base, root, nodeAt, touched } = this;
		const list = reaches[r].samples;
		// a pinned dock joins at its pinned station: the identity the weld recorded, not
		// whichever passage a geometric landing happens to prefer this step
		let f = first >= 0 && list[0].dockAt ? reaches[first].samples.indexOf(list[0].dockAt) : -1;
		let l = last >= 0 && list[list.length - 1].dockAt ? reaches[last].samples.indexOf(list[list.length - 1].dockAt) : -1;
		const atF = f >= 0 ? f : first >= 0 ? this.landing(reaches[first].samples, list[0]) : -1;
		const atL = l >= 0 ? l : last >= 0 ? this.landing(reaches[last].samples, list[list.length - 1]) : -1;
		if (f < 0 && first >= 0) f = this.settleAt(reaches[first].samples, list[0], atF);
		if (l < 0 && last >= 0) l = this.settleAt(reaches[last].samples, list[list.length - 1], atL);
		if (f >= 0 && list[0].dockAt) list[0].land = reaches[first].samples[f];
		if (l >= 0 && list[list.length - 1].dockAt) list[list.length - 1].land = reaches[last].samples[l];
		// both mouths at one station still leave a way past each other along the host
		if (first >= 0 && first === last && f === l && reaches[first].samples.length > 1) {
			const top = reaches[first].samples.length - 1;
			const lower = atF <= atL;
			const side = (lower ? l : f) < top ? 1 : -1;
			if (lower) l += side;
			else f += side;
		}
		for (let end = 0; end < 2; end++) {
			const host = end ? last : first;
			if (host < 0) continue;
			const mine = base[r] + (end ? list.length - 1 : 0);
			const theirs = base[host] + (end ? l : f);
			nodeAt[mine] = nodeAt[theirs] = 0;
			root[this.find(mine)] = this.find(theirs);
			touched[r] = touched[host] = 1;
		}
	},

	sameLap(map, reaches, r, endIdx, hostIdx) {
		if (hostIdx < 0 || !map.wrapY) return true;
		const end = reaches[r].samples[endIdx];
		if (end.dockAt) return MAP.lapOf(map, end.y) === MAP.lapOf(map, end.dockAt.y);
		const hs = reaches[hostIdx].samples;
		const at = this.landing(hs, end);
		const li = this.settleAt(hs, end, at);
		if (li < 0 || li >= hs.length) return true;
		return MAP.lapOf(map, end.y) === MAP.lapOf(map, hs[li].y);
	},

	// A dock joins the graph as a junction when it is a same-lap junction, or when a
	// spring's pinned station is the very spot its mouth sits on, one lap apart: on the
	// torus the two coincide and the per-edge lap shifts carry the junction. A cut piece
	// docking across the lap is this lap's boundary exit, never a junction — joining it
	// would close a circulation that gains a lapDrop every time around.
	dockJoinable(map, reaches, r, endIdx, hostIdx) {
		if (hostIdx < 0) return false;
		if (this.sameLap(map, reaches, r, endIdx, hostIdx)) return true;
		if (!this.isSpring(reaches[r])) return false;
		const end = reaches[r].samples[endIdx];
		if (!end.dockAt) return false;
		const dx = MAP.deltaX(map, end.dockAt.x - end.x);
		const dy = MAP.deltaY(map, end.dockAt.y - end.y);
		return dx * dx + dy * dy <= RIVER.DOCK_R * RIVER.DOCK_R;
	},

	build(map, reaches) {
		let total = 0;
		let docks = 0;
		for (let r = 0; r < reaches.length; r++) {
			total += reaches[r].samples.length;
			if (reaches[r].dock) docks++;
		}
		// junctions own the shares; a river with no junction keeps the profile its
		// source and its bed gave it, so the wave scene stays a wave
		if (!docks) {
			this.nodes = 0;
			this.edges = 0;
			this.total = 0;
			this.lost = 0;
			this.seamCount = 0;
			return false;
		}
		this.grow(total, reaches.length);
		const { base, touched, root, nodeAt } = this;
		for (let r = 0, at = 0; r < reaches.length; r++) {
			base[r] = at;
			touched[r] = 0;
			at += reaches[r].samples.length;
		}
		for (let i = 0; i < total; i++) {
			root[i] = i;
			nodeAt[i] = -1;
		}
		for (let r = 0; r < reaches.length; r++) {
			const dock = reaches[r].dock;
			if (dock && reaches[r].samples.length >= 2) {
				const mine = reaches[r].samples;
				const firstHost = this.host(reaches, r, RIVER.dockFirst(dock));
				const lastHost = this.host(reaches, r, RIVER.dockLast(dock));
				// a docked reach enters the graph even when its dock is a boundary exit of
				// its own lap rather than a junction, or its spring vanishes with the lap
				if (firstHost >= 0 || lastHost >= 0) touched[r] = 1;
				this.dock(reaches, r,
					firstHost >= 0 && this.dockJoinable(map, reaches, r, 0, firstHost) ? firstHost : -1,
					lastHost >= 0 && this.dockJoinable(map, reaches, r, mine.length - 1, lastHost) ? lastHost : -1);
			}
			// a periodic loop on the same Y lap is a level edge; one lap down is a seam pair
			if (RIVER.isPeriodicLoop(map, reaches[r])) {
				const s = reaches[r].samples;
				if (!map.wrapY || MAP.lapOf(map, s[0].y) === MAP.lapOf(map, s[s.length - 1].y)) {
					const mine = base[r];
					const tail = base[r] + s.length - 1;
					nodeAt[mine] = nodeAt[tail] = 0;
					root[this.find(tail)] = this.find(mine);
				}
				touched[r] = 1;
			}
		}
		this.stations = total;
		return this.number(map, reaches);
	},

	host(reaches, r, to) {
		return to >= 0 && to < reaches.length && to !== r && reaches[to].samples.length > 1 ? to : -1;
	},

	number(map, reaches) {
		const { base, touched, nodeAt } = this;
		let marks = 0;
		for (let r = 0; r < reaches.length; r++) {
			if (!touched[r]) continue;
			const source = RIVER.sourceIndex(reaches[r]);
			nodeAt[base[r]] = nodeAt[base[r] + reaches[r].samples.length - 1] = 0;
			nodeAt[base[r] + source] = 0;
		}
		for (let i = 0; i < this.stations; i++) if (nodeAt[i] >= 0) marks++;
		if (!marks) return false;
		this.growGraph(marks, marks);
		const { root, level, spring, outlet, drains, nodeShift } = this;
		let n = 0;
		for (let i = 0; i < this.stations; i++) {
			if (nodeAt[i] < 0 || this.find(i) !== i) continue;
			spring[n] = outlet[n] = drains[n] = 0;
			level[n] = NaN;
			nodeShift[n] = NaN;
			nodeAt[i] = n++;
		}
		for (let i = 0; i < this.stations; i++) if (nodeAt[i] >= 0) nodeAt[i] = nodeAt[root[i] === i ? i : this.find(i)];
		this.nodes = n;
		this.edges = 0;
		this.total = 0;
		this.hasCycle = false;
		for (let r = 0; r < reaches.length; r++) if (touched[r]) this.addReach(map, reaches, reaches[r], r);
		this.seams(map, reaches);
		return true;
	},

	// A ring end leaves this lap at its tail and re-enters at a paired station one lap down.
	// The pair is a continuation, not a level edge: the ramp hands the loop one lapDrop per
	// lap, so no level assignment satisfies both head loss and the closure. Water crosses by
	// amount transport (WATER.endTarget); the graph only marks where it leaves and re-enters.
	seams(map, reaches) {
		const { base, nodeAt, touched, seamTail, seamHead } = this;
		let count = 0;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (!map.wrapY || !touched[r] || !RIVER.isRing(map, reach)) continue;
			const s = reach.samples;
			const n = s.length;
			if (n < 2) continue;
			const last = reach.ringAt ? RIVER.sourceIndex(reach) !== n - 1 : MAP.lapOf(map, s[n - 1].y) >= MAP.lapOf(map, s[0].y);
			const tail = nodeAt[base[r] + (last ? n - 1 : 0)];
			const target = reach.ringAt || s[last ? 0 : n - 1];
			if (Math.abs(MAP.lapOf(map, s[last ? n - 1 : 0].y) - MAP.lapOf(map, target.y)) !== 1) continue;
			let head = -1;
			for (let h = 0; h < reaches.length && head < 0; h++) {
				const i = reaches[h].samples.indexOf(target);
				if (i >= 0) head = nodeAt[base[h] + i];
			}
			if (tail < 0 || head < 0 || tail === head) continue;
			seamTail[count] = tail;
			seamHead[count] = head;
			count++;
		}
		this.seamCount = count;
	},

	addReach(map, reaches, reach, r) {
		const { base, nodeAt, z, drag, level, spring, outlet, drains, nodeShift } = this;
		const list = reach.samples;
		const n = list.length;
		const g = base[r];
		const rough = reach.roughness * reach.roughness;
		const drop = map.wrapY ? MAP.lapDrop(map) : 0;
		let from = 0;
		for (let i = 0; i < n; i++) {
			const s = list[i];
			const w = s.w >= 0 ? s.w : 0;
			if (!(s.bed >= w)) s.bed = w;
			const shift = drop ? MAP.lapOf(map, s.y) * drop : 0;
			// a station made since the last refresh has not met the map yet
			if (Number.isNaN(s.ground)) {
				s.shift = shift;
				s.ground = MAP.flowGround(map, s.x, s.y, shift, drop);
			}
			z[g + i] = s.ground - s.d - s.cut;
			if (i) drag[g + i - 1] = rough * this.runLength(list, i) / this.bedSquared(list[i - 1], s);
			const v = nodeAt[g + i];
			if (v < 0) continue;
			if (Number.isNaN(nodeShift[v])) nodeShift[v] = shift;
			if (Number.isNaN(level[v]) && s.level > -Infinity) level[v] = s.level + (shift - nodeShift[v]);
			if (i) {
				const shiftFrom = drop ? MAP.lapOf(map, list[from].y) * drop : 0;
				this.addEdge(list, r, from, i, nodeAt[g + from], v, shiftFrom - nodeShift[nodeAt[g + from]], shift - nodeShift[v]);
			}
			from = i;
		}
		if (this.isSpring(reach)) {
			const source = RIVER.sourceIndex(reach);
			const sourceNode = nodeAt[g + source];
			const qSpring = reach.discharge > 0 ? reach.discharge : 0;
			if (qSpring > 0 && sourceNode >= 0) {
				spring[sourceNode] += qSpring;
				this.total += qSpring;
			}
		}
		if (!this.isOutlet(reach)) return;
		// a periodic loop closes onto itself across the seam: no free exit
		if (RIVER.isPeriodicLoop(map, reach)) return;
		// a docked mouth ends inside the reach it opens into: a joinable dock shares its
		// node as a junction to flow through, not an outlet. A non-joinable cross-lap dock
		// leaves this lap downhill and drains at this lap's boundary outlet.
		const src = RIVER.sourceIndex(reach);
		const outAt = src === n - 1 && n > 1 ? 0 : n - 1;
		const dockO = this.host(reaches, r, outAt === 0 ? RIVER.dockFirst(reach.dock) : RIVER.dockLast(reach.dock));
		if (dockO >= 0 && this.dockJoinable(map, reaches, r, outAt, dockO)) return;
		const v = nodeAt[g + outAt];
		outlet[v] = 1;
		if (!list[outAt].shut) drains[v] = 1;
	},

	bedSquared(p, s) {
		const pb = p.bed > 0 ? p.bed : 0;
		const sb = s.bed > 0 ? s.bed : 0;
		const bed = Math.max(this.MIN_BED, (pb + sb) * 0.5);
		return bed * bed;
	},

	// distance to the station before, longer by the bend taken there
	runLength(list, i) {
		const p = list[i - 1];
		const s = list[i];
		const dx = s.x - p.x;
		const dy = s.y - p.y;
		const len = Math.max(this.MIN_SPAN, Math.hypot(dx, dy));
		if (i < 2) return len;
		const ax = p.x - list[i - 2].x;
		const ay = p.y - list[i - 2].y;
		return len + RIVER.BEND_LOSS * p.bed * Math.abs(Math.atan2(ax * dy - ay * dx, ax * dx + ay * dy));
	},

	addEdge(list, r, from, to, a, b, sA, sB) {
		const e = this.edges++;
		this.reachOf[e] = r;
		this.i0[e] = from;
		this.i1[e] = to;
		this.a[e] = a;
		this.b[e] = b;
		this.shiftA[e] = sA || 0;
		this.shiftB[e] = sB || 0;
		if (Math.abs(this.shiftA[e] - this.shiftB[e]) > 1e-12) this.hasCycle = true;
		this.flow[e] = list[(from + to) >> 1].flow || 0;
		this.carried[e] = 0;
		this.active[e] = a !== b ? 1 : 0;
	},

	// ---- which edges can carry water

	connect() {
		const { nodes, edges, a, b, spring, outlet, drains, live, active, level, z, base, reachOf, i0, i1, degree } = this;
		for (let v = 0; v < nodes; v++) live[v] = spring[v] > 0 ? 1 : 0;
		this.spread();
		for (let v = 0; v < nodes; v++) degree[v] = 0;
		for (let e = 0; e < edges; e++) {
			if (!live[a[e]] || !live[b[e]]) active[e] = 0;
			if (!active[e]) continue;
			degree[a[e]]++;
			degree[b[e]]++;
			const g = base[reachOf[e]];
			if (Number.isNaN(level[a[e]])) level[a[e]] = z[g + i0[e]] + this.shiftA[e] + RIVER.DEPTH;
			if (Number.isNaN(level[b[e]])) level[b[e]] = z[g + i1[e]] + this.shiftB[e] + RIVER.DEPTH;
		}
		for (let v = 0; v < nodes; v++) if (Number.isNaN(level[v])) level[v] = 0;
		// the seam tail is where water leaves this lap; an outlet without a pinned drain.
		// openBasins then sees the component already has a way out and invents none.
		for (let k = 0; k < this.seamCount; k++) {
			const tail = this.seamTail[k];
			outlet[tail] = 1;
			drains[tail] = 0;
		}
		this.openBasins();
		// a dead end carries nothing
		for (let changed = true; changed;) {
			changed = false;
			for (let e = 0; e < edges; e++) {
				if (!active[e] || !(this.blind(a[e]) || this.blind(b[e]))) continue;
				active[e] = 0;
				degree[a[e]]--;
				degree[b[e]]--;
				changed = true;
			}
		}
	},

	blind(v) {
		return this.degree[v] === 1 && !this.outlet[v] && !(this.spring[v] > 0);
	},

	spread() {
		const { edges, a, b, live, active } = this;
		for (let changed = true; changed;) {
			changed = false;
			for (let e = 0; e < edges; e++) {
				if (!active[e] || live[a[e]] === live[b[e]]) continue;
				live[a[e]] = live[b[e]] = 1;
				changed = true;
			}
		}
	},

	// a connected part with springs and no outlet drains at its lowest node
	openBasins() {
		const { nodes, spring, outlet, drains, live, level } = this;
		for (;;) {
			for (let v = 0; v < nodes; v++) live[v] = outlet[v];
			this.spread();
			let dry = -1;
			for (let v = 0; v < nodes && dry < 0; v++) if (spring[v] > 0 && !live[v]) dry = v;
			if (dry < 0) return;
			for (let v = 0; v < nodes; v++) live[v] = v === dry ? 1 : 0;
			this.spread();
			let low = dry;
			for (let v = 0; v < nodes; v++) if (live[v] && level[v] < level[low]) low = v;
			outlet[low] = drains[low] = 1;
		}
	},

	// ---- back to the reaches

	// stations run with the water; a reach fed from its far end is turned round
	orient(reaches) {
		const { edges, reachOf, i0, i1, flow } = this;
		for (let e = 0; e < edges;) {
			const r = reachOf[e];
			let along = 0;
			let end = e;
			for (; end < edges && reachOf[end] === r; end++) along += flow[end] * (i1[end] - i0[end]);
			if (along < -this.total * this.SLOW && reaches[r].closed) {
				RIVER.reverseReach(reaches[r]);
				const top = reaches[r].samples.length - 1;
				for (let i = e, j = end - 1; i <= j; i++, j--) this.swapEdges(i, j, top);
			}
			e = end;
		}
	},

	swapEdges(i, j, top) {
		this.mirror(i, top);
		if (i === j) return;
		this.mirror(j, top);
		for (const list of this.perEdge) {
			const t = list[i];
			list[i] = list[j];
			list[j] = t;
		}
	},

	mirror(e, top) {
		const { i0, i1, a, b, flow, shiftA, shiftB } = this;
		const from = i0[e];
		const node = a[e];
		const sA = shiftA[e];
		i0[e] = top - i1[e];
		i1[e] = top - from;
		a[e] = b[e];
		b[e] = node;
		shiftA[e] = shiftB[e];
		shiftB[e] = sA;
		flow[e] = -flow[e];
	},

	// Hand every node's water down in the solved proportion, highest node first: exact whatever
	// the solve left over. Graphs with periodic Y-wrap cycles carry the solved Kirchhoff flows
	// directly (a cycle has no DAG order).
	sweep(reaches) {
		const { nodes, edges, a, b, flow, active, carried, level, spring, outlet, order, inflow, shiftA, shiftB } = this;
		this.lost = 0;
		if (this.hasCycle) {
			for (let e = 0; e < edges; e++) carried[e] = active[e] ? flow[e] : 0;
			return;
		}
		for (let e = 0; e < edges; e++) carried[e] = 0;
		for (let v = 0; v < nodes; v++) {
			inflow[v] = spring[v];
			let k = v;
			for (; k > 0 && level[order[k - 1]] < level[v]; k--) order[k] = order[k - 1];
			order[k] = v;
		}
		this.findWaysOut();
		for (let k = 0; k < nodes; k++) {
			const v = order[k];
			if (!(inflow[v] > 0)) continue;
			let sum = 0;
			let arrived = spring[v];
			for (let e = 0; e < edges; e++) {
				if (a[e] !== v && b[e] !== v) continue;
				const q = this.falling(e);
				if ((flow[e] > 0 ? a[e] : b[e]) === v) sum += q;
				else arrived += q;
			}
			if (!(sum > 0)) {
				if (!outlet[v]) this.lost += inflow[v];
				continue;
			}
			const scale = inflow[v] / (outlet[v] && arrived > sum ? arrived : sum);
			for (let e = 0; e < edges; e++) {
				if ((flow[e] > 0 ? a[e] : b[e]) !== v) continue;
				const q = this.falling(e) * scale;
				if (!(q > 0)) continue;
				carried[e] = flow[e] > 0 ? q : -q;
				inflow[flow[e] > 0 ? b[e] : a[e]] += q;
			}
		}
	},

	// live = water can run down from here to an outlet; an edge into any other node holds none
	findWaysOut() {
		const { nodes, edges, a, b, flow, outlet, order, live } = this;
		for (let v = 0; v < nodes; v++) live[v] = 1;
		for (let k = nodes - 1; k >= 0; k--) {
			const v = order[k];
			let way = outlet[v];
			for (let e = 0; e < edges && !way; e++) {
				if ((flow[e] > 0 ? a[e] : b[e]) === v && this.falling(e) > 0) way = 1;
			}
			live[v] = way;
		}
	},

	// solved discharge of an edge with a drop along it; a blocked one holds none
	falling(e) {
		const { active, flow, level, a, b, live, shiftA, shiftB } = this;
		if (!active[e] || !live[flow[e] > 0 ? b[e] : a[e]]) return 0;
		const q = Math.abs(flow[e]);
		const drop = (level[a[e]] - shiftA[e]) - (level[b[e]] - shiftB[e]);
		return q > this.total * this.TRICKLE * 1.01 && drop * flow[e] > 0 ? q : 0;
	},

	apply(reaches) {
		const { edges, reachOf, i0, i1, a, b, carried, steady, flow, level, outTotal } = this;
		for (let v = 0; v < this.nodes; v++) outTotal[v] = 0;
		for (let e = 0; e < edges; e++) {
			if (!carried[e]) continue;
			outTotal[carried[e] > 0 ? a[e] : b[e]] += Math.abs(carried[e]);
		}
		for (let e = 0; e < edges;) {
			const r = reachOf[e];
			const reach = reaches[r];
			const list = reach.samples;
			let backBefore = false;
			reach.routeQ = Math.abs(carried[e]);
			for (; e < edges && reachOf[e] === r; e++) {
				const q = Math.abs(carried[e]);
				const calm = Math.abs(steady[e]);
				const back = carried[e] < 0;
				const last = i1[e] === list.length - 1;
				if (back && last) reach.tailIn = q;
				if (last) list[i1[e]].shut = this.isOutlet(reach) && !this.drains[b[e]];
				list[i0[e]].level = level[a[e]] - this.shiftA[e];
				list[i1[e]].level = level[b[e]] - this.shiftB[e];
				// a mouth's divert fraction: this edge's share of everything leaving its node.
				// A dry solve (all zero) leaves the last wet fractions standing, so a pulse in
				// transit still splits as it did when the springs were live.
				const up = back ? b[e] : a[e];
				if (outTotal[up] > 0) {
					const f = q / outTotal[up];
					if (i0[e] === 0 && !back) list[0].divertFrac = f;
					if (last && back) list[list.length - 1].divertFrac = f;
				}
				for (let i = i0[e]; i < i1[e] || (last && i === i1[e]); i++) {
					const s = list[i];
					s.flow = flow[e];
					// a junction sends its load on with the edge below it
					s.back = i > 0 && i === i0[e] ? backBefore : back;
					s.pin = back || i === i0[e];
					s.settled = calm;
				}
				backBefore = back;
			}
			reach.qSeeded = true;
			reach.routed = true;
		}
	},
};

if (typeof module !== 'undefined') module.exports = FLOWGRAPH;
