// owns: zero-alloc live-gas face classifier, per-face CPU Poisson membrane solver and read-only water depth field
// edit for: bubble face classification, Poisson grid/SOR parameters, sloped waterline and meniscus derivation

const GLASS_RELIEF = {
	GRID: 21,
	G2: 21 * 21,
	SOR_ITERS: 36,
	SOR_OMEGA: 1.65,
	MEMBRANE_GAIN: 2.0,
	H_SCALE: 180,
	BASE_WATER_DEPTH: 0.010,
	MAX_WATER_DEPTH: 0.090,
	MENISCUS_AMP: 0.006,
	DEFAULT_MENISCUS_WIDTH: 2.5,
	BANK_SMOOTH_ITERS: 8,
	SQRT2: Math.SQRT2,

	create(initialFaces) {
		const cap = Math.max(initialFaces || 128, 16);
		const state = {
			cap: 0,
			count: 0,
			allocs: 0,
			hPool: null,
			maskPool: null,
			fIndex: null,
			fGroup: null,
			fOx: null,
			fOy: null,
			fDx: null,
			fDy: null,
			fInvDx: null,
			fInvDy: null,
			fApex: null,
			fApexX: null,
			fApexY: null,
			fCx: null,
			fCy: null,
			fReff: null,
			fP: null,
			fHue: null,
			scanXs: new Float64Array(64),
			wNx: 0,
			wNy: 0,
			wetScratch: { nx: 0, ny: 0, wetMask: new Uint8Array(0), scanXs: new Float64Array(64) },
			waterDist: new Float32Array(0),
			waterBank: new Float32Array(0),
			waterBankTmp: new Float32Array(0),
			waterDepth: new Float32Array(0),
			waterSurface: new Float32Array(0),
			wetCount: 0,
			interiorWetCount: 0,
			maxWaterDepth: 0,
			waterVolume: 0,
			hasWater: false,
		};
		GLASS_RELIEF.ensureFaces(state, cap);
		return state;
	},

	ensureFaces(state, want) {
		if (want <= state.cap) return;
		const oldCap = state.cap;
		let cap = oldCap > 0 ? oldCap : 16;
		while (cap < want) cap *= 2;
		const G2 = GLASS_RELIEF.G2;
		const grow = (Ctor, prev, len) => {
			const next = new Ctor(len);
			if (prev && prev.length > 0) next.set(prev);
			return next;
		};
		state.hPool = grow(Float32Array, state.hPool, cap * G2);
		state.maskPool = grow(Uint8Array, state.maskPool, cap * G2);
		state.fIndex = grow(Int32Array, state.fIndex, cap);
		state.fGroup = grow(Int32Array, state.fGroup, cap);
		state.fOx = grow(Float32Array, state.fOx, cap);
		state.fOy = grow(Float32Array, state.fOy, cap);
		state.fDx = grow(Float32Array, state.fDx, cap);
		state.fDy = grow(Float32Array, state.fDy, cap);
		state.fInvDx = grow(Float32Array, state.fInvDx, cap);
		state.fInvDy = grow(Float32Array, state.fInvDy, cap);
		state.fApex = grow(Float32Array, state.fApex, cap);
		state.fApexX = grow(Float32Array, state.fApexX, cap);
		state.fApexY = grow(Float32Array, state.fApexY, cap);
		state.fCx = grow(Float32Array, state.fCx, cap);
		state.fCy = grow(Float32Array, state.fCy, cap);
		state.fReff = grow(Float32Array, state.fReff, cap);
		state.fP = grow(Float32Array, state.fP, cap);
		state.fHue = grow(Float32Array, state.fHue, cap);
		state.cap = cap;
		state.allocs++;
	},

	ensureWater(state, nx, ny) {
		if (state.wNx === nx && state.wNy === ny) return;
		const n = nx * ny;
		state.wNx = nx;
		state.wNy = ny;
		state.wetScratch.nx = nx;
		state.wetScratch.ny = ny;
		state.wetScratch.wetMask = new Uint8Array(n);
		state.waterDist = new Float32Array(n);
		state.waterBank = new Float32Array(n);
		state.waterBankTmp = new Float32Array(n);
		state.waterDepth = new Float32Array(n);
		state.waterSurface = new Float32Array(n);
		state.allocs++;
	},

	isBubbleFace(sim, f, group) {
		if (!sim || !SIM.hasLiveGas(sim.scene)) return false;
		if (!sim.falive[f] || sim.friver[f] === 1) return false;
		const area = sim.farea[f];
		if (!(area >= SIM.A_MIN)) return false;
		const box = sim.boxArea > 0 ? sim.boxArea : 1;
		if (sim.scene === 'lab') return area < 0.12 * box;
		if (area >= 0.45 * box) return false;
		if (group && area >= 0.22 * box) {
			const nwall = sim.nwall;
			const loops = group.loops;
			for (let l = 0; l < loops.length; l++) {
				const lp = loops[l];
				for (let i = 0; i < lp.length; i++) {
					if (nwall[lp[i]]) return false;
				}
			}
		}
		return true;
	},

	rasterizeLoops(state, loops, nx, ny, ox, oy, dx, dy, base) {
		const G = GLASS_RELIEF.GRID;
		const mask = state.maskPool;
		let xs = state.scanXs;
		let inside = 0;
		const invDx = 1 / dx;
		for (let row = 1; row < G - 1; row++) {
			const y = oy + row * dy;
			let m = 0;
			for (let l = 0; l < loops.length; l++) {
				const lp = loops[l];
				const len = lp.length;
				for (let i = 0; i < len; i++) {
					const a = lp[i];
					const b = lp[i + 1 < len ? i + 1 : 0];
					const ay = ny[a];
					const by = ny[b];
					if ((ay > y) === (by > y)) continue;
					if (m >= xs.length) {
						const next = new Float64Array(xs.length * 2);
						next.set(xs);
						xs = state.scanXs = next;
						state.allocs++;
					}
					const x = nx[a] + ((y - ay) / (by - ay)) * (nx[b] - nx[a]);
					let k = m - 1;
					while (k >= 0 && xs[k] > x) {
						xs[k + 1] = xs[k];
						k--;
					}
					xs[k + 1] = x;
					m++;
				}
			}
			const rOff = base + row * G;
			for (let k = 0; k + 1 < m; k += 2) {
				let c0 = Math.ceil((xs[k] - ox) * invDx);
				let c1 = Math.floor((xs[k + 1] - ox) * invDx);
				if (c0 < 1) c0 = 1;
				if (c1 > G - 2) c1 = G - 2;
				for (let c = c0; c <= c1; c++) {
					mask[rOff + c] = 1;
					inside++;
				}
			}
		}
		return inside;
	},

	solveFace(state, slot, faceId, groupIdx, loops, nx, ny, pressure, area, hue, gain) {
		const G = GLASS_RELIEF.GRID;
		const G2 = GLASS_RELIEF.G2;
		const base = slot * G2;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		let sumX = 0;
		let sumY = 0;
		let nPts = 0;
		for (let l = 0; l < loops.length; l++) {
			const lp = loops[l];
			for (let i = 0; i < lp.length; i++) {
				const id = lp[i];
				const x = nx[id];
				const y = ny[id];
				if (x < minX) minX = x;
				if (y < minY) minY = y;
				if (x > maxX) maxX = x;
				if (y > maxY) maxY = y;
				sumX += x;
				sumY += y;
				nPts++;
			}
		}
		const spanX = Math.max(maxX - minX, 1);
		const spanY = Math.max(maxY - minY, 1);
		// keep a 1-cell outside border on all four sides for exact Dirichlet h = 0
		const dx = spanX / (G - 3);
		const dy = spanY / (G - 3);
		const ox = minX - dx;
		const oy = minY - dy;
		const cx = nPts > 0 ? sumX / nPts : (minX + maxX) * 0.5;
		const cy = nPts > 0 ? sumY / nPts : (minY + maxY) * 0.5;

		const mask = state.maskPool;
		const h = state.hPool;
		mask.fill(0, base, base + G2);
		h.fill(0, base, base + G2);

		let inside = GLASS_RELIEF.rasterizeLoops(state, loops, nx, ny, ox, oy, dx, dy, base);
		if (inside === 0) {
			const mid = G >> 1;
			mask[base + mid * G + mid] = 1;
		}

		const p = !(pressure > 0) ? 0 : pressure > SIM.PMAX ? SIM.PMAX : pressure;
		const rEff = Math.sqrt(Math.max(area, SIM.A_MIN) / Math.PI);
		const scale = (gain !== undefined ? gain : GLASS_RELIEF.MEMBRANE_GAIN) / Math.max(rEff, 8);
		let apex = 0;
		let apexX = cx;
		let apexY = cy;

		if (p > 0) {
			const invDx2 = 1 / (dx * dx);
			const invDy2 = 1 / (dy * dy);
			const invDen = 1 / (2 * (invDx2 + invDy2));
			const omega = GLASS_RELIEF.SOR_OMEGA;
			const iters = GLASS_RELIEF.SOR_ITERS;
			for (let it = 0; it < iters; it++) {
				for (let row = 1; row < G - 1; row++) {
					const rOff = base + row * G;
					for (let col = 1; col < G - 1; col++) {
						const i = rOff + col;
						if (!mask[i]) continue;
						const gs = ((h[i - 1] + h[i + 1]) * invDx2 + (h[i - G] + h[i + G]) * invDy2 + p) * invDen;
						h[i] += omega * (gs - h[i]);
					}
				}
			}
			for (let row = 1; row < G - 1; row++) {
				const rOff = base + row * G;
				for (let col = 1; col < G - 1; col++) {
					const i = rOff + col;
					if (!mask[i]) continue;
					const v = h[i] > 0 ? h[i] * scale : 0;
					h[i] = v;
					if (v > apex) {
						apex = v;
						apexX = ox + col * dx;
						apexY = oy + row * dy;
					}
				}
			}
		}

		state.fIndex[slot] = faceId;
		state.fGroup[slot] = groupIdx;
		state.fOx[slot] = ox;
		state.fOy[slot] = oy;
		state.fDx[slot] = dx;
		state.fDy[slot] = dy;
		state.fInvDx[slot] = 1 / dx;
		state.fInvDy[slot] = 1 / dy;
		state.fApex[slot] = apex;
		state.fApexX[slot] = apexX;
		state.fApexY[slot] = apexY;
		state.fCx[slot] = cx;
		state.fCy[slot] = cy;
		state.fReff[slot] = rEff;
		state.fP[slot] = p;
		state.fHue[slot] = hue || 0;
	},

	sampleHeight(state, slot, x, y) {
		const G = GLASS_RELIEF.GRID;
		const base = slot * GLASS_RELIEF.G2;
		const u = (x - state.fOx[slot]) * state.fInvDx[slot];
		const v = (y - state.fOy[slot]) * state.fInvDy[slot];
		if (u <= 0 || v <= 0 || u >= G - 1 || v >= G - 1) return 0;
		const c0 = u | 0;
		const r0 = v | 0;
		const fu = u - c0;
		const fv = v - r0;
		const i00 = base + r0 * G + c0;
		const h = state.hPool;
		const a = h[i00] + (h[i00 + 1] - h[i00]) * fu;
		const b = h[i00 + G] + (h[i00 + G + 1] - h[i00 + G]) * fu;
		return a + (b - a) * fv;
	},

	sampleGrad(state, slot, x, y, out) {
		const stepX = state.fDx[slot] * 0.5;
		const stepY = state.fDy[slot] * 0.5;
		const hx0 = GLASS_RELIEF.sampleHeight(state, slot, x - stepX, y);
		const hx1 = GLASS_RELIEF.sampleHeight(state, slot, x + stepX, y);
		const hy0 = GLASS_RELIEF.sampleHeight(state, slot, x, y - stepY);
		const hy1 = GLASS_RELIEF.sampleHeight(state, slot, x, y + stepY);
		out.gx = (hx1 - hx0) / (2 * stepX);
		out.gy = (hy1 - hy0) / (2 * stepY);
		return out;
	},

	solveWaterFromMask(state, nx, ny, heights, wetMask, tilt, params) {
		GLASS_RELIEF.ensureWater(state, nx, ny);
		if (wetMask !== state.wetScratch.wetMask) state.wetScratch.wetMask.set(wetMask);
		const dist = state.waterDist;
		const bank = state.waterBank;
		const tmp = state.waterBankTmp;
		const depth = state.waterDepth;
		const surf = state.waterSurface;
		const baseD = params && params.baseWaterDepth !== undefined ? params.baseWaterDepth : GLASS_RELIEF.BASE_WATER_DEPTH;
		const mAmp = params && params.meniscusAmp !== undefined ? params.meniscusAmp : GLASS_RELIEF.MENISCUS_AMP;
		const mW = Math.max(params && params.meniscusWidth !== undefined ? params.meniscusWidth : GLASS_RELIEF.DEFAULT_MENISCUS_WIDTH, 0.25);
		const s2 = GLASS_RELIEF.SQRT2;
		const n = nx * ny;

		let wetCount = 0;
		for (let i = 0; i < n; i++) {
			if (wetMask[i]) {
				dist[i] = 1e6;
				bank[i] = heights[i] + baseD;
				wetCount++;
			} else {
				dist[i] = 0;
				bank[i] = heights[i];
				depth[i] = 0;
				surf[i] = heights[i];
			}
		}
		state.wetCount = wetCount;
		if (wetCount === 0) {
			state.interiorWetCount = 0;
			state.maxWaterDepth = 0;
			state.waterVolume = 0;
			state.hasWater = false;
			return;
		}

		// two-pass chamfer distance transform inside wet cells (0 on dry cells, 1 on 4-adjacent shore)
		for (let y = 0; y < ny; y++) {
			const row = y * nx;
			for (let x = 0; x < nx; x++) {
				const i = row + x;
				if (!wetMask[i]) continue;
				let d = dist[i];
				if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
				if (y > 0) {
					const up = i - nx;
					if (dist[up] + 1 < d) d = dist[up] + 1;
					if (x > 0 && dist[up - 1] + s2 < d) d = dist[up - 1] + s2;
					if (x + 1 < nx && dist[up + 1] + s2 < d) d = dist[up + 1] + s2;
				}
				dist[i] = d;
			}
		}
		for (let y = ny - 1; y >= 0; y--) {
			const row = y * nx;
			for (let x = nx - 1; x >= 0; x--) {
				const i = row + x;
				if (!wetMask[i]) continue;
				let d = dist[i];
				if (x + 1 < nx && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
				if (y + 1 < ny) {
					const dn = i + nx;
					if (dist[dn] + 1 < d) d = dist[dn] + 1;
					if (x + 1 < nx && dist[dn + 1] + s2 < d) d = dist[dn + 1] + s2;
					if (x > 0 && dist[dn - 1] + s2 < d) d = dist[dn - 1] + s2;
				}
				dist[i] = d;
			}
		}

		// smooth local waterline in stored-height space so tilt drives a sloping sheet instead of pooling
		for (let it = 0; it < GLASS_RELIEF.BANK_SMOOTH_ITERS; it++) {
			for (let y = 0; y < ny; y++) {
				const row = y * nx;
				for (let x = 0; x < nx; x++) {
					const i = row + x;
					if (!wetMask[i]) {
						tmp[i] = heights[i];
						continue;
					}
					let sum = bank[i] * 2;
					let w = 2;
					if (x > 0) { sum += bank[i - 1]; w++; }
					if (x + 1 < nx) { sum += bank[i + 1]; w++; }
					if (y > 0) { sum += bank[i - nx]; w++; }
					if (y + 1 < ny) { sum += bank[i + nx]; w++; }
					tmp[i] = sum / w;
				}
			}
			bank.set(tmp);
		}

		let interior = 0;
		let maxD = 0;
		let vol = 0;
		const lastY = ny > 1 ? ny - 1 : 1;
		const tAmp = tilt > 0 ? tilt : 0;
		for (let y = 0; y < ny; y++) {
			const row = y * nx;
			const tiltY = tAmp * (1 - (2 * y) / lastY);
			for (let x = 0; x < nx; x++) {
				const i = row + x;
				if (!wetMask[i]) {
					depth[i] = 0;
					surf[i] = heights[i] + tiltY;
					continue;
				}
				if (x > 0 && x < nx - 1 && y > 0 && y < ny - 1
					&& wetMask[i - 1] && wetMask[i + 1] && wetMask[i - nx] && wetMask[i + nx]) {
					interior++;
				}
				const bed = heights[i];
				let d = bank[i] - bed;
				if (d < baseD) d = baseD;
				else if (d > GLASS_RELIEF.MAX_WATER_DEPTH) d = GLASS_RELIEF.MAX_WATER_DEPTH;
				const edge = dist[i] > 1 ? dist[i] - 1 : 0;
				const meniscus = mAmp * Math.exp(-edge / mW);
				const total = d + meniscus;
				depth[i] = total;
				surf[i] = bed + tiltY + total;
				if (total > maxD) maxD = total;
				vol += total;
			}
		}
		state.interiorWetCount = interior;
		state.maxWaterDepth = maxD;
		state.waterVolume = vol;
		state.hasWater = true;
	},

	update(state, sim, groups, params) {
		state.count = 0;
		if (!sim) {
			state.hasWater = false;
			state.wetCount = 0;
			state.interiorWetCount = 0;
			return;
		}
		const gain = params && params.membraneGain !== undefined ? params.membraneGain : GLASS_RELIEF.MEMBRANE_GAIN;
		if (groups && SIM.hasLiveGas(sim.scene)) {
			GLASS_RELIEF.ensureFaces(state, groups.length);
			const { nx, ny, fP, farea, fhue } = sim;
			let slot = 0;
			for (let g = 0; g < groups.length; g++) {
				const grp = groups[g];
				const f = grp.face;
				if (!GLASS_RELIEF.isBubbleFace(sim, f, grp)) continue;
				GLASS_RELIEF.ensureFaces(state, slot + 1);
				GLASS_RELIEF.solveFace(state, slot, f, g, grp.loops, nx, ny, fP[f], farea[f], fhue[f], gain);
				slot++;
			}
			state.count = slot;
		}

		if (SIM.isRiverScene(sim.scene) && sim.map && typeof EROSION !== 'undefined') {
			const map = sim.map;
			GLASS_RELIEF.ensureWater(state, map.nx, map.ny);
			// reuse EROSION's scanline rule on glass-owned scratch so sim.erosion stays untouched
			EROSION.updateWetMask(state.wetScratch, sim);
			GLASS_RELIEF.solveWaterFromMask(state, map.nx, map.ny, map.heights, state.wetScratch.wetMask, map.tilt, params);
		} else {
			state.hasWater = false;
			state.wetCount = 0;
			state.interiorWetCount = 0;
			state.maxWaterDepth = 0;
			state.waterVolume = 0;
		}
	},
};

if (typeof window !== 'undefined') window.GLASS_RELIEF = GLASS_RELIEF;
if (typeof module !== 'undefined') module.exports = GLASS_RELIEF;
