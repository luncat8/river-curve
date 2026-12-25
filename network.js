// owns: overlay channel graph splitting, dual-law unit-head flow solver and hit-testing
// edit for: intersection rules, conductance laws, solver convergence, stroke-to-cell rasterization

const NET_SNAP_PX = 24;
const NET_MERGE_DRAW_PX = 8;
const NET_MERGE_REACH_PX = 3.5;
const NET_MERGE_REACH_MIN = 0.6;
const NET_RESAMPLE_PX = 8;
const NET_NODE_HIT_PX = 14;
const NET_TERM_HIT_PX = 16;
const NET_SEG_HIT_MIN_PX = 16;
const NET_MAX_SMOOTH_VERTS = 16000;

const NETWORK = {
	SNAP_PX: NET_SNAP_PX,
	NODE_GRAB_PX: 18,
	MAX_SMOOTH_VERTS: NET_MAX_SMOOTH_VERTS,

	empty() {
		return { ok: false, nodes: [], edges: [], adj: [], nIn: -1, nOut: -1, interCount: 0, junctionNames: new Map() };
	},

	dist(a, b) {
		return Math.hypot(a.x - b.x, a.y - b.y);
	},

	computeArc(pts) {
		const arc = new Float64Array(pts.length);
		for (let i = 1; i < pts.length; i++) {
			arc[i] = arc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
		}
		return arc;
	},

	arcAt(arc, k) {
		const last = arc.length - 1;
		if (k <= 0) return 0;
		if (k >= last) return arc[last];
		const j = Math.floor(k);
		return arc[j] + (arc[j + 1] - arc[j]) * (k - j);
	},

	sampleLinear(arr, k, len) {
		const n = len !== undefined ? len : (arr ? arr.length : 0);
		if (!arr || !n) return 0;
		const last = n - 1;
		if (k <= 0) return arr[0];
		if (k >= last) return arr[last];
		const j = Math.floor(k);
		return arr[j] + (arr[j + 1] - arr[j]) * (k - j);
	},

	resamplePts(pts, step) {
		if (pts.length < 2) return pts.slice();
		const out = [{ x: pts[0].x, y: pts[0].y }];
		for (let i = 1; i < pts.length; i++) {
			if (this.dist(pts[i], out[out.length - 1]) >= step) out.push({ x: pts[i].x, y: pts[i].y });
		}
		const last = pts[pts.length - 1];
		if (out.length < 2 || this.dist(last, out[out.length - 1]) > step * 0.25) out.push({ x: last.x, y: last.y });
		return out;
	},

	smoothPts(pts, sub, periodic) {
		const n = pts.length;
		if (sub <= 1 || n < 3) return pts;
		const out = [];
		const last = n - 1;
		const wrapDX = periodic ? pts[last].x - pts[0].x : 0;
		const wrapDY = periodic ? pts[last].y - pts[0].y : 0;
		for (let i = 0; i < last; i++) {
			const p0 = pts[i > 0 ? i - 1 : 0];
			const p1 = pts[i];
			const p2 = pts[i + 1];
			const p3 = pts[i + 2 < n ? i + 2 : last];
			const p0x = periodic && i === 0 ? pts[n - 2].x - wrapDX : p0.x;
			const p0y = periodic && i === 0 ? pts[n - 2].y - wrapDY : p0.y;
			const p3x = periodic && i === last - 1 ? pts[1].x + wrapDX : p3.x;
			const p3y = periodic && i === last - 1 ? pts[1].y + wrapDY : p3.y;
			for (let s = 0; s < sub; s++) {
				const t = s / sub;
				const t2 = t * t;
				const t3 = t2 * t;
				out.push({
					x: 0.5 * ((2 * p1.x) + (-p0x + p2.x) * t + (2 * p0x - 5 * p1.x + 4 * p2.x - p3x) * t2 + (-p0x + 3 * p1.x - 3 * p2.x + p3x) * t3),
					y: 0.5 * ((2 * p1.y) + (-p0y + p2.y) * t + (2 * p0y - 5 * p1.y + 4 * p2.y - p3y) * t2 + (-p0y + 3 * p1.y - 3 * p2.y + p3y) * t3),
				});
			}
		}
		out.push(pts[last]);
		return out;
	},

	resampleLinear(arr, sub) {
		if (!arr || sub <= 1 || arr.length < 2) return arr;
		const n = arr.length;
		const out = new Float64Array((n - 1) * sub + 1);
		for (let i = 0; i < n - 1; i++) {
			const a = arr[i];
			const b = arr[i + 1];
			for (let s = 0; s < sub; s++) out[i * sub + s] = a + (b - a) * (s / sub);
		}
		out[out.length - 1] = arr[n - 1];
		return out;
	},

	closestOnSeg(p, a, b) {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const l2 = dx * dx + dy * dy;
		const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
		const x = a.x + t * dx;
		const y = a.y + t * dy;
		return { t, x, y, d: Math.hypot(p.x - x, p.y - y) };
	},

	segInt(p1, p2, p3, p4) {
		const rx = p2.x - p1.x;
		const ry = p2.y - p1.y;
		const sx = p4.x - p3.x;
		const sy = p4.y - p3.y;
		const den = rx * sy - ry * sx;
		if (Math.abs(den) < 1e-12) return null;
		const qx = p3.x - p1.x;
		const qy = p3.y - p1.y;
		const t = (qx * sy - qy * sx) / den;
		const u = (qx * ry - qy * rx) / den;
		if (t < 0 || t > 1 || u < 0 || u > 1) return null;
		return { t, u, x: p1.x + t * rx, y: p1.y + t * ry };
	},

	computeConductance(L, W, turn, opts, samples) {
		const d = opts.depth;
		const n = opts.nBase;
		const Rc = turn < 0.15 ? 0 : L / turn;
		const nEff = n * (Rc > 0 ? 1 + opts.kc * (W / Rc) : 1);
		if (!(W > 0) || !(d > 0) || !(n > 0) || !(L > 0)) return { Rc, nEff, K_draw: 0, K_repo: 0 };
		const area = W * d;
		const R = area / (W + 2 * d);
		const K_draw = nEff > 0 ? area * Math.pow(R, 2 / 3) / (nEff * Math.sqrt(L)) : 0;
		let K_repo = 0;
		if (typeof RIVER !== 'undefined' && samples && samples.length >= 2) {
			const prev = RIVER.BEND_LOSS;
			if (Number.isFinite(opts.bendLoss)) RIVER.BEND_LOSS = opts.bendLoss;
			try {
				K_repo = RIVER.channelConductance(samples, 0, samples.length - 1, n, 1e-6);
			} finally {
				RIVER.BEND_LOSS = prev;
			}
		} else {
			const lEff = Math.max(L, 1e-6) + (opts.bendLoss || 0) * turn * W;
			K_repo = lEff > 0 ? W * Math.pow(d, 5 / 3) / (n * Math.sqrt(lEff)) : 0;
		}
		return { Rc, nEff, K_draw, K_repo };
	},

	addNode(nodes, p, radius, pinned) {
		let best = -1;
		let bestD = radius;
		for (let i = 0; i < nodes.length; i++) {
			const d = this.dist(nodes[i], p);
			if (d < bestD) { bestD = d; best = i; }
		}
		if (best >= 0) {
			if (pinned) nodes[best].pinned = true;
			return best;
		}
		nodes.push({ x: p.x, y: p.y, pinned: !!pinned });
		return nodes.length - 1;
	},

	mergeRadiusFor(a, b, opts) {
		return a.origin === 'reach' && b.origin === 'reach' ? opts.mergeReach : opts.mergeDraw;
	},

	resolveEndpoint(nodes, p, isReach, nIn, nOut, opts) {
		const snapR = isReach ? Math.max(opts.mergeReach, opts.mergeDraw) : opts.snap;
		const dIn = nIn >= 0 ? this.dist(p, nodes[nIn]) : Infinity;
		const dOut = nOut >= 0 ? this.dist(p, nodes[nOut]) : Infinity;
		if (dIn < snapR || dOut < snapR) return dIn <= dOut ? nIn : nOut;
		return this.addNode(nodes, p, isReach ? opts.mergeReach : opts.mergeDraw, isReach);
	},

	pushTJunctionCuts(cutsK, Q, p, id, radius, allowPin, node) {
		let best = null;
		const flush = () => {
			if (!best) return;
			cutsK.push({ k: best.k, id });
			if (allowPin && !node.pinned) {
				node.x = best.x;
				node.y = best.y;
				node.pinned = true;
			}
			best = null;
		};
		for (let j = 0; j < Q.length - 1; j++) {
			const pr = this.closestOnSeg(p, Q[j], Q[j + 1]);
			if (pr.d < radius) {
				if (!best || pr.d < best.d) best = { k: j + pr.t, d: pr.d, x: pr.x, y: pr.y };
			} else {
				flush();
			}
		}
		flush();
	},

	sliceEdge(item, P, arc, nodes, A, B, selfLoop, opts) {
		const isReach = item.origin === 'reach';
		const pts = [{ x: nodes[A.id].x, y: nodes[A.id].y }];
		const wPts = isReach ? [this.sampleLinear(item.wPts, A.k)] : null;
		const kPts = isReach ? [A.k] : null;
		if (A.k > 0 && A.k < P.length - 1 && Math.floor(A.k) !== A.k) {
			const j = Math.floor(A.k);
			const t = A.k - j;
			const px = P[j].x + t * (P[j + 1].x - P[j].x);
			const py = P[j].y + t * (P[j + 1].y - P[j].y);
			if (Math.hypot(px - pts[0].x, py - pts[0].y) > 1e-4) {
				pts.push({ x: px, y: py });
				if (wPts) wPts.push(this.sampleLinear(item.wPts, A.k));
				if (kPts) kPts.push(A.k);
			}
		}
		for (let j = Math.floor(A.k) + 1; j < B.k; j++) {
			if (j <= 0 || j >= P.length) continue;
			pts.push({ x: P[j].x, y: P[j].y });
			if (wPts) wPts.push(item.wPts[j]);
			if (kPts) kPts.push(j);
		}
		const endNode = nodes[B.id];
		if (B.k > 0 && B.k < P.length - 1 && Math.floor(B.k) !== B.k) {
			const j = Math.floor(B.k);
			const t = B.k - j;
			const px = P[j].x + t * (P[j + 1].x - P[j].x);
			const py = P[j].y + t * (P[j + 1].y - P[j].y);
			if (Math.hypot(px - endNode.x, py - endNode.y) > 1e-4) {
				pts.push({ x: px, y: py });
				if (wPts) wPts.push(this.sampleLinear(item.wPts, B.k));
				if (kPts) kPts.push(B.k);
			}
		}
		pts.push({ x: endNode.x, y: endNode.y });
		if (wPts) wPts.push(this.sampleLinear(item.wPts, B.k));
		if (kPts) kPts.push(B.k);

		let len = 0;
		let turn = 0;
		let prevH = null;
		let wLenSum = 0;
		for (let q = 1; q < pts.length; q++) {
			const seg = this.dist(pts[q], pts[q - 1]);
			if (seg < 1e-9) continue;
			len += seg;
			if (wPts) wLenSum += 0.5 * (wPts[q - 1] + wPts[q]) * seg;
			const h = Math.atan2(pts[q].y - pts[q - 1].y, pts[q].x - pts[q - 1].x);
			if (prevH !== null) {
				let dh = h - prevH;
				while (dh > Math.PI) dh -= 2 * Math.PI;
				while (dh < -Math.PI) dh += 2 * Math.PI;
				turn += Math.abs(dh);
			}
			prevH = h;
		}
		if (len < 1e-4) return null;
		const W = isReach ? wLenSum / len : item.constW;
		const samples = new Array(pts.length);
		for (let q = 0; q < pts.length; q++) {
			samples[q] = { x: pts[q].x, y: pts[q].y, w: wPts ? wPts[q] : item.constW, d: opts.depth };
		}
		const cond = this.computeConductance(len, W, turn, opts, samples);
		return {
			a: A.id,
			b: B.id,
			selfLoop,
			origin: item.origin,
			sourceIndex: item.sourceIndex,
			label: item.label,
			closed: !!item.closed,
			reach: item.reach || null,
			k0: A.k,
			k1: B.k,
			kPts,
			s0: this.arcAt(arc, A.k),
			pts,
			arc: this.computeArc(pts),
			wPts,
			L: len,
			W,
			turn,
			Rc: cond.Rc,
			nEff: cond.nEff,
			K_draw: cond.K_draw,
			K_repo: cond.K_repo,
			active: false,
			name: null,
			cache: null,
			factors: null,
		};
	},

	buildItems(river, strokes) {
		const items = [];
		const reaches = river && river.reaches ? river.reaches : [];
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			const sm = reach.samples || [];
			if (sm.length < 2) continue;
			const pts = new Array(sm.length);
			const wPts = new Float64Array(sm.length);
			for (let i = 0; i < sm.length; i++) {
				pts[i] = { x: sm[i].x, y: sm[i].y };
				wPts[i] = sm[i].w > 0 ? sm[i].w : 1;
			}
			items.push({ origin: 'reach', sourceIndex: r, label: `r${r}`, closed: !!reach.closed, pts, wPts, reach });
		}
		for (let s = 0; s < strokes.length; s++) {
			const st = strokes[s];
			if (!st.pts || st.pts.length < 2) continue;
			items.push({ origin: 'drawn', sourceIndex: s, label: `S${s + 1}`, closed: false, pts: st.pts, wPts: null, constW: st.W });
		}
		return items;
	},

	defaultOpts(scale, depth, nBase, kc, bendLoss) {
		const s = scale > 0.1 ? scale : 2;
		return {
			snap: NET_SNAP_PX / s,
			mergeDraw: NET_MERGE_DRAW_PX / s,
			mergeReach: Math.max(NET_MERGE_REACH_MIN, NET_MERGE_REACH_PX / s),
			resample: Math.max(0.75, NET_RESAMPLE_PX / s),
			depth,
			nBase,
			kc,
			bendLoss,
		};
	},

	hasSelfLoopAt(g, v) {
		for (let i = 0; i < g.edges.length; i++) {
			const e = g.edges[i];
			if (e.selfLoop && e.active && e.a === v) return true;
		}
		return false;
	},

	nodeName(g, v) {
		if (v === g.nIn) return 'Inlet';
		if (v === g.nOut) return 'Outlet';
		return g.junctionNames.get(v) || (`N${v}`);
	},

	buildGraph(items, inlet, outlet, opts) {
		const g = this.empty();
		const nodes = g.nodes;
		const nIn = inlet ? this.addNode(nodes, inlet, 1e-6, true) : -1;
		const nOut = outlet ? this.addNode(nodes, outlet, 1e-6, true) : -1;
		g.nIn = nIn;
		g.nOut = nOut;
		if (!items.length) return g;

		const ps = items.map(it => it.origin === 'drawn' ? this.resamplePts(it.pts, opts.resample) : it.pts);
		const arcs = ps.map(p => this.computeArc(p));
		const cuts = ps.map(() => []);
		const endIds = ps.map((P, i) => [
			this.resolveEndpoint(nodes, P[0], items[i].origin === 'reach', nIn, nOut, opts),
			this.resolveEndpoint(nodes, P[P.length - 1], items[i].origin === 'reach', nIn, nOut, opts),
		]);
		for (let i = 0; i < ps.length; i++) {
			cuts[i].push({ k: 0, id: endIds[i][0] });
			cuts[i].push({ k: ps[i].length - 1, id: endIds[i][1] });
		}

		for (const tid of [nIn, nOut]) {
			if (tid < 0) continue;
			const tp = nodes[tid];
			for (let i = 0; i < ps.length; i++) {
				if (endIds[i][0] === tid || endIds[i][1] === tid) continue;
				const P = ps[i];
				const rad = items[i].origin === 'reach' ? Math.max(opts.mergeReach, opts.mergeDraw) : opts.mergeDraw;
				let best = null;
				for (let j = 0; j < P.length - 1; j++) {
					const pr = this.closestOnSeg(tp, P[j], P[j + 1]);
					if (pr.d < rad && (!best || pr.d < best.d)) best = { k: j + pr.t, d: pr.d };
				}
				if (best && best.k > 0 && best.k < P.length - 1) cuts[i].push({ k: best.k, id: tid });
			}
		}

		for (let i = 0; i < ps.length; i++) {
			for (let e = 0; e < 2; e++) {
				const id = endIds[i][e];
				if (id === nIn || id === nOut) continue;
				const p = e === 0 ? ps[i][0] : ps[i][ps[i].length - 1];
				for (let k = 0; k < ps.length; k++) {
					if (k === i) continue;
					const rad = this.mergeRadiusFor(items[i], items[k], opts);
					const allowPin = items[i].origin === 'drawn' && items[k].origin === 'reach';
					this.pushTJunctionCuts(cuts[k], ps[k], p, id, rad, allowPin, nodes[id]);
				}
			}
		}

		const interNodes = new Set();
		for (let i = 0; i < ps.length; i++) {
			const A = ps[i];
			for (let k = i; k < ps.length; k++) {
				const B = ps[k];
				const self = i === k;
				const rad = this.mergeRadiusFor(items[i], items[k], opts);
				for (let j = 0; j < A.length - 1; j++) {
					const a0 = A[j];
					const a1 = A[j + 1];
					const minAx = a0.x < a1.x ? a0.x : a1.x;
					const maxAx = a0.x > a1.x ? a0.x : a1.x;
					const minAy = a0.y < a1.y ? a0.y : a1.y;
					const maxAy = a0.y > a1.y ? a0.y : a1.y;
					const lStart = self ? j + 2 : 0;
					for (let l = lStart; l < B.length - 1; l++) {
						const b0 = B[l];
						const b1 = B[l + 1];
						if (maxAx < (b0.x < b1.x ? b0.x : b1.x) || minAx > (b0.x > b1.x ? b0.x : b1.x)) continue;
						if (maxAy < (b0.y < b1.y ? b0.y : b1.y) || minAy > (b0.y > b1.y ? b0.y : b1.y)) continue;
						const hit = this.segInt(a0, a1, b0, b1);
						if (!hit) continue;
						if (self && Math.abs(this.arcAt(arcs[i], l + hit.u) - this.arcAt(arcs[i], j + hit.t)) < 2 * rad) continue;
						const id = this.addNode(nodes, hit, rad, true);
						cuts[i].push({ k: j + hit.t, id });
						cuts[k].push({ k: l + hit.u, id });
						interNodes.add(id);
					}
				}
			}
		}
		g.interCount = interNodes.size;

		for (let i = 0; i < ps.length; i++) {
			const rad = items[i].origin === 'reach' ? opts.mergeReach : opts.mergeDraw;
			const cs = cuts[i].slice().sort((a, b) => a.k - b.k);
			for (let c = 0; c < cs.length - 1; c++) {
				const A = cs[c];
				const B = cs[c + 1];
				const selfLoop = A.id === B.id;
				if (selfLoop && Math.abs(this.arcAt(arcs[i], B.k) - this.arcAt(arcs[i], A.k)) <= 2 * rad) continue;
				const edge = this.sliceEdge(items[i], ps[i], arcs[i], nodes, A, B, selfLoop, opts);
				if (edge) g.edges.push(edge);
			}
		}

		g.adj = nodes.map(() => []);
		for (let ei = 0; ei < g.edges.length; ei++) {
			const e = g.edges[ei];
			if (e.selfLoop) continue;
			g.adj[e.a].push(ei);
			g.adj[e.b].push(ei);
		}

		if (nIn < 0 || nOut < 0 || nIn === nOut) return g;
		const seen = new Uint8Array(nodes.length);
		const queue = [nIn];
		seen[nIn] = 1;
		for (let qi = 0; qi < queue.length; qi++) {
			const v = queue[qi];
			const list = g.adj[v];
			for (let i = 0; i < list.length; i++) {
				const e = g.edges[list[i]];
				const w = e.a === v ? e.b : e.a;
				if (!seen[w]) { seen[w] = 1; queue.push(w); }
			}
		}
		if (!seen[nOut]) return g;

		let cc = 0;
		for (let i = 0; i < g.edges.length; i++) {
			const e = g.edges[i];
			e.active = !!(seen[e.a] && seen[e.b]);
			if (e.active) e.name = `C${++cc}`;
		}
		let jc = 0;
		for (let v = 0; v < nodes.length; v++) {
			if (v === nIn || v === nOut) continue;
			if (seen[v] && (g.adj[v].some(ei => g.edges[ei].active) || this.hasSelfLoopAt(g, v))) {
				g.junctionNames.set(v, `J${++jc}`);
			}
		}
		g.ok = true;
		return g;
	},

	// Q = sign(dh)*K*sqrt(|dh|) scales as sqrt(h), so one unit-head solve scales cleanly to any Qt.
	solve(g, law, Qt, depth) {
		if (!g.ok) return null;
		const n = g.nodes.length;
		const m = g.edges.length;
		const ks = new Float64Array(m);
		const removedEdge = new Uint8Array(m);
		const deg = new Int32Array(n);
		for (let ei = 0; ei < m; ei++) {
			const e = g.edges[ei];
			const k = law === 'repo' ? e.K_repo : e.K_draw;
			ks[ei] = k;
			if (!e.active || e.selfLoop || !(k > 0)) {
				removedEdge[ei] = 1;
				continue;
			}
			deg[e.a]++;
			deg[e.b]++;
		}

		const removedNode = new Uint8Array(n);
		const peel = [];
		const queue = [];
		for (let v = 0; v < n; v++) {
			if (v !== g.nIn && v !== g.nOut && deg[v] === 1) queue.push(v);
		}
		for (let qi = 0; qi < queue.length; qi++) {
			const v = queue[qi];
			if (removedNode[v] || deg[v] !== 1) continue;
			for (const ei of g.adj[v]) {
				if (removedEdge[ei]) continue;
				const e = g.edges[ei];
				const other = e.a === v ? e.b : e.a;
				removedEdge[ei] = 1;
				removedNode[v] = 1;
				deg[v] = 0;
				deg[other]--;
				peel.push({ v, other });
				if (other !== g.nIn && other !== g.nOut && deg[other] === 1) queue.push(other);
				break;
			}
		}

		const core = [];
		for (let v = 0; v < n; v++) {
			if (v !== g.nIn && v !== g.nOut && !removedNode[v] && deg[v] > 0) core.push(v);
		}
		const h = new Float64Array(n);
		h[g.nIn] = 1;
		h[g.nOut] = 0;
		for (let i = 0; i < core.length; i++) h[core[i]] = 0.5;

		const netIn = v => {
			let s = 0;
			for (const ei of g.adj[v]) {
				if (removedEdge[ei]) continue;
				const e = g.edges[ei];
				const dh = h[e.a] - h[e.b];
				const q = Math.sign(dh) * ks[ei] * Math.sqrt(Math.abs(dh));
				s += e.b === v ? q : -q;
			}
			return s;
		};

		let maxd = 0;
		for (let sweep = 0; sweep < 1600; sweep++) {
			maxd = 0;
			for (let ci = 0; ci < core.length; ci++) {
				const v = core[ci];
				const old = h[v];
				let lo = 1;
				let hi = 0;
				let cCount = 0;
				let e0 = -1;
				let e1 = -1;
				for (const ei of g.adj[v]) {
					if (removedEdge[ei]) continue;
					const e = g.edges[ei];
					const hn = h[e.a === v ? e.b : e.a];
					if (hn < lo) lo = hn;
					if (hn > hi) hi = hn;
					if (cCount === 0) e0 = ei;
					else if (cCount === 1) e1 = ei;
					cCount++;
				}
				if (hi - lo <= 1e-15) {
					h[v] = lo;
				} else if (cCount === 2) {
					const ea = g.edges[e0];
					const eb = g.edges[e1];
					const ha = h[ea.a === v ? ea.b : ea.a];
					const hb = h[eb.a === v ? eb.b : eb.a];
					const w0 = ks[e0] * ks[e0];
					const w1 = ks[e1] * ks[e1];
					h[v] = (w0 * ha + w1 * hb) / (w0 + w1);
				} else {
					for (let it = 0; it < 42; it++) {
						const mid = 0.5 * (lo + hi);
						h[v] = mid;
						if (netIn(v) > 0) lo = mid; else hi = mid;
					}
					h[v] = 0.5 * (lo + hi);
				}
				const diff = Math.abs(h[v] - old);
				if (diff > maxd) maxd = diff;
			}
			if (maxd < 1e-11) break;
		}
		for (let i = peel.length - 1; i >= 0; i--) h[peel[i].v] = h[peel[i].other];

		let Q1 = 0;
		for (const ei of g.adj[g.nIn]) {
			if (removedEdge[ei]) continue;
			const e = g.edges[ei];
			const dh = h[e.a] - h[e.b];
			const q = Math.sign(dh) * ks[ei] * Math.sqrt(Math.abs(dh));
			Q1 += e.a === g.nIn ? q : -q;
		}
		const qScale = Q1 > 0 && Qt > 0 ? Qt / Q1 : 0;
		const hScale = qScale * qScale;
		for (let v = 0; v < n; v++) h[v] *= hScale;

		const qSigned = new Float64Array(m);
		const Q = new Float64Array(m);
		const share = new Float64Array(m);
		const vel = new Float64Array(m);
		const dhArr = new Float64Array(m);
		const dir = new Array(m).fill(null);
		let Qmax = 0;
		for (let ei = 0; ei < m; ei++) {
			if (removedEdge[ei]) continue;
			const e = g.edges[ei];
			const dh = h[e.a] - h[e.b];
			const qs = Math.sign(dh) * ks[ei] * Math.sqrt(Math.abs(dh));
			const qAbs = Math.abs(qs);
			qSigned[ei] = qs;
			Q[ei] = qAbs;
			dhArr[ei] = Math.abs(dh);
			share[ei] = Qt > 0 ? qAbs / Qt : 0;
			vel[ei] = typeof LAW !== 'undefined' ? LAW.speed(qAbs, e.W, depth) : (e.W * depth > 0 ? qAbs / (e.W * depth) : 0);
			dir[ei] = qs >= 0 ? [e.a, e.b] : [e.b, e.a];
			if (qAbs > Qmax) Qmax = qAbs;
		}
		return { law, Qt, Hin: hScale, Q1, Qmax, heads: h, qSigned, Q, share, v: vel, dh: dhArr, dir, converged: maxd < 1e-8 };
	},

	visibleNodes(g) {
		const out = [];
		if (!g || !g.nodes.length) return out;
		const loopAt = new Uint8Array(g.nodes.length);
		for (const e of g.edges) if (e.selfLoop && e.active) loopAt[e.a] = 1;
		for (let v = 0; v < g.nodes.length; v++) {
			if (v === g.nIn || v === g.nOut) { out.push(v); continue; }
			const active = g.adj[v].filter(ei => g.edges[ei].active);
			if (active.length === 1 || active.length >= 3 || loopAt[v]) { out.push(v); continue; }
			if (active.length === 2) {
				const a = g.edges[active[0]];
				const b = g.edges[active[1]];
				if (a.origin !== b.origin || a.sourceIndex !== b.sourceIndex) out.push(v);
			}
		}
		return out;
	},

	nodeCurrents(g, sol, solAlt, v) {
		const zeroQ = Math.max(1e-12, (sol ? sol.Qt : 0) * 1e-7);
		const incoming = [];
		const outgoing = [];
		const stagnant = [];
		let sumIn = 0;
		let sumOut = 0;
		let activeCount = 0;
		for (const ei of g.adj[v]) {
			const e = g.edges[ei];
			if (!e.active) continue;
			activeCount++;
			const other = e.a === v ? e.b : e.a;
			const qs = sol ? sol.qSigned[ei] : 0;
			const into = e.b === v ? qs : -qs;
			const qsAlt = solAlt ? solAlt.qSigned[ei] : 0;
			const intoAlt = e.b === v ? qsAlt : -qsAlt;
			const item = {
				ei,
				edge: e,
				other,
				otherName: this.nodeName(g, other),
				q: Math.abs(into),
				v: sol ? sol.v[ei] : 0,
				share: 0,
				qAlt: solAlt ? Math.abs(intoAlt) : null,
				reversedAlt: solAlt ? (into * intoAlt < -zeroQ * zeroQ) : false,
				selfLoop: false,
			};
			if (into > zeroQ) { incoming.push(item); sumIn += into; }
			else if (into < -zeroQ) { outgoing.push(item); sumOut += -into; }
			else stagnant.push(item);
		}
		for (let ei = 0; ei < g.edges.length; ei++) {
			const e = g.edges[ei];
			if (!e.selfLoop || !e.active || e.a !== v) continue;
			activeCount++;
			stagnant.push({ ei, edge: e, other: v, otherName: this.nodeName(g, v), q: 0, v: 0, share: 0, qAlt: solAlt ? 0 : null, reversedAlt: false, selfLoop: true });
		}
		incoming.sort((a, b) => b.q - a.q);
		outgoing.sort((a, b) => b.q - a.q);
		for (const it of incoming) it.share = sumIn > 0 ? it.q / sumIn : 0;
		for (const it of outgoing) it.share = sumOut > 0 ? it.q / sumOut : 0;
		const kind = v === g.nIn ? 'Inlet' : v === g.nOut ? 'Outlet' : activeCount <= 1 ? 'Dead end' : 'Junction';
		return {
			v, name: this.nodeName(g, v), kind, pos: g.nodes[v], deg: activeCount,
			head: sol ? sol.heads[v] : null,
			incoming, outgoing, stagnant, sumIn, sumOut, balance: sumIn - sumOut,
		};
	},

	autoNodes(river, strokes) {
		const reaches = river && river.reaches ? river.reaches : [];
		const open = reaches.find(r => !r.closed && r.samples && r.samples.length >= 2) || reaches.find(r => r.samples && r.samples.length >= 2);
		if (open) {
			const sm = open.samples;
			return {
				inlet: { x: sm[0].x, y: sm[0].y },
				outlet: { x: sm[sm.length - 1].x, y: sm[sm.length - 1].y },
			};
		}
		const ends = [];
		for (const s of strokes) {
			if (s.pts && s.pts.length >= 2) {
				ends.push(s.pts[0], s.pts[s.pts.length - 1]);
			}
		}
		if (ends.length < 2) return null;
		let a = ends[0];
		let b = ends[1];
		let best = -1;
		for (let i = 0; i < ends.length; i++) {
			for (let j = i + 1; j < ends.length; j++) {
				const d = this.dist(ends[i], ends[j]);
				if (d > best) { best = d; a = ends[i]; b = ends[j]; }
			}
		}
		return a.y <= b.y ? { inlet: { x: a.x, y: a.y }, outlet: { x: b.x, y: b.y } }
			: { inlet: { x: b.x, y: b.y }, outlet: { x: a.x, y: a.y } };
	},

	hitTest(wx, wy, scale, overlay, river, showNodes, snapNearest, flowWidth) {
		const pw = { x: wx, y: wy };
		const g = overlay && overlay.graph;
		const sol = overlay && overlay.sol;

		if (showNodes && g && g.ok) {
			let bestV = -1;
			let bestD = Infinity;
			for (const v of this.visibleNodes(g)) {
				const d = this.dist(g.nodes[v], pw) * scale;
				const lim = v === g.nIn || v === g.nOut ? NET_TERM_HIT_PX : NET_NODE_HIT_PX;
				if (d <= lim && d < bestD) { bestD = d; bestV = v; }
			}
			if (bestV >= 0) return { kind: 'node', v: bestV, dPx: bestD, pt: g.nodes[bestV] };
		}

		let best = null;
		const consider = cand => {
			if (!best || cand.dPx < best.dPx - 1e-6) best = cand;
		};

		if (g && g.edges.length) {
			for (let ei = 0; ei < g.edges.length; ei++) {
				const e = g.edges[ei];
				const pts = e.pts;
				for (let i = 0; i < pts.length - 1; i++) {
					const pr = this.closestOnSeg(pw, pts[i], pts[i + 1]);
					const dPx = pr.d * scale;
					if (best && dPx >= best.dPx) continue;
					const hw = flowWidth && sol && e.active
						? 0.5 * (3 + 12 * (sol.Q[ei] / (sol.Qmax || 1)))
						: 0.5 * e.W * scale;
					consider({ kind: 'edge', ei, segIdx: i, t: pr.t, proj: pr, dPx, hitPx: Math.max(NET_SEG_HIT_MIN_PX, hw + 8) });
				}
			}
		} else if (river && river.reaches) {
			for (let r = 0; r < river.reaches.length; r++) {
				const sm = river.reaches[r].samples || [];
				for (let i = 0; i < sm.length - 1; i++) {
					const pr = this.closestOnSeg(pw, sm[i], sm[i + 1]);
					const dPx = pr.d * scale;
					if (best && dPx >= best.dPx) continue;
					consider({ kind: 'reach', r, segIdx: i, t: pr.t, proj: pr, dPx, hitPx: Math.max(NET_SEG_HIT_MIN_PX, 0.5 * (sm[i].w || 2) * scale + 8) });
				}
			}
		}

		if (river && river.remnants) {
			for (let r = 0; r < river.remnants.length; r++) {
				const sm = river.remnants[r].samples || [];
				for (let i = 0; i < sm.length - 1; i++) {
					const pr = this.closestOnSeg(pw, sm[i], sm[i + 1]);
					const dPx = pr.d * scale;
					if (best && dPx >= best.dPx) continue;
					consider({ kind: 'remnant', r, segIdx: i, t: pr.t, proj: pr, dPx, hitPx: Math.max(NET_SEG_HIT_MIN_PX, 0.5 * (sm[i].w || 2) * scale + 8) });
				}
			}
		}

		if (!best) return null;
		if (!snapNearest && best.dPx > best.hitPx) return null;
		return best;
	},

	evaluateOverlayFactors(river, reachFactors, overlay, dt, depth, vSrc, strokes) {
		if (typeof BALANCE === 'undefined' || !overlay) return;
		const g = overlay.graph;
		const sol = overlay.sol;
		const useLiveV = vSrc === 'live' || (vSrc === 'auto' && (!strokes || !strokes.length));
		const isPasted = !!(river && river.pasted);

		for (let ei = 0; ei < g.edges.length; ei++) {
			const e = g.edges[ei];
			const reach = e.origin === 'reach' ? e.reach : null;
			const sm = reach ? reach.samples : null;
			const hasV = !!(sm && sm.length && (!reach.hasSeries || reach.hasSeries.v) && e.kPts);
			const n = e.pts.length;
			let modeV = 'none';
			if (hasV && useLiveV) modeV = isPasted ? 'report' : 'live';
			else if (sol && e.active) modeV = 'solved';
			else if (hasV && vSrc !== 'solved') modeV = isPasted ? 'report' : 'live';

			const reversed = !!(sol && e.active && sol.dir[ei] && sol.dir[ei][0] === e.b && modeV === 'solved');
			const idx = i => reversed ? n - 1 - i : i;
			const pts = new Array(n);
			for (let i = 0; i < n; i++) {
				const j = idx(i);
				pts[i] = { x: e.pts[j].x, y: e.pts[j].y, w: e.wPts ? e.wPts[j] : e.W, d: depth };
			}
			const rf = reach && reachFactors ? reachFactors[e.sourceIndex] : null;
			const sampleField = (field, k) => {
				const last = sm.length - 1;
				const c = k <= 0 ? 0 : k >= last ? last : k;
				const j = Math.floor(c);
				const a = sm[j][field];
				const b = sm[j + 1 < sm.length ? j + 1 : j][field];
				return Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * (c - j) : null;
			};
			const hasLoad = !!(sm && (!reach.hasSeries || reach.hasSeries.load) && e.kPts);
			const hasSat = !!(sm && reach.hasSeries && reach.hasSeries.saturation && e.kPts);
			const pre = {
				vSrc: modeV,
				isPasted,
				speedAt: modeV === 'solved' ? () => sol.v[ei]
					: modeV === 'none' ? () => 0
					: i => sampleField('speed', e.kPts[idx(i)]) || 0,
				qAt: modeV === 'solved' ? () => sol.Q[ei]
					: modeV === 'none' ? () => 0
					: sm && e.kPts ? i => {
						const qv = sampleField('q', e.kPts[idx(i)]);
						return qv === null ? undefined : qv;
					}
					: null,
				loadAt: hasLoad ? i => sampleField('load', e.kPts[idx(i)]) : null,
				satAt: hasSat ? i => sampleField('saturation', e.kPts[idx(i)]) : null,
				noSampleLoad: !hasLoad,
				span: rf && e.kPts ? i => BALANCE.sampleAt(rf.span, rf.n, e.kPts[idx(i)]) : null,
				interior: sm && e.kPts ? i => e.kPts[idx(i)] > 0.5 && e.kPts[idx(i)] < sm.length - 1.5 : null,
				kappa: rf && e.kPts && !reversed ? i => BALANCE.sampleAt(rf.kappa, rf.n, e.kPts[i]) : null,
				kappaSrc: rf && !reversed ? rf.kappaSrc : 'CURVE',
				kappaLag: rf && e.kPts && !reversed ? i => BALANCE.sampleAt(rf.kappaLag, rf.n, e.kPts[i]) : null,
				lagSrc: rf && !reversed ? rf.lagSrc : 'CURVE',
				gains: rf && e.kPts && !reversed ? i => BALANCE.sampleAt(rf.gainRaw, rf.n, e.kPts[i]) : null,
			};
			const f = BALANCE.evaluateSamples(pts, dt, e.factors, pre);
			e.factors = reversed ? BALANCE.reverse(f) : f;
		}
	},

	// Rasterizes a drawn polyline into a duplicate-free 4-connected cell index path for BED.dig.
	polylineToCells(map, pts) {
		const nx = map.nx;
		const ny = map.ny;
		const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
		const seen = new Uint8Array(nx * ny);
		const cells = [];
		let lx = -1;
		let ly = -1;
		const push = (x, y) => {
			const idx = x + y * nx;
			if (!seen[idx]) { seen[idx] = 1; cells.push(idx); }
		};
		for (let i = 0; i < pts.length; i++) {
			const tx = Math.round(clamp(pts[i].x, 1, nx - 2));
			const ty = Math.round(clamp(pts[i].y, 1, ny - 2));
			if (lx < 0) { lx = tx; ly = ty; push(lx, ly); continue; }
			while (lx !== tx || ly !== ty) {
				if (Math.abs(tx - lx) >= Math.abs(ty - ly)) lx += tx > lx ? 1 : -1;
				else ly += ty > ly ? 1 : -1;
				push(lx, ly);
			}
		}
		return Int32Array.from(cells);
	},
};

if (typeof module !== 'undefined') module.exports = NETWORK;
