// owns: explicit two-bank geometry, paired medial resampling, contact welds and the shore step
// edit for: bank sampling, weld transactions, endpoint snapping, shore flow step

const SHORE = {
	current: null,
	facesDirty: true,
	// node ids are born once per geometry and retire only when a merge consumes them
	nextId: 0,
	// contact distance in cells: below it a node rests on a foreign edge instead of passing it
	WELD: 0.5,
	// seed corridor for a dry source curve: above the weld tolerance so it cannot mass-contact itself
	DRY_WIDTH: 1,
	// shore-owned ledger: terrain cut/fill joins the shared mass invariant through
	// the eroded/deposited terms booked by the transactional bank step
	ledger: { load0: 0, input: 0, exported: 0, recycled: 0, pending: 0, eroded: 0, deposited: 0 },
	stepResult: { exported: 0, input: 0, recycled: 0, eroded: 0, deposited: 0, rejected: 0, faces: 0, junctionQ: 0 },
	feedOut: { recycled: 0 },
	weldResult: { applied: false, reason: '', snapped: false, split: false },
	proj: { t: 0, x: 0, y: 0, endpoint: false },
	best: { r: 0, side: 0, j: 0, t: 0, x: 0, y: 0, endpoint: false, dist: 0 },
	lerpFields: ['q', 'qBase', 'qRef', 'w', 'wRef', 'wExcess', 'wl', 'slope', 'slopeRef', 'speed'],
	// per-attempt amounts of the bank transaction; grown with the reach, never reallocated per step
	sim: { mat: null, dep: null, dwL: null, dwR: null, dnL: null, dnR: null },
	shadow: null,
	candGeom: null,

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
		this.facesDirty = true;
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
		// a snap whose mover already shares the target id is topology-complete: re-applying
		// it would spin the pass guard while ids and geometry stay put
		if (!split) {
			const edgeIds = best.side === 0 ? reachB.idL : reachB.idR;
			if (edgeIds && ids[station] === edgeIds[best.t === 0 ? best.j : best.j + 1]) {
				out.reason = 'unchanged';
				return out;
			}
		}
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

	// Fable's length adaptation on the paired grid: a bank span outside [0.5, 1.5] x
	// SAMPLE_SPACING splits at a bounded four-point midpoint or folds a station away —
	// never re-splitting an edge this pass created (split and fold would chase each
	// other), never an endpoint or a shared junction node, and never a fold that would
	// leave either bank's chord over the long bound
	spacingPass() {
		const list = this.current ? this.current.reaches : [];
		let total = 0;
		for (let r = 0; r < list.length; r++) total += this.spaceReach(list[r]);
		return total;
	},

	spaceReach(reach) {
		if (!reach.idL || !reach.idR || !reach.samples || reach.n < 3) return 0;
		const lo = RIVER.SAMPLE_SPACING * 0.5;
		const hi = RIVER.SAMPLE_SPACING * 1.5;
		const cap = reach.n * 4 + 64;
		let ops = 0;
		let i = 0;
		while (i + 1 < reach.n && ops < cap) {
			const l = this.bankSpan(reach.leftX, reach.leftY, i);
			const r = this.bankSpan(reach.rightX, reach.rightY, i);
			if (Math.max(l, r) > hi) {
				// both edges the split creates are stepped over: they may split only next pass
				if (this.spaceSplit(reach, i)) ops++;
				i += 2;
			} else if (Math.min(l, r) < lo) {
				// the cursor never moves backwards: a merge left behind by an earlier fold
				// waits for the next pass, and edges this pass created stay behind it
				if (this.spaceFold(reach, i)) ops++;
				else i++;
			} else i++;
		}
		return ops;
	},

	bankSpan(xs, ys, i) {
		return Math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i]);
	},

	spacingMids: { x: 0, y: 0 },

	// the same bounded four-point midpoint RIVER.splitSpan uses, applied to one bank:
	// midpoint plus ((p_i - p_prev) + (p_next - p_i+1)) / 16, clamped to 0.2 x the span
	// so a split never jumps off the bank
	bankMid(xs, ys, i) {
		const n = xs.length;
		const ax = xs[i];
		const ay = ys[i];
		const sx = xs[i + 1] - ax;
		const sy = ys[i + 1] - ay;
		let ox = ((i > 0 ? ax - xs[i - 1] : sx) + (i + 2 < n ? xs[i + 1] - xs[i + 2] : -sx)) / 16;
		let oy = ((i > 0 ? ay - ys[i - 1] : sy) + (i + 2 < n ? ys[i + 1] - ys[i + 2] : -sy)) / 16;
		const limit = 0.2 * Math.hypot(sx, sy);
		const off = Math.hypot(ox, oy);
		if (off > limit) {
			ox *= limit / off;
			oy *= limit / off;
		}
		this.spacingMids.x = ax + sx * 0.5 + ox;
		this.spacingMids.y = ay + sy * 0.5 + oy;
		return this.spacingMids;
	},

	// clone banks, ids and the section array for a validate-then-commit topology op
	spaceClone(reach) {
		return {
			leftX: Float64Array.from(reach.leftX),
			leftY: Float64Array.from(reach.leftY),
			rightX: Float64Array.from(reach.rightX),
			rightY: Float64Array.from(reach.rightY),
			idL: Int32Array.from(reach.idL),
			idR: Int32Array.from(reach.idR),
			samples: reach.samples.slice(),
			n: reach.n,
		};
	},

	// paired-array structure and the pinned source/map-exit cross-sections: the base
	// candidate check both topology passes share
	candOk(original, cand) {
		if (cand.leftX.length !== cand.rightX.length || cand.leftX.length !== cand.samples.length) return false;
		if (cand.n !== cand.leftX.length || cand.n < 3) return false;
		if (cand.idL.length !== cand.n || cand.idR.length !== cand.n) return false;
		const last = cand.n - 1;
		const end = original.n - 1;
		return cand.leftX[0] === original.leftX[0] && cand.leftY[0] === original.leftY[0] &&
			cand.rightX[0] === original.rightX[0] && cand.rightY[0] === original.rightY[0] &&
			cand.leftX[last] === original.leftX[end] && cand.leftY[last] === original.leftY[end] &&
			cand.rightX[last] === original.rightX[end] && cand.rightY[last] === original.rightY[end];
	},

	spacingOk(original, cand) {
		if (!this.candOk(original, cand)) return false;
		return !this.crosses(cand);
	},

	applySpace(reach, cand) {
		this.applyGeometry(reach, cand);
		reach.idL = cand.idL;
		reach.idR = cand.idR;
		reach.samples = cand.samples;
	},

	spaceSplit(reach, i) {
		const cand = this.spaceClone(reach);
		const a = cand.samples[i];
		const b = cand.samples[i + 1];
		const la = a.load;
		const lb = b.load;
		const l = this.bankMid(cand.leftX, cand.leftY, i);
		const lx = l.x;
		const ly = l.y;
		const r = this.bankMid(cand.rightX, cand.rightY, i);
		const rx = r.x;
		const ry = r.y;
		const n = cand.n;
		const leftX = new Float64Array(n + 1);
		const leftY = new Float64Array(n + 1);
		const rightX = new Float64Array(n + 1);
		const rightY = new Float64Array(n + 1);
		leftX.set(cand.leftX.subarray(0, i + 1));
		leftY.set(cand.leftY.subarray(0, i + 1));
		leftX.set(cand.leftX.subarray(i + 1), i + 2);
		leftY.set(cand.leftY.subarray(i + 1), i + 2);
		rightX.set(cand.rightX.subarray(0, i + 1));
		rightY.set(cand.rightY.subarray(0, i + 1));
		rightX.set(cand.rightX.subarray(i + 1), i + 2);
		rightY.set(cand.rightY.subarray(i + 1), i + 2);
		leftX[i + 1] = lx;
		leftY[i + 1] = ly;
		rightX[i + 1] = rx;
		rightY[i + 1] = ry;
		cand.leftX = leftX;
		cand.leftY = leftY;
		cand.rightX = rightX;
		cand.rightY = rightY;
		cand.idL = this.growIds(cand.idL, i + 1);
		cand.idR = this.growIds(cand.idR, i + 1);
		cand.idL[i + 1] = this.nextId++;
		cand.idR[i + 1] = this.nextId++;
		RIVER.splitSpan(cand.samples, i);
		cand.n = n + 1;
		if (!this.spacingOk(reach, cand)) {
			a.load = la;
			b.load = lb;
			return false;
		}
		this.applySpace(reach, cand);
		return true;
	},

	spanAcross(xs, ys, a, b) {
		return Math.hypot(xs[b] - xs[a], ys[b] - ys[a]);
	},

	// a station whose node id appears anywhere else in the shore set is a junction node:
	// length adaptation may not consume it — the protection RIVER.foldable gives joints
	sharedNode(reach, k) {
		return this.idShared(reach.idL[k], reach, 0, k) || this.idShared(reach.idR[k], reach, 1, k);
	},

	idShared(id, skipReach, skipSide, skipStation) {
		const list = this.current ? this.current.reaches : [];
		for (let r = 0; r < list.length; r++) {
			const other = list[r];
			if (!other.idL) continue;
			for (let side = 0; side < 2; side++) {
				const ids = side === 0 ? other.idL : other.idR;
				for (let i = 0; i < ids.length; i++) {
					if (ids[i] !== id) continue;
					if (other === skipReach && side === skipSide && i === skipStation) continue;
					return true;
				}
			}
		}
		return false;
	},

	omitStation(cand, at, count) {
		const n = cand.n;
		const keep = n - count;
		const leftX = new Float64Array(keep);
		const leftY = new Float64Array(keep);
		const rightX = new Float64Array(keep);
		const rightY = new Float64Array(keep);
		leftX.set(cand.leftX.subarray(0, at));
		leftY.set(cand.leftY.subarray(0, at));
		leftX.set(cand.leftX.subarray(at + count), at);
		leftY.set(cand.leftY.subarray(at + count), at);
		rightX.set(cand.rightX.subarray(0, at));
		rightY.set(cand.rightY.subarray(0, at));
		rightX.set(cand.rightX.subarray(at + count), at);
		rightY.set(cand.rightY.subarray(at + count), at);
		cand.leftX = leftX;
		cand.leftY = leftY;
		cand.rightX = rightX;
		cand.rightY = rightY;
		const idL = new Int32Array(keep);
		const idR = new Int32Array(keep);
		idL.set(cand.idL.subarray(0, at));
		idL.set(cand.idL.subarray(at + count), at);
		idR.set(cand.idR.subarray(0, at));
		idR.set(cand.idR.subarray(at + count), at);
		cand.idL = idL;
		cand.idR = idR;
		cand.n = keep;
	},

	// fold one station of a short span away: never an endpoint or a shared junction node,
	// never a merge whose chord would leave either bank over the long bound (a fold and a
	// split would then chase each other), and when the survivors already share a node id
	// the pair fuses instead — the surviving side labels and position carry the shared node
	spaceFold(reach, i) {
		const n = reach.n;
		if (n < 3 || i + 1 >= n) return false;
		const hi = RIVER.SAMPLE_SPACING * 1.5;
		let drop = -1;
		let bestSpan = Infinity;
		let bestTurn = Infinity;
		for (let k = i; k <= i + 1; k++) {
			if (this.sharedNode(reach, k)) continue;
			const turn = RIVER.foldable(reach.samples, k);
			if (turn < 0) continue;
			const ml = this.spanAcross(reach.leftX, reach.leftY, k - 1, k + 1);
			const mr = this.spanAcross(reach.rightX, reach.rightY, k - 1, k + 1);
			if (!(ml >= 0) || !(mr >= 0) || ml > hi || mr > hi) continue;
			const merged = ml > mr ? ml : mr;
			if (merged < bestSpan - 1e-9 || (merged <= bestSpan + 1e-9 && turn < bestTurn)) {
				drop = k;
				bestSpan = merged;
				bestTurn = turn;
			}
		}
		if (drop < 0) return false;
		const fuse = reach.idL[drop - 1] === reach.idL[drop + 1] || reach.idR[drop - 1] === reach.idR[drop + 1];
		if (fuse && drop + 1 >= n - 1) return false;
		const cand = this.spaceClone(reach);
		this.omitStation(cand, drop, fuse ? 2 : 1);
		cand.samples.splice(drop, 1);
		if (fuse) cand.samples.splice(drop, 1);
		if (!this.spacingOk(reach, cand)) return false;
		// the load leaves with the consumed stations, split by arc ratio across the survivors
		RIVER.dropStation(reach.samples, drop);
		if (fuse) RIVER.dropStation(reach.samples, drop);
		this.applySpace(reach, cand);
		return true;
	},

	// segment-crossing sweep scratch: pooled segment arrays, a bucket grid of pooled
	// index lists, the per-pass skip set and one reusable hit record
	sweepCap: 0,
	sweepX1: new Float64Array(0),
	sweepY1: new Float64Array(0),
	sweepX2: new Float64Array(0),
	sweepY2: new Float64Array(0),
	sweepR: new Int32Array(0),
	sweepS: new Int32Array(0),
	sweepJ: new Int32Array(0),
	sweepIdA: new Int32Array(0),
	sweepIdB: new Int32Array(0),
	sweepBuckets: new Map(),
	sweepPool: [],
	sweepSkip: new Set(),
	sweepHit: { r1: 0, s1: 0, j1: 0, t1: 0, r2: 0, s2: 0, j2: 0, t2: 0, x: 0, y: 0, key: '' },

	ensureSweep(count) {
		if (this.sweepCap >= count) return;
		let cap = this.sweepCap || 512;
		while (cap < count) cap *= 2;
		this.sweepX1 = new Float64Array(cap);
		this.sweepY1 = new Float64Array(cap);
		this.sweepX2 = new Float64Array(cap);
		this.sweepY2 = new Float64Array(cap);
		this.sweepR = new Int32Array(cap);
		this.sweepS = new Int32Array(cap);
		this.sweepJ = new Int32Array(cap);
		this.sweepIdA = new Int32Array(cap);
		this.sweepIdB = new Int32Array(cap);
		this.sweepMouth = new Uint8Array(cap);
		this.sweepCap = cap;
	},

	// the crossing sweep: a spatial grid of buckets around every bank segment finds proper
	// crossings — pairs sharing a node and wall-to-wall contact are skipped, endpoint hits
	// belong to the node-on-edge weld — then both edges split at the intersection and the
	// two new nodes merge into one shared id: a crossing becomes a junction, not an overpass
	sweepPass() {
		const list = this.current ? this.current.reaches : [];
		const skip = this.sweepSkip;
		skip.clear();
		let total = 0;
		for (let guard = 0; guard < 64; guard++) {
			const hit = this.findCrossing(list);
			if (!hit) break;
			const done = hit.m1 || hit.m2
				? this.resolveMouth(list, hit)
				: this.resolveCrossing(list, hit);
			if (done) total++;
			else skip.add(hit.key);
		}
		return total;
	},

	findCrossing(list) {
		let count = 0;
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (!reach.idL || !reach.idR || !reach.samples || reach.n < 2) continue;
			this.ensureSweep(count + 2 * (reach.n - 1) + 2);
			for (let side = 0; side < 2; side++) {
				const xs = side === 0 ? reach.leftX : reach.rightX;
				const ys = side === 0 ? reach.leftY : reach.rightY;
				const ids = side === 0 ? reach.idL : reach.idR;
				for (let j = 0; j < reach.n - 1; j++) {
					this.sweepX1[count] = xs[j];
					this.sweepY1[count] = ys[j];
					this.sweepX2[count] = xs[j + 1];
					this.sweepY2[count] = ys[j + 1];
					this.sweepR[count] = r;
					this.sweepS[count] = side;
					this.sweepJ[count] = j;
					this.sweepMouth[count] = 0;
					this.sweepIdA[count] = ids[j];
					this.sweepIdB[count] = ids[j + 1];
					count++;
				}
			}
			// mouth chords join the polygon: a cross-reach contact through a mouth is
			// invisible unless the sweep scans them like any other edge
			this.sweepX1[count] = reach.rightX[0];
			this.sweepY1[count] = reach.rightY[0];
			this.sweepX2[count] = reach.leftX[0];
			this.sweepY2[count] = reach.leftY[0];
			this.sweepR[count] = r;
			this.sweepS[count] = 0;
			this.sweepJ[count] = 0;
			this.sweepMouth[count] = 1;
			this.sweepIdA[count] = reach.idR[0];
			this.sweepIdB[count] = reach.idL[0];
			count++;
			this.sweepX1[count] = reach.leftX[reach.n - 1];
			this.sweepY1[count] = reach.leftY[reach.n - 1];
			this.sweepX2[count] = reach.rightX[reach.n - 1];
			this.sweepY2[count] = reach.rightY[reach.n - 1];
			this.sweepR[count] = r;
			this.sweepS[count] = 0;
			this.sweepJ[count] = reach.n - 1;
			this.sweepMouth[count] = 1;
			this.sweepIdA[count] = reach.idL[reach.n - 1];
			this.sweepIdB[count] = reach.idR[reach.n - 1];
			count++;
		}
		const cell = RIVER.SAMPLE_SPACING * 2;
		const buckets = this.sweepBuckets;
		const pool = this.sweepPool;
		buckets.forEach((arr) => {
			arr.length = 0;
			pool.push(arr);
		});
		buckets.clear();
		for (let i = 0; i < count; i++) {
			const cx0 = Math.floor(Math.min(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy0 = Math.floor(Math.min(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			const cx1 = Math.floor(Math.max(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy1 = Math.floor(Math.max(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			for (let cy = cy0; cy <= cy1; cy++) {
				for (let cx = cx0; cx <= cx1; cx++) {
					const key = cy * 1024 + cx;
					let arr = buckets.get(key);
					if (!arr) {
						arr = pool.pop() || [];
						buckets.set(key, arr);
					}
					arr.push(i);
				}
			}
		}
		const hit = this.sweepHit;
		for (let i = 0; i < count; i++) {
			const cx0 = Math.floor(Math.min(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy0 = Math.floor(Math.min(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			const cx1 = Math.floor(Math.max(this.sweepX1[i], this.sweepX2[i]) / cell) + 16;
			const cy1 = Math.floor(Math.max(this.sweepY1[i], this.sweepY2[i]) / cell) + 16;
			for (let cy = cy0; cy <= cy1; cy++) {
				for (let cx = cx0; cx <= cx1; cx++) {
					const arr = buckets.get(cy * 1024 + cx);
					if (!arr) continue;
					for (let n = 0; n < arr.length; n++) {
						const j = arr[n];
						if (j <= i) continue;
						const aA = this.sweepIdA[i];
						const aB = this.sweepIdB[i];
						const bA = this.sweepIdA[j];
						const bB = this.sweepIdB[j];
						const ax = this.sweepX1[i];
						const ay = this.sweepY1[i];
						const px = this.sweepX2[i] - ax;
						const py = this.sweepY2[i] - ay;
						const cx2 = this.sweepX1[j];
						const cy2 = this.sweepY1[j];
						const qx = this.sweepX2[j] - cx2;
						const qy = this.sweepY2[j] - cy2;
						const d = px * qy - py * qx;
						// parallel segments are wall-to-wall contact, not a crossing
						if (!(Math.abs(d) > 1e-12)) continue;
						const ex = cx2 - ax;
						const ey = cy2 - ay;
						const t = (ex * qy - ey * qx) / d;
						if (!(t > 1e-9 && t < 1 - 1e-9)) continue;
						const u = (ex * py - ey * px) / d;
						if (!(u > 1e-9 && u < 1 - 1e-9)) continue;
						const k1 = aA < aB ? aA + '_' + aB : aB + '_' + aA;
						const k2 = bA < bB ? bA + '_' + bB : bB + '_' + bA;
						const key = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1;
						if (this.sweepSkip.has(key)) continue;
					hit.r1 = this.sweepR[i];
					hit.s1 = this.sweepS[i];
					hit.j1 = this.sweepJ[i];
					hit.t1 = t;
					hit.m1 = this.sweepMouth[i] === 1;
					hit.r2 = this.sweepR[j];
					hit.s2 = this.sweepS[j];
					hit.j2 = this.sweepJ[j];
					hit.t2 = u;
					hit.m2 = this.sweepMouth[j] === 1;
					hit.x = ax + px * t;
					hit.y = ay + py * t;
					hit.key = key;
					return hit;
					}
				}
			}
		}
		return null;
	},

	// both edges split at the intersection and the fresh nodes share one junction id;
	// a same-reach pair is frame-adjusted because the first insert shifts the paired grid
	// the second one lands in. A split only subdivides edges in place, so the crossing set
	// is invariant — candidates are checked for structure and pinned ends, not for crossings,
	// which would deadlock a loop that still crosses somewhere else.
	resolveCrossing(list, hit) {
		const reachA = list[hit.r1];
		const reachB = list[hit.r2];
		if (!reachA || !reachB || !reachA.idL || !reachB.idL) return false;
		const same = reachA === reachB;
		const candA = this.spaceClone(reachA);
		const candB = same ? candA : this.spaceClone(reachB);
		this.insertStation(candA, hit.s1, hit.j1, hit.t1, hit.x, hit.y);
		let s2 = hit.s2;
		let j2 = hit.j2;
		let u2 = hit.t2;
		if (same) {
			if (s2 !== hit.s1 && j2 === hit.j1) {
				// both crossings sit on the same span: the first split subdivides the
				// second's edge, so re-express its parameter on the surviving halves
				if (u2 > hit.t1) {
					j2++;
					u2 = (u2 - hit.t1) / (1 - hit.t1);
				} else {
					u2 = u2 / hit.t1;
				}
			} else if (j2 > hit.j1) {
				j2++;
			}
		}
		const p1 = hit.j1 + 1;
		const p2 = j2 + 1;
		this.insertStation(candB, s2, j2, u2, hit.x, hit.y);
		const fresh1 = this.sectionLerp(reachA.samples[hit.j1], reachA.samples[hit.j1 + 1], hit.t1);
		candA.samples.splice(p1, 0, fresh1);
		const fresh2 = this.sectionLerp(reachB.samples[hit.j2], reachB.samples[hit.j2 + 1], hit.t2);
		candB.samples.splice(p2, 0, fresh2);
		const pos1 = same && p2 <= p1 ? p1 + 1 : p1;
		fresh1.x = (candA.leftX[pos1] + candA.rightX[pos1]) * 0.5;
		fresh1.y = (candA.leftY[pos1] + candA.rightY[pos1]) * 0.5;
		fresh2.x = (candB.leftX[p2] + candB.rightX[p2]) * 0.5;
		fresh2.y = (candB.leftY[p2] + candB.rightY[p2]) * 0.5;
		candA.idL = this.growIds(candA.idL, p1);
		candA.idR = this.growIds(candA.idR, p1);
		if (same) {
			candA.idL = this.growIds(candA.idL, p2);
			candA.idR = this.growIds(candA.idR, p2);
		} else {
			candB.idL = this.growIds(candB.idL, p2);
			candB.idR = this.growIds(candB.idR, p2);
		}
		if (!this.candOk(reachA, candA)) return false;
		if (!same && !this.candOk(reachB, candB)) return false;
		const junction = this.nextId++;
		const aCross = hit.s1 === 0 ? candA.idL : candA.idR;
		const aOther = hit.s1 === 0 ? candA.idR : candA.idL;
		aCross[pos1] = junction;
		aOther[pos1] = this.nextId++;
		const bReach = same ? candA : candB;
		const bCross = hit.s2 === 0 ? bReach.idL : bReach.idR;
		const bOther = hit.s2 === 0 ? bReach.idR : bReach.idL;
		bCross[p2] = junction;
		bOther[p2] = this.nextId++;
		this.applySpace(reachA, candA);
		if (!same) this.applySpace(reachB, candB);
		return true;
	},

	// a mouth chord is a fixed cross-section with no station to split, so only the
	// bank side takes the new station: its node lands on the mouth and the overpass
	// becomes a contact the weld can later share
	resolveMouth(list, hit) {
		if (hit.m1 && hit.m2) return false;
		const fromFirst = !!hit.m1;
		const reach = list[fromFirst ? hit.r2 : hit.r1];
		const side = fromFirst ? hit.s2 : hit.s1;
		const j = fromFirst ? hit.j2 : hit.j1;
		const t = fromFirst ? hit.t2 : hit.t1;
		if (!reach || !reach.idL || !reach.idR || !reach.samples) return false;
		const cand = this.spaceClone(reach);
		this.insertStation(cand, side, j, t, hit.x, hit.y);
		const fresh = this.sectionLerp(reach.samples[j], reach.samples[j + 1], t);
		cand.samples.splice(j + 1, 0, fresh);
		fresh.x = (cand.leftX[j + 1] + cand.rightX[j + 1]) * 0.5;
		fresh.y = (cand.leftY[j + 1] + cand.rightY[j + 1]) * 0.5;
		cand.idL = this.growIds(cand.idL, j + 1);
		cand.idR = this.growIds(cand.idR, j + 1);
		if (!this.candOk(reach, cand)) return false;
		this.applySpace(reach, cand);
		return true;
	},

	// shared Q and sediment contracts on the paired sections; each reach's bank evolution is
	// a transaction, junction faces route the shared Q between welded reaches, the weld pass
	// reconciles the contacts every move can create, the length pass keeps every bank span
	// inside [min, max], and the crossing sweep turns strict crossings into shared junctions
	step(map, dt, options) {
		const opts = options || WATER.defaults;
		const out = this.stepResult;
		out.exported = 0;
		out.input = 0;
		out.recycled = 0;
		out.eroded = 0;
		out.deposited = 0;
		out.rejected = 0;
		out.faces = 0;
		out.junctionQ = 0;
		const list = this.current ? this.current.reaches : [];
		// junction dips are re-derived every step, so the waterline refresh sees clean qBase
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			if (reach.routeDips) reach.routeDips.length = 0;
			const samples = reach.samples;
			if (!samples || samples.length < 2) continue;
			RIVER.refresh(map, reach, reach.routeQ !== undefined);
		}
		if (this.facesDirty) {
			SHOREFACES.extract(list, this.nextId, this.WELD);
			this.facesDirty = false;
		}
		const flux = SHOREFACES.route(list, this.WELD);
		out.faces = flux.faces;
		out.junctionQ = flux.q;
		for (let r = 0; r < list.length; r++) {
			const reach = list[r];
			const samples = reach.samples;
			if (!samples || samples.length < 2) continue;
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
			this.evolveBanks(map, reach, dt, opts, out);
		}
		this.weldPass(this.WELD);
		this.spacingPass();
		this.sweepPass();
		return out;
	},

	ensureSim(n) {
		const sim = this.sim;
		if (!sim.mat || sim.mat.length < n) {
			sim.mat = new Float64Array(n);
			sim.dep = new Float64Array(n);
			sim.dwL = new Float64Array(n);
			sim.dwR = new Float64Array(n);
			sim.dnL = new Float64Array(n);
			sim.dnR = new Float64Array(n);
		}
		return sim;
	},

	// terrain shadow: heights and reserve swap to copies so a refused candidate never
	// leaves a carve or fill behind on the real map
	ensureShadow(map) {
		const size = map.heights.length;
		let sh = this.shadow;
		if (!sh || sh.heights.length !== size) {
			sh = this.shadow = { heights: new Float32Array(size), reserve: new Float32Array(size) };
		}
		return sh;
	},

	anyDelta(n) {
		const sim = this.sim;
		for (let i = 0; i < n; i++) {
			if (sim.mat[i] || sim.dep[i] || sim.dnL[i] || sim.dnR[i] || sim.dwL[i] || sim.dwR[i]) return true;
		}
		return false;
	},

	// one erosion+deposition pass over the paired sections against whatever terrain is
	// installed on the map: per-section amounts land in the sim scratch, never on the
	// reach, so every gain attempt starts from identical inputs
	simulate(map, reach, dnMax, step, opts, depositRate, gains, gain) {
		const samples = reach.samples;
		const n = samples.length;
		const sim = this.ensureSim(n);
		sim.mat.fill(0);
		sim.dep.fill(0);
		sim.dwL.fill(0);
		sim.dwR.fill(0);
		sim.dnL.fill(0);
		sim.dnR.fill(0);
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			const drives = WATER.erosionDrives(sample, i, samples, gains, step, WATER.driveOut);
			let mat = 0;
			for (let side = 0; side < 2; side++) {
				const drive = side === 0 ? drives.driveL : drives.driveR;
				if (!(drive > 0)) continue;
				const bendSide = (side === 0 ? drives.kappa < 0 : drives.kappa > 0) ? drives.bendDrive : 0;
				const share = bendSide / drive;
				const fp = (side === 0 ? sample.fpOutL : sample.fpOutR) || sample.fp;
				const p = WATER.proposeSection(map, fp, sample.wl, sample.kappa, sample.speed, dnMax, step,
					opts.validate, sample, drive, drives.referenceCost);
				if (!(p.dn > 0)) continue;
				const dn = p.dn * gain;
				const carved = WATER.carveSection(map, fp, sample.wl, dn);
				mat += carved.material;
				// only the visible cut widens the corridor; a virtual carve under the waterline does not
				const volume = drives.referenceCost > 0 ? carved.visible / drives.referenceCost : 0;
				if (side === 0) {
					sim.dwL[i] += volume;
					sim.dnL[i] += dn * share;
				} else {
					sim.dwR[i] += volume;
					sim.dnR[i] += dn * share;
				}
			}
			sim.mat[i] = mat;
			// the deposit intent reads the post-erosion load exactly like the shared step;
			// the augmentation rolls back below so a refused transaction leaves load untouched
			sample.load += mat;
		}
		for (let i = 0; i < n; i++) {
			const sample = samples[i];
			const pick = WATER.innerFootprints(sample, WATER.branch);
			const weights = WATER.branchWeights;
			const total = WATER.depositIntent(sample, i, samples, step, depositRate, WATER.intentOut).total;
			if (total > 0) {
				let shrinkL = 0;
				let shrinkR = 0;
				for (let b = 0; b < 2; b++) {
					const fp = pick[b];
					const budget = total * weights[b] * gain;
					if (!fp || !(budget > 0)) continue;
					const res = WATER.depositResult;
					res.spent = 0;
					res.cells = 0;
					WATER.depositFootprint(map, sample, fp, budget, dnMax, res);
					if (!(res.spent > 0)) continue;
					sim.dep[i] += res.spent;
					const shrink = sample.ds > 0 && sample.d > 0 ? res.spent / (sample.d * sample.ds) : 0;
					if (fp === sample.fpInL) shrinkL += shrink;
					else if (fp === sample.fpInR) shrinkR += shrink;
				}
				sim.dwL[i] -= shrinkL;
				sim.dwR[i] -= shrinkR;
				const asymmetry = Math.abs(weights[0] - weights[1]);
				const center = (shrinkL - shrinkR) * asymmetry * 0.5;
				sim.dnL[i] -= center;
				sim.dnR[i] += center;
			}
			sample.load -= sim.mat[i];
		}
		return sim;
	},

	candidateFor(reach) {
		const n = reach.n;
		let c = this.candGeom;
		if (!c || c.leftX.length !== n) {
			c = this.candGeom = {
				leftX: new Float64Array(n),
				leftY: new Float64Array(n),
				rightX: new Float64Array(n),
				rightY: new Float64Array(n),
				n,
			};
		}
		c.n = n;
		c.leftX.set(reach.leftX.subarray(0, n));
		c.leftY.set(reach.leftY.subarray(0, n));
		c.rightX.set(reach.rightX.subarray(0, n));
		c.rightY.set(reach.rightY.subarray(0, n));
		return c;
	},

	// the candidate retreats each bank by its own side's cut/fill; an inverted
	// cross-section, a crossing or lost coverage rejects the whole gain
	candidateOk(reach) {
		const n = reach.n;
		if (!this.anyDelta(n)) return true;
		const cand = this.candidateFor(reach);
		const sim = this.sim;
		const samples = reach.samples;
		for (let i = 1; i < n - 1; i++) {
			const s = samples[i];
			const nx = s.nx;
			const ny = s.ny;
			const lx = reach.leftX[i] - nx * sim.dwR[i];
			const ly = reach.leftY[i] - ny * sim.dwR[i];
			const rx = reach.rightX[i] + nx * sim.dwL[i];
			const ry = reach.rightY[i] + ny * sim.dwL[i];
			// pair inversion: the cross-section must not pass through itself along its normal
			if ((rx - lx) * nx + (ry - ly) * ny < 0) return false;
			cand.leftX[i] = lx;
			cand.leftY[i] = ly;
			cand.rightX[i] = rx;
			cand.rightY[i] = ry;
		}
		return this.validateCand(reach, cand, false) === '';
	},

	commitSim(reach, out) {
		const samples = reach.samples;
		const n = reach.n;
		const sim = this.sim;
		const L = this.ledger;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			const mat = sim.mat[i];
			const dep = sim.dep[i];
			if (mat > 0) {
				s.load += mat;
				L.eroded += mat;
				out.eroded += mat;
			}
			if (dep > 0) {
				s.load -= dep;
				L.deposited += dep;
				out.deposited += dep;
			}
			s.dnL = sim.dnL[i];
			s.dnR = sim.dnR[i];
			s.dwL = sim.dwL[i];
			s.dwR = sim.dwR[i];
		}
	},

	// each bank applies its own side's net cut/fill along the section normal — the side's
	// `dw` booking (`dwL` on the +n bank, `dwR` on the −n bank) — so outer-bank erosion
	// retreats one bank and fill advances the other, migrating the loop instead of
	// widening it as a mirror image; endpoints stay pinned for source/exit coverage
	moveBanks(reach) {
		const samples = reach.samples;
		const n = reach.n;
		for (let i = 1; i < n - 1; i++) {
			const s = samples[i];
			const outPlus = s.dwL || 0;
			const outMinus = s.dwR || 0;
			if (!outPlus && !outMinus) continue;
			this.facesDirty = true;
			reach.leftX[i] -= s.nx * outMinus;
			reach.leftY[i] -= s.ny * outMinus;
			reach.rightX[i] += s.nx * outPlus;
			reach.rightY[i] += s.ny * outPlus;
			s.x = (reach.leftX[i] + reach.rightX[i]) * 0.5;
			s.y = (reach.leftY[i] + reach.rightY[i]) * 0.5;
		}
	},

	// transactional bank evolution: probe each halved gain against the terrain shadow,
	// then commit carve, fill, width and bank motion together at the accepted factor
	evolveBanks(map, reach, step, opts, out) {
		const samples = reach.samples;
		const n = samples.length;
		CURVE.updateCurvature(samples);
		CURVE.lagCurvature(samples);
		const gains = CURVE.bendGains(samples, WATER.gainScratch) || WATER.gainScratch;
		WATER.gainScratch = gains;
		LAW.updateReach(reach);
		const dnMax = opts.dnMax > 0 ? opts.dnMax : WATER.DN_MAX;
		const depositRate = opts.depositRate > 0 ? opts.depositRate : LAW.DEPOSIT_RATE;
		const shadow = this.ensureShadow(map);
		const realHeights = map.heights;
		const realReserve = map.reserve;
		let gain = 0;
		for (let attempt = 0; attempt < WATER.RETRIES; attempt++) {
			shadow.heights.set(realHeights);
			shadow.reserve.set(realReserve);
			map.heights = shadow.heights;
			map.reserve = shadow.reserve;
			this.simulate(map, reach, dnMax, step, opts, depositRate, gains, 1 / (1 << attempt));
			if (this.candidateOk(reach)) {
				gain = 1 / (1 << attempt);
				break;
			}
		}
		map.heights = realHeights;
		map.reserve = realReserve;
		if (!gain) {
			// a refused geometry step changes no sediment, ledger term or bank position
			for (let i = 0; i < n; i++) {
				const s = samples[i];
				s.dnL = 0;
				s.dnR = 0;
				s.dwL = 0;
				s.dwR = 0;
			}
			out.rejected++;
			return;
		}
		// the deterministic commit pass on the real terrain reproduces the validated amounts
		this.simulate(map, reach, dnMax, step, opts, depositRate, gains, gain);
		this.commitSim(reach, out);
		WATER.applyWidth(reach);
		LAW.updateReach(reach);
		this.moveBanks(reach);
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
		L.eroded = 0;
		L.deposited = 0;
		return L;
	},

	seed(river, fraction) {
		const source = river && river.reaches;
		this.facesDirty = true;
		if (!source || !source.length) {
			this.current = null;
			this.resetLedger();
			return null;
		}
		const reaches = [];
		const spacing = RIVER.SAMPLE_SPACING;
		for (let r = 0; r < source.length; r++) {
			const pair = this.expandCurve(source[r], spacing);
			if (pair) reaches.push(pair);
		}
		const candidate = { reaches };
		// a wide channel's offset curve crosses itself where a tight bend turns inside
		// the half-width: the topology passes run on the candidate so those pinches join
		// into shared nodes, and a curve no detector can clean drops per reach so one
		// bad curve never rejects the whole seed
		const prev = this.current;
		this.current = candidate;
		this.weldPass(this.WELD);
		this.spacingPass();
		this.sweepPass();
		this.current = prev;
		while (!this.commit(candidate)) {
			const bad = candidate.reaches.findIndex(rr => this.crosses(rr));
			if (bad < 0) break;
			candidate.reaches.splice(bad, 1);
		}
		if (this.current !== candidate) return this.current;
		WATER.seedSediment(this.current, fraction);
		this.resetLedger();
		return this.current;
	},

	expandCurve(from, spacing) {
		const samples = from.samples;
		const n = samples.length;
		if (n < 2) return null;
		const leftX = new Float64Array(n);
		const leftY = new Float64Array(n);
		const rightX = new Float64Array(n);
		const rightY = new Float64Array(n);
		const wets = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			// wet width is hydraulic state: sub-1e-9 residue is a dry curve — zero wet
			// width, but it still seeds a visible corridor that renders and welds
			wets[i] = s.w > 1e-9 ? s.w : 0;
			const half = (wets[i] || this.DRY_WIDTH) * 0.5;
			leftX[i] = s.x - s.nx * half;
			leftY[i] = s.y - s.ny * half;
			rightX[i] = s.x + s.nx * half;
			rightY[i] = s.y + s.ny * half;
		}
		const pair = this.resamplePair(leftX, leftY, rightX, rightY, spacing, wets);
		// a zero-arc curve has no corridor to seed and must not poison the rest
		if (!(pair.length > 1e-12)) return null;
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
		// closed or adjacent ends share the loop seam: copy the last cross-section
		// onto the first so the ends coincide instead of X-crossing where no pass
		// can split it — adjacency is one resample step, never id or reach identity
		const k = pair.n - 1;
		const gap = Math.hypot(
			(pair.leftX[0] + pair.rightX[0] - pair.leftX[k] - pair.rightX[k]) * 0.5,
			(pair.leftY[0] + pair.rightY[0] - pair.leftY[k] - pair.rightY[k]) * 0.5);
		const width = Math.hypot(pair.leftX[0] - pair.rightX[0], pair.leftY[0] - pair.rightY[0]);
		if (gap < width && (from.closed || gap < spacing)) {
			pair.leftX[0] = pair.leftX[k];
			pair.leftY[0] = pair.leftY[k];
			pair.rightX[0] = pair.rightX[k];
			pair.rightY[0] = pair.rightY[k];
			pair.samples[0].x = pair.samples[k].x;
			pair.samples[0].y = pair.samples[k].y;
		}
		CURVE.measureSpacing(pair.samples);
		return pair;
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
