// owns: water bodies over the curve mesh — half-edge cycle trace, wall-length voting, junction outflow
// edit for: face derivation, body transfer, end finding, junction weights
//
// bodies are never stored links between curves: they are the faces the mesh bounds. after a topology
// change they are re-derived from the half-edges and the stored Q and sediment move across by shared
// wall length, so any merge, split, or dissolve conserves water and sediment (plan 2shores.1).
// a face's two ends are its farthest boundary pair (double sweep); the higher end takes water in, the
// lower one lets it out, and the junction rule splits by the drop an outlet spans times its width.

var FACES = {
	opts: { sharedEps: 1e-9, dropEps: 1e-12 },

	ensure(mesh, name, Kind, len) {
		const cur = mesh[name];
		if (cur instanceof Kind && cur.length >= len) return cur;
		const grown = new Kind(Math.max(len, 8));
		if (cur) grown.set(cur.subarray(0, Math.min(cur.length, grown.length)));
		mesh[name] = grown;
		return grown;
	},

	// vertex id -> position in mesh.verts; reused every build
	index(mesh) {
		const map = mesh.faceIndex instanceof Map ? mesh.faceIndex : (mesh.faceIndex = new Map());
		map.clear();
		const verts = mesh.verts;
		for (let i = 0; i < verts.length; i++) map.set(verts[i].id, i);
		return map;
	},

	// ascending angle order inside one vertex ring; rings are short, so insertion sort wins
	sortRing(inc, ang, lo, hi) {
		for (let i = lo + 1; i < hi; i++) {
			const h = inc[i], a = ang[h];
			let j = i - 1;
			while (j >= lo && ang[inc[j]] > a) { inc[j + 1] = inc[j]; j--; }
			inc[j + 1] = h;
		}
	},

	// Half-edges sorted by angle around each vertex. next(h) is the ring predecessor of h's twin, the
	// tightest turn that keeps h's left side inside the same face; a walk therefore traces one face.
	// Positive shoelace area marks a body, negative the land the same walls leave outside.
	build(mesh) {
		const verts = mesh.verts, edges = mesh.edges, V = verts.length, E = edges.length, H = E * 2;
		const pos = FACES.index(mesh);
		const o = FACES.ensure(mesh, 'heOrigin', Int32Array, H);
		const d = FACES.ensure(mesh, 'heDest', Int32Array, H);
		const ang = FACES.ensure(mesh, 'heAngle', Float64Array, H);
		const start = FACES.ensure(mesh, 'heStart', Int32Array, V + 1);
		const inc = FACES.ensure(mesh, 'heRing', Int32Array, H);
		const slot = FACES.ensure(mesh, 'heSlot', Int32Array, H);
		const next = FACES.ensure(mesh, 'heNext', Int32Array, H);
		const heFace = FACES.ensure(mesh, 'heFace', Int32Array, H);
		const deg = FACES.ensure(mesh, 'heDeg', Int32Array, V + 1);
		const walk = FACES.ensure(mesh, 'heWalk', Int32Array, H);
		deg.fill(0, 0, V);
		for (let i = 0; i < E; i++) {
			const e = edges[i];
			const a = pos.get(e.v0), b = pos.get(e.v1);
			const live = a !== undefined && b !== undefined;
			o[2 * i] = live ? a : -1;
			d[2 * i] = live ? b : -1;
			o[2 * i + 1] = live ? b : -1;
			d[2 * i + 1] = live ? a : -1;
			if (!live) continue;
			ang[2 * i] = Math.atan2(verts[b].y - verts[a].y, verts[b].x - verts[a].x);
			const back = ang[2 * i] + Math.PI;
			ang[2 * i + 1] = back >= Math.PI ? back - Math.PI * 2 : back;
			deg[a]++;
			deg[b]++;
		}
		let run = 0;
		for (let v = 0; v < V; v++) { start[v] = run; run += deg[v]; start[v + 1] = run; }
		const cursor = FACES.ensure(mesh, 'heCursor', Int32Array, V + 1);
		for (let v = 0; v < V; v++) cursor[v] = start[v];
		for (let h = 0; h < H; h++) if (o[h] >= 0) inc[cursor[o[h]]++] = h;
		for (let v = 0; v < V; v++) FACES.sortRing(inc, ang, start[v], start[v + 1]);
		slot.fill(-1, 0, H);
		for (let k = 0; k < run; k++) slot[inc[k]] = k;
		for (let h = 0; h < H; h++) {
			if (o[h] < 0) { next[h] = -1; continue; }
			const twin = h ^ 1, v = o[twin], ring = deg[v];
			next[h] = inc[start[v] + (slot[twin] - start[v] + ring - 1) % ring];
		}
		heFace.fill(-2, 0, H);
		const faces = [];
		for (let h0 = 0; h0 < H; h0++) {
			if (heFace[h0] !== -2 || o[h0] < 0) continue;
			let n = 0, h = h0, area = 0, perimeter = 0;
			do {
				heFace[h] = -3;
				walk[n++] = h;
				const e0 = o[h], e1 = d[h];
				const ax = verts[e0].x, ay = verts[e0].y, bx = verts[e1].x, by = verts[e1].y;
				area += ax * by - bx * ay;
				perimeter += Math.hypot(bx - ax, by - ay);
				h = next[h];
			} while (h !== h0 && h >= 0 && n < H);
			if (!(area > 0)) {
				for (let k = 0; k < n; k++) heFace[walk[k]] = -1;
				continue;
			}
			const face = { id: mesh.nextFace++, qin: 0, q: 0, sed: 0, area: area * 0.5, w: perimeter, hs: null, bv: null };
			face.hs = new Int32Array(n);
			face.bv = new Int32Array(n);
			for (let k = 0; k < n; k++) {
				const hk = walk[k];
				const id = faces.length;
				heFace[hk] = id;
				face.hs[k] = hk;
				face.bv[k] = o[hk];
			}
			faces.push(face);
		}
		mesh.faces = faces;
		return faces;
	},

	leftOf(edges, h) {
		const e = edges[h >> 1];
		return (h & 1) ? e.sideB : e.sideA;
	},

	setLeft(edges, h, body) {
		const e = edges[h >> 1];
		if (h & 1) e.sideB = body; else e.sideA = body;
	},

	// A body claims the walls it bounds; the far side is left exactly as it was. Releasing a body
	// hands its walls back to land, which is what a popped bubble does.
	claim(mesh) {
		const edges = mesh.edges;
		for (const f of mesh.faces) for (const h of f.hs) FACES.setLeft(edges, h, f.id);
		return mesh.faces;
	},

	release(mesh, face, land = -1) {
		const edges = mesh.edges;
		for (const h of face.hs) FACES.setLeft(edges, h, land);
	},

	// The ends of a channel are the two spots where it pinches or stops. Anchoring the double sweep at
	// the boundary point farthest from the centroid starts it at one mouth, so the sweep lands on the
	// other; starting from an arbitrary ring vertex is what made a bend look like an end.
	ends(verts, bv) {
		const n = bv.length;
		if (n < 3) return null;
		let cx = 0, cy = 0;
		for (let k = 0; k < n; k++) { const p = verts[bv[k]]; cx += p.x; cy += p.y; }
		cx /= n;
		cy /= n;
		const far = (px, py, skip) => {
			let best = skip, bestSq = -1;
			for (let k = 0; k < n; k++) {
				if (k === skip && bestSq >= 0) continue;
				const p = verts[bv[k]];
				const sq = (p.x - px) ** 2 + (p.y - py) ** 2;
				if (sq > bestSq) { bestSq = sq; best = k; }
			}
			return best;
		};
		const kA = far(cx, cy, -1);
		const kB = far(verts[bv[kA]].x, verts[bv[kA]].y, kA);
		return { a: kA, b: kB };
	},

	// The mouth width at boundary position k is the chord its neighbours span, not the arc: walls that
	// sweep around a bend must not look wide.
	chord(verts, bv, k) {
		const n = bv.length;
		if (n < 3) return 0;
		const prev = verts[bv[(k + n - 1) % n]], next = verts[bv[(k + 1) % n]];
		return Math.hypot(next.x - prev.x, next.y - prev.y);
	},

	// Re-derivation moves Q and sediment across by shared wall length: a new face claims the bodies
	// behind its walls, and each old body divides among its claimants in proportion to that length.
	// wall length is symmetric, so every old body is claimed and the totals hold exactly.
	transfer(mesh, prev) {
		const faces = mesh.faces, edges = mesh.edges, old = prev ?? [];
		const byId = new Map();
		for (const f of old) byId.set(f.id, f);
		const claim = [];
		const totals = new Map();
		for (let i = 0; i < faces.length; i++) {
			const face = faces[i], hs = face.hs, w = new Map();
			const origin = mesh.heOrigin;
			for (let k = 0; k < hs.length; k++) {
				const h = hs[k], body = FACES.leftOf(edges, h);
				if (!(body > 0)) continue;
				const va = mesh.verts[origin[h]], vb = mesh.verts[origin[h ^ 1]];
				w.set(body, (w.get(body) ?? 0) + Math.hypot(vb.x - va.x, vb.y - va.y));
			}
			claim[i] = w;
			for (const [body, len] of w) totals.set(body, (totals.get(body) ?? 0) + len);
		}
		let kept = 0, lost = 0;
		for (const [body, total] of totals) {
			if (!byId.has(body) || !(total > FACES.opts.sharedEps)) lost++;
		}
		for (let i = 0; i < faces.length; i++) {
			const face = faces[i];
			let q = 0, sed = 0, main = -1, mainLen = 0;
			for (const [body, len] of claim[i]) {
				const prevFace = byId.get(body);
				if (len > mainLen) { mainLen = len; main = body; }
				if (!prevFace) continue;
				const total = totals.get(body);
				if (!(total > FACES.opts.sharedEps)) continue;
				q += prevFace.q * (len / total);
				sed += prevFace.sed * (len / total);
			}
			face.q = q;
			face.sed = sed;
			face.body = main;
			if (q > 0 || sed > 0) kept++;
		}
		// the new bodies take the labels, or the next build would vote against ids that no longer exist
		FACES.claim(mesh);
		return { faces: faces.length, kept, lost, totals };
	},

	// The ring a closed chain walks, starting anywhere: v then its unvisited neighbour, so a triangle is
	// not read as a star and the walk stays in ring order.
	ring(mesh, comp) {
		const nb = new Map();
		for (const e of mesh.edges) {
			if (!nb.has(e.v0)) nb.set(e.v0, []);
			if (!nb.has(e.v1)) nb.set(e.v1, []);
			nb.get(e.v0).push(e.v1);
			nb.get(e.v1).push(e.v0);
		}
		const out = [], seen = new Set();
		let cur = comp[0], prev = -1;
		while (cur !== undefined && !seen.has(cur)) {
			seen.add(cur);
			out.push(cur);
			const near = nb.get(cur) ?? [];
			let next = -1;
			for (const w of near) if (w !== prev && !seen.has(w)) { next = w; break; }
			if (next < 0) for (const w of near) if (w !== prev) { next = w; break; }
			prev = cur;
			cur = next;
		}
		return out;
	},

	// The vertex with this id, or null when the pass already dropped it.
	at(mesh, id) {
		const verts = mesh.verts;
		for (let i = 0; i < verts.length; i++) if (verts[i].id === id) return verts[i];
		return null;
	},

	// The two bodies a closed chain separates, from both sides of each vertex: sideA is left in, sideB
	// left out, so the sums over the ring solve for the inside and the outside body. The outer weight is
	// 1 because the land beyond carries no label of its own.
	solver: [[0], [0]],
	solvePhase(mesh, comp, phase) {
		const ring = FACES.ring(mesh, comp);
		const n = ring.length;
		if (n < 3) return false;
		let cx = 0, cy = 0, sumA = 0, sumB = 0;
		for (let i = 0; i < n; i++) {
			const a = FACES.at(mesh, ring[i]);
			if (!a) return false;
			cx += a.x / n;
			cy += a.y / n;
			sumA += a.sideA;
			sumB += a.sideB;
		}
		phase.cx = cx;
		phase.cy = cy;
		if (!FACES.solve2(sumA, -1, sumB, 1, sumA, sumB)) {
			phase.inner[0] = -1;
			return false;
		}
		phase.inner[0] = FACES.sol[0];
		return true;
	},

	// 2 x 2 solve for the two bodies of a loop; a singular pair leaves both sides carrying one flow.
	sol: [0, 0],
	solve2(a, b, c, d, v1, v2) {
		const det = a * d - b * c;
		if (Math.abs(det) < 1e-9) return false;
		const x = (v1 * d - b * v2) / det, y = (a * v2 - v1 * c) / det;
		if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
		FACES.sol[0] = x;
		FACES.sol[1] = y;
		return true;
	},

	// A loop pops when it holds no water: its inside solves to land, or without usable labels the cell
	// test finds no water under it. A dry loop in water is a neck cutoff and stays with its walls.
	wetLoop(mesh, comp, area, phase) {
		if (FACES.solvePhase(mesh, comp, phase)) return phase.inner[0] === -1;
		if (!(area > 0)) return true;
		const cells = Math.floor(area * 0.5);
		if (cells > 0 && phase.cell(phase.cx, phase.cy)) return false;
		for (let i = 0; i < comp.length; i++) {
			const a = FACES.at(mesh, comp[i]);
			if (a && a.sideA >= 0 && phase.cell(a.x, a.y)) return false;
		}
		return true;
	},

	// One routing pass. A face is a conveyor: its inflow passes to the pool at its lower end in the same
	// step, and the pool splits it among the faces whose upper end is there, by the drop each outlet
	// spans times its mouth width. Storage belongs to pools, not faces: a pool with no conducting
	// outlet holds its input instead of dividing by zero.
	route(mesh, height) {
		const faces = mesh.faces, F = faces.length, V = mesh.verts.length, o = FACES.opts;
		const verts = mesh.verts;
		const feed = FACES.ensure(mesh, 'routeFeed', Float64Array, F);
		const feedSed = FACES.ensure(mesh, 'routeFeedSed', Float64Array, F);
		const spill = FACES.ensure(mesh, 'routeSpill', Int32Array, F);
		const high = FACES.ensure(mesh, 'routeHigh', Int32Array, F);
		const outW = FACES.ensure(mesh, 'routeWidth', Float64Array, F);
		const dropOff = FACES.ensure(mesh, 'routeDrop', Float64Array, F);
		const pools = FACES.ensure(mesh, 'routePools', Int32Array, F + V);
		const poolMark = FACES.ensure(mesh, 'routeMark', Uint8Array, V + 1);
		const inPool = FACES.ensure(mesh, 'routeInPool', Uint8Array, F);
		const head = FACES.ensure(mesh, 'routeHead', Int32Array, F + V);
		const nextIn = FACES.ensure(mesh, 'routeNext', Int32Array, F);
		poolMark.fill(0, 0, V);
		inPool.fill(0, 0, F);
		let poolCount = 0;
		for (let f = 0; f < F; f++) {
			const face = faces[f];
			spill[f] = -1;
			high[f] = -1;
			outW[f] = 0;
			dropOff[f] = 0;
			feed[f] = face.qin;
			feedSed[f] = 0;
			const ends = FACES.ends(verts, face.bv);
			if (!ends) { face.q = 0; face.sed = 0; continue; }
			// a lens with fewer than three boundary vertices has no ends to route by; its input is kept
			// in place, which is the same accounting a pool without an outlet gets
			if (face.bv.length < 3) continue;
			const kA = ends.a, kB = ends.b;
			const lo = height[face.bv[kA]] <= height[face.bv[kB]] ? kA : kB;
			const hi = lo === kA ? kB : kA;
			spill[f] = face.bv[lo];
			high[f] = face.bv[hi];
			face.inV = face.bv[lo];
			face.outV = face.bv[hi];
			face.wIn = FACES.chord(verts, face.bv, lo);
			face.wOut = FACES.chord(verts, face.bv, hi);
			outW[f] = face.wOut;
			if (!poolMark[spill[f]]) { poolMark[spill[f]] = 1; pools[poolCount++] = spill[f]; }
			if (!poolMark[high[f]]) { poolMark[high[f]] = 1; pools[poolCount++] = high[f]; }
		}
		// spill lists keyed by pool vertex, so a pool reads only its own inputs and outlets
		for (let k = 0; k < poolCount; k++) head[pools[k]] = -1;
		for (let f = 0; f < F; f++) {
			if (spill[f] < 0) continue;
			nextIn[f] = head[spill[f]];
			head[spill[f]] = f;
		}
		const outlets = mesh.routeOutlets instanceof Map ? mesh.routeOutlets : (mesh.routeOutlets = new Map());
		outlets.clear();
		for (let f = 0; f < F; f++) {
			if (high[f] < 0 || high[f] === spill[f]) continue;
			let list = outlets.get(high[f]);
			if (!list) { list = []; outlets.set(high[f], list); }
			list.push(f);
		}
		const order = FACES.poolOrder(mesh, pools, poolCount, height);
		let retainedQ = 0, retainedSed = 0, exitQ = 0, poolsHeld = 0;
		for (let k = 0; k < order.length; k++) {
			const v = order[k];
			let q = 0, sed = 0;
			for (let f = head[v]; f >= 0; f = nextIn[f]) {
				q += feed[f];
				sed += feedSed[f];
			}
			const list = outlets.get(v);
			let total = 0;
			if (list) for (let i = 0; i < list.length; i++) {
				const g = list[i];
				const drop = height[v] - height[spill[g]];
				if (!(drop > o.dropEps)) continue;
				dropOff[g] = drop * outW[g];
				total += dropOff[g];
			}
			if (!(total > 0)) {
				if (q > 0 || sed > 0) { retainedQ += q; retainedSed += sed; poolsHeld++; }
				continue;
			}
			for (let i = 0; i < list.length; i++) {
				const g = list[i];
				if (!(dropOff[g] > 0)) continue;
				const share = dropOff[g] / total;
				feed[g] += q * share;
				feedSed[g] += sed * share;
				inPool[g] = 1;
				exitQ += q * share;
			}
		}
		for (let f = 0; f < F; f++) {
			faces[f].q = inPool[f] ? feed[f] : 0;
			faces[f].sed = inPool[f] ? feedSed[f] : 0;
		}
		// the two halves of every pool's inflow: handed to an outlet, or held where none conducts
		mesh.poolRetainedQ = retainedQ;
		mesh.poolRetainedSed = retainedSed;
		mesh.poolExitQ = exitQ;
		mesh.poolsHeld = poolsHeld;
		return mesh.faces;
	},

	// Pools drain from the top of the network down, so an outlet is never read before it is fed.
	poolOrder(mesh, ids, count, height) {
		const arr = mesh.routeOrder instanceof Int32Array && mesh.routeOrder.length >= count ? mesh.routeOrder : (mesh.routeOrder = new Int32Array(Math.max(count, 8)));
		for (let i = 0; i < count; i++) arr[i] = ids[i];
		const h = height;
		for (let i = 1; i < count; i++) {
			const v = arr[i], hv = h[v];
			let j = i - 1;
			while (j >= 0 && h[arr[j]] < hv) { arr[j + 1] = arr[j]; j--; }
			arr[j + 1] = v;
		}
		mesh.routeOrder = arr;
		return count === arr.length ? arr : arr.subarray(0, count);
	}
};

if (typeof module !== 'undefined') module.exports = FACES;
