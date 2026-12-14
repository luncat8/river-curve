// owns: the shore-curve mesh — contact merge with parallel-edge fusion, crossing connect, acute-junction
// resolve, spacing remesh, loop pop, junction relax
// edit for: merge thresholds, collapse guards, bridge length, relax gain and turn cap
//
// adopted from prototype/curve/soap-bubble-simulation/claude-fable-5.2-xhigh (commit 517c248):
// figures merge by connecting curves at shared junction points; intersected lines become proper
// curves and no crossing survives. a node resting on a foreign segment welds onto it — to the near
// endpoint when one is within snapDist, else the segment splits and the two share the new junction;
// merging two nodes fuses any parallel edge that appears and drops the cell squeezed between them;
// remesh keeps spacing inside [segmentMin, segmentMax] and subdivides long edges with a 4-point
// (cubic) midpoint so curves stay smooth. edges carry the water body on each side
// (sideA left of v0->v1, sideB left of v1->v0; -1 is land).

var TOPO = {
	opts: {
		segmentMin: 7, segmentMax: 15,
		touchDist: 4, snapDist: 4, hopGuard: 5, gridCell: 16,
		acuteRad: 64 * Math.PI / 180, obtuseRad: 112 * Math.PI / 180,
		bridgeScale: 0.55, tipDrop: 0.45, maxAcute: 3,
		maxMerges: 8, maxCross: 12, maxCollapse: 20, maxSplit: 28,
		loopMaxVerts: 14, loopMaxArea: 150
	},

	create() {
		return {
			verts: [], edges: [], faces: [], sources: [], reaches: [], islands: [],
			nextV: 1, nextE: 1, nextFace: 1, tick: 0, eroPast: 0, depPast: 0, settled: 0, settledTotal: 0
		};
	},

	addVert(mesh, x, y) {
		const v = { id: mesh.nextV++, x, y };
		mesh.verts.push(v);
		return v;
	},

	addEdge(mesh, v0, v1, sideA = -1, sideB = -1) {
		const e = { id: mesh.nextE++, v0, v1, sideA, sideB };
		mesh.edges.push(e);
		return e;
	},

	splitAt(mesh, edge, vertex) {
		if (edge.v0 === vertex.id || edge.v1 === vertex.id) return;
		const oldV1 = edge.v1;
		edge.v1 = vertex.id;
		TOPO.addEdge(mesh, vertex.id, oldV1, edge.sideA, edge.sideB);
	},

	killVert(mesh, id) {
		const i = mesh.verts.findIndex(v => v.id === id);
		if (i >= 0) mesh.verts.splice(i, 1);
	},

	killEdge(mesh, id) {
		const i = mesh.edges.findIndex(e => e.id === id);
		if (i >= 0) mesh.edges.splice(i, 1);
	},

	at(mesh, id) {
		return mesh.verts.find(v => v.id === id);
	},

	closest(px, py, ax, ay, bx, by) {
		const dx = bx - ax, dy = by - ay;
		const lenSq = dx * dx + dy * dy;
		let t = 0;
		if (lenSq > 1e-10) {
			t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
		}
		const cx = ax + t * dx, cy = ay + t * dy;
		const ex = px - cx, ey = py - cy;
		return { x: cx, y: cy, t, distSq: ex * ex + ey * ey };
	},

	// Proper interior crossing only; endpoint grazing is not a merge candidate here.
	crossAt(ax, ay, bx, by, cx, cy, dx, dy) {
		const rX = bx - ax, rY = by - ay, sX = dx - cx, sY = dy - cy;
		const denom = rX * sY - rY * sX;
		if (Math.abs(denom) < 1e-8) return null;
		const qpx = cx - ax, qpy = cy - ay;
		const t = (qpx * sY - qpy * sX) / denom;
		const s = (qpx * rY - qpy * rX) / denom;
		if (t < 0.001 || t > 0.999 || s < 0.001 || s > 0.999) return null;
		return { x: ax + t * rX, y: ay + t * rY, t, s };
	},

	segDist2(px, py, va, vb, out) {
		const dx = vb.x - va.x, dy = vb.y - va.y;
		const l2 = dx * dx + dy * dy;
		let t = l2 > 1e-12 ? ((px - va.x) * dx + (py - va.y) * dy) / l2 : 0;
		if (t < 0) t = 0;
		else if (t > 1) t = 1;
		out.t = t;
		const ox = va.x + dx * t - px, oy = va.y + dy * t - py;
		return ox * ox + oy * oy;
	},

	adjacency(mesh) {
		const adj = new Map();
		for (const e of mesh.edges) {
			let a = adj.get(e.v0);
			if (!a) { a = new Set(); adj.set(e.v0, a); }
			a.add(e.v1);
			let b = adj.get(e.v1);
			if (!b) { b = new Set(); adj.set(e.v1, b); }
			b.add(e.v0);
		}
		return adj;
	},

	vertEdges(mesh) {
		const map = new Map();
		for (const e of mesh.edges) {
			for (const id of [e.v0, e.v1]) {
				let list = map.get(id);
				if (!list) { list = []; map.set(id, list); }
				list.push(e);
			}
		}
		return map;
	},

	// The self-curve guard: a vertex never merges with a curve this close along the graph.
	hop(adj, vid, hops) {
		const visited = new Set([vid]);
		let frontier = [vid];
		for (let h = 0; h < hops; h++) {
			const next = [];
			for (const u of frontier) {
				const near = adj.get(u);
				if (!near) continue;
				for (const w of near) {
					if (!visited.has(w)) { visited.add(w); next.push(w); }
				}
			}
			if (!next.length) break;
			frontier = next;
		}
		return visited;
	},

	// ---- working context: alive flags and incidence sets, flushed back into the mesh arrays ----

	work(mesh) {
		const ctx = { mesh, verts: [], edges: [], vmap: new Map(), inc: new Map() };
		for (const v of mesh.verts) {
			if (!v) continue;
			v.dead = false;
			ctx.verts.push(v);
			ctx.vmap.set(v.id, v);
			ctx.inc.set(v.id, new Set());
		}
		for (const e of mesh.edges) {
			if (!e || e.dead) continue;
			if (!ctx.vmap.has(e.v0) || !ctx.vmap.has(e.v1)) continue;
			e.dead = false;
			ctx.edges.push(e);
			ctx.inc.get(e.v0).add(e);
			ctx.inc.get(e.v1).add(e);
		}
		return ctx;
	},

	flush(ctx) {
		const verts = [], edges = [];
		for (const v of ctx.verts) if (!v.dead && ctx.vmap.has(v.id)) verts.push(v);
		for (const e of ctx.edges) {
			if (e.dead) continue;
			if (!ctx.vmap.has(e.v0) || !ctx.vmap.has(e.v1)) continue;
			edges.push(e);
		}
		ctx.mesh.verts = verts;
		ctx.mesh.edges = edges;
	},

	deg(ctx, v) {
		const s = ctx.inc.get(v.id);
		return s ? s.size : 0;
	},

	findEdge(ctx, aid, bid) {
		const list = ctx.inc.get(aid);
		if (!list) return null;
		for (const e of list) if (e.v0 === bid || e.v1 === bid) return e;
		return null;
	},

	// Do two nodes have a common neighbour other than each other?
	sharedOther(ctx, a, b) {
		for (const e of ctx.inc.get(a.id)) {
			if (e.dead) continue;
			const w = e.v0 === a.id ? e.v1 : e.v0;
			if (w === b.id) continue;
			const lst = ctx.inc.get(b.id);
			if (!lst) continue;
			for (const f of lst) {
				if (f.dead) continue;
				if (f.v0 === w || f.v1 === w) return true;
			}
		}
		return false;
	},

	removeEdge(ctx, e) {
		if (e.dead) return;
		e.dead = true;
		const a = ctx.inc.get(e.v0), b = ctx.inc.get(e.v1);
		if (a) a.delete(e);
		if (b) b.delete(e);
	},

	removeVert(ctx, v) {
		if (v.dead) return;
		v.dead = true;
		ctx.vmap.delete(v.id);
		ctx.inc.delete(v.id);
	},

	addVertC(ctx, x, y) {
		const v = { id: ctx.mesh.nextV++, x, y };
		ctx.verts.push(v);
		ctx.vmap.set(v.id, v);
		ctx.inc.set(v.id, new Set());
		return v;
	},

	addEdgeC(ctx, v0, v1, sideA = -1, sideB = -1) {
		const e = { id: ctx.mesh.nextE++, v0, v1, sideA, sideB };
		ctx.edges.push(e);
		ctx.inc.get(v0)?.add(e);
		ctx.inc.get(v1)?.add(e);
		return e;
	},

	// ---- topology primitives (ported from fable: splitEdge / splitMid / mergeNodes / nodeOnEdge) ----

	splitEdge(ctx, edge, t, x, y) {
		const vb = edge.v1;
		const v = TOPO.addVertC(ctx, x, y);
		edge.v1 = v.id;
		ctx.inc.get(v.id).add(edge);
		const half = TOPO.addEdgeC(ctx, v.id, vb, edge.sideA, edge.sideB);
		const atB = ctx.inc.get(vb);
		if (atB) { atB.delete(edge); atB.add(half); }
		return v;
	},

	// Subdivide with a 4-point (cubic) midpoint so curves stay smooth: the midpoint is pulled by
	// the neighbouring differences (each / 16), clamped to 0.2 * len.
	splitMid(ctx, edge) {
		const a = ctx.vmap.get(edge.v0), b = ctx.vmap.get(edge.v1);
		if (!a || !b) return null;
		const bx = b.x - a.x, by = b.y - a.y;
		const len = Math.hypot(bx, by);
		let ox = 0, oy = 0;
		const ia = ctx.inc.get(a.id), ib = ctx.inc.get(b.id);
		if (ia && ia.size === 2) {
			let e2 = null;
			for (const e of ia) if (e !== edge) { e2 = e; break; }
			const a2 = e2 ? ctx.vmap.get(e2.v0 === a.id ? e2.v1 : e2.v0) : null;
			if (a2) { ox += a.x - a2.x; oy += a.y - a2.y; }
			else { ox += bx; oy += by; }
		} else { ox += bx; oy += by; }
		if (ib && ib.size === 2) {
			let e2 = null;
			for (const e of ib) if (e !== edge) { e2 = e; break; }
			const b2 = e2 ? ctx.vmap.get(e2.v0 === b.id ? e2.v1 : e2.v0) : null;
			if (b2) { ox += b.x - b2.x; oy += b.y - b2.y; }
			else { ox -= bx; oy -= by; }
		} else { ox -= bx; oy -= by; }
		ox /= 16; oy /= 16;
		const om = Math.hypot(ox, oy), lim = 0.2 * len;
		if (om > lim && om > 0) { ox *= lim / om; oy *= lim / om; }
		return TOPO.splitEdge(ctx, edge, 0.5, a.x + bx * 0.5 + ox, a.y + by * 0.5 + oy);
	},

	// Merge node q into node p. Parallel edges that appear are fused, squeezing out the cell that
	// was between them (its two sides are dropped, the two outer sides survive, chosen by the
	// cross sign of (p->o, p->q)). A `kind` node (source / sink / junction) is never absorbed.
	mergeNodes(ctx, p, q) {
		if (!p || !q || p === q || p.dead || q.dead) return false;
		if (q.kind) {
			if (p.kind) return false;
			const swap = p; p = q; q = swap;
		}
		const px0 = p.x, py0 = p.y, qx0 = q.x, qy0 = q.y;
		const dp = TOPO.deg(ctx, p), dq = TOPO.deg(ctx, q);
		let X, Y;
		if (p.kind || (dp >= 3 && dq < 3)) { X = px0; Y = py0; }
		else if (dq >= 3 && dp < 3) { X = qx0; Y = qy0; }
		else { X = (px0 + qx0) * 0.5; Y = (py0 + qy0) * 0.5; }
		const list = [...ctx.inc.get(q.id)];
		for (const e of list) {
			if (e.dead) continue;
			const o = e.v0 === q.id ? e.v1 : e.v0;
			if (o === p.id) { TOPO.removeEdge(ctx, e); continue; }
			const e1 = TOPO.findEdge(ctx, p.id, o);
			if (e1 && e1 !== e) {
				const ov = ctx.vmap.get(o);
				let L1, R1, L2, R2;
				if (e1.v0 === p.id) { L1 = e1.sideA; R1 = e1.sideB; }
				else { L1 = e1.sideB; R1 = e1.sideA; }
				if (e.v0 === q.id) { L2 = e.sideA; R2 = e.sideB; }
				else { L2 = e.sideB; R2 = e.sideA; }
				const s = (ov.x - px0) * (qy0 - py0) - (ov.y - py0) * (qx0 - px0);
				const L = s > 0 ? L2 : L1, R = s > 0 ? R1 : R2;
				if (e1.v0 === p.id) { e1.sideA = L; e1.sideB = R; }
				else { e1.sideA = R; e1.sideB = L; }
				TOPO.removeEdge(ctx, e);
			} else {
				if (e.v0 === q.id) e.v0 = p.id;
				else e.v1 = p.id;
				ctx.inc.get(p.id).add(e);
			}
		}
		TOPO.removeVert(ctx, q);
		p.x = X; p.y = Y;
		return true;
	},

	// Node p touches foreign segment e -> shared junction: weld to the near endpoint within
	// snapDist, else split the segment and weld the two at their average position.
	contact(ctx, p, e) {
		if (!p || !e || p.dead || e.dead) return false;
		if (e.v0 === p.id || e.v1 === p.id) return false;
		const va = ctx.vmap.get(e.v0), vb = ctx.vmap.get(e.v1);
		if (!va || !vb) return false;
		const o = TOPO.opts;
		const hit = TOPO._hit || (TOPO._hit = { t: 0 });
		const d2 = TOPO.segDist2(p.x, p.y, va, vb, hit);
		if (d2 >= o.touchDist * o.touchDist) return false;
		const dx = vb.x - va.x, dy = vb.y - va.y, len = Math.hypot(dx, dy);
		if (hit.t * len < o.snapDist) return TOPO.mergeNodes(ctx, va, p);
		if ((1 - hit.t) * len < o.snapDist) return TOPO.mergeNodes(ctx, vb, p);
		const q = TOPO.splitEdge(ctx, e, hit.t, va.x + dx * hit.t, va.y + dy * hit.t);
		return TOPO.mergeNodes(ctx, p, q);
	},

	hopCtx(ctx, vid, hops) {
		const visited = new Set([vid]);
		let frontier = [vid];
		for (let h = 0; h < hops; h++) {
			const next = [];
			for (const u of frontier) {
				const near = ctx.inc.get(u);
				if (!near) continue;
				for (const e of near) {
					if (e.dead) continue;
					const w = e.v0 === u ? e.v1 : e.v0;
					if (!visited.has(w)) { visited.add(w); next.push(w); }
				}
			}
			if (!next.length) break;
			frontier = next;
		}
		return visited;
	},

	// Find nodes resting on foreign segments and weld them (fable collide: grid of edges padded by
	// touchDist, each node queries only its own cell, closest foreign segment inside touchDist wins).
	collide(ctx) {
		const o = TOPO.opts, dmax = o.touchDist * o.touchDist;
		if (!(dmax > 0) || !ctx.edges.length) return 0;
		const cell = Math.max(o.gridCell, o.touchDist * 2);
		const grid = new Map();
		for (const e of ctx.edges) {
			if (e.dead) continue;
			const va = ctx.vmap.get(e.v0), vb = ctx.vmap.get(e.v1);
			if (!va || !vb) continue;
			const x0 = Math.floor((Math.min(va.x, vb.x) - o.touchDist) / cell), x1 = Math.floor((Math.max(va.x, vb.x) + o.touchDist) / cell);
			const y0 = Math.floor((Math.min(va.y, vb.y) - o.touchDist) / cell), y1 = Math.floor((Math.max(va.y, vb.y) + o.touchDist) / cell);
			for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
				const key = gx + ',' + gy;
				let list = grid.get(key);
				if (!list) grid.set(key, list = []);
				list.push(e);
			}
		}
		const hit = TOPO._hit || (TOPO._hit = { t: 0 });
		const cand = [];
		const hopCache = new Map();
		for (const p of ctx.verts) {
			if (p.dead) continue;
			const bucket = grid.get(Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell));
			if (!bucket) continue;
			let best = null, bestD = dmax, hops = null;
			for (const e of bucket) {
				if (e.dead) continue;
				if (e.v0 === p.id || e.v1 === p.id) continue;
				const va = ctx.vmap.get(e.v0), vb = ctx.vmap.get(e.v1);
				if (!va || !vb) continue;
				const d2 = TOPO.segDist2(p.x, p.y, va, vb, hit);
				if (d2 >= bestD) continue;
				if (o.hopGuard > 0) {
					if (!hops) {
						hops = hopCache.get(p.id);
						if (!hops) { hops = TOPO.hopCtx(ctx, p.id, o.hopGuard); hopCache.set(p.id, hops); }
					}
					if (hops.has(e.v0) || hops.has(e.v1)) continue;
				}
				bestD = d2; best = e;
			}
			if (best) cand.push(p, best);
		}
		let done = 0;
		for (let i = 0; i < cand.length && done < o.maxMerges; i += 2) {
			const p = cand[i], e = cand[i + 1];
			if (p.dead || e.dead) continue;
			if (TOPO.contact(ctx, p, e)) done++;
		}
		return done;
	},

	// A grazing contact is a degree-4 junction whose two opposite wedges are acute: it collapses
	// to a point and re-forms as two Y junctions joined by a bridge wall (|x| -> |v| |^|). The
	// bridge is kept longer than segmentMin so the next remesh does not undo it.
	acute4(ctx) {
		const o = TOPO.opts;
		let done = 0;
		for (const v of [...ctx.verts]) {
			if (done >= o.maxAcute) break;
			if (v.dead) continue;
			const edges = [...ctx.inc.get(v.id)];
			if (edges.length !== 4) continue;
			const sorted = edges.map(e => {
				const oid = e.v0 === v.id ? e.v1 : e.v0;
				const ov = ctx.vmap.get(oid);
				return ov ? { edge: e, otherId: oid, angle: Math.atan2(ov.y - v.y, ov.x - v.x) } : null;
			}).filter(Boolean).sort((a, b) => a.angle - b.angle);
			if (sorted.length !== 4) continue;
			const diffs = [];
			for (let i = 0; i < 4; i++) {
				let d = sorted[(i + 1) % 4].angle - sorted[i].angle;
				if (d <= 0) d += Math.PI * 2;
				diffs.push(d);
			}
			let start = -1;
			if (diffs[0] < o.acuteRad && diffs[2] < o.acuteRad && diffs[1] > o.obtuseRad && diffs[3] > o.obtuseRad) start = 0;
			else if (diffs[1] < o.acuteRad && diffs[3] < o.acuteRad && diffs[0] > o.obtuseRad && diffs[2] > o.obtuseRad) start = 1;
			if (start < 0) continue;
			const p0 = sorted[start], p1 = sorted[(start + 1) % 4], p2 = sorted[(start + 2) % 4], p3 = sorted[(start + 3) % 4];
			const bisect = (a, b) => {
				const x = Math.cos(a.angle) + Math.cos(b.angle), y = Math.sin(a.angle) + Math.sin(b.angle);
				const l = Math.hypot(x, y) || 1;
				return { x: x / l, y: y / l };
			};
			const dirA = bisect(p0, p1), dirB = bisect(p2, p3);
			const off = o.bridgeScale * o.segmentMin;
			const vx0 = v.x, vy0 = v.y;
			// The bridge separates the wedge (p0, p1) from the wedge (p2, p3): its sides are the
			// bodies those wedges carried, so faces re-derived later find the same water.
			const side12 = p1.edge.v0 === v.id ? p1.edge.sideA : p1.edge.sideB;
			const side30 = p0.edge.v0 === v.id ? p0.edge.sideB : p0.edge.sideA;
			v.x = vx0 + dirA.x * off;
			v.y = vy0 + dirA.y * off;
			const j2 = TOPO.addVertC(ctx, vx0 + dirB.x * off, vy0 + dirB.y * off);
			for (const p of [p2, p3]) {
				const e = p.edge;
				if (e.v0 === v.id) e.v0 = j2.id;
				else e.v1 = j2.id;
				ctx.inc.get(v.id).delete(e);
				ctx.inc.get(j2.id).add(e);
			}
			TOPO.addEdgeC(ctx, v.id, j2.id, side30, side12);
			done++;
		}
		return done;
	},

	straddles(va, vb, vc, vd) {
		const rx = vb.x - va.x, ry = vb.y - va.y;
		const d1 = rx * (vc.y - va.y) - ry * (vc.x - va.x);
		const d2 = rx * (vd.y - va.y) - ry * (vd.x - va.x);
		if (d1 * d2 >= 0) return false;
		const sx = vd.x - vc.x, sy = vd.y - vc.y;
		const d3 = sx * (va.y - vc.y) - sy * (va.x - vc.x);
		const d4 = sx * (vb.y - vc.y) - sy * (vb.x - vc.x);
		return d3 * d4 < 0;
	},

	// Safety net from fable: films that slipped through each other get a junction. A near endpoint
	// within snapDist is reused instead of stacking a near-duplicate on top of it.
	crossings(ctx) {
		const o = TOPO.opts;
		const cell = Math.max(o.gridCell, 8);
		const edges = ctx.edges;
		const grid = new Map();
		for (let ei = 0; ei < edges.length; ei++) {
			const e = edges[ei];
			if (e.dead) continue;
			const va = ctx.vmap.get(e.v0), vb = ctx.vmap.get(e.v1);
			if (!va || !vb) continue;
			const x0 = Math.floor(Math.min(va.x, vb.x) / cell), x1 = Math.floor(Math.max(va.x, vb.x) / cell);
			const y0 = Math.floor(Math.min(va.y, vb.y) / cell), y1 = Math.floor(Math.max(va.y, vb.y) / cell);
			for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
				const key = gx + ',' + gy;
				let list = grid.get(key);
				if (!list) grid.set(key, list = []);
				list.push(ei);
			}
		}
		const pairs = [];
		const seen = new Set();
		for (let ei = 0; ei < edges.length; ei++) {
			const e = edges[ei];
			if (e.dead) continue;
			const va = ctx.vmap.get(e.v0), vb = ctx.vmap.get(e.v1);
			if (!va || !vb) continue;
			const x0 = Math.floor(Math.min(va.x, vb.x) / cell), x1 = Math.floor(Math.max(va.x, vb.x) / cell);
			const y0 = Math.floor(Math.min(va.y, vb.y) / cell), y1 = Math.floor(Math.max(va.y, vb.y) / cell);
			for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
				const bucket = grid.get(gx + ',' + gy);
				if (!bucket) continue;
				for (const fj of bucket) {
					if (fj <= ei) continue;
					const key = ei * 1048576 + fj;
					if (seen.has(key)) continue;
					seen.add(key);
					const f = edges[fj];
					if (f.dead) continue;
					if (e.v0 === f.v0 || e.v0 === f.v1 || e.v1 === f.v0 || e.v1 === f.v1) continue;
					const vc = ctx.vmap.get(f.v0), vd = ctx.vmap.get(f.v1);
					if (!vc || !vd) continue;
					if (!TOPO.straddles(va, vb, vc, vd)) continue;
					pairs.push(ei, fj);
				}
			}
		}
		let done = 0;
		for (let i = 0; i < pairs.length && done < o.maxCross; i += 2) {
			const e = edges[pairs[i]], f = edges[pairs[i + 1]];
			if (e.dead || f.dead) continue;
			const va = ctx.vmap.get(e.v0), vb = ctx.vmap.get(e.v1);
			const vc = ctx.vmap.get(f.v0), vd = ctx.vmap.get(f.v1);
			if (!va || !vb || !vc || !vd) continue;
			if (e.v0 === f.v0 || e.v0 === f.v1 || e.v1 === f.v0 || e.v1 === f.v1) continue;
			const hit = TOPO.crossAt(va.x, va.y, vb.x, vb.y, vc.x, vc.y, vd.x, vd.y);
			if (!hit) continue;
			const len1 = Math.hypot(vb.x - va.x, vb.y - va.y), len2 = Math.hypot(vd.x - vc.x, vd.y - vc.y);
			const r1 = hit.t * len1 < o.snapDist ? va : (1 - hit.t) * len1 < o.snapDist ? vb : null;
			const r2 = hit.s * len2 < o.snapDist ? vc : (1 - hit.s) * len2 < o.snapDist ? vd : null;
			let n1 = r1, n2 = r2;
			if (!n1) n1 = TOPO.splitEdge(ctx, e, hit.t, hit.x, hit.y);
			if (!n2) n2 = TOPO.splitEdge(ctx, f, hit.s, hit.x, hit.y);
			if (n1 === n2) continue;
			if (n1.kind && n2.kind) continue;
			const merged = r1 && !r2 ? TOPO.mergeNodes(ctx, n1, n2)
				: r2 && !r1 ? TOPO.mergeNodes(ctx, n2, n1)
					: TOPO.mergeNodes(ctx, n1, n2);
			if (merged) done++;
		}
		return done;
	},

	// One merge pass: proximity contacts, grazing degree-4 junctions, strict crossings.
	merge(mesh) {
		if (mesh.edges.length < 2) return 0;
		const ctx = TOPO.work(mesh);
		let done = TOPO.collide(ctx);
		done += TOPO.acute4(ctx);
		done += TOPO.crossings(ctx);
		TOPO.flush(ctx);
		return done;
	},

	resolveAcute4(mesh) {
		const ctx = TOPO.work(mesh);
		const done = TOPO.acute4(ctx);
		TOPO.flush(ctx);
		return done;
	},

	// fable remesh: keep spacing inside [segmentMin, segmentMax]. Long edges subdivide at a cubic
	// midpoint; short edges merge their two nodes (parallel edges fuse, the squeezed cell vanishes).
	// Nodes left without an edge are dropped; `kind` nodes are pinned and never removed.
	adapt(mesh) {
		const o = TOPO.opts;
		if (!mesh.edges.length) {
			const keep = mesh.verts.filter(v => v.kind);
			const changed = keep.length !== mesh.verts.length;
			mesh.verts = keep;
			return 0;
		}
		const ctx = TOPO.work(mesh);
		const max2 = o.segmentMax * o.segmentMax, min2 = o.segmentMin * o.segmentMin;
		const nE = ctx.edges.length;
		let done = 0, splits = 0, merges = 0;
		for (let i = 0; i < nE && splits < o.maxSplit; i++) {
			const e = ctx.edges[i];
			if (e.dead) continue;
			const a = ctx.vmap.get(e.v0), b = ctx.vmap.get(e.v1);
			if (!a || !b) continue;
			const dx = b.x - a.x, dy = b.y - a.y;
			if (dx * dx + dy * dy > max2 && TOPO.splitMid(ctx, e)) { splits++; done++; }
		}
		for (let i = 0; i < nE && merges < o.maxCollapse; i++) {
			const e = ctx.edges[i];
			if (e.dead) continue;
			const a = ctx.vmap.get(e.v0), b = ctx.vmap.get(e.v1);
			if (!a || !b) continue;
			const dx = b.x - a.x, dy = b.y - a.y;
			const dSq = dx * dx + dy * dy;
			if (dSq >= min2) continue;
			if (a.kind && b.kind) continue;
			const da = TOPO.deg(ctx, a), db = TOPO.deg(ctx, b);
			// A short dangling tip deletes outright: a spur with no figure behind it is not a curve.
			if ((da === 1 && db >= 2 && dSq < min2 * o.tipDrop) || (db === 1 && da >= 2 && dSq < min2 * o.tipDrop)) {
				const tip = da === 1 ? a : b;
				if (tip.kind) continue;
				TOPO.removeEdge(ctx, e);
				TOPO.removeVert(ctx, tip);
				merges++; done++;
				continue;
			}
			// A 2-gon guard: two degree-2 nodes that already share a neighbour would fuse into a
			// single edge between two points; a 3-vertex triangle must survive.
			if (da === 2 && db === 2 && TOPO.sharedOther(ctx, a, b)) continue;
			if (TOPO.mergeNodes(ctx, a, b)) { merges++; done++; }
		}
		for (const v of ctx.verts) {
			if (v.dead || v.kind) continue;
			if (!ctx.inc.get(v.id).size) TOPO.removeVert(ctx, v);
		}
		TOPO.flush(ctx);
		return done;
	},

	// A small closed chain with no water left pops entirely: a dry bubble is not a figure. `phase` is
	// the water map (FACES) that can tell a popped bubble from a neck cutoff.
	popLoops(mesh, phase = null) {
		const o = TOPO.opts;
		const adj = TOPO.adjacency(mesh);
		const seen = new Set();
		const deadV = new Set();
		let popped = 0;
		for (const v of mesh.verts) {
			if (seen.has(v.id)) continue;
			const comp = [];
			const stack = [v.id];
			seen.add(v.id);
			while (stack.length) {
				const id = stack.pop();
				comp.push(id);
				for (const w of adj.get(id) ?? []) if (!seen.has(w)) { seen.add(w); stack.push(w); }
			}
			if (comp.length > o.loopMaxVerts || comp.length < 3) continue;
			if (comp.some(id => (adj.get(id)?.size ?? 0) !== 2)) continue;
			const ring = FACES.ring(mesh, comp);
			if (ring.length !== comp.length) continue;
			let area = 0;
			for (let i = 0; i < ring.length; i++) {
				const a = TOPO.at(mesh, ring[i]), b = TOPO.at(mesh, ring[(i + 1) % ring.length]);
				if (!a || !b) { area = Infinity; break; }
				area += a.x * b.y - b.x * a.y;
			}
			if (Math.abs(area) * 0.5 >= o.loopMaxArea) continue;
			if (phase && !FACES.wetLoop(mesh, comp, Math.abs(area) * 0.5, phase)) continue;
			for (const id of comp) deadV.add(id);
			popped++;
		}
		if (!popped) return 0;
		mesh.verts = mesh.verts.filter(v => !deadV.has(v.id));
		mesh.edges = mesh.edges.filter(e => !deadV.has(e.v0) && !deadV.has(e.v1));
		return popped;
	},

	// Junction angles relax toward 2 * PI / degree. Total wall length is the energy: its gradient at
	// a vertex is the sum of unit vectors to the neighbours, zero exactly when the spacing is equal.
	// Only degree >= 3 moves; a degree-2 point is a curve point and belongs to the bank law.
	relax(mesh, gain, maxTurn) {
		const verts = mesh.verts, edges = mesh.edges, nV = verts.length;
		if (!nV || !edges.length || !(gain > 0)) return 0;
		let m = mesh.relaxSum;
		if (!(m instanceof Float64Array) || m.length < nV * 2) { m = mesh.relaxSum = new Float64Array(nV * 2); }
		let dx = mesh.relaxDx;
		if (!(dx instanceof Float64Array) || dx.length < nV) { dx = mesh.relaxDx = new Float64Array(nV); }
		let idx = mesh.relaxIndex;
		if (!(idx instanceof Map)) { idx = mesh.relaxIndex = new Map(); }
		idx.clear();
		m.fill(0);
		dx.fill(0);
		for (let i = 0; i < nV; i++) idx.set(verts[i].id, i);
		for (let ei = 0; ei < edges.length; ei++) {
			const e = edges[ei];
			const ia = idx.get(e.v0), ib = idx.get(e.v1);
			if (ia === undefined || ib === undefined) continue;
			const ex = verts[ib].x - verts[ia].x, ey = verts[ib].y - verts[ia].y;
			const len = Math.hypot(ex, ey);
			if (!(len > 1e-6)) continue;
			const ux = ex / len, uy = ey / len;
			m[ia * 2] += ux; m[ia * 2 + 1] += uy;
			m[ib * 2] -= ux; m[ib * 2 + 1] -= uy;
			dx[ia]++; dx[ib]++;
		}
		let moved = 0;
		const cap = Math.max(1e-6, maxTurn);
		for (let i = 0; i < nV; i++) {
			if (dx[i] < 3 || verts[i].kind === 'source' || verts[i].kind === 'sink') continue;
			const sx = m[i * 2] * gain, sy = m[i * 2 + 1] * gain;
			const d2 = sx * sx + sy * sy;
			if (d2 < 1e-18) continue;
			const k = d2 > cap * cap ? cap / Math.sqrt(d2) : 1;
			verts[i].x += sx * k;
			verts[i].y += sy * k;
			moved++;
		}
		return moved;
	},

	// Validation scan: the first proper crossing left in the mesh, or null. A merged mesh
	// must report null — intersected lines connect into proper curves.
	firstCrossing(mesh) {
		const n = mesh.edges.length;
		for (let i = 0; i < n; i++) {
			const e1 = mesh.edges[i];
			const va = TOPO.at(mesh, e1.v0), vb = TOPO.at(mesh, e1.v1);
			if (!va || !vb) continue;
			for (let j = i + 1; j < n; j++) {
				const e2 = mesh.edges[j];
				if (e1.v0 === e2.v0 || e1.v0 === e2.v1 || e1.v1 === e2.v0 || e1.v1 === e2.v1) continue;
				const vc = TOPO.at(mesh, e2.v0), vd = TOPO.at(mesh, e2.v1);
				if (!vc || !vd) continue;
				const hit = TOPO.crossAt(va.x, va.y, vb.x, vb.y, vc.x, vc.y, vd.x, vd.y);
				if (hit) return { a: e1, b: e2, x: hit.x, y: hit.y };
			}
		}
		return null;
	}
};

if (typeof module !== 'undefined') module.exports = TOPO;
