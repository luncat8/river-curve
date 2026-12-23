// owns: linear solver for the water level — flow-ordered Cholesky, exact tile chain, conjugate gradients
// edit for: tolerance, preconditioner, tile size

const SHORESOLVER = {
	TOL: 5e-6,
	// tiles of 8 x 8 cells
	TILE_BITS: 3,

	inv: null,
	z: null,
	r: null,
	p: null,
	q: null,
	s: null,
	from: null,
	lower: null,
	lowerG: null,
	tiles: 0,
	tile: null,
	tileOf: null,
	first: null,
	sum: null,
	chol: null,

	reset(stride, rows) {
		const tiles = ((stride >> this.TILE_BITS) + 1) * ((rows >> this.TILE_BITS) + 1);
		this.tileOf = new Int32Array(tiles);
		this.first = new Int32Array(tiles);
		this.sum = new Float64Array(tiles);
	},

	grow(cap) {
		for (const key of ['inv', 'z', 'r', 'p', 'q', 's']) this[key] = new Float64Array(cap);
		this.lower = new Int32Array(cap * 2);
		this.lowerG = new Float64Array(cap * 2);
		this.from = new Int32Array(cap + 1);
		this.tile = new Int32Array(cap);
	},

	// faces of each cell toward the cells numbered before it
	couple(water) {
		const { n, cell, pos, stride, west, north, gW, gN } = water;
		const { lower, lowerG, from } = this;
		let m = 0;
		for (let k = 0; k < n; k++) {
			from[k] = m;
			const c = cell[k];
			for (let d = 0; d < 4; d++) {
				const j = d === 0 ? west[k] : d === 1 ? north[k] : d === 2 ? pos[c + 1] : pos[c + stride];
				if (j < 0 || j >= k) continue;
				const g = d === 0 ? gW[k] : d === 1 ? gN[k] : d === 2 ? gW[j] : gN[j];
				if (!g) continue;
				lower[m] = j;
				lowerG[m++] = g;
			}
		}
		from[n] = m;
	},

	apply(n, diag, x, y) {
		const { from, lower, lowerG } = this;
		for (let k = 0; k < n; k++) {
			const v = x[k];
			let sum = diag[k] * v;
			for (let f = from[k], end = from[k + 1]; f < end; f++) {
				const j = lower[f];
				const g = lowerG[f];
				sum -= g * x[j];
				y[j] -= g * v;
			}
			y[k] = sum;
		}
	},

	// incomplete Cholesky in flow order: a channel is almost a chain running downhill
	factor(n, diag) {
		const { from, lower, lowerG, inv } = this;
		for (let k = 0; k < n; k++) {
			let e = diag[k];
			for (let f = from[k], end = from[k + 1]; f < end; f++) {
				const g = lowerG[f];
				e -= g * g * inv[lower[f]];
			}
			inv[k] = 1 / (e > 1e-6 * diag[k] ? e : diag[k]);
		}
	},

	precondition(n, r, z) {
		const { from, lower, lowerG, inv } = this;
		for (let k = 0; k < n; k++) {
			let v = r[k];
			for (let f = from[k], end = from[k + 1]; f < end; f++) v += lowerG[f] * z[lower[f]];
			z[k] = v * inv[k];
		}
		for (let k = n - 1; k >= 0; k--) {
			const v = z[k];
			for (let f = from[k], end = from[k + 1]; f < end; f++) z[lower[f]] += lowerG[f] * v * inv[lower[f]];
		}
	},

	// Tiles of water numbered in flow order form a short, nearly banded chain. Solving it exactly
	// carries a change from the spring to the outlet at once; the cells only sort out the details.
	coarsen(water) {
		const { n, cell, stride, diag } = water;
		const { from, lower, lowerG, tileOf, tile } = this;
		const wide = (stride >> this.TILE_BITS) + 1;
		let m = 0;
		tileOf.fill(-1);
		for (let k = 0; k < n; k++) {
			const c = cell[k];
			const t = ((c % stride) >> this.TILE_BITS) + ((c / stride | 0) >> this.TILE_BITS) * wide;
			if (tileOf[t] < 0) tileOf[t] = m++;
			tile[k] = tileOf[t];
		}
		this.tiles = m;
		if (!this.chol || this.chol.length < m * m) this.chol = new Float64Array(m * m * 1.5 | 0);
		const { chol, first } = this;
		chol.fill(0, 0, m * m);
		for (let i = 0; i < m; i++) first[i] = i;
		for (let k = 0; k < n; k++) {
			const i = tile[k];
			chol[i * m + i] += diag[k];
			for (let f = from[k], end = from[k + 1]; f < end; f++) {
				const j = tile[lower[f]];
				if (i === j) {
					chol[i * m + i] -= 2 * lowerG[f];
					continue;
				}
				const hi = i > j ? i : j;
				const lo = i > j ? j : i;
				chol[hi * m + lo] -= lowerG[f];
				if (lo < first[hi]) first[hi] = lo;
			}
		}
		for (let i = 0; i < m; i++) {
			const ri = i * m;
			for (let j = first[i]; j <= i; j++) {
				const rj = j * m;
				let v = chol[ri + j];
				for (let p = first[i] > first[j] ? first[i] : first[j]; p < j; p++) v -= chol[ri + p] * chol[rj + p];
				chol[ri + j] = i === j ? Math.sqrt(v > 1e-12 ? v : 1e-12) : v / chol[rj + j];
			}
		}
	},

	correct(n, r, z) {
		const { tile, tiles: m, chol, first, sum } = this;
		for (let i = 0; i < m; i++) sum[i] = 0;
		for (let k = 0; k < n; k++) sum[tile[k]] += r[k];
		for (let i = 0; i < m; i++) {
			let v = sum[i];
			for (let j = first[i]; j < i; j++) v -= chol[i * m + j] * sum[j];
			sum[i] = v / chol[i * m + i];
		}
		for (let i = m - 1; i >= 0; i--) {
			const v = sum[i] /= chol[i * m + i];
			for (let j = first[i]; j < i; j++) sum[j] -= chol[i * m + j] * v;
		}
		for (let k = 0; k < n; k++) z[k] += sum[tile[k]];
	},

	// conjugate gradients, warm-started from the last level
	solve(water, cap) {
		const { n, cell, level, b, diag } = water;
		const { r, p, q, z, s } = this;
		this.couple(water);
		for (let k = 0; k < n; k++) z[k] = level[cell[k]];
		this.apply(n, diag, z, q);
		let worst = 0;
		for (let k = 0; k < n; k++) {
			r[k] = b[k] - q[k];
			const e = Math.abs(r[k]);
			if (e > worst) worst = e;
		}
		if (worst <= this.TOL) return 0;
		this.factor(n, diag);
		this.coarsen(water);
		let rho = 0;
		let it = 0;
		while (worst > this.TOL && it < cap) {
			this.precondition(n, r, s);
			this.correct(n, r, s);
			let next = 0;
			for (let k = 0; k < n; k++) next += r[k] * s[k];
			if (!(next > 0)) break;
			const beta = rho > 0 ? next / rho : 0;
			for (let k = 0; k < n; k++) p[k] = s[k] + beta * p[k];
			rho = next;
			this.apply(n, diag, p, q);
			let pq = 0;
			for (let k = 0; k < n; k++) pq += p[k] * q[k];
			const alpha = rho / pq;
			worst = 0;
			for (let k = 0; k < n; k++) {
				z[k] += alpha * p[k];
				r[k] -= alpha * q[k];
				const e = Math.abs(r[k]);
				if (e > worst) worst = e;
			}
			it++;
		}
		for (let k = 0; k < n; k++) level[cell[k]] = z[k];
		return it;
	},
};

if (typeof module !== 'undefined') module.exports = SHORESOLVER;
