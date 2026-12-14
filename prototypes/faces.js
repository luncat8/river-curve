// owns: water bodies over the curve mesh — half-edge cycle trace, wall-length voting, junction outflow
// edit for: face derivation, body transfer, end finding, junction weights, shores-mode reach binding
//
// bodies are never stored links between curves: they are the faces the mesh bounds. after a topology
// change they are re-derived from the half-edges and the stored Q and sediment move across by shared
// wall length, so any merge, split, or dissolve conserves water and sediment (plan 2shores.1).
// a face's two ends are its farthest boundary pair (double sweep); the higher end takes water in, the
// lower one lets it out, and the junction rule splits by the drop an outlet spans times its width.

var FACES = {
	opts: { sharedEps: 1e-9, dropEps: 1e-12 },
	cutoffEvery: 20,
	holdFraction: 0.05,
	crossEndMargin: 2,
	bankStep: 18,
	pair: { i: -1, j: -1 },
	cross: { reachA: null, reachB: null, i: -1, j: -1, gap: 0 },

	ensure(mesh, name, Kind, len) {
		const cur = mesh[name];
		if (cur instanceof Kind && cur.length >= len) return cur;
		const grown = new Kind(Math.max(len, 8));
		if (cur) grown.set(cur.subarray(0, Math.min(cur.length, grown.length)));
		return (mesh[name] = grown);
	},

	index(mesh) {
		const map = mesh.faceIndex instanceof Map ? mesh.faceIndex : (mesh.faceIndex = new Map());
		map.clear();
		for (let i = 0; i < mesh.verts.length; i++) map.set(mesh.verts[i].id, i);
		return map;
	},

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
		const verts = mesh.verts, edges = mesh.edges, V = verts.length, E = edges.length, H = E * 2, pos = FACES.index(mesh);
		const o = FACES.ensure(mesh, 'heOrigin', Int32Array, H), d = FACES.ensure(mesh, 'heDest', Int32Array, H);
		const ang = FACES.ensure(mesh, 'heAngle', Float64Array, H), start = FACES.ensure(mesh, 'heStart', Int32Array, V + 1);
		const inc = FACES.ensure(mesh, 'heRing', Int32Array, H), slot = FACES.ensure(mesh, 'heSlot', Int32Array, H);
		const next = FACES.ensure(mesh, 'heNext', Int32Array, H), heFace = FACES.ensure(mesh, 'heFace', Int32Array, H);
		const deg = FACES.ensure(mesh, 'heDeg', Int32Array, V + 1), walk = FACES.ensure(mesh, 'heWalk', Int32Array, H);
		deg.fill(0, 0, V);
		for (let i = 0; i < E; i++) {
			const e = edges[i], a = pos.get(e.v0), b = pos.get(e.v1), live = a !== undefined && b !== undefined;
			o[2 * i] = live ? a : -1; d[2 * i] = live ? b : -1;
			o[2 * i + 1] = live ? b : -1; d[2 * i + 1] = live ? a : -1;
			if (!live) continue;
			ang[2 * i] = Math.atan2(verts[b].y - verts[a].y, verts[b].x - verts[a].x);
			const back = ang[2 * i] + Math.PI;
			ang[2 * i + 1] = back >= Math.PI ? back - Math.PI * 2 : back;
			deg[a]++; deg[b]++;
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
				heFace[h] = -3; walk[n++] = h;
				const ax = verts[o[h]].x, ay = verts[o[h]].y, bx = verts[d[h]].x, by = verts[d[h]].y;
				area += ax * by - bx * ay;
				perimeter += Math.hypot(bx - ax, by - ay);
				h = next[h];
			} while (h !== h0 && h >= 0 && n < H);
			if (!(area > 0)) {
				for (let k = 0; k < n; k++) heFace[walk[k]] = -1;
				continue;
			}
			const face = { id: mesh.nextFace++, qin: 0, sedIn: 0, q: 0, sed: 0, area: area * 0.5, w: perimeter, hs: new Int32Array(n), bv: new Int32Array(n), reach: null };
			for (let k = 0; k < n; k++) { const hk = walk[k]; heFace[hk] = faces.length; face.hs[k] = hk; face.bv[k] = o[hk]; }
			faces.push(face);
		}
		return (mesh.faces = faces);
	},

	leftOf(edges, h) { const e = edges[h >> 1]; return (h & 1) ? e.sideB : e.sideA; },
	setLeft(edges, h, body) { const e = edges[h >> 1]; if (h & 1) e.sideB = body; else e.sideA = body; },

	claim(mesh) {
		for (const f of mesh.faces) for (const h of f.hs) FACES.setLeft(mesh.edges, h, f.id);
		return mesh.faces;
	},

	release(mesh, face, land = -1) { for (const h of face.hs) FACES.setLeft(mesh.edges, h, land); },

	// The ends of a channel are the two spots where it pinches or stops. Anchoring the double sweep at
	// the boundary point farthest from the centroid starts it at one mouth, so the sweep lands on the
	// other; starting from an arbitrary ring vertex is what made a bend look like an end.
	ends(verts, bv) {
		const n = bv.length;
		if (n < 3) return null;
		let cx = 0, cy = 0;
		for (let k = 0; k < n; k++) { const p = verts[bv[k]]; cx += p.x; cy += p.y; }
		cx /= n; cy /= n;
		const far = (px, py, skip) => {
			let best = skip, bestSq = -1;
			for (let k = 0; k < n; k++) {
				if (k === skip && bestSq >= 0) continue;
				const p = verts[bv[k]], sq = (p.x - px) ** 2 + (p.y - py) ** 2;
				if (sq > bestSq) { bestSq = sq; best = k; }
			}
			return best;
		};
		const kA = far(cx, cy, -1);
		return { a: kA, b: far(verts[bv[kA]].x, verts[bv[kA]].y, kA) };
	},

	chord(verts, bv, k) {
		const n = bv.length;
		if (n < 3) return 0;
		const prev = verts[bv[(k + n - 1) % n]], next = verts[bv[(k + 1) % n]];
		return Math.hypot(next.x - prev.x, next.y - prev.y);
	},

	// Re-derivation moves Q and sediment across by shared wall length: a new face claims the bodies
	// behind its walls, and each old body divides among its claimants in proportion to that length.
	transfer(mesh, prev) {
		const faces = mesh.faces, edges = mesh.edges, old = prev ?? [], byId = new Map();
		for (const f of old) byId.set(f.id, f);
		const claim = [], totals = new Map(), origin = mesh.heOrigin;
		for (let i = 0; i < faces.length; i++) {
			const hs = faces[i].hs, w = new Map();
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
		for (const [body, total] of totals) if (!byId.has(body) || !(total > FACES.opts.sharedEps)) lost++;
		for (let i = 0; i < faces.length; i++) {
			const face = faces[i];
			let q = 0, sed = 0, main = -1, mainLen = 0;
			for (const [body, len] of claim[i]) {
				const prevFace = byId.get(body), total = totals.get(body);
				if (len > mainLen) { mainLen = len; main = body; }
				if (!prevFace || !(total > FACES.opts.sharedEps)) continue;
				q += prevFace.q * (len / total); sed += prevFace.sed * (len / total);
			}
			face.q = q; face.sed = sed; face.body = main;
			if (q > 0 || sed > 0) kept++;
		}
		FACES.claim(mesh);
		return { faces: faces.length, kept, lost, totals };
	},

	ring(mesh, comp) {
		const nb = new Map();
		for (const e of mesh.edges) {
			if (!nb.has(e.v0)) nb.set(e.v0, []);
			if (!nb.has(e.v1)) nb.set(e.v1, []);
			nb.get(e.v0).push(e.v1); nb.get(e.v1).push(e.v0);
		}
		const out = [], seen = new Set();
		let cur = comp[0], prev = -1;
		while (cur !== undefined && !seen.has(cur)) {
			seen.add(cur); out.push(cur);
			const near = nb.get(cur) ?? [];
			let next = -1;
			for (const w of near) if (w !== prev && !seen.has(w)) { next = w; break; }
			if (next < 0) for (const w of near) if (w !== prev) { next = w; break; }
			prev = cur; cur = next;
		}
		return out;
	},

	at(mesh, id) {
		for (let i = 0; i < mesh.verts.length; i++) if (mesh.verts[i].id === id) return mesh.verts[i];
		return null;
	},

	// A small closed chain pops when it lies off the water. A dry loop enclosed by foreign water walls
	// is a neck cutoff island and stays with its walls (returns false so popLoops skips it).
	wetLoop(mesh, comp, area, phase) {
		if (!(area > 0)) return true;
		let cx = 0, cy = 0, n = 0;
		for (let i = 0; i < comp.length; i++) {
			const a = FACES.at(mesh, comp[i]);
			if (!a) return false;
			cx += a.x; cy += a.y; n++;
		}
		if (n < 3) return false;
		cx /= n; cy /= n;
		if (phase && typeof phase.cell === 'function') return !phase.cell(cx, cy);
		let hits = 0;
		for (let i = 0; i < mesh.edges.length; i++) {
			const e = mesh.edges[i];
			if (comp.includes(e.v0) || comp.includes(e.v1)) continue;
			const a = FACES.at(mesh, e.v0), b = FACES.at(mesh, e.v1);
			if (!a || !b || (a.y > cy) === (b.y > cy)) continue;
			if (a.x + (cy - a.y) * (b.x - a.x) / (b.y - a.y) > cx) hits++;
		}
		return (hits & 1) === 0;
	},

	// One routing pass. A face is a conveyor: its inflow passes to the pool at its lower end in the same
	// step, and the pool splits it among the faces whose upper end is there, by the drop each outlet
	// spans times its mouth width. Storage belongs to pools, not faces.
	route(mesh, height, stepReaches = false) {
		if (!height) height = FACES.heightOf(mesh);
		const faces = mesh.faces, F = faces.length, V = mesh.verts.length, o = FACES.opts, verts = mesh.verts, pos = FACES.index(mesh);
		const feed = FACES.ensure(mesh, 'routeFeed', Float64Array, F), feedSed = FACES.ensure(mesh, 'routeFeedSed', Float64Array, F);
		const spill = FACES.ensure(mesh, 'routeSpill', Int32Array, F), high = FACES.ensure(mesh, 'routeHigh', Int32Array, F);
		const outW = FACES.ensure(mesh, 'routeWidth', Float64Array, F), dropOff = FACES.ensure(mesh, 'routeDrop', Float64Array, F);
		const pools = FACES.ensure(mesh, 'routePools', Int32Array, F + V), poolMark = FACES.ensure(mesh, 'routeMark', Uint8Array, V + 1);
		const inPool = FACES.ensure(mesh, 'routeInPool', Uint8Array, F);
		const head = FACES.ensure(mesh, 'routeHead', Int32Array, F + V), nextIn = FACES.ensure(mesh, 'routeNext', Int32Array, F);
		poolMark.fill(0, 0, V); inPool.fill(0, 0, F);
		let poolCount = 0;
		for (let v = 0; v < V; v++) if (verts[v].kind === 'source' && !poolMark[v]) { poolMark[v] = 1; pools[poolCount++] = v; }
		const hasReaches = mesh.reaches && mesh.reaches.length > 0;
		for (let f = 0; f < F; f++) {
			const face = faces[f], r = face.reach;
			spill[f] = -1; high[f] = -1; outW[f] = 0; dropOff[f] = 0;
			feed[f] = face.qin || 0; feedSed[f] = face.sedIn || 0;
			if (r) {
				const hi = pos.get(r.inV), lo = pos.get(r.outV);
				if (hi === undefined || lo === undefined) continue;
				high[f] = hi; spill[f] = lo; face.outV = hi; face.inV = lo;
				const kHi = face.bv.indexOf(hi), kLo = face.bv.indexOf(lo);
				face.wOut = kHi >= 0 ? FACES.chord(verts, face.bv, kHi) : r.shore.stat.wMean;
				face.wIn = kLo >= 0 ? FACES.chord(verts, face.bv, kLo) : r.shore.stat.wMean;
				outW[f] = face.wOut;
			} else {
				if (hasReaches) { face.q = 0; face.sed = 0; continue; }
				const ends = FACES.ends(verts, face.bv);
				if (!ends || face.bv.length < 3) { face.q = 0; face.sed = 0; continue; }
				const kA = ends.a, kB = ends.b, lo = height[face.bv[kA]] <= height[face.bv[kB]] ? kA : kB, hi = lo === kA ? kB : kA;
				spill[f] = face.bv[lo]; high[f] = face.bv[hi]; face.inV = face.bv[lo]; face.outV = face.bv[hi];
				face.wIn = FACES.chord(verts, face.bv, lo); face.wOut = FACES.chord(verts, face.bv, hi);
				outW[f] = face.wOut;
			}
			if (!poolMark[spill[f]]) { poolMark[spill[f]] = 1; pools[poolCount++] = spill[f]; }
			if (!poolMark[high[f]]) { poolMark[high[f]] = 1; pools[poolCount++] = high[f]; }
		}
		for (let k = 0; k < poolCount; k++) head[pools[k]] = -1;
		for (let f = 0; f < F; f++) if (spill[f] >= 0 && spill[f] !== high[f]) { nextIn[f] = head[spill[f]]; head[spill[f]] = f; }
		const outlets = mesh.routeOutlets instanceof Map ? mesh.routeOutlets : (mesh.routeOutlets = new Map());
		outlets.clear();
		for (let f = 0; f < F; f++) {
			if (high[f] < 0 || high[f] === spill[f]) continue;
			let list = outlets.get(high[f]);
			if (!list) outlets.set(high[f], (list = []));
			list.push(f);
		}
		const order = FACES.poolOrder(mesh, pools, poolCount, height);
		let retainedQ = 0, retainedSed = 0, exitQ = 0, poolsHeld = 0, shed = 0;
		for (let k = 0; k < order.length; k++) {
			const v = order[k], vert = verts[v];
			let q = vert && vert.kind === 'source' ? (vert.sourceQ || 0) : 0;
			let sed = vert && vert.kind === 'source' ? (vert.sourceLoad || 0) : 0;
			for (let f = head[v]; f >= 0; f = nextIn[f]) { q += feed[f]; sed += feedSed[f]; }
			const list = outlets.get(v);
			let total = 0;
			if (list) for (let i = 0; i < list.length; i++) {
				const g = list[i], drop = height[v] - height[spill[g]];
				if (drop > o.dropEps) total += (dropOff[g] = drop * outW[g]);
			}
			if (stepReaches && vert) {
				const routed = total > 0 && q > 0, released = routed && vert.settled > 0 ? vert.settled * (1 - FACES.holdFraction) : 0;
				sed += released;
				if (!routed && sed > 0) { if (vert.kind === 'sink') shed += sed; else vert.settled = (vert.settled || 0) + sed; }
				if (routed && released > 0) { vert.settledTotal = (vert.settledTotal || 0) + released; vert.settled -= released; }
			}
			if (!(total > 0)) {
				if (q > 0 || sed > 0) { retainedQ += q; retainedSed += sed; poolsHeld++; }
				continue;
			}
			for (let i = 0; i < list.length; i++) {
				const g = list[i];
				if (!(dropOff[g] > 0)) continue;
				const share = dropOff[g] / total, qOut = q * share, sedOut = q > 0 ? sed * share : 0;
				faces[g].q = (feed[g] += qOut);
				faces[g].sed = feedSed[g] + sedOut;
				feedSed[g] += stepReaches && faces[g].reach ? FACES.deliver(faces[g].reach, faces[g]) : sedOut;
				inPool[g] = 1; exitQ += qOut;
			}
		}
		for (let f = 0; f < F; f++) {
			if (!inPool[f]) { faces[f].q = 0; faces[f].sed = 0; }
			if (!stepReaches && faces[f].reach && typeof RIVER !== 'undefined') RIVER.bindFace(faces[f].reach, faces[f]);
		}
		if (stepReaches) mesh.shed = (mesh.shed || 0) + shed;
		mesh.poolRetainedQ = retainedQ; mesh.poolRetainedSed = retainedSed;
		mesh.poolExitQ = exitQ; mesh.poolsHeld = poolsHeld;
		return mesh.faces;
	},

	poolOrder(mesh, ids, count, height) {
		const arr = mesh.routeOrder instanceof Int32Array && mesh.routeOrder.length >= count ? mesh.routeOrder : (mesh.routeOrder = new Int32Array(Math.max(count, 8)));
		for (let i = 0; i < count; i++) arr[i] = ids[i];
		for (let i = 1; i < count; i++) {
			const v = arr[i], hv = height[v];
			let j = i - 1;
			while (j >= 0 && height[arr[j]] < hv) { arr[j + 1] = arr[j]; j--; }
			arr[j + 1] = v;
		}
		return count === arr.length ? arr : arr.subarray(0, count);
	},

	addNode(mesh, kind, x, y, q = 0, load = 0) {
		const v = TOPO.addVert(mesh, x, y);
		v.kind = kind; v.sourceQ = q; v.sourceLoad = load; v.settled = 0; v.settledTotal = 0;
		return v;
	},

	addSource(mesh, x, y, q = 20, load = 0) {
		const v = FACES.addNode(mesh, 'source', x, y, q, load);
		(mesh.sources || (mesh.sources = [])).push(v);
		return v;
	},

	addSink(mesh, x, y) { return FACES.addNode(mesh, 'sink', x, y); },
	addJunction(mesh, x, y) { return FACES.addNode(mesh, 'junction', x, y); },

	addReach(mesh, fromV, toV, reach) {
		const list = mesh.reaches || (mesh.reaches = []);
		reach.inV = typeof fromV === 'number' ? fromV : fromV.id;
		reach.outV = typeof toV === 'number' ? toV : toV.id;
		reach.coupled = true;
		if (!(reach.faceId > 0)) reach.faceId = mesh.nextFace++;
		if (!list.includes(reach)) list.push(reach);
		return reach;
	},

	removeReach(mesh, reach) {
		const i = mesh.reaches ? mesh.reaches.indexOf(reach) : -1;
		return i >= 0 && (mesh.reaches.splice(i, 1), true);
	},

	removeSource(mesh, src) {
		const id = typeof src === 'number' ? src : src?.id, si = id && mesh.sources ? mesh.sources.findIndex(v => v.id === id) : -1;
		if (si < 0) return false;
		mesh.sources.splice(si, 1);
		for (let i = mesh.reaches.length - 1; i >= 0; i--) if (mesh.reaches[i].inV === id) mesh.reaches.splice(i, 1);
		TOPO.killVert(mesh, id); FACES.sync(mesh);
		return true;
	},

	heightOf(mesh) {
		const V = mesh.verts.length, h = FACES.ensure(mesh, 'vertHeight', Float64Array, V + 1), pos = FACES.index(mesh), reaches = mesh.reaches;
		const mapH = typeof MAP !== 'undefined' ? MAP.height : 256, slope0 = typeof LAW !== 'undefined' ? LAW.p.slope : 0.01;
		for (let i = 0; i < V; i++) h[i] = (mapH - mesh.verts[i].y) * slope0;
		if (!reaches || !reaches.length) return h;
		for (let pass = 0; pass < reaches.length + 1; pass++) {
			let changed = false;
			for (let i = 0; i < reaches.length; i++) {
				const r = reaches[i], a = pos.get(r.inV), b = pos.get(r.outV);
				if (r.loop || r.inV === r.outV || a === undefined || b === undefined) continue;
				const target = h[a] - Math.max(0, r.slope === undefined ? slope0 : r.slope) * r.shore.spine.L;
				if (Math.abs(h[b] - target) > 1e-9) { h[b] = target; changed = true; }
			}
			if (!changed) break;
		}
		return h;
	},

	// Embed the shore polylines of mesh.reaches into mesh edges, run the mesh merge/adapt/pop/relax
	// pass, re-derive faces, vote Q and sediment by shared wall length, and bind reach.faceId.
	sync(mesh) {
		const reaches = mesh.reaches ?? [], prev = mesh.syncPrev || (mesh.syncPrev = []);
		const seenId = mesh.syncSeen instanceof Set ? mesh.syncSeen : (mesh.syncSeen = new Set());
		prev.length = 0; seenId.clear();
		if (mesh.faces) for (let i = 0; i < mesh.faces.length; i++) { prev.push(mesh.faces[i]); seenId.add(mesh.faces[i].id); }
		for (const r of reaches) {
			if (!(r.faceId > 0)) r.faceId = mesh.nextFace++;
			if (!seenId.has(r.faceId)) { prev.push({ id: r.faceId, q: r.shore.q, sed: r.stat.suspended }); seenId.add(r.faceId); }
		}
		let vKeep = 0;
		for (let i = 0; i < mesh.verts.length; i++) if (mesh.verts[i].kind) mesh.verts[vKeep++] = mesh.verts[i];
		mesh.verts.length = vKeep; mesh.edges.length = 0;
		const deg = mesh.syncDeg instanceof Map ? mesh.syncDeg : (mesh.syncDeg = new Map());
		deg.clear();
		for (const r of reaches) {
			deg.set(r.inV, (deg.get(r.inV) ?? 0) + 1);
			if (!r.loop) deg.set(r.outV, (deg.get(r.outV) ?? 0) + 1);
		}
		const step = FACES.bankStep, ring = mesh.syncRing || (mesh.syncRing = []);
		for (const r of reaches) {
			const sh = r.shore, s = sh.spine, inV = FACES.at(mesh, r.inV), outV = FACES.at(mesh, r.outV);
			if (!s.valid || s.n < 2 || !inV || !outV) continue;
			if (deg.get(r.inV) === 1 && inV.kind !== 'source') { inV.x = s.x[0]; inV.y = s.y[0]; }
			if (!r.loop && deg.get(r.outV) === 1 && outV.kind !== 'source') { outV.x = s.x[s.n - 1]; outV.y = s.y[s.n - 1]; }
			const mMax = Math.floor((s.n - 1) / 3), mJoint = Math.min(mMax, Math.max(2, Math.round(Math.max(8, 0.9 * sh.stat.wMean) / SHORE.opts.ds)));
			const i0 = (deg.get(r.inV) ?? 0) > 1 ? mJoint : Math.min(mMax, 2);
			const i1 = Math.max(i0 + 1, s.n - 1 - ((deg.get(r.outV) ?? 0) > 1 ? mJoint : Math.min(mMax, 2)));
			ring.length = 0; ring.push(inV);
			if (r.loop) {
				const lLen = SPINE.arc(sh.lx, sh.ly, sh.ln, sh.leftArc), rLen = SPINE.arc(sh.rx, sh.ry, sh.rn, sh.rightArc);
				const ox = lLen >= rLen ? sh.lx : sh.rx, oy = lLen >= rLen ? sh.ly : sh.ry, on = lLen >= rLen ? sh.ln : sh.rn;
				const stride = Math.max(1, Math.floor(on / 10));
				for (let i = stride; i < on - stride; i += stride) ring.push(TOPO.addVert(mesh, ox[i], oy[i]));
				let area = 0;
				for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; area += a.x * b.y - b.x * a.y; }
				if (area < 0) for (let a = 1, b = ring.length - 1; a < b; a++, b--) { const t = ring[a]; ring[a] = ring[b]; ring[b] = t; }
			} else {
				for (let si = i0; ; si = Math.min(i1, si + step)) {
					const rp = s.rightPos[si];
					ring.push(TOPO.addVert(mesh, SPINE.at(sh.rx, sh.rn, rp), SPINE.at(sh.ry, sh.rn, rp)));
					if (si === i1) break;
				}
				ring.push(outV);
				for (let si = i1; ; si = Math.max(i0, si - step)) {
					const lp = s.leftPos[si];
					ring.push(TOPO.addVert(mesh, SPINE.at(sh.lx, sh.ln, lp), SPINE.at(sh.ly, sh.ln, lp)));
					if (si === i0) break;
				}
			}
			for (let i = 0; i < ring.length; i++) {
				const a = ring[i], b = ring[(i + 1) % ring.length];
				if (a.id !== b.id) TOPO.addEdge(mesh, a.id, b.id, r.faceId, -1);
			}
		}
		if (mesh.islands) for (const isl of mesh.islands) {
			const iv = isl.map(p => TOPO.addVert(mesh, p[0], p[1]));
			for (let i = 0; i < iv.length; i++) TOPO.addEdge(mesh, iv[i].id, iv[(i + 1) % iv.length].id, -1, -1);
		}
		TOPO.merge(mesh); TOPO.adapt(mesh); TOPO.popLoops(mesh, FACES); TOPO.relax(mesh, 0.05, 0.4);
		const faces = FACES.build(mesh);
		FACES.transfer(mesh, prev);
		for (const r of reaches) {
			let best = null;
			for (const f of faces) if (f.body === r.faceId && (!best || f.area > best.area)) best = f;
			if (best) { r.faceId = best.id; best.reach = r; }
		}
		return faces;
	},

	deliver(reach, face) {
		RIVER.bindFace(reach, face);
		if (!(face.q > 0)) { reach.pending = 0; return 0; }
		const beforeOut = reach.sumOut, beforeIn = reach.sumIn;
		reach.coupled = true; reach.pending = face.sed;
		RIVER.step(reach); reach.pending = 0;
		return reach.sumOut - beforeOut + Math.max(0, face.sed - (reach.sumIn - beforeIn));
	},

	drainLoops(mesh) {
		for (const r of mesh.reaches ?? []) {
			if (!r.loop) continue;
			RIVER.measure(r);
			const amount = r.stat.suspended;
			if (!(amount > 0)) continue;
			RIVER.take(r, 0, r.shore.spine.n - 1);
			const v = FACES.at(mesh, r.inV);
			if (v) v.settled = (v.settled || 0) + amount;
			RIVER.measure(r);
		}
	},

	cut(mesh, reach, i, j, bridge) {
		if (!mesh.reaches.includes(reach) || !(bridge > 0)) return null;
		const parts = RIVER.cutAt(reach, i, j);
		if (!parts) return null;
		const s = reach.shore.spine, jv = FACES.addJunction(mesh, s.x[i], s.y[i]);
		FACES.removeReach(mesh, reach);
		FACES.addReach(mesh, reach.inV, jv.id, parts.up);
		FACES.addReach(mesh, jv.id, jv.id, parts.loop);
		FACES.addReach(mesh, jv.id, reach.outV, parts.down);
		const sh = parts.loop.shore, lLen = SPINE.arc(sh.lx, sh.ly, sh.ln, sh.leftArc), rLen = SPINE.arc(sh.rx, sh.ry, sh.rn, sh.rightArc);
		const ix = lLen < rLen ? sh.lx : sh.rx, iy = lLen < rLen ? sh.ly : sh.ry, inN = lLen < rLen ? sh.ln : sh.rn;
		if (inN >= 6) {
			const k0 = Math.floor(inN * 0.25), k1 = Math.floor(inN * 0.5), k2 = Math.floor(inN * 0.75);
			const cx = (ix[k0] + ix[k1] + ix[k2]) / 3, cy = (iy[k0] + iy[k1] + iy[k2]) / 3;
			mesh.islands.push([[cx - 1, cy - 1], [cx + 1, cy - 1], [cx, cy + 1]]);
		}
		RIVER.take(reach, 0, s.n - 1);
		mesh.eroPast += reach.shore.sumEro; mesh.depPast += reach.shore.sumDep;
		return { vert: jv, up: parts.up, down: parts.down, loop: parts.loop };
	},

	detach(mesh, reach) {
		const sh = reach?.shore;
		if (!mesh.reaches.includes(reach) || reach.loop || FACES.cutoffEvery === 0 || sh.steps % FACES.cutoffEvery !== 0 || !SHORE.neckScan(sh)) return null;
		return FACES.cut(mesh, reach, sh.neck.i, sh.neck.j, sh.neck.gap);
	},

	detachAll(mesh) {
		if (FACES.cutoffEvery === 0) return true;
		for (let i = 0, end = mesh.reaches.length; i < end;) if (FACES.detach(mesh, mesh.reaches[i])) end--; else i++;
		FACES.drainLoops(mesh);
		return true;
	},

	contactKind(reach, i) {
		const s = reach?.shore?.spine;
		if (!s || i !== (0 | i) || !s.valid || i < 0 || i >= s.n) return null;
		return i <= FACES.crossEndMargin ? 'head' : i >= s.n - 1 - FACES.crossEndMargin ? 'tail' : 'mid';
	},

	crossScan(mesh) {
		const reaches = mesh.reaches, n = reaches.length, out = FACES.cross;
		out.reachA = null; out.reachB = null; out.i = -1; out.j = -1; out.gap = Infinity;
		for (let a = 0; a < n; a++) {
			const ra = reaches[a];
			if (ra.loop) continue;
			for (let b = 0; b < a; b++) {
				const rb = reaches[b];
				if (rb.loop || ra.inV === rb.inV || ra.inV === rb.outV || ra.outV === rb.inV || ra.outV === rb.outV) continue;
				const g = SHORE.pairGap(ra.shore, rb.shore, FACES.pair);
				if (g < out.gap) { out.reachA = ra; out.reachB = rb; out.i = FACES.pair.i; out.j = FACES.pair.j; out.gap = g; }
			}
		}
		return out.reachA ? out : null;
	},

	intersect(mesh, reachA, iA, reachB, jB) {
		if (reachA === reachB || !mesh.reaches.includes(reachA) || !mesh.reaches.includes(reachB)) return null;
		if (reachA.inV === reachB.inV || reachA.inV === reachB.outV || reachA.outV === reachB.inV || reachA.outV === reachB.outV) return null;
		const kA = FACES.contactKind(reachA, iA), kB = FACES.contactKind(reachB, jB);
		if (!kA || !kB) return null;
		const spA = kA === 'mid' ? RIVER.splitAt(reachA, iA) : null, spB = kB === 'mid' ? RIVER.splitAt(reachB, jB) : null;
		if ((kA === 'mid' && !spA) || (kB === 'mid' && !spB)) return null;
		const sA = reachA.shore.spine, sB = reachB.shore.spine;
		const endR = kA === 'mid' ? reachB : reachA, endK = kA === 'mid' ? kB : kA;
		const jv = kA === 'mid' && kB === 'mid'
			? FACES.addJunction(mesh, (sA.x[iA] + sB.x[jB]) / 2, (sA.y[iA] + sB.y[jB]) / 2)
			: FACES.at(mesh, endK === 'head' ? endR.inV : endR.outV);
		if (!jv) return null;
		const created = [];
		for (const [parent, sp] of [[reachA, spA], [reachB, spB]]) {
			if (!sp) continue;
			FACES.removeReach(mesh, parent);
			FACES.addReach(mesh, parent.inV, jv.id, sp.up);
			FACES.addReach(mesh, jv.id, parent.outV, sp.down);
			created.push(sp.up, sp.down);
			RIVER.take(parent, 2, parent.shore.spine.n - 1);
			mesh.eroPast += parent.shore.sumEro; mesh.depPast += parent.shore.sumDep;
		}
		if (kA !== 'mid' && kB !== 'mid') {
			const oldId = kB === 'head' ? reachB.inV : reachB.outV, oldV = FACES.at(mesh, oldId);
			if (kB === 'head') reachB.inV = jv.id; else reachB.outV = jv.id;
			if (oldV && oldV.id !== jv.id && !mesh.reaches.some(r => r.inV === oldId || r.outV === oldId)) {
				jv.sourceQ = (jv.sourceQ || 0) + (oldV.sourceQ || 0); jv.sourceLoad = (jv.sourceLoad || 0) + (oldV.sourceLoad || 0);
				jv.settled = (jv.settled || 0) + (oldV.settled || 0); jv.settledTotal = (jv.settledTotal || 0) + (oldV.settledTotal || 0);
				if (oldV.kind === 'source') jv.kind = 'source';
				TOPO.killVert(mesh, oldId);
			}
		}
		if (jv.kind === 'sink' && mesh.reaches.some(r => r.inV === jv.id)) jv.kind = 'junction';
		return { vert: jv, created };
	},

	crossAll(mesh) {
		if (FACES.cutoffEvery === 0 || mesh.tick++ % FACES.cutoffEvery !== 0) return true;
		const hit = FACES.crossScan(mesh);
		if (hit) FACES.intersect(mesh, hit.reachA, hit.i, hit.reachB, hit.j);
		return true;
	},

	// One full shores-mode step: sync mesh faces, route Q and exported sediment top-down through
	// virtual lake pools, apply routed face Q via RIVER.setQ, step channel bodies, and resolve
	// neck cutoffs and inter-reach contacts through the mesh.
	step(mesh) {
		if (!mesh.reaches || !mesh.reaches.length) return true;
		FACES.sync(mesh);
		FACES.route(mesh, FACES.heightOf(mesh), true);
		FACES.drainLoops(mesh);
		FACES.detachAll(mesh);
		FACES.crossAll(mesh);
		FACES.sync(mesh);
		FACES.route(mesh, FACES.heightOf(mesh), false);
		let settled = 0, settledTotal = 0;
		for (const v of mesh.verts) { settled += v.settled || 0; settledTotal += v.settledTotal || 0; }
		mesh.settled = settled; mesh.settledTotal = settledTotal;
		return true;
	}
};

if (typeof module !== 'undefined') module.exports = FACES;
