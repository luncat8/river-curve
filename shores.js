// owns: explicit two-bank geometry, paired medial resampling, contact welds and the shore step
// edit for: bank sampling, weld transactions, endpoint snapping, shore flow step

const SHORE = {
	current: null,
	// node ids are born once per geometry and retire only when a merge consumes them
	nextId: 0,
	// contact distance in cells: below it a node rests on a foreign edge instead of passing it
	WELD: 0.5,
	// seed corridor for a dry source curve: above the weld tolerance so it cannot mass-contact itself
	DRY_WIDTH: 1,
	// shore-owned ledger: terrain cut/fill joins the shared mass invariant when erosion lands
	ledger: { load0: 0, input: 0, exported: 0, recycled: 0, pending: 0 },
	stepResult: { exported: 0, input: 0, recycled: 0 },
	feedOut: { recycled: 0 },
	weldResult: { applied: false, reason: '', snapped: false, split: false },
	proj: { t: 0, x: 0, y: 0, endpoint: false },
	best: { r: 0, side: 0, j: 0, t: 0, x: 0, y: 0, endpoint: false, dist: 0 },
	lerpFields: ['q', 'qBase', 'qRef', 'w', 'wRef', 'wExcess', 'wl', 'slope', 'slopeRef', 'speed'],

	loopX(bank, i) {
		return i < bank.n ? bank.leftX[i] : bank.rightX[2 * bank.n - 1 - i];
	},

	loopY(bank, i) {
		return i < bank.n ? bank.leftY[i] : bank.rightY[2 * bank.n - 1 - i];
	},

	crosses(bank) {
		const count = 2 * bank.n;
		for (let i = 0; i < count; i++) {
			const i1 = (i + 1) % count;
			const ax = this.loopX(bank, i);
			const ay = this.loopY(bank, i);
			const bx = this.loopX(bank, i1);
			const by = this.loopY(bank, i1);
			for (let j = i + 2; j < count; j++) {
				if (i === 0 && j === count - 1) continue;
				const j1 = (j + 1) % count;
				const cx = this.loopX(bank, j);
				const cy = this.loopY(bank, j);
				const dx = this.loopX(bank, j1);
				const dy = this.loopY(bank, j1);
				const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
				const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
				const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
				const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
				if (abC * abD < -1e-12 && cdA * cdB < -1e-12) return true;
			}
		}
		return false;
	},

	projectContact(px, py, ax, ay, bx, by, tolerance, out) {
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
		if (t < 0) t = 0;
		if (t > 1) t = 1;
		const ex = ax + dx * t;
		const ey = ay + dy * t;
		const rx = px - ex;
		const ry = py - ey;
		if (rx * rx + ry * ry > tolerance * tolerance) return false;
		const da = (px - ax) * (px - ax) + (py - ay) * (py - ay);
		const db = (px - bx) * (px - bx) + (py - by) * (py - by);
		if (da <= tolerance * tolerance && da <= db) t = 0;
		else if (db <= tolerance * tolerance) t = 1;
		out.t = t;
		out.x = ax + dx * t;
		out.y = ay + dy * t;
		out.endpoint = t === 0 || t === 1;
		return true;
	},

	commit(candidate) {
		if (!candidate || !candidate.reaches) return false;
		for (let i = 0; i < candidate.reaches.length; i++) {
			if (this.crosses(candidate.reaches[i])) return false;
		}
		this.current = candidate;
		return true;
	},

	resamplePair(leftX, leftY, rightX, rightY, spacing, wets) {
		if (!(spacing > 0)) spacing = 2;
		const n = leftX.length;
		const arc = new Float64Array(n);
		for (let i = 1; i < n; i++) {
			const ax = (leftX[i - 1] + rightX[i - 1]) * 0.5;
			const ay = (leftY[i - 1] + rightY[i - 1]) * 0.5;
			const bx = (leftX[i] + rightX[i]) * 0.5;
			const by = (leftY[i] + rightY[i]) * 0.5;
			arc[i] = arc[i - 1] + Math.hypot(bx - ax, by - ay);
		}
		const length = arc[n - 1];
		if (!(length > 1e-12)) return { leftX, leftY, rightX, rightY, n, length, wets };
		const count = Math.max(2, Math.round(length / spacing) + 1);
		if (count === n) return { leftX, leftY, rightX, rightY, n, length, wets };
		const outLeftX = new Float64Array(count);
		const outLeftY = new Float64Array(count);
		const outRightX = new Float64Array(count);
		const outRightY = new Float64Array(count);
		const outWets = wets ? new Float64Array(count) : null;
		let j = 0;
		for (let k = 0; k < count; k++) {
			const target = length * k / (count - 1);
			while (j < n - 2 && arc[j + 1] < target) j++;
			const span = arc[j + 1] - arc[j];
			const t = span > 0 ? (target - arc[j]) / span : 0;
			outLeftX[k] = leftX[j] + (leftX[j + 1] - leftX[j]) * t;
			outLeftY[k] = leftY[j] + (leftY[j + 1] - leftY[j]) * t;
			outRightX[k] = rightX[j] + (rightX[j + 1] - rightX[j]) * t;
			outRightY[k] = rightY[j] + (rightY[j + 1] - rightY[j]) * t;
			if (outWets) outWets[k] = wets[j] + (wets[j + 1] - wets[j]) * t;
		}
		return { leftX: outLeftX, leftY: outLeftY, rightX: outRightX, rightY: outRightY, n: count, length, wets: outWets };
	},

	cornerId(reach, id) {
		const last = reach.n - 1;
		return id === reach.idL[0] || id === reach.idL[last] || id === reach.idR[0] || id === reach.idR[last];
	},

	occurrences(reach, id) {
		let count = 0;
		for (let i = 0; i < reach.n; i++) {
			if (reach.idL[i] === id) count++;
			if (reach.idR[i] === id) count++;
		}
		return count;
	},

	// nearest in-tolerance edge for a node; incident edges of the node's own chain are exempt
	scanEdges(reach, r, side, skipA, skipB, px, py, tol, best) {
		const xs = side === 0 ? reach.leftX : reach.rightX;
		const ys = side === 0 ? reach.leftY : reach.rightY;
		const proj = this.proj;
		for (let j = 0; j < reach.n - 1; j++) {
			if (j === skipA || j === skipB) continue;
			if (!this.projectContact(px, py, xs[j], ys[j], xs[j + 1], ys[j + 1], tol, proj)) continue;
			const dist = Math.hypot(px - proj.x, py - proj.y);
			if (dist >= best.dist) continue;
			best.dist = dist;
			best.r = r;
			best.side = side;
			best.j = j;
			best.t = proj.t;
			best.x = proj.x;
			best.y = proj.y;
			best.endpoint = proj.endpoint;
		}
	},

	cloneGeometry(reach) {
		return {
			leftX: Float64Array.from(reach.leftX),
			leftY: Float64Array.from(reach.leftY),
			rightX: Float64Array.from(reach.rightX),
			rightY: Float64Array.from(reach.rightY),
			n: reach.n,
		};
	},

	// both banks gain one station so the paired grid keeps a single index per cross-section:
	// the split edge carries the junction point, the sibling bank the point opposite it
	insertStation(cand, side, j, t, wx, wy) {
		const ex = side === 0 ? cand.leftX : cand.rightX;
		const ey = side === 0 ? cand.leftY : cand.rightY;
		const sx = side === 0 ? cand.rightX : cand.leftX;
		const sy = side === 0 ? cand.rightY : cand.leftY;
		const n = cand.n;
		const nx = new Float64Array(n + 1);
		const ny = new Float64Array(n + 1);
		nx.set(ex.subarray(0, j + 1));
		ny.set(ey.subarray(0, j + 1));
		nx[j + 1] = wx;
		ny[j + 1] = wy;
		nx.set(ex.subarray(j + 1), j + 2);
		ny.set(ey.subarray(j + 1), j + 2);
		const lx = new Float64Array(n + 1);
		const ly = new Float64Array(n + 1);
		lx.set(sx.subarray(0, j + 1));
		ly.set(sy.subarray(0, j + 1));
		lx[j + 1] = sx[j] + (sx[j + 1] - sx[j]) * t;
		ly[j + 1] = sy[j] + (sy[j + 1] - sy[j]) * t;
		lx.set(sx.subarray(j + 1), j + 2);
		ly.set(sy.subarray(j + 1), j + 2);
		if (side === 0) {
			cand.leftX = nx;
			cand.leftY = ny;
			cand.rightX = lx;
			cand.rightY = ly;
		} else {
			cand.rightX = nx;
			cand.rightY = ny;
			cand.leftX = lx;
			cand.leftY = ly;
		}
		cand.n = n + 1;
	},

	// empty string means the candidate is committable; anything else is a rejection reason
	validateCand(original, cand, split) {
		const grew = cand.leftX.length - original.n;
		if (cand.leftX.length !== cand.rightX.length || grew !== (split ? 1 : 0)) return 'structure';
		if (this.crosses(cand)) return 'crossing';
		const last = cand.leftX.length - 1;
		const oLast = original.n - 1;
		if (cand.leftX[0] !== original.leftX[0] || cand.leftY[0] !== original.leftY[0] ||
			cand.rightX[0] !== original.rightX[0] || cand.rightY[0] !== original.rightY[0] ||
			cand.leftX[last] !== original.leftX[oLast] || cand.leftY[last] !== original.leftY[oLast] ||
			cand.rightX[last] !== original.rightX[oLast] || cand.rightY[last] !== original.rightY[oLast])
			return 'coverage';
		return '';
	},

	// a welded-in section inherits the corridor's hydraulic state but never a neighbour's load
	sectionLerp(up, down, t) {
		const s = RIVER.section((up.x + down.x) * 0.5, (up.y + down.y) * 0.5);
		const fields = this.lerpFields;
		for (let i = 0; i < fields.length; i++) {
			const f = fields[i];
			s[f] = up[f] + (down[f] - up[f]) * t;
		}
		s.load = 0;
		s.kappa = 0;
		s.kappaEff = 0;
		s.dnL = 0;
		s.dnR = 0;
		s.dwL = 0;
		s.dwR = 0;
		s.joint = false;
		s.bond = undefined;
		s.jKeep = 0;
		return s;
	},

	// ids mirror the station grid: a split shifts every downstream id with its station
	growIds(ids, at) {
		const out = new Int32Array(ids.length + 1);
		out.set(ids.subarray(0, at));
		out.set(ids.subarray(at), at + 1);
		return out;
	},

	applyGeometry(reach, cand) {
		reach.leftX = cand.leftX;
		reach.leftY = cand.leftY;
		reach.rightX = cand.rightX;
		reach.rightY = cand.rightY;
		reach.n = cand.n;
	},

	// the mover and the split station share one junction id; a snap instead adopts the
	// endpoint's existing id, so cross-section corners and prior vertices keep their identity
	applyWeld(reachA, reachB, candA, candB, side, station, moved, best, split) {
		const same = reachA === reachB;
		this.applyGeometry(reachA, candA);
		let aL = Int32Array.from(reachA.idL);
		let aR = Int32Array.from(reachA.idR);
		if (same && split) {
			aL = this.growIds(aL, best.j + 1);
			aR = this.growIds(aR, best.j + 1);
		}
		let bL = null;
		let bR = null;
		if (!same && split) {
			this.applyGeometry(reachB, candB);
			bL = this.growIds(reachB.idL, best.j + 1);
			bR = this.growIds(reachB.idR, best.j + 1);
		}
		const moverIds = side === 0 ? aL : aR;
		if (split) {
			const junction = this.nextId++;
			const edgeL = same ? aL : bL;
			const edgeR = same ? aR : bR;
			(best.side === 0 ? edgeL : edgeR)[best.j + 1] = junction;
			(best.side === 0 ? edgeR : edgeL)[best.j + 1] = this.nextId++;
			const fresh = this.sectionLerp(reachB.samples[best.j], reachB.samples[best.j + 1], best.t);
			fresh.x = (candB.leftX[best.j + 1] + candB.rightX[best.j + 1]) * 0.5;
			fresh.y = (candB.leftY[best.j + 1] + candB.rightY[best.j + 1]) * 0.5;
			reachB.samples.splice(best.j + 1, 0, fresh);
			moverIds[moved] = junction;
		} else {
			const edgeIds = same ? (best.side === 0 ? aL : aR)
				: (best.side === 0 ? reachB.idL : reachB.idR);
			moverIds[station] = edgeIds[best.t === 0 ? best.j : best.j + 1];
		}
		reachA.idL = aL;
		reachA.idR = aR;
		if (!same && split) {
			reachB.idL = bL;
			reachB.idR = bR;
		}
		const section = reachA.samples[moved];
		section.x = (candA.leftX[moved] + candA.rightX[moved]) * 0.5;
		section.y = (candA.leftY[moved] + candA.rightY[moved]) * 0.5;
	},

	// transactional node-on-edge weld across the whole shore set: validate copied loops,
	// then commit arrays, ids and sections of both the mover and the edge reach
	weld(reachIndex, side, station, tolerance) {
		const out = this.weldResult;
		out.applied = false;
		out.reason = '';
		out.snapped = false;
		out.split = false;
		const list = this.current ? this.current.reaches : null;
		const reachA = list && reachIndex >= 0 && reachIndex < list.length ? list[reachIndex] : null;
		if (!reachA) {
			out.reason = 'missing';
			return out;
		}
		if (!reachA.idL || !reachA.idR || !reachA.samples) {
			out.reason = 'unidentified';
			return out;
		}
		if ((side !== 0 && side !== 1) || station <= 0 || station >= reachA.n - 1) {
			out.reason = 'pinned';
			return out;
		}
		const ids = side === 0 ? reachA.idL : reachA.idR;
		const id = ids[station];
		if (this.cornerId(reachA, id) || this.occurrences(reachA, id) > 1) {
			out.reason = 'pinned';
			return out;
		}
		const xs = side === 0 ? reachA.leftX : reachA.rightX;
		const ys = side === 0 ? reachA.leftY : reachA.rightY;
		const px = xs[station];
		const py = ys[station];
		const tol = tolerance > 0 ? tolerance : this.WELD;
		const best = this.best;
		best.dist = Infinity;
		this.scanEdges(reachA, reachIndex, 1 - side, -1, -1, px, py, tol, best);
		this.scanEdges(reachA, reachIndex, side, station - 1, station, px, py, tol, best);
		for (let r = 0; r < list.length; r++) {
			if (r === reachIndex) continue;
			this.scanEdges(list[r], r, 0, -1, -1, px, py, tol, best);
			this.scanEdges(list[r], r, 1, -1, -1, px, py, tol, best);
		}
		if (!(best.dist < Infinity)) {
			out.reason = 'no-contact';
			return out;
		}
		const same = best.r === reachIndex;
		const reachB = same ? reachA : list[best.r];
		const split = !best.endpoint;
		const candA = this.cloneGeometry(reachA);
		const candB = same ? candA : (split ? this.cloneGeometry(reachB) : null);
		if (split) this.insertStation(candB, best.side, best.j, best.t, best.x, best.y);
		const moved = same && split && station >= best.j + 1 ? station + 1 : station;
		const cx = side === 0 ? candA.leftX : candA.rightX;
		const cy = side === 0 ? candA.leftY : candA.rightY;
		cx[moved] = best.x;
		cy[moved] = best.y;
		const reason = this.validateCand(reachA, candA, same && split) ||
			(same ? '' : this.validateCand(reachB, candB || reachB, split));
		if (reason) {
			out.reason = 'rejected-' + reason;
			return out;
		}
		this.applyWeld(reachA, reachB, candA, candB, side, station, moved, best, split);
		out.applied = true;
		out.reason = 'ok';
		out.snapped = !split;
		out.split = split;
		return out;
	},

	// one weld per restart: splits shift every downstream index, so the scan begins again
	weldPass(tolerance) {
		let total = 0;
		const list = this.current ? this.current.reaches : [];
		for (let guard = 0; guard < 32; guard++) {
			let applied = false;
			scan:
			for (let r = 0; r < list.length; r++) {
				const n = list[r].n;
				for (let side = 0; side < 2; side++) {
					for (let station = 1; station < n - 1; station++) {
						if (!this.weld(r, side, station, tolerance).applied) continue;
						total++;
						applied = true;
						break scan;
					}
				}
			}
			if (!applied) break;
		}
		return total;
	},

	// shared Q and sediment contracts on the paired sections; banks stay fixed until erosion lands
	step(map, dt, options) {
		const opts = options || WATER.defaults;
		const out = this.stepResult;
		out.exported = 0;
		out.input = 0;
		out.recycled = 0;
		const list = this.current ? this.current.reaches : [];
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			const samples = reach.samples;
			if (!samples || samples.length < 2) continue;
			RIVER.refresh(map, reach, reach.routeQ !== undefined);
			if (!WATER.advectFlow(reach, dt)) LAW.updateReach(reach);
			const exported = WATER.advectReach(reach, dt);
			reach.lastExport = exported;
			out.input += WATER.sourceInput(reach, dt, opts.recycle, this.ledger);
			if (opts.recycle) {
				const feedOut = this.feedOut;
				feedOut.recycled = 0;
				WATER.feedSources(reach, exported, feedOut, this.ledger);
				out.recycled += feedOut.recycled;
				this.ledger.recycled += feedOut.recycled;
			} else {
				this.ledger.exported += exported;
			}
			out.exported += exported;
		}
		return out;
	},

	resetLedger() {
		const L = this.ledger;
		L.load0 = 0;
		const list = this.current ? this.current.reaches : [];
		for (let r = 0; r < list.length; r++) {
			const samples = list[r].samples;
			if (!samples) continue;
			for (let i = 0; i < samples.length; i++) L.load0 += samples[i].load;
		}
		L.input = 0;
		L.exported = 0;
		L.recycled = 0;
		L.pending = 0;
		return L;
	},

	seed(river, fraction) {
		const source = river && river.reaches;
		if (!source || !source.length) {
			this.current = null;
			this.resetLedger();
			return null;
		}
		const reaches = [];
		const spacing = RIVER.SAMPLE_SPACING;
		for (let r = 0; r < source.length; r++) {
			const from = source[r];
			const samples = from.samples;
			const n = samples.length;
			if (n < 2) continue;
			const leftX = new Float64Array(n);
			const leftY = new Float64Array(n);
			const rightX = new Float64Array(n);
			const rightY = new Float64Array(n);
			const wets = new Float64Array(n);
			for (let i = 0; i < n; i++) {
				const s = samples[i];
				// wet width is hydraulic state; a dry curve keeps zero wet width but still
				// seeds a visible corridor so it renders and welds as real geometry
				wets[i] = s.w > 0 ? s.w : 0;
				const half = (wets[i] || this.DRY_WIDTH) * 0.5;
				leftX[i] = s.x - s.nx * half;
				leftY[i] = s.y - s.ny * half;
				rightX[i] = s.x + s.nx * half;
				rightY[i] = s.y + s.ny * half;
			}
			const pair = this.resamplePair(leftX, leftY, rightX, rightY, spacing, wets);
			// one bad source curve must not poison the seed: a zero-arc or self-crossing
			// loop is dropped and the remaining curves commit fresh, never stale
			if (!(pair.length > 1e-12) || this.crosses(pair)) continue;
			pair.id = from.id;
			pair.discharge = from.discharge === undefined ? RIVER.DISCHARGE : from.discharge;
			pair.roughness = from.roughness === undefined ? RIVER.ROUGHNESS : from.roughness;
			pair.closed = false;
			pair.qSeeded = false;
			pair.idL = new Int32Array(pair.n);
			pair.idR = new Int32Array(pair.n);
			pair.samples = new Array(pair.n);
			for (let i = 0; i < pair.n; i++) {
				pair.idL[i] = this.nextId++;
				pair.idR[i] = this.nextId++;
				const section = RIVER.section(
					(pair.leftX[i] + pair.rightX[i]) * 0.5,
					(pair.leftY[i] + pair.rightY[i]) * 0.5);
				section.w = pair.wets[i];
				section.wRef = pair.wets[i];
				section.wExcess = 0;
				section.q = pair.discharge;
				section.qBase = pair.discharge;
				section.qRef = pair.discharge;
				section.load = 0;
				pair.samples[i] = section;
			}
			CURVE.measureSpacing(pair.samples);
			reaches.push(pair);
		}
		const candidate = { reaches };
		if (!this.commit(candidate)) return this.current;
		WATER.seedSediment(this.current, fraction);
		this.resetLedger();
		return this.current;
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
