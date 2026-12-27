// owns: node levels of the central-line flow graph — Manning resistance over the heightmap, Newton on the levels
// edit for: channel resistance, solver limits
// called by FLOWGRAPH.route, which passes itself as `g`

const FLOWLEVELS = {
	ITERATIONS: 60,
	CALM_AFTER: 14,
	DAMPING: 0.6,
	// share of all springs together
	TOL: 1e-7,
	START: 0.05,
	// a node level moves at most this many depths per iteration
	LEVEL_STEP: 0.5,
	// and rests when it moves less than this many
	LEVEL_TOL: 1e-4,

	next: null,
	open: null,
	above: null,
	bySpill: null,
	byLevel: null,

	matrix: null,
	rhs: null,

	// a walk's result: upstream level, its slope in q and in the downstream level
	up: 0,
	upByQ: 0,
	upByLevel: 0,

	grow(nodes, edges) {
		if (!this.rhs || this.rhs.length < nodes) {
			this.rhs = new Float64Array(nodes * 2);
			this.matrix = new Float64Array(nodes * nodes * 4);
		}
		if (this.next && this.next.length >= edges) return;
		for (const key of ['next', 'above', 'bySpill', 'byLevel']) this[key] = new Float64Array(edges * 2);
		this.open = new Uint8Array(edges * 2);
	},

	// ---- resistance

	// Manning over the bed under one edge, walked from its lower end up. `to` is the level there.
	walk(g, e, q, forward, to) {
		const { z, drag, base, reachOf, i0, i1 } = g;
		const first = base[reachOf[e]];
		const step = forward ? -1 : 1;
		const from = forward ? first + i1[e] - 1 : first + i0[e] + 1;
		const end = forward ? first + i0[e] - 1 : first + i1[e] + 1;
		const slow = g.total * g.SLOW;
		const q2 = q * Math.sqrt(q * q + slow * slow);
		const bend = (2 * q * q + slow * slow) / (q * (q * q + slow * slow));
		let H = to;
		let byQ = 0;
		let byLevel = 1;
		for (let i = from; i !== end; i += step) {
			const c = drag[forward ? i : i - 1] * q2;
			const rest = H - z[i];
			let h = this.depthGuess(c, rest);
			let pull = 0;
			let slope = 1;
			for (let k = 0; k < 12; k++) {
				pull = c / (h * h * h * Math.cbrt(h));
				slope = 1 + pull * (10 / 3) / h;
				const miss = h - rest - pull;
				h -= miss / slope;
				if (Math.abs(miss) < 1e-11) break;
			}
			H = z[i] + h;
			byQ = (byQ + pull * bend) / slope;
			byLevel /= slope;
		}
		this.up = H;
		this.upByQ = byQ;
		this.upByLevel = byLevel;
	},

	// from below the root, where Newton closes in without overshoot
	depthGuess(c, rest) {
		if (rest > 0 && c < rest * rest * rest * rest * Math.cbrt(rest)) return rest;
		const free = Math.pow(c, 3 / 13);
		return rest > 0 ? Math.max(rest, free) : Math.pow(c / (free - rest), 0.3);
	},

	// ---- levels

	solve(g) {
		this.grow(g.nodes, g.edges);
		const { nodes, edges, flow, active, level, outlet, drains, held, z, base, reachOf, i0, i1, a, b, shiftA, shiftB } = g;
		const least = g.total * g.TRICKLE;
		for (let e = 0; e < edges; e++) {
			if (!active[e]) {
				flow[e] = 0;
				continue;
			}
			const first = base[reachOf[e]];
			if (outlet[a[e]]) held[a[e]] = z[first + i0[e]] + shiftA[e] + RIVER.DEPTH;
			if (outlet[b[e]]) held[b[e]] = z[first + i1[e]] + shiftB[e] + RIVER.DEPTH;
			if (Math.abs(flow[e]) >= least) continue;
			flow[e] = (level[a[e]] - shiftA[e] >= level[b[e]] - shiftB[e] ? 1 : -1) * g.total * this.START;
		}
		for (let v = 0; v < nodes; v++) if (drains[v]) level[v] = held[v];
		g.converged = false;
		g.iterations = 0;
		while (!g.converged && g.iterations < this.ITERATIONS) {
			g.iterations++;
			this.assemble(g, least);
			this.eliminate(g);
			// around a half-closed section full steps can go in circles
			if (g.iterations > this.CALM_AFTER && g.iterations % 6) this.damp(g, this.DAMPING);
			g.converged = this.advance(g, least);
		}
	},

	assemble(g, least) {
		const { nodes: n, edges, a, b, flow, active, level, spring, drains, held, shiftA, shiftB } = g;
		const { open, above, bySpill, byLevel, matrix, rhs } = this;
		const hold = g.total * 1e-3 / RIVER.DEPTH;
		for (let i = 0; i < n * n; i++) matrix[i] = 0;
		for (let v = 0; v < n; v++) {
			matrix[v * n + v] = hold;
			rhs[v] = hold * level[v] + spring[v];
		}
		for (let e = 0; e < edges; e++) {
			open[e] = 0;
			if (!active[e]) continue;
			const forward = flow[e] > 0;
			const u = forward ? a[e] : b[e];
			const d = forward ? b[e] : a[e];
			const su = forward ? shiftA[e] : shiftB[e];
			const sd = forward ? shiftB[e] : shiftA[e];
			const q = Math.abs(flow[e]);
			// walk runs in the edge's own frame: shift the downstream node level in, shift result back out
			this.walk(g, e, q, forward, level[d] - sd);
			const upNode = this.up + su;
			above[e] = upNode;
			bySpill[e] = this.upByQ;
			byLevel[e] = this.upByLevel;
			if (q <= least && level[u] <= upNode) continue;
			open[e] = 1;
			// q' = q + (Hu' - above - byLevel * (Hd' - Hd)) / bySpill
			const gain = 1 / this.upByQ;
			const back = gain * this.upByLevel;
			const rest = q - gain * (upNode - this.upByLevel * level[d]);
			matrix[u * n + u] += gain;
			matrix[u * n + d] -= back;
			matrix[d * n + u] -= gain;
			matrix[d * n + d] += back;
			rhs[u] -= rest;
			rhs[d] += rest;
		}
		for (let v = 0; v < n; v++) {
			if (!drains[v]) continue;
			for (let j = 0; j < n; j++) matrix[v * n + j] = 0;
			matrix[v * n + v] = 1;
			rhs[v] = held[v];
		}
	},

	eliminate(g) {
		const { nodes: n } = g;
		const { matrix: m, rhs } = this;
		for (let p = 0; p < n; p++) {
			let best = p;
			for (let i = p + 1; i < n; i++) if (Math.abs(m[i * n + p]) > Math.abs(m[best * n + p])) best = i;
			if (best !== p) {
				for (let j = p; j < n; j++) {
					const t = m[p * n + j];
					m[p * n + j] = m[best * n + j];
					m[best * n + j] = t;
				}
				const t = rhs[p];
				rhs[p] = rhs[best];
				rhs[best] = t;
			}
			for (let i = p + 1; i < n; i++) {
				const f = m[i * n + p] / m[p * n + p];
				if (!f) continue;
				for (let j = p + 1; j < n; j++) m[i * n + j] -= f * m[p * n + j];
				rhs[i] -= f * rhs[p];
			}
		}
		for (let i = n - 1; i >= 0; i--) {
			let v = rhs[i];
			for (let j = i + 1; j < n; j++) v -= m[i * n + j] * rhs[j];
			rhs[i] = v / m[i * n + i];
		}
	},

	damp(g, share) {
		const { nodes, level } = g;
		const { rhs } = this;
		for (let v = 0; v < nodes; v++) rhs[v] = level[v] + (rhs[v] - level[v]) * share;
	},

	advance(g, least) {
		const { nodes, edges, a, b, flow, active, level, outlet, drains, held, inflow, spring, shiftA, shiftB } = g;
		const { next, open, above, bySpill, byLevel, rhs } = this;
		const most = RIVER.DEPTH * this.LEVEL_STEP;
		const rest = RIVER.DEPTH * this.LEVEL_TOL;
		let calm = true;
		for (let v = 0; v < nodes; v++) {
			const move = rhs[v] - level[v];
			if (!(Math.abs(move) <= rest)) calm = false;
			if (Math.abs(move) > most) rhs[v] = level[v] + (move > 0 ? most : -most);
			inflow[v] = spring[v];
		}
		for (let e = 0; e < edges; e++) {
			if (!active[e]) continue;
			const forward = flow[e] > 0;
			const u = forward ? a[e] : b[e];
			const d = forward ? b[e] : a[e];
			const su = forward ? shiftA[e] : shiftB[e];
			const sd = forward ? shiftB[e] : shiftA[e];
			const q = Math.abs(flow[e]);
			let to = open[e] ? q + (rhs[u] - above[e] - byLevel[e] * (rhs[d] - level[d])) / bySpill[e] : least;
			let turn = false;
			if (!(to > least)) {
				turn = (rhs[d] - sd) > (rhs[u] - su);
				to = turn && -to > least ? -to : least;
				// idle water between even levels may point either way
				if (turn && (to > least || (rhs[d] - sd) - (rhs[u] - su) > rest)) calm = false;
			}
			if (to > g.total) to = g.total;
			if (!(Math.abs(to - q) <= this.TOL * g.total)) calm = false;
			next[e] = forward !== turn ? to : -to;
			inflow[u] -= turn ? -to : to;
			inflow[d] += turn ? -to : to;
		}
		for (let e = 0; e < edges; e++) if (active[e]) flow[e] = next[e];
		for (let v = 0; v < nodes; v++) {
			level[v] = rhs[v];
			if (!outlet[v]) continue;
			// an outlet lets water out, never in
			const wants = drains[v] ? inflow[v] > -this.TOL * g.total * 10 : level[v] > held[v];
			if (wants === !!drains[v]) continue;
			drains[v] = wants ? 1 : 0;
			calm = false;
		}
		return calm;
	},
};

if (typeof module !== 'undefined') module.exports = FLOWLEVELS;
