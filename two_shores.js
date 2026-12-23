// owns: two-shores step — springs and outlets, bank forces, terrain exchange, mass ledger
// edit for: what moves a shore, step order, seeding from a scene

// A shore moves for five reasons:
//   cut       fast water presses the outside of a bend and carries the bank away
//   silting   slow or overloaded water drops sediment and builds the bank out
//   pressure  water faster than its valley can drive pushes the shores apart; slower, it draws in
//   gravity   water on a slope leans on its lower shore, so bends drift down the valley
//   rounding  a curve that carries flow loses its kinks
// Only the flow holds two shores apart. Depth is constant, so v = Q / (w * d): a narrowing channel
// runs faster and cut and pressure reopen it; without Q nothing resists and the shores close.
const TWOSHORES = {
	current: null,
	// share of the weakest spring that keeps a strait open: a sole channel carries far more,
	// a silted side arm less
	HOLD_SHARE: 0.2,
	// water adjusts at once and a shore moves less than a tenth of a cell per step
	FLOW_EVERY: 4,
	// cells per time unit when the section runs far too fast
	PRESSURE_RATE: 0.04,
	// cells per time unit across the full valley slope
	GRAVITY_RATE: 0.02,
	// share of a closing force that works without sediment
	DRYING: 0.02,
	// wide enough to see the valley past the channel and its own bars
	GRADIENT_REACH: 8,
	// a shore within 20° of straight across the flow is only partly a side
	SIDE_SHARPNESS: 3,
	// valley walls: a closed map side is not water
	WALL: 1,
	ROUND: 0.06,
	KINK: 0.25,
	// tan²(45°/2): a softer turn is a bend, not a kink
	KINK_C0: 0.17,
	SMOOTH_PASSES: 3,
	// a spring stays where it is: squared distances inside which the shore holds still
	// and beyond which it is free
	PINNED: 2,
	ANCHOR: 9,

	river: null,
	depth: 0,
	conveyance: 0,
	springQ: 0,
	weakestQ: 0,
	tick: 0,
	// speed the fall of the valley sustains at this depth
	regime: 0,
	slope: 0,
	// the reach law gives capacity as mass per length at a discharge; per volume of water and speed it is this
	perVolume: 0,
	sources: [],
	move: null,
	water: null,
	tmpX: null,
	tmpY: null,
	ledger: { terrain0: 0, load0: 0, input: 0, eroded: 0, deposited: 0, exported: 0, recycled: 0, pending: 0 },
	force: { press: 0, column: 0, gravity: 0, push: 0, offered: 0, room: 0, cut: 0, inner: 0, silt: 0 },
	stepResult: { eroded: 0, deposited: 0, exported: 0, recycled: 0, joined: 0, parted: 0, crossed: 0 },

	// ---- seed

	seed(map, river, fraction) {
		this.river = river;
		this.current = null;
		this.tick = 0;
		if (!map || !river) return;
		SHORE.seed(map, river.reaches);
		SHOREFLOW.reset(map);
		SHORESPILL.reset(map);
		SHORELAND.reset(map);
		this.placeEnds(map, river);
		this.readRiver(map);
		SHOREFLOW.raster(SHORE, map);
		this.locate(map);
		// level and friction depend on each other: settle them before the first step
		for (let k = 0; k < 12; k++) SHOREFLOW.solve(map, 1e5, this.sources, this.conveyance, this.depth, SHOREFLOW.SEED_ITERATIONS);
		SHORELAND.exchange(map, 0, null);
		this.seedLoad(fraction);
		SHORE.touch(this.held);
		this.current = SHORE;
		const L = this.ledger;
		for (const key in L) L[key] = 0;
		L.terrain0 = MAP.total(map);
		L.load0 = SHOREFLOW.totalLoad();
	},

	// Water enters at the head of a channel and leaves over the map side its tail points to.
	// A ring has neither end: it is fed at its top and finds its own way out at the bottom.
	placeEnds(map, river) {
		const down = map.tilt < 0 ? -1 : 1;
		this.sources.length = 0;
		SHOREFLOW.openSides = down > 0 ? 4 : 1;
		for (const reach of river.reaches) {
			const s = reach.samples;
			let head = s[0];
			let tail = s[s.length - 1];
			const closed = Math.hypot(tail.x - head.x, tail.y - head.y) < 2;
			for (let i = 0; closed && i < s.length; i++) {
				if ((s[i].y - head.y) * down < 0) head = s[i];
				if ((s[i].y - tail.y) * down > 0) tail = s[i];
			}
			const length = Math.max(1, Math.hypot(tail.x - head.x, tail.y - head.y));
			this.sources.push({ reach, tail: { x: tail.x, y: tail.y }, length, x: head.x, y: head.y, k: -1, q: 0, load: 0 });
			SHOREFLOW.openSides |= SHORE.edgeNear(tail);
		}
	},

	// sliders edit the reach, so discharge and roughness are read every step
	readRiver(map) {
		this.depth = map.depth;
		this.springQ = 0;
		this.weakestQ = Infinity;
		let slope = 0;
		for (const s of this.sources) {
			s.q = s.reach.discharge > 0 ? s.reach.discharge : 0;
			this.springQ += s.q;
			if (s.q > 0) this.weakestQ = Math.min(this.weakestQ, s.q);
			slope = Math.max(slope, (MAP.sampleGround(map, s.x, s.y) - MAP.sampleGround(map, s.tail.x, s.tail.y)) / s.length,
				2 * map.tilt * (s.tail.y - s.y) / (map.ny - 1) / s.length);
		}
		this.conveyance = Math.pow(map.depth, 2 / 3) / this.river.reaches[0].roughness;
		this.slope = Math.max(LAW.MIN_SLOPE, slope);
		this.regime = this.conveyance * Math.sqrt(this.slope);
		this.perVolume = LAW.SEDIMENT_CAPACITY / LAW.REF_DISCHARGE;
	},

	locate(map) {
		for (const s of this.sources) s.k = SHOREFLOW.cellNear(SHORE, s.x, s.y);
		SHORESPILL.locate(map, this.sources);
	},

	seedLoad(fraction) {
		if (!(fraction > 0)) return;
		const F = SHOREFLOW;
		for (let k = 0; k < F.n; k++) F.load[F.cell[k]] = fraction * this.capacity(k);
	},

	capacity(k) {
		const F = SHOREFLOW;
		return this.fullLoad(F.speed[k], F.area[F.cell[k]] * F.H * F.H);
	},

	fullLoad(speed, area) {
		return this.perVolume * speed * area * this.depth;
	},

	// ---- step

	step(map, dt, options) {
		const out = this.stepResult;
		for (const key in out) out[key] = 0;
		if (!this.current || !(dt > 0)) return out;
		const S = SHORE;
		const { joined, parted } = S.stats;
		S.measure();
		if (this.tick++ % this.FLOW_EVERY === 0) this.flow(map, dt * this.FLOW_EVERY, options && options.recycle, out);
		this.probe();
		this.work(map, dt);
		SHORESPILL.advance(this.move, this.depth, dt);
		this.smooth(this.move);
		this.shift();
		this.round();
		S.remesh();
		S.touch(this.held);
		out.crossed = S.uncross();
		S.clean(out.crossed, this.sources);
		out.joined = S.stats.joined - joined;
		out.parted = S.stats.parted - parted;
		this.ledger.eroded += out.eroded;
		this.ledger.deposited += out.deposited;
		return out;
	},

	flow(map, dt, recycle, out) {
		const F = SHOREFLOW;
		this.readRiver(map);
		F.raster(SHORE, map);
		SHORELAND.exchange(map, dt, out);
		this.bury(map, out);
		this.locate(map);
		F.solve(map, dt, this.sources, this.conveyance, this.depth, F.STEP_ITERATIONS);
		this.probe();
		this.steer();
		F.mixAcross();
		this.feed(dt, recycle);
		F.sweep(dt, this.depth, this.sources);
		F.mixLoad();
		this.settleExport(recycle, out);
	},

	held(p, gap) {
		const k = SHOREFLOW.cellInside(SHORE, p);
		return k >= 0 && SHOREFLOW.speed[k] * gap * TWOSHORES.depth > TWOSHORES.HOLD_SHARE * TWOSHORES.weakestQ;
	},

	// what a vanished pool carried stays where it dried
	bury(map, out) {
		const list = SHOREFLOW.stranded;
		for (let k = 0; k < list.length; k += 2) {
			const r = MAP.settle(map, list[k], list[k + 1]);
			out.deposited += r.visible + r.virtual;
		}
	},

	// loop mode returns what left the map; open mode adds the slider's concentration
	feed(dt, recycle) {
		const L = this.ledger;
		for (const s of this.sources) {
			s.load = 0;
			if (recycle || s.k < 0) continue;
			s.load = LAW.SOURCE_SEDIMENT * this.perVolume * SHOREFLOW.speed[s.k] * s.q * dt;
			L.input += s.load;
		}
		if (!recycle || !(L.pending > 0) || !(this.springQ > 0)) return;
		let paid = 0;
		for (const s of this.sources) {
			if (s.k < 0) continue;
			s.load = L.pending * s.q / this.springQ;
			paid += s.load;
		}
		L.pending -= paid;
		L.recycled += paid;
		this.stepResult.recycled = paid;
	},

	settleExport(recycle, out) {
		out.exported = SHOREFLOW.exported;
		if (recycle) this.ledger.pending += out.exported;
		else this.ledger.exported += out.exported;
	},

	// +1 when the land lies to the right of the flow, which is where a left turn presses.
	// Behind or ahead of the flow there is no side: it fades through zero instead of flipping.
	sideOfFlow(i, k) {
		const F = SHOREFLOW;
		const speed = F.speed[k];
		if (!(speed > 0)) return 0;
		const across = this.SIDE_SHARPNESS * (F.uy[k] * SHORE.nx[i] - F.ux[k] * SHORE.ny[i]) / speed;
		return across > 1 ? 1 : across < -1 ? -1 : across;
	},

	probe() {
		if (!this.move || this.move.length < SHORE.cap) this.grow(SHORE.cap);
		for (let i = 0; i < SHORE.size; i++) this.water[i] = SHORE.next[i] < 0 ? -1 : SHOREFLOW.cellInside(SHORE, i);
	},

	steer() {
		const S = SHORE;
		const F = SHOREFLOW;
		F.clearTurn();
		let shore = 0;
		for (let i = 0; i < S.size; i++) {
			if (S.next[i] < 0) continue;
			shore += S.span[i];
			const k = this.water[i];
			if (k < 0) continue;
			const side = this.sideOfFlow(i, k);
			F.turn[k] += side * S.kappa[i] * S.span[i];
			F.turnW[k] += Math.abs(side) * S.span[i];
		}
		F.meanWidth = shore > 0 ? 2 * F.wetArea / shore : 1;
	},

	grow(cap) {
		for (const key of ['move', 'tmpX', 'tmpY']) this[key] = new Float64Array(cap);
		this.water = new Int32Array(cap);
	},

	// ---- forces

	work(map, dt) {
		const S = SHORE;
		const f = this.force;
		for (let i = 0; i < S.size; i++) {
			this.move[i] = 0;
			if (this.water[i] < 0 || !(S.span[i] > 0)) continue;
			this.forces(map, i, dt);
			this.move[i] = f.cut - f.silt + f.push;
		}
	},

	// What acts on one shore node beside water; the views read the same numbers.
	// press > 0: outside of a bend; column: land in the way; offered: cut before the load limit.
	forces(map, i, dt) {
		const F = SHOREFLOW;
		const f = this.force;
		const k = this.water[i];
		const free = this.freedom(SHORE.x[i], SHORE.y[i]);
		f.press = this.sideOfFlow(i, k) * F.bend[k];
		f.column = SHORELAND.column(map, i, F.level[F.cell[k]]);
		f.gravity = this.gravity(map, i, dt);
		const push = (this.pressure(k, dt) + f.gravity) * free;
		f.push = push * (push > 0 ? this.give(f.column) : this.build(k));
		f.offered = f.cut = 0;
		if (!this.walled(i)) this.cut(i, k, free * dt);
		this.silt(i, k, free * dt);
	},

	// drives are quoted per section of SAMPLE_SPACING; a node answers for its own span
	cut(i, k, dt) {
		const F = SHOREFLOW;
		const f = this.force;
		const speed = F.speed[k];
		const cap = this.capacity(k);
		const room = Math.max(0, cap - F.load[F.cell[k]]);
		f.room = room;
		if (!(cap > 0) || !(dt > 0)) return;
		const saturation = 1 - room / cap;
		const span = SHORE.span[i];
		let drive = LAW.ERODE_RATE * speed * dt * LAW.balanceFactor(saturation) * 0.5;
		if (f.press > 0) drive += LAW.erosionDrive(LAW.bendCurvature(f.press), speed, dt) * (1 - saturation) * LAW.BEND_DRIVE_SCALE;
		f.offered = drive * this.grip(speed) * span / RIVER.SAMPLE_SPACING;
		f.cut = LAW.displacement(WATER.DN_MAX, Math.min(f.offered, room), span * (f.column + this.depth));
	},

	// a bank gives way to shear, which grows with v²: still water cuts nothing
	grip(speed) {
		const pull = speed / this.regime;
		return pull < 1 ? pull * pull : 1;
	},

	// Settling goes with 1 / v and the load present, not with discharge: a slow arm fed at its neck
	// by the main river closes there first.
	silt(i, k, dt) {
		const F = SHOREFLOW;
		const f = this.force;
		f.silt = 0;
		f.inner = this.innerBend(i, f.press);
		const load = F.load[F.cell[k]];
		if (!(load > 0) || !(dt > 0)) return;
		const span = SHORE.span[i];
		const cap = this.capacity(k);
		const factor = Math.max(LAW.depositionFactor(cap > 0 ? Math.min(1, load / cap) : 1), f.inner);
		const budget = LAW.depositionBudget(load, F.speed[k], dt, LAW.DEPOSIT_RATE * factor * span / RIVER.SAMPLE_SPACING, LAW.MIN_SPEED);
		f.silt = LAW.fillAdvance(WATER.DN_MAX, budget, span * this.depth * (1 + SHORELAND.BAR));
	},

	innerBend(i, press) {
		if (!(press < 0)) return 0;
		const width = SHORE.gap[i] < SHORE.GAP_REACH ? SHORE.gap[i] : SHOREFLOW.meanWidth;
		return LAW.bendResponse(press * width) ** 3;
	},

	// Moving a bank takes work: high land slows the river down, an old bed lets it in.
	give(column) {
		return 1.5 * this.depth / (0.5 * this.depth + column);
	},

	// land grows out only as fast as there is sediment to build it; without any the water just dries
	build(k) {
		const F = SHOREFLOW;
		const c = F.cell[k];
		const full = this.fullLoad(this.regime, F.area[c] * F.H * F.H);
		return this.DRYING + (1 - this.DRYING) * Math.min(1, 2 * F.load[c] / full);
	},

	pressure(k, dt) {
		const pace = SHOREFLOW.pace[k];
		return this.PRESSURE_RATE * dt * (pace - this.regime) / (pace + this.regime);
	},

	gravity(map, i, dt) {
		const S = SHORE;
		const r = this.GRADIENT_REACH;
		const fall = (MAP.sampleGround(map, S.x[i] - S.nx[i] * r, S.y[i] - S.ny[i] * r) -
			MAP.sampleGround(map, S.x[i] + S.nx[i] * r, S.y[i] + S.ny[i] * r)) / (2 * r * this.slope);
		return this.GRAVITY_RATE * dt * (fall > 1 ? 1 : fall < -1 ? -1 : fall);
	},

	// pressed against a valley wall
	walled(i) {
		const S = SHORE;
		const open = SHOREFLOW.openSides;
		const e = 1e-6;
		return (S.nx[i] < -0.5 && !(open & 8) && S.x[i] <= S.x0 + this.WALL + e) ||
			(S.nx[i] > 0.5 && !(open & 2) && S.x[i] >= S.x1 - this.WALL - e) ||
			(S.ny[i] < -0.5 && !(open & 1) && S.y[i] <= S.y0 + this.WALL + e) ||
			(S.ny[i] > 0.5 && !(open & 4) && S.y[i] >= S.y1 - this.WALL - e);
	},

	freedom(x, y) {
		let least = this.ANCHOR;
		for (const s of this.sources) least = Math.min(least, (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y));
		return least > this.PINNED ? (least - this.PINNED) / (this.ANCHOR - this.PINNED) : 0;
	},

	// ---- motion

	// values: one number per node
	smooth(values) {
		const S = SHORE;
		const { tmpX } = this;
		for (let pass = 0; pass < this.SMOOTH_PASSES; pass++) {
			for (let i = 0; i < S.size; i++) {
				if (S.next[i] < 0) continue;
				const a = S.isEdge(S.prev[i]) ? i : S.prev[i];
				const b = S.isEdge(i) ? i : S.next[i];
				tmpX[i] = 0.5 * values[i] + 0.25 * (values[a] + values[b]);
			}
			for (let i = 0; i < S.size; i++) values[i] = tmpX[i];
		}
	},

	shift() {
		const S = SHORE;
		for (let i = 0; i < S.size; i++) {
			if (S.next[i] < 0 || !(S.span[i] > 0)) continue;
			// closing slows as the water between the shores thins, and ends just inside contact
			const least = -0.25 * Math.max(0, S.gap[i] - 0.8 * S.PINCH);
			const dn = this.move[i] < least ? least : this.move[i];
			this.nudge(i, S.nx[i] * dn, S.ny[i] * dn);
		}
	},

	// a node on the map edge slides along it; elsewhere only an open side lets the river out
	nudge(i, dx, dy) {
		const S = SHORE;
		const side = S.side(i);
		if (side) {
			S.place(i, side === 2 || side === 4 ? S.x[i] : S.x[i] + dx, side === 1 || side === 3 ? S.y[i] : S.y[i] + dy);
			return;
		}
		const open = SHOREFLOW.openSides;
		const x0 = S.x0 + (open & 8 ? 0 : this.WALL);
		const x1 = S.x1 - (open & 2 ? 0 : this.WALL);
		const y0 = S.y0 + (open & 1 ? 0 : this.WALL);
		const y1 = S.y1 - (open & 4 ? 0 : this.WALL);
		const x = S.x[i] + dx;
		const y = S.y[i] + dy;
		// a head that starts on the edge has nodes inside the wall already: they may only leave it
		S.x[i] = dx < 0 && x < x0 ? Math.min(S.x[i], x0) : dx > 0 && x > x1 ? Math.max(S.x[i], x1) : x;
		S.y[i] = dy < 0 && y < y0 ? Math.min(S.y[i], y0) : dy > 0 && y > y1 ? Math.max(S.y[i], y1) : y;
	},

	// The fourth-order part removes zigzag and leaves a bend alone; the kink part opens only
	// corners sharper than 45°, such as the ones a joint leaves behind.
	round() {
		const S = SHORE;
		const { tmpX, tmpY, water } = this;
		for (let i = 0; i < S.size; i++) {
			tmpX[i] = tmpY[i] = 0;
			if (S.next[i] < 0 || S.isEdge(i) || S.isEdge(S.prev[i])) continue;
			tmpX[i] = (S.x[S.prev[i]] + S.x[S.next[i]]) * 0.5 - S.x[i];
			tmpY[i] = (S.y[S.prev[i]] + S.y[S.next[i]]) * 0.5 - S.y[i];
		}
		for (let i = 0; i < S.size; i++) {
			if (S.next[i] < 0 || S.isEdge(i) || S.isEdge(S.prev[i])) continue;
			const a = S.prev[i];
			const b = S.next[i];
			const lx = tmpX[i];
			const ly = tmpY[i];
			let dx = this.ROUND * (lx - 0.5 * (tmpX[a] + tmpX[b]));
			let dy = this.ROUND * (ly - 0.5 * (tmpY[a] + tmpY[b]));
			const l2 = S.span[i] * S.span[i];
			const kink = l2 > 0 ? (lx * lx + ly * ly) / l2 - this.KINK_C0 : 0;
			if (kink > 0) {
				const g = this.KINK * Math.min(1, kink);
				dx += g * lx;
				dy += g * ly;
			}
			let free = this.freedom(S.x[i], S.y[i]);
			// the blunt tip of a dead arm is all kink: still water must not be rounded away
			if (dx * S.nx[i] + dy * S.ny[i] < 0) free *= this.stir(i);
			this.nudge(i, dx * free, dy * free);
		}
	},

	stir(i) {
		const k = this.water[i];
		if (k < 0) return 1;
		return Math.min(1, this.DRYING + SHOREFLOW.speed[k] / this.regime);
	},

	// what the ledger cannot explain, as a share of everything it tracks
	residual(map) {
		const L = this.ledger;
		const start = L.terrain0 + L.load0;
		const now = MAP.total(map) + SHOREFLOW.totalLoad() + L.exported + L.pending - L.input;
		return (now - start) / start;
	},
};

if (typeof module !== 'undefined') module.exports = TWOSHORES;
