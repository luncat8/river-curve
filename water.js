// owns: step pipeline, shared cross-section physics, head routing and junction ledger solver
// edit for: step order, hydraulics, erosion/deposition rates, junction fixed point
const WATER = {
	LATERAL_CAP: 0.5,
	LAG_WIDTHS: 2.5,
	// derived head, slope, Q, reference-width delta and speed for one reach (flow = increasing index)
	hydraulics(c, map, P, sourceQ) {
		const n = c.n;
		if (n === 0) return;
		const d = LAW.DEPTH;
		const heads = WATER._scratch.heads;
		const x = c.x, y = c.y;
		for (let i = 0; i < n; i++) heads[i] = MAP.head(map, x[i], y[i]);
		const ny = map.ny;
		const sinkHead = MAP.head(map, x[n - 1], ny);
		const ds = c.ds;
		let reachable = sourceQ > 0;
		for (let i = 0; i < n; i++) {
			const last = i === n - 1;
			const hNext = last ? sinkHead : heads[i + 1];
			const len = last ? Math.max(1e-3, ny - y[i]) : ds;
			const S = LAW.slope(heads[i] - hNext, len);
			c.slope[i] = S;
			c.q[i] = reachable && S > 0 ? sourceQ : 0;
			if (!(c.q[i] > 0)) reachable = false;
			const wr = LAW.wRef(c.q[i], P.roughness, d, S);
			const prev = c.wRef[i];
			if (wr > 0 && prev > 0) {
				const wNext = c.w[i] + (wr - prev);
				c.w[i] = wNext > 0 ? wNext : 0;
				c.wRef[i] = wr;
			} else if (wr > 0) {
				// first positive reference after a dry/flat state seeds the wet width
				if (!(c.w[i] > 0)) c.w[i] = wr;
				c.wRef[i] = wr;
			}
			c.v[i] = LAW.speed(c.q[i], c.w[i], d);
		}
	},
	seedWidth(c, P, Q) {
		const S = P.tilt > 0 ? P.tilt / MAP.NY : 0;
		const w0 = LAW.wRef(Q, P.roughness, LAW.DEPTH, S);
		for (let i = 0; i < c.n; i++) {
			c.w[i] = w0;
			c.wRef[i] = w0;
		}
	},
	// shared cross-section step: erosion/deposition/terrain/load, lateral displacement, advection, resample
	stepReach(reach, map, P, dt, ledger) {
		reach.exported = 0;
		const c = reach.curve, n = c.n;
		if (n < 2) return;
		WATER.ensureScratch(c.cap);
		WATER.hydraulics(c, map, P, reach.sourceQ);
		const sc = WATER._scratch;
		for (let i = 0; i < n; i++) { sc.ox[i] = 0; sc.oy[i] = 0; }
		if (reach.sourceLoad > 0) {
			c.load[0] += reach.sourceLoad;
			ledger.sedInput += reach.sourceLoad;
			reach.sourceLoad = 0;
		}
		CURVE.curvature(c);
		CURVE.lag(c, WATER.LAG_WIDTHS);
		CURVE.bendRuns(c, P.tightenRule, P.elasticLimit * LAW.DEG, 60 * LAW.DEG, 2);
		WATER.sectionRates(c, map, P, dt, sc, ledger);
		WATER.advectAndResample(reach, dt, ledger);
	},
	ensureScratch(cap) {
		if (WATER._scratch && WATER._scratch.cap >= cap) return WATER._scratch;
		const c = Math.max(512, cap * 2);
		WATER._scratch = {
			cap: c,
			heads: new Float32Array(c),
			ox: new Float32Array(c),
			oy: new Float32Array(c),
		};
		return WATER._scratch;
	},
	sectionRates(c, map, P, dt, sc, ledger) {
		const n = c.n, x = c.x, y = c.y, w = c.w, v = c.v, load = c.load;
		const fx = c.fx, fy = c.fy, klag = c.klag, gain = c.gain;
		const dx = sc.ox, dy = sc.oy;
		const ds = c.ds, d = LAW.DEPTH;
		const shore = P.erosionShore;
		const vErode = P.thrErode;
		const vDeposit = P.thrDeposit;
		const mig = P.migration;
		const depositOn = shore && mig > 0;
		CURVE.normals(c);
		for (let i = 0; i < n; i++) {
			const vi = v[i];
			if (!(vi > 0)) continue;
			const g = gain[i];
			const k = klag[i];
			const nx = -fy[i], ny = fx[i];
			const sgn = k >= 0 ? 1 : -1;
			const ox = -sgn * nx, oy = -sgn * ny;
			let dnOut = 0;
			if (shore && Math.abs(k) > 1e-9 && vi > vErode) {
				dnOut = mig * LAW.RATE * LAW.erodeRate(k, vi, g) * dt;
				if (dnOut > WATER.LATERAL_CAP * ds) dnOut = WATER.LATERAL_CAP * ds;
				const bx = x[i] + ox * w[i] * 0.5;
				const by = y[i] + oy * w[i] * 0.5;
				const measured = MAP.cut(map, bx, by, dnOut * ds);
				load[i] += measured;
				ledger.eroded += measured;
				ledger.terrainDelta -= measured;
			}
			let dnIn = 0;
			if (depositOn && load[i] > 0 && (vDeposit <= 0 || vi < vDeposit)) {
				let pot = LAW.depositPotential(vi);
				const capC = LAW.capacity(P.capacityA, vi, vErode, P.capacityK);
				if (capC > 0 && load[i] > capC) pot *= 1 + (load[i] - capC) / capC;
				let dn = mig * LAW.RATE * LAW.DEPOSIT_COEF * pot * g * dt;
				if (dn > WATER.LATERAL_CAP * ds) dn = WATER.LATERAL_CAP * ds;
				const vol = Math.min(dn * ds, load[i]);
				const bx = x[i] - ox * w[i] * 0.5;
				const by = y[i] - oy * w[i] * 0.5;
				const cap = MAP.baseAt(map, bx, by);
				const measured = MAP.fill(map, bx, by, vol, cap);
				load[i] -= measured;
				ledger.deposited += measured;
				ledger.terrainDelta += measured;
				dnIn = measured / ds;
			}
			// outer bank moves outward by dnOut, inner by dnIn; center shift is their sum half
			w[i] = Math.max(0, w[i] + dnOut - dnIn);
			const shift = (dnOut + dnIn) * 0.5;
			dx[i] = ox * shift;
			dy[i] = oy * shift;
		}
		dx[0] = dx[n - 1] = dy[0] = dy[n - 1] = 0;
		CURVE.smoothField(dx, dy, n, 0.25, 2);
		for (let i = 0; i < n; i++) {
			x[i] += dx[i];
			y[i] += dy[i];
			v[i] = LAW.speed(c.q[i], w[i], d);
		}
	},
	advectAndResample(reach, dt, ledger) {
		const c = reach.curve;
		const exported = CURVE.advect(c, dt);
		reach.exported = exported;
		const spare = reach.spare;
		CURVE.resample(c, spare, reach.ds);
		reach.curve = spare;
		reach.spare = c;
		const out = reach.curve;
		if (out.n > 0) {
			out.x[0] = reach.sourceX;
			out.y[0] = reach.sourceY;
		}
		return out;
	},
	// junction network: face = {head, sourceQ, sourceLoad, ins:[link], outs:[link], stored, retainedLoad}
	// link = {from, to, w, d, L, q, load, wt, sinkHead}; one shared object sits in outs[from] and ins[to]
	makeFace(head, sourceQ, sourceLoad) {
		return { head: head, sourceQ: sourceQ || 0, sourceLoad: sourceLoad || 0, ins: [], outs: [], stored: 0, retainedLoad: 0 };
	},
	makeLink(from, to, w, d, L, sinkHead) {
		return { from: from, to: to, w: w, d: d, L: L, q: 0, load: 0, wt: 0, sinkHead: sinkHead || 0 };
	},
	connect(faces, link) {
		faces[link.from].outs.push(link);
		if (link.to >= 0) faces[link.to].ins.push(link);
		return link;
	},
	// fixed point over chained faces; weights use positive head drop and conductance, zero weights retain
	routeNetwork(faces, maxIter, damp) {
		const iters = maxIter || 500;
		const dmp = damp === undefined ? 0.5 : damp;
		const nf = faces.length;
		for (let f = 0; f < nf; f++) {
			const face = faces[f];
			for (let l = 0; l < face.outs.length; l++) face.outs[l].q = 0;
		}
		for (let it = 0; it < iters; it++) {
			let maxDelta = 0;
			for (let f = 0; f < nf; f++) {
				const face = faces[f];
				let avail = face.sourceQ;
				for (let l = 0; l < face.ins.length; l++) avail += face.ins[l].q;
				let sumW = 0;
				for (let l = 0; l < face.outs.length; l++) {
					const link = face.outs[l];
					const hNext = link.to >= 0 ? faces[link.to].head : link.sinkHead;
					link.wt = LAW.outletWeight(link.w, link.d, face.head - hNext, link.L);
					sumW += link.wt;
				}
				face.stored = sumW > 0 ? 0 : avail;
				for (let l = 0; l < face.outs.length; l++) {
					const link = face.outs[l];
					const targetQ = sumW > 0 ? avail * (link.wt / sumW) : 0;
					const next = link.q + (targetQ - link.q) * dmp;
					const delta = Math.abs(next - link.q);
					if (delta > maxDelta) maxDelta = delta;
					link.q = next;
				}
			}
			if (maxDelta < 1e-11) break;
		}
		WATER.routeLoad(faces, iters, dmp);
		return faces;
	},
	// sediment splits by outgoing Q; unconverged/blocked faces retain their load explicitly
	routeLoad(faces, iters, dmp) {
		const nf = faces.length;
		for (let f = 0; f < nf; f++) {
			const face = faces[f];
			for (let l = 0; l < face.outs.length; l++) face.outs[l].load = 0;
		}
		for (let it = 0; it < iters; it++) {
			let maxDelta = 0;
			for (let f = 0; f < nf; f++) {
				const face = faces[f];
				let avail = face.sourceLoad;
				for (let l = 0; l < face.ins.length; l++) avail += face.ins[l].load;
				let sumQ = 0;
				for (let l = 0; l < face.outs.length; l++) {
					const q = face.outs[l].q;
					if (q > 0) sumQ += q;
				}
				face.retainedLoad = sumQ > 0 ? 0 : avail;
				for (let l = 0; l < face.outs.length; l++) {
					const link = face.outs[l];
					const target = sumQ > 0 && link.q > 0 ? avail * (link.q / sumQ) : 0;
					const next = link.load + (target - link.load) * dmp;
					const delta = Math.abs(next - link.load);
					if (delta > maxDelta) maxDelta = delta;
					link.load = next;
				}
			}
			if (maxDelta < 1e-12) break;
		}
	},
	_scratch: null,
};

if (typeof module !== 'undefined' && module.exports) module.exports = WATER;
