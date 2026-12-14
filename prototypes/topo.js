// owns: the shore-curve mesh — touch merge, crossing connect, acute-junction resolve, length adapt, loop pop
// edit for: merge thresholds, collapse guards, bridge length
//
// adopted from prototype/curve/soap-bubble-simulation/a (commit 2c74274): figures merge by
// connecting curves at shared junction points; intersected lines become proper curves and no
// crossing survives. edges carry the water body on each side (sideA left of v0->v1, -1 = land).

var TOPO = {
	opts: {
		segmentMin: 7, segmentMax: 15,
		touchDist: 3.8, snapDist: 4.5, hopGuard: 5,
		acuteRad: 64 * Math.PI / 180, obtuseRad: 112 * Math.PI / 180,
		splitOff: 1.8, endReuse: 2.2, minSplitLen: 1.8,
		maxMerges: 2, maxCross: 12, maxCollapse: 20, maxSplit: 28, maxAcute: 3,
		tipDrop: 0.45, junctionMerge: 0.22, sliverArea: 85,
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

	// One adopted merge pass: proximity touches, grazing degree-4 junctions, strict crossings.
	merge(mesh) {
		if (mesh.edges.length < 2) return 0;
		const o = TOPO.opts;
		const cell = Math.max(o.segmentMax * 1.4, 24);
		const grid = new Map();
		for (let ei = 0; ei < mesh.edges.length; ei++) {
			const e = mesh.edges[ei];
			const va = TOPO.at(mesh, e.v0), vb = TOPO.at(mesh, e.v1);
			if (!va || !vb) continue;
			const x0 = Math.floor((Math.min(va.x, vb.x) - 6) / cell), x1 = Math.floor((Math.max(va.x, vb.x) + 6) / cell);
			const y0 = Math.floor((Math.min(va.y, vb.y) - 6) / cell), y1 = Math.floor((Math.max(va.y, vb.y) + 6) / cell);
			for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
				const key = gx + ',' + gy;
				let list = grid.get(key);
				if (!list) { list = []; grid.set(key, list); }
				list.push(ei);
			}
		}

		let adj = TOPO.adjacency(mesh);
		let done = 0;
		const used = new Set();
		const touchSq = o.touchDist * o.touchDist;
		const hopCache = new Map();
		const hopsOf = vid => {
			let s = hopCache.get(vid);
			if (!s) { s = TOPO.hop(adj, vid, o.hopGuard); hopCache.set(vid, s); }
			return s;
		};

		for (const v of [...mesh.verts]) {
			if (done >= o.maxMerges) break;
			if (used.has(v.id)) continue;
			const hops = hopsOf(v.id);
			const gx = Math.floor(v.x / cell), gy = Math.floor(v.y / cell);
			let best = -1, bestSq = touchSq, px = 0, py = 0, pt = 0;
			const seen = new Set();
			for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
				const bucket = grid.get((gx + ox) + ',' + (gy + oy));
				if (!bucket) continue;
				for (const ei of bucket) {
					if (seen.has(ei)) continue;
					seen.add(ei);
					const e = mesh.edges[ei];
					if (!e || hops.has(e.v0) || hops.has(e.v1)) continue;
					if (used.has(e.v0) || used.has(e.v1)) continue;
					const va = TOPO.at(mesh, e.v0), vb = TOPO.at(mesh, e.v1);
					if (!va || !vb) continue;
					const cp = TOPO.closest(v.x, v.y, va.x, va.y, vb.x, vb.y);
					if (cp.distSq < bestSq) { bestSq = cp.distSq; best = ei; px = cp.x; py = cp.y; pt = cp.t; }
				}
			}
			if (best < 0) continue;
			const e = mesh.edges[best];
			const va = TOPO.at(mesh, e.v0), vb = TOPO.at(mesh, e.v1);
			const dA = Math.hypot(px - va.x, py - va.y), dB = Math.hypot(px - vb.x, py - vb.y);
			if (dA < o.snapDist || dB < o.snapDist) {
				const near = dA <= dB ? va : vb;
				if (v.kind && near.kind) continue;
				const target = v.kind ? v : near, drop = target === v ? near : v;
				const nV = adj.get(drop.id), nT = adj.get(target.id);
				let conflict = false;
				if (nV && nT) for (const w of nV) {
					if (w === target.id || nT.has(w)) { conflict = true; break; }
				}
				if (!conflict) {
					if (!target.kind) {
						target.x = 0.5 * (target.x + drop.x);
						target.y = 0.5 * (target.y + drop.y);
					}
					for (const ed of mesh.edges) if (ed.v0 === drop.id || ed.v1 === drop.id) {
						if (ed.v0 === drop.id) ed.v0 = target.id;
						else ed.v1 = target.id;
					}
					TOPO.killVert(mesh, drop.id);
					used.add(target.id); used.add(drop.id);
					done++;
				}
				continue;
			}
			if (pt > 0.05 && pt < 0.95 && !adj.get(v.id)?.has(va.id) && !adj.get(v.id)?.has(vb.id)) {
				v.x = 0.5 * (v.x + px);
				v.y = 0.5 * (v.y + py);
				const oldV1 = e.v1;
				e.v1 = v.id;
				TOPO.addEdge(mesh, v.id, oldV1, e.sideA, e.sideB);
				used.add(v.id); used.add(va.id); used.add(vb.id);
				done++;
			}
		}

		done += TOPO.resolveAcute4(mesh);

		// Strict crossings: split both segments at the intersection into one shared vertex,
		// reusing a near endpoint instead of stacking a near-duplicate on top of it.
		const grid2 = new Map();
		for (let ei = 0; ei < mesh.edges.length; ei++) {
			const e = mesh.edges[ei];
			const va = TOPO.at(mesh, e.v0), vb = TOPO.at(mesh, e.v1);
			if (!va || !vb) continue;
			const x0 = Math.floor((Math.min(va.x, vb.x) - 2) / cell), x1 = Math.floor((Math.max(va.x, vb.x) + 2) / cell);
			const y0 = Math.floor((Math.min(va.y, vb.y) - 2) / cell), y1 = Math.floor((Math.max(va.y, vb.y) + 2) / cell);
			for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
				const key = gx + ',' + gy;
				let list = grid2.get(key);
				if (!list) { list = []; grid2.set(key, list); }
				list.push(ei);
			}
		}

		adj = TOPO.adjacency(mesh);
		const n0 = mesh.edges.length;
		const splitSet = new Set();
		let crossed = 0;
		for (let i = 0; i < n0 && crossed < o.maxCross; i++) {
			if (splitSet.has(i)) continue;
			const e1 = mesh.edges[i];
			if (!e1) continue;
			const va = TOPO.at(mesh, e1.v0), vb = TOPO.at(mesh, e1.v1);
			if (!va || !vb) continue;
			const len1 = Math.hypot(vb.x - va.x, vb.y - va.y);
			if (len1 < o.minSplitLen) continue;
			const x0 = Math.floor((Math.min(va.x, vb.x) - 2) / cell), x1 = Math.floor((Math.max(va.x, vb.x) + 2) / cell);
			const y0 = Math.floor((Math.min(va.y, vb.y) - 2) / cell), y1 = Math.floor((Math.max(va.y, vb.y) + 2) / cell);
			const seen = new Set();
			let stop = false;
			for (let gx = x0; gx <= x1 && !stop; gx++) for (let gy = y0; gy <= y1 && !stop; gy++) {
				const bucket = grid2.get(gx + ',' + gy);
				if (!bucket) continue;
				for (const j of bucket) {
					if (j <= i || splitSet.has(j) || seen.has(j)) continue;
					seen.add(j);
					const e2 = mesh.edges[j];
					if (!e2) continue;
					if (e1.v0 === e2.v0 || e1.v0 === e2.v1 || e1.v1 === e2.v0 || e1.v1 === e2.v1) continue;
					const vc = TOPO.at(mesh, e2.v0), vd = TOPO.at(mesh, e2.v1);
					if (!vc || !vd) continue;
					const len2 = Math.hypot(vd.x - vc.x, vd.y - vc.y);
					if (len2 < o.minSplitLen) continue;
					const hit = TOPO.crossAt(va.x, va.y, vb.x, vb.y, vc.x, vc.y, vd.x, vd.y);
					if (!hit) continue;
					let jv = null, r1 = null, r2 = null;
					if (len1 * hit.t < o.endReuse) r1 = va;
					else if (len1 * (1 - hit.t) < o.endReuse) r1 = vb;
					if (len2 * hit.s < o.endReuse) r2 = vc;
					else if (len2 * (1 - hit.s) < o.endReuse) r2 = vd;
					if (r1 && !adj.get(r1.id)?.has(e2.v0) && !adj.get(r1.id)?.has(e2.v1)) {
						jv = r1;
						const oldD = e2.v1;
						e2.v1 = jv.id;
						TOPO.addEdge(mesh, jv.id, oldD, e2.sideA, e2.sideB);
					} else if (r2 && !adj.get(r2.id)?.has(e1.v0) && !adj.get(r2.id)?.has(e1.v1)) {
						jv = r2;
						const oldB = e1.v1;
						e1.v1 = jv.id;
						TOPO.addEdge(mesh, jv.id, oldB, e1.sideA, e1.sideB);
					} else {
						jv = TOPO.addVert(mesh, hit.x, hit.y);
						const oldB = e1.v1, oldD = e2.v1;
						e1.v1 = jv.id;
						e2.v1 = jv.id;
						TOPO.addEdge(mesh, jv.id, oldB, e1.sideA, e1.sideB);
						TOPO.addEdge(mesh, jv.id, oldD, e2.sideA, e2.sideB);
					}
					splitSet.add(i); splitSet.add(j);
					crossed++;
					done++;
					stop = true;
					break;
				}
			}
		}
		return done;
	},

	// A grazing contact is a degree-4 junction whose two opposite wedges are acute: it collapses
	// to a point and re-forms as two Y junctions joined by a short bridge wall (|x| -> |v| |^|).
	resolveAcute4(mesh) {
		const o = TOPO.opts;
		const inc = TOPO.vertEdges(mesh);
		let done = 0;
		for (const v of [...mesh.verts]) {
			if (done >= o.maxAcute) break;
			const edges = inc.get(v.id);
			if (!edges || edges.length !== 4) continue;
			const sorted = edges.map(e => {
				const oid = e.v0 === v.id ? e.v1 : e.v0;
				const ov = TOPO.at(mesh, oid);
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
			const off = Math.min(o.segmentMin * 0.34, o.splitOff);
			const vx0 = v.x, vy0 = v.y;
			v.x = vx0 + dirA.x * off;
			v.y = vy0 + dirA.y * off;
			const j2 = TOPO.addVert(mesh, vx0 + dirB.x * off, vy0 + dirB.y * off);
			if (p2.edge.v0 === v.id) p2.edge.v0 = j2.id;
			else p2.edge.v1 = j2.id;
			if (p3.edge.v0 === v.id) p3.edge.v0 = j2.id;
			else p3.edge.v1 = j2.id;
			// The bridge separates the wedge (p0, p1) from the wedge (p2, p3): its sides are the
			// bodies those wedges carried, so faces re-derived later find the same water.
			const side12 = p1.edge.v0 === v.id ? p1.edge.sideA : p1.edge.sideB;
			const side30 = p0.edge.v0 === v.id ? p0.edge.sideB : p0.edge.sideA;
			TOPO.addEdge(mesh, v.id, j2.id, side30, side12);
			done++;
		}
		return done;
	},

	// Subdivide long edges and collapse short ones. All collapses guard the topology: no
	// duplicate edge, no 2-gon, no triangle dissolving unless it is a sliver.
	adapt(mesh) {
		const o = TOPO.opts;
		let done = 0;
		for (const e of [...mesh.edges]) {
			if (done >= o.maxSplit) break;
			const va = TOPO.at(mesh, e.v0), vb = TOPO.at(mesh, e.v1);
			if (!va || !vb) continue;
			if ((vb.x - va.x) ** 2 + (vb.y - va.y) ** 2 <= o.segmentMax ** 2) continue;
			const mid = TOPO.addVert(mesh, 0.5 * (va.x + vb.x), 0.5 * (va.y + vb.y));
			const oldV1 = e.v1;
			e.v1 = mid.id;
			TOPO.addEdge(mesh, mid.id, oldV1, e.sideA, e.sideB);
			done++;
		}

		const adj = TOPO.adjacency(mesh);
		const inc = TOPO.vertEdges(mesh);
		const deadE = new Set(), deadV = new Set();
		const aliveEdges = vid => (inc.get(vid) ?? []).filter(e => !deadE.has(e.id));
		for (const e of [...mesh.edges]) {
			if (done >= o.maxSplit + o.maxCollapse) break;
			if (deadE.has(e.id) || deadV.has(e.v0) || deadV.has(e.v1)) continue;
			const va = TOPO.at(mesh, e.v0), vb = TOPO.at(mesh, e.v1);
			if (!va || !vb) continue;
			const dx = vb.x - va.x, dy = vb.y - va.y;
			const dSq = dx * dx + dy * dy;
			if (dSq >= o.segmentMin ** 2) continue;
			const degA = adj.get(va.id)?.size ?? 0, degB = adj.get(vb.id)?.size ?? 0;

			if ((degA === 1 && degB >= 2) || (degB === 1 && degA >= 2)) {
				if (dSq < o.segmentMin ** 2 * o.tipDrop) {
					const tip = degA === 1 ? va : vb, anchor = degA === 1 ? vb : va;
					if (tip.kind) continue;
					deadE.add(e.id); deadV.add(tip.id);
					adj.get(anchor.id)?.delete(tip.id);
					adj.delete(tip.id);
					done++;
				}
				continue;
			}

			if (degA === 2 && degB === 2) {
				if (va.kind || vb.kind) continue;
				const otherA = aliveEdges(va.id).find(ed => ed.id !== e.id);
				const otherB = aliveEdges(vb.id).find(ed => ed.id !== e.id);
				if (!otherA || !otherB) continue;
				const nearA = otherA.v0 === va.id ? otherA.v1 : otherA.v0;
				const nearB = otherB.v0 === vb.id ? otherB.v1 : otherB.v0;
				if (nearA === nearB) continue;
				va.x = 0.5 * (va.x + vb.x);
				va.y = 0.5 * (va.y + vb.y);
				if (otherB.v0 === vb.id) otherB.v0 = va.id;
				else otherB.v1 = va.id;
				adj.get(va.id)?.delete(vb.id);
				adj.get(va.id)?.add(nearB);
				adj.get(nearB)?.delete(vb.id);
				adj.get(nearB)?.add(va.id);
				adj.delete(vb.id);
				inc.get(va.id)?.push(otherB);
				deadE.add(e.id); deadV.add(vb.id);
				done++;
				continue;
			}

			if ((degA === 2 && degB >= 3) || (degB === 2 && degA >= 3)) {
				const simple = degA === 2 ? va : vb, junction = degA === 2 ? vb : va;
				if (simple.kind) continue;
				const other = aliveEdges(simple.id).find(ed => ed.id !== e.id);
				if (!other) continue;
				const nearS = other.v0 === simple.id ? other.v1 : other.v0;
				if (nearS === junction.id || adj.get(junction.id)?.has(nearS)) continue;
				if (other.v0 === simple.id) other.v0 = junction.id;
				else other.v1 = junction.id;
				adj.get(junction.id)?.delete(simple.id);
				adj.get(junction.id)?.add(nearS);
				adj.get(nearS)?.delete(simple.id);
				adj.get(nearS)?.add(junction.id);
				adj.delete(simple.id);
				inc.get(junction.id)?.push(other);
				deadE.add(e.id); deadV.add(simple.id);
				done++;
				continue;
			}

			if (degA >= 3 && degB >= 3 && dSq < o.segmentMin ** 2 * o.junctionMerge) {
				if (va.kind || vb.kind) continue;
				const nA = adj.get(va.id), nB = adj.get(vb.id);
				if (!nA || !nB) continue;
				let largeShared = false;
				for (const w of nB) {
					if (w === va.id || !nA.has(w)) continue;
					const vw = TOPO.at(mesh, w);
					if (!vw) { largeShared = true; break; }
					const area = 0.5 * Math.abs((vb.x - va.x) * (vw.y - va.y) - (vw.x - va.x) * (vb.y - va.y));
					if (area > o.sliverArea) { largeShared = true; break; }
				}
				if (largeShared) continue;
				va.x = 0.5 * (va.x + vb.x);
				va.y = 0.5 * (va.y + vb.y);
				for (const ed of aliveEdges(vb.id)) {
					if (ed.id === e.id) continue;
					const w = ed.v0 === vb.id ? ed.v1 : ed.v0;
					if (w === va.id || nA.has(w)) {
						deadE.add(ed.id);
						adj.get(w)?.delete(vb.id);
					} else {
						if (ed.v0 === vb.id) ed.v0 = va.id;
						else ed.v1 = va.id;
						nA.add(w);
						adj.get(w)?.delete(vb.id);
						adj.get(w)?.add(va.id);
						inc.get(va.id)?.push(ed);
					}
				}
				nA.delete(vb.id);
				adj.delete(vb.id);
				deadE.add(e.id); deadV.add(vb.id);
				done++;
			}
		}

		for (const id of deadV) TOPO.killVert(mesh, id);
		for (const id of deadE) TOPO.killEdge(mesh, id);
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
