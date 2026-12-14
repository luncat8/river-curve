// owns: river state, sources, reaches, Q feed, sediment ledger, reset and boot geometry
// edit for: source handling, advection entry, cutoffs, network wiring, reset determinism
const RIVER = {
	DS: 2,
	create(seed) {
		return {
			seed: seed,
			P: LAW.defaults(),
			map: MAP.create(seed, 0.1),
			sources: [],
			nextSourceId: 1,
			reaches: [],
			nextReachId: 1,
			time: 0,
			steps: 0,
			ledger: RIVER.emptyLedger(),
			initialTerrainSum: 0,
			_active: [],
			_activeQ: 0,
		};
	},
	emptyLedger() {
		return {
			qIn: 0, qOut: 0,
			sedInput: 0, eroded: 0, deposited: 0, exported: 0,
			recycled: 0, pending: 0, suspended: 0,
			terrainDelta: 0, residual: 0, drift: -1,
			rejected: 0, crossings: 0,
			wMean: 0, wExcess: 0, vMean: 0,
		};
	},
	reset(river) {
		const P = river.P;
		MAP.setNoiseAmp(river.map, P.noiseAmp);
		MAP.resetTerrain(river.map);
		MAP.setTilt(river.map, P.tilt);
		river.sources.length = 0;
		river.reaches.length = 0;
		river.nextSourceId = 1;
		river.nextReachId = 1;
		river.time = 0;
		river.steps = 0;
		const L = RIVER.emptyLedger();
		for (const k in L) river.ledger[k] = L[k];
		river.initialTerrainSum = MAP.sum(river.map);
		const map = river.map;
		RIVER.addSource(river, map.nx * 0.5, map.ny * 0.12, P.Q);
	},
	addSource(river, x, y, Q) {
		const src = { id: river.nextSourceId++, x: x, y: y, Q: Q, reachId: 0, stagedLoad: 0 };
		river.sources.push(src);
		const reach = RIVER.spawnReach(river, src);
		src.reachId = reach.id;
		RIVER.releasePending(river);
		return src;
	},
	// interior split: the shared station's load is partitioned once, never copied to both children
	splitReach(river, reach, index) {
		const c = reach.curve;
		const n = c.n;
		if (index <= 0 || index >= n - 1) return null;
		const child = {
			id: river.nextReachId++,
			ds: reach.ds,
			curve: CURVE.create(reach.ds, 512),
			spare: CURVE.create(reach.ds, 512),
			sourceId: 0,
			sourceQ: 0,
			sourceLoad: 0,
			exported: 0,
			sourceX: c.x[index],
			sourceY: c.y[index],
			mode: reach.mode,
		};
		WATER.ensureScratch(c.cap);
		const shared = c.load[index];
		const half = shared * 0.5;
		for (let i = index; i < n; i++) {
			CURVE.setPoint(child.curve, i - index, c.x[i], c.y[i], c.w[i], c.q[i], c.load[i]);
		}
		child.curve.n = n - index;
		for (let i = 0; i < child.curve.n; i++) child.curve.wRef[i] = c.wRef[index + i];
		child.curve.load[0] = half;
		child.curve.ds = reach.ds;
		CURVE.arcLength(child.curve);
		for (let i = index + 1; i < n; i++) c.load[i] = 0;
		c.load[index] = half;
		c.n = index + 1;
		CURVE.arcLength(c);
		river.reaches.push(child);
		return child;
	},
	// merge two reaches whose shared endpoint coincides; the shared station is counted once
	mergeReaches(river, a, b) {
		const ca = a.curve, cb = b.curve;
		const na = ca.n, nb = cb.n;
		if (na === 0 || nb === 0) return false;
		const dx = ca.x[na - 1] - cb.x[0], dy = ca.y[na - 1] - cb.y[0];
		if (dx * dx + dy * dy > 1e-6) return false;
		CURVE.ensureCap(ca, na + nb - 1);
		WATER.ensureScratch(ca.cap);
		const sharedLoad = ca.load[na - 1] + cb.load[0];
		for (let i = 1; i < nb; i++) {
			CURVE.setPoint(ca, na - 1 + i, cb.x[i], cb.y[i], cb.w[i], cb.q[i], cb.load[i]);
			ca.wRef[na - 1 + i] = cb.wRef[i];
		}
		ca.load[na - 1] = sharedLoad;
		ca.n = na + nb - 1;
		CURVE.arcLength(ca);
		const idx = river.reaches.indexOf(b);
		if (idx >= 0) river.reaches.splice(idx, 1);
		return true;
	},
	removeSource(river, id) {
		const idx = river.sources.findIndex(s => s.id === id);
		if (idx < 0) return false;
		river.sources.splice(idx, 1);
		return true;
	},
	findSource(river, id) {
		for (let i = 0; i < river.sources.length; i++) if (river.sources[i].id === id) return river.sources[i];
		return null;
	},
	findReach(river, id) {
		for (let i = 0; i < river.reaches.length; i++) if (river.reaches[i].id === id) return river.reaches[i];
		return null;
	},
	spawnReach(river, src) {
		const ds = RIVER.DS;
		const reach = {
			id: river.nextReachId++,
			ds: ds,
			curve: CURVE.create(ds, 512),
			spare: CURVE.create(ds, 512),
			sourceId: src.id,
			sourceQ: src.Q,
			sourceLoad: 0,
			exported: 0,
			sourceX: src.x,
			sourceY: src.y,
			mode: 'centerline',
		};
		RIVER.seedCenterline(river, reach, src);
		river.reaches.push(reach);
		return reach;
	},
	seedCenterline(river, reach, src) {
		const map = river.map;
		const c = reach.curve;
		WATER.ensureScratch(c.cap);
		let span = map.ny - 4 - src.y;
		if (!(span > 4)) span = 4;
		const amp = Math.min(map.nx * 0.22, 5.5);
		const phase = (MAP.hash2(reach.id, 17, river.seed) - 0.5) * 0.5;
		let samples = Math.ceil(span / reach.ds);
		if (samples < 1) samples = 1;
		const maxX = map.nx - 4;
		for (let i = 0; i <= samples; i++) {
			const u = i / samples;
			const y = src.y + u * span;
			let x = src.x + amp * Math.sin(Math.PI * 2 * u + phase) * Math.sin(Math.PI * u);
			if (x < 4) x = 4;
			if (x > maxX) x = maxX;
			CURVE.setPoint(c, i, x, y, 0, 0, 0);
		}
		c.n = samples + 1;
		CURVE.arcLength(c);
		WATER.seedWidth(c, river.P, src.Q);
		reach.sourceX = c.x[0];
		reach.sourceY = c.y[0];
	},
	step(river, dt) {
		const P = river.P;
		const map = river.map;
		map.tilt = P.tilt;
		const ledger = river.ledger;
		let qIn = 0, qOut = 0;
		for (let i = 0; i < river.reaches.length; i++) {
			const reach = river.reaches[i];
			const src = RIVER.findSource(river, reach.sourceId);
			reach.sourceQ = src ? src.Q : 0;
			if (src && src.stagedLoad > 0 && reach.curve.n > 0) {
				// staged load was already booked as recycled when it arrived
				reach.curve.load[0] += src.stagedLoad;
				src.stagedLoad = 0;
			}
			WATER.stepReach(reach, map, P, dt, ledger);
			qIn += reach.sourceQ;
			const c = reach.curve;
			qOut += c.n > 0 ? c.q[c.n - 1] : 0;
			RIVER.feedSink(river, reach.exported);
		}
		ledger.qIn = qIn;
		ledger.qOut = qOut;
		RIVER.summarize(river);
		river.time += dt;
		river.steps++;
	},
	// recycle returns this step's sink export to active sources weighted by Q, or holds it as pending
	feedSink(river, exported) {
		if (!(exported > 0)) return;
		const ledger = river.ledger;
		ledger.exported += exported;
		if (river.P.sedimentFeed !== 'recycle') return;
		const totalQ = RIVER.collectActive(river);
		if (!(totalQ > 0)) {
			ledger.pending += exported;
			return;
		}
		RIVER.giveActive(river, exported);
	},
	collectActive(river) {
		const active = river._active;
		active.length = 0;
		let totalQ = 0;
		for (let i = 0; i < river.sources.length; i++) {
			const s = river.sources[i];
			if (!(s.Q > 0)) continue;
			active.push(s);
			totalQ += s.Q;
		}
		river._activeQ = totalQ;
		return totalQ;
	},
	releasePending(river) {
		const ledger = river.ledger;
		const pending = ledger.pending;
		if (!(pending > 0)) return;
		const totalQ = RIVER.collectActive(river);
		if (!(totalQ > 0)) return;
		ledger.pending = 0;
		RIVER.giveActive(river, pending);
	},
	// weights use active sources only; prior staged load is never part of this allocation
	giveActive(river, amount) {
		const active = river._active;
		const totalQ = river._activeQ;
		let allocated = 0;
		for (let i = 0; i < active.length; i++) {
			const s = active[i];
			let share = i === active.length - 1 ? amount - allocated : amount * (s.Q / totalQ);
			if (share < 0) share = 0;
			allocated += share;
			RIVER.deliverToSource(river, s, share);
		}
		river.ledger.recycled += allocated;
	},
	deliverToSource(river, src, amount) {
		if (!(amount > 0)) return;
		const reach = RIVER.findReach(river, src.reachId);
		if (reach && reach.curve.n > 0) {
			reach.curve.load[0] += amount;
		} else {
			src.stagedLoad += amount;
		}
	},
	summarize(river) {
		const ledger = river.ledger;
		let suspended = 0, wSum = 0, wRefSum = 0, vSum = 0, vCount = 0;
		for (let i = 0; i < river.reaches.length; i++) {
			const c = river.reaches[i].curve;
			for (let j = 0; j < c.n; j++) {
				suspended += c.load[j];
				if (c.w[j] > 0) { wSum += c.w[j]; wRefSum += c.wRef[j]; }
				vSum += c.v[j];
				vCount++;
			}
		}
		ledger.suspended = suspended;
		// gross exported leaves suspended; recycled is the portion fed back in; pending is the recycle that had no active source
		const income = ledger.sedInput + ledger.eroded + ledger.recycled;
		const outgo = ledger.deposited + ledger.suspended + ledger.exported;
		ledger.residual = income - outgo;
		ledger.drift = income > 1e-12 ? Math.abs(ledger.residual) / income : -1;
		ledger.wMean = vCount > 0 ? wSum / vCount : 0;
		ledger.wExcess = vCount > 0 ? (wSum - wRefSum) / vCount : 0;
		ledger.vMean = vCount > 0 ? vSum / vCount : 0;
	},
};

if (typeof module !== 'undefined' && module.exports) module.exports = RIVER;
