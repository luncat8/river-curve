// owns: water split between connected central-line reaches — junction graph, sharing out the water, waves
// edit for: junction rules, which curves can carry water, what a reach gets back

const FLOWGRAPH = {
	// shares of all springs together: an edge below the first holds no water
	TRICKLE: 1e-7,
	// below this share friction is linear in q, so an idle curve can turn round smoothly
	SLOW: 1e-3,
	WAVE_MAX: 4,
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

	returnNode: null,
	returnShares: null,
	returnQ: 0,
	reachOf: null,
	i0: null,
	i1: null,
	a: null,
	b: null,
	flow: null,
	carried: null,
	steady: null,
	settled: null,
	springsMoved: false,
	active: null,
	perEdge: null,

	isSpring(reach) {
		return !reach.closed && !reach.cutFirst;
	},

	isOutlet(reach) {
		return !reach.closed && !reach.cutLast;
	},

	route(map, river) {
		this.wrapMap = map;
		const reaches = river.reaches;
		this.planWrapReturn(map, river, reaches);
		this.noteSprings(reaches);
		if (Math.abs(this.returnQ - (river._wrapReturnUsed || 0)) > 1e-12) this.springsMoved = true;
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
		this.orient(reaches);
		// first the settled water, then what is on its way now
		this.settled = null;
		this.sweep(reaches);
		for (let e = 0; e < this.edges; e++) this.steady[e] = Math.abs(this.carried[e]);
		this.settled = this.steady;
		this.sweep(reaches);
		this.apply(reaches);
		this.noteWrapReturn(river);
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
			for (const key of ['level', 'spring', 'inflow', 'held']) this[key] = new Float64Array(n);
			for (const key of ['degree', 'order']) this[key] = new Int32Array(n);
			for (const key of ['outlet', 'drains', 'live', 'returnNode']) this[key] = new Uint8Array(n);
		}
		if (this.flow && this.flow.length >= edges) return;
		const n = edges * 2;
		for (const key of ['reachOf', 'i0', 'i1', 'a', 'b']) this[key] = new Int32Array(n);
		for (const key of ['flow', 'carried', 'steady']) this[key] = new Float64Array(n);
		this.active = new Uint8Array(n);
		this.perEdge = [this.i0, this.i1, this.a, this.b, this.flow, this.active];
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
			if (wm) { dx = MAP.deltaX(wm, dx); dy = MAP.deltaY(wm, dy); sx = MAP.deltaX(wm, sx); sy = MAP.deltaY(wm, sy); }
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
		const dyOf = v => wm ? MAP.deltaY(wm, v) : v;
		const reach = Math.hypot(dxOf(host[to].x - s.x), dyOf(host[to].y - s.y)) + this.HOLD;
		for (let i = Math.max(0, to - 2); i <= to + 2 && i < host.length; i++) {
			if (host[i] === s.land && Math.hypot(dxOf(host[i].x - s.x), dyOf(host[i].y - s.y)) <= reach) to = i;
		}
		s.land = host[to];
		return to;
	},

	dock(reaches, r, first, last) {
		const { base, root, nodeAt, touched } = this;
		const list = reaches[r].samples;
		const atF = first >= 0 ? this.landing(reaches[first].samples, list[0]) : -1;
		const atL = last >= 0 ? this.landing(reaches[last].samples, list[list.length - 1]) : -1;
		let f = first >= 0 ? this.settleAt(reaches[first].samples, list[0], atF) : -1;
		let l = last >= 0 ? this.settleAt(reaches[last].samples, list[list.length - 1], atL) : -1;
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

	build(map, reaches) {
		let total = 0;
		let docks = 0;
		for (let r = 0; r < reaches.length; r++) {
			total += reaches[r].samples.length;
			if (reaches[r].dock) docks++;
		}
		if (!docks) return false;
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
			if (!dock || reaches[r].samples.length < 2) continue;
			this.dock(reaches, r, this.host(reaches, r, RIVER.dockFirst(dock)), this.host(reaches, r, RIVER.dockLast(dock)));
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
		const { root, level, spring, outlet, drains } = this;
		let n = 0;
		for (let i = 0; i < this.stations; i++) {
			if (nodeAt[i] < 0 || this.find(i) !== i) continue;
			spring[n] = outlet[n] = drains[n] = 0;
			if (this.returnNode) this.returnNode[n] = 0;
			level[n] = NaN;
			nodeAt[i] = n++;
		}
		for (let i = 0; i < this.stations; i++) if (nodeAt[i] >= 0) nodeAt[i] = nodeAt[root[i] === i ? i : this.find(i)];
		this.nodes = n;
		this.edges = 0;
		this.total = 0;
		for (let r = 0; r < reaches.length; r++) if (touched[r]) this.addReach(map, reaches[r], r);
		return true;
	},

	addReach(map, reach, r) {
		const { base, nodeAt, z, drag, level, spring, outlet, drains } = this;
		const list = reach.samples;
		const n = list.length;
		const g = base[r];
		const rough = reach.roughness * reach.roughness;
		// the graph works in one lap-0 frame: a station one lap down the wrap sits
		// lapDrop lower, so its bed and level fold up by its lap shift (the same shift
		// map.js adds to wl). Junctions joining stations a lap apart then share one
		// level definition, and the solver needs no frame bookkeeping of its own.
		const drop = map.wrapY ? MAP.lapDrop(map) : 0;
		let from = 0;
		for (let i = 0; i < n; i++) {
			const s = list[i];
			if (!(s.bed >= s.w)) s.bed = s.w;
			const sh = drop ? Math.floor(s.y / map.ny) * drop : 0;
			// a station made since the last refresh has not met the map yet
			if (Number.isNaN(s.ground)) {
				s.shift = sh;
				s.ground = MAP.flowGround(map, s.x, s.y, s.shift, drop);
			}
			z[g + i] = s.ground - s.d - s.cut + sh;
			if (i) drag[g + i - 1] = rough * this.runLength(list, i) / this.bedSquared(list[i - 1], s);
			const v = nodeAt[g + i];
			if (v < 0) continue;
			if (Number.isNaN(level[v]) && s.level > -Infinity) level[v] = s.level + sh;
			if (i) this.addEdge(list, r, from, i, nodeAt[g + from], v);
			from = i;
		}
		if (this.isSpring(reach)) {
			const source = RIVER.sourceIndex(reach);
			const sourceNode = nodeAt[g + source];
			const qSpring = reach.discharge > 0 ? reach.discharge : 0;
			const qReturn = this.returnShares ? (this.returnShares[r] || 0) : 0;
			if ((qSpring > 0 || qReturn > 0) && sourceNode >= 0) {
				spring[sourceNode] += qSpring + qReturn;
				this.total += qSpring + qReturn;
			}
		}
		if (this.isWrapLoop(map, reach)) {
			const tailNode = nodeAt[g + n - 1];
			if (tailNode >= 0 && this.returnNode) this.returnNode[tailNode] = 1;
		}
		if (!this.isOutlet(reach)) return;
		// a docked mouth ends inside the reach it opens into: the shared node is a
		// junction to flow through, not an outlet the water can drain away at. A mouth
		// docked on its own body never unions (host() refuses self), so its station is a
		// plain path end and stays an outlet where the water leaves the graph.
		const dockL = RIVER.dockLast(reach.dock);
		if (dockL >= 0 && dockL !== r) return;
		const v = nodeAt[g + n - 1];
		outlet[v] = 1;
		if (!list[n - 1].shut) drains[v] = 1;
	},

	// A closed Y-wrap loop: the loop piece's tail sits one lap below the junction station
	// its export returns to (loopBackAt), so what the graph drains at that tail is not
	// leaving the map — on the torus it is back at the junction, one lap down. Plane
	// junction tails (loopBackAt in the tail's own lap) are ordinary docks, not this.
	isWrapLoop(map, reach) {
		if (!map || !map.wrapY || !reach || !reach.loopBack || !reach.loopBackAt) return false;
		const list = reach.samples;
		if (!list || list.length < 2) return false;
		return Math.floor(list[list.length - 1].y / map.ny) !== Math.floor(reach.loopBackAt.y / map.ny);
	},

	// The water arriving at a wrap loop's outlet on the last pass is the lap's circulating
	// discharge: while external inflow is live it comes back to the springs on this pass,
	// shared by discharge, so the settled share rises by one source discharge per lap as
	// the wave completes each circuit. It is internal state, not a spring — with every
	// source at zero there is no return: the lap drains at its outlet and the in-transit
	// discharge recedes, instead of the drain being fed back as a perpetual inflow. No
	// virtual seam edge enters the solve: the outlet still drains in the graph.
	planWrapReturn(map, river, reaches) {
		this.returnQ = 0;
		let shares = this.returnShares;
		if (!shares || shares.length < reaches.length) shares = this.returnShares = new Float64Array(reaches.length * 2 + 2);
		shares.fill(0, 0, reaches.length);
		let loops = false;
		let inflow = 0;
		for (let r = 0; r < reaches.length; r++) {
			if (this.isWrapLoop(map, reaches[r])) loops = true;
			if (this.isSpring(reaches[r]) && reaches[r].discharge > 0) inflow += reaches[r].discharge;
		}
		if (!loops || !(inflow > 0)) {
			river._wrapReturnNext = 0;
			river._wrapReturnUsed = 0;
			return;
		}
		const amount = river._wrapReturnNext > 0 ? river._wrapReturnNext : 0;
		this.returnQ = amount;
		if (!(amount > 0)) return;
		for (let r = 0; r < reaches.length; r++)
			if (this.isSpring(reaches[r])) shares[r] = reaches[r].discharge > 0 ? reaches[r].discharge : 0;
		for (let r = 0; r < reaches.length; r++) shares[r] *= amount / inflow;
	},

	// what arrived at the wrap outlets this pass is next pass's return; inflow[] holds
	// spring plus arrivals, so arrivals are what is left after the spring share
	noteWrapReturn(river) {
		let next = 0;
		const rn = this.returnNode;
		if (rn) {
			for (let v = 0; v < this.nodes; v++) {
				if (!rn[v] || !this.outlet[v]) continue;
				const arrived = (this.inflow[v] || 0) - this.spring[v];
				if (arrived > 0) next += arrived;
			}
		}
		river._wrapReturnNext = next;
		river._wrapReturnUsed = this.returnQ || 0;
	},

	bedSquared(p, s) {
		const bed = Math.max(this.MIN_BED, (p.bed + s.bed) * 0.5);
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

	addEdge(list, r, from, to, a, b) {
		const e = this.edges++;
		this.reachOf[e] = r;
		this.i0[e] = from;
		this.i1[e] = to;
		this.a[e] = a;
		this.b[e] = b;
		this.flow[e] = list[(from + to) >> 1].flow || 0;
		this.carried[e] = 0;
		this.active[e] = a !== b ? 1 : 0;
	},

	// ---- which edges can carry water

	connect() {
		const { nodes, edges, a, b, spring, outlet, live, active, level, z, base, reachOf, i0, i1, degree } = this;
		for (let v = 0; v < nodes; v++) live[v] = spring[v] > 0 ? 1 : 0;
		this.spread();
		for (let v = 0; v < nodes; v++) degree[v] = 0;
		for (let e = 0; e < edges; e++) {
			if (!live[a[e]] || !live[b[e]]) active[e] = 0;
			if (!active[e]) continue;
			degree[a[e]]++;
			degree[b[e]]++;
			const g = base[reachOf[e]];
			if (Number.isNaN(level[a[e]])) level[a[e]] = z[g + i0[e]] + RIVER.DEPTH;
			if (Number.isNaN(level[b[e]])) level[b[e]] = z[g + i1[e]] + RIVER.DEPTH;
		}
		for (let v = 0; v < nodes; v++) if (Number.isNaN(level[v])) level[v] = 0;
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
		const { i0, i1, a, b, flow } = this;
		const from = i0[e];
		const node = a[e];
		i0[e] = top - i1[e];
		i1[e] = top - from;
		a[e] = b[e];
		b[e] = node;
		flow[e] = -flow[e];
	},

	// Hand every node's water down in the solved proportion, highest node first: exact whatever the solve left over.
	sweep(reaches) {
		const { nodes, edges, a, b, flow, carried, level, spring, outlet, order, inflow } = this;
		this.lost = 0;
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
				inflow[flow[e] > 0 ? b[e] : a[e]] += this.arriving(reaches[this.reachOf[e]], e, q);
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
		const { active, flow, level, a, b, live } = this;
		if (!active[e] || !live[flow[e] > 0 ? b[e] : a[e]]) return 0;
		const q = Math.abs(flow[e]);
		const drop = level[a[e]] - level[b[e]];
		return q > this.total * this.TRICKLE * 1.01 && drop * flow[e] > 0 ? q : 0;
	},

	// The solve is steady, so a new share holds along a whole curve at once. A change at a spring
	// travels down as a wave instead: `wave` is a station's water against its settled water.
	arriving(reach, e, q) {
		const { i0, i1, flow, settled } = this;
		if (!settled || flow[e] < 0 || i1[e] - i0[e] < 2) return q;
		const last = i1[e] === reach.samples.length - 1 ? i1[e] : i1[e] - 1;
		return settled[e] * this.waveAt(reach.samples[last], settled[e], reach);
	},

	waveAt(s, q, reach) {
		const was = this.springsMoved ? q : s.settled;
		if (!(s.qBase >= 0)) return 1;
		// a station the solve never settled reads its own arrival: dry stays dry until the
		// wave reaches it, so appended wrap stations and docked hosts fill gradually.
		// Closed curves and mouths docked into another reach are carved channels already
		// carrying their solved share, and a station holding water has already been
		// arrived at: those pass at once.
		if (!(was > 0)) return s.qBase > 0 || s.q > 0 || reach.closed || RIVER.dockFirst(reach.dock) >= 0 ? 1 : 0;
		return Math.min(this.WAVE_MAX, s.qBase / was);
	},

	// true when a spring gives another discharge than at the last solve
	noteSprings(reaches) {
		this.springsMoved = false;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const q = this.isSpring(reach) ? (reach.discharge > 0 ? reach.discharge : 0) : 0;
			if (reach.routed && reach.springQ !== q) this.springsMoved = true;
			reach.springQ = q;
		}
	},

	apply(reaches) {
		const { edges, reachOf, i0, i1, a, b, carried, steady, flow, level } = this;
		const wm = this.wrapMap;
		const fdrop = wm && wm.wrapY ? MAP.lapDrop(wm) : 0;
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
				// node levels are lap-0; a station stores its own lap's share of them
				list[i0[e]].level = level[a[e]] - (fdrop ? Math.floor(list[i0[e]].y / wm.ny) * fdrop : 0);
				list[i1[e]].level = level[b[e]] - (fdrop ? Math.floor(list[i1[e]].y / wm.ny) * fdrop : 0);
				for (let i = i0[e]; i < i1[e] || (last && i === i1[e]); i++) {
					const s = list[i];
					s.flow = flow[e];
					// a junction sends its load on with the edge below it
					s.back = i > 0 && i === i0[e] ? backBefore : back;
					s.pin = back || i === i0[e];
					// a settled share of zero has no wave factor to scale: stations keep the
					// water already there and the recession travels from the spring at the
					// flow speed (WATER.advectFlow), instead of the whole curve draining at once
					s.qBase = s.pin ? q : calm > 0 ? calm * this.waveAt(s, calm, reach) : (s.qBase >= 0 ? s.qBase : 0);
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
