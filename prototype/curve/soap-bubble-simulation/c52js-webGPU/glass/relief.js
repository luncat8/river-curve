// owns: zero-alloc live-gas face classifier, per-face CPU Poisson membrane solver and read-only water depth field
// edit for: bubble face classification, Poisson grid/SOR parameters, sloped waterline and meniscus derivation

const GLASS_RELIEF = {
	GRID: 25,
	G2: 25 * 25,
	// 2-cell border on all four sides keeps the 4-tap bicubic B-spline strictly in bounds at the rim
	MARGIN: 2,
	SOR_ITERS: 44,
	SOR_ITERS_DENSE: 30,
	SOR_OMEGA: 1.68,
	MIN_THETA: 0.14,
	MEMBRANE_GAIN: 2.0,
	H_SCALE: 180,
	BASE_WATER_DEPTH: 0.008,
	MAX_WATER_DEPTH: 0.090,
	CHANNEL_DEPTH: 0.060,
	FREEBOARD: 0.016,
	MENISCUS_AMP: 0.006,
	DEFAULT_MENISCUS_WIDTH: 2.5,
	SQRT2: Math.SQRT2,

	create(initialFaces) {
		const cap = Math.max(initialFaces || 128, 16);
		const G2 = GLASS_RELIEF.G2;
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
			// single-face Shortley-Weller cut-cell scratch reused across every solved bubble
			thL: new Float32Array(G2),
			thR: new Float32Array(G2),
			thT: new Float32Array(G2),
			thB: new Float32Array(G2),
			swWL: new Float32Array(G2),
			swWR: new Float32Array(G2),
			swWT: new Float32Array(G2),
			swWB: new Float32Array(G2),
			swRhs: new Float32Array(G2),
			activeIdx: new Int32Array(G2),
			ghostMask: new Uint8Array(G2),
			ghostTmp: new Float32Array(G2),
			scanXs: new Float64Array(64),
			wNx: 0,
			wNy: 0,
			wetScratch: { nx: 0, ny: 0, wetMask: new Uint8Array(0), scanXs: new Float64Array(64) },
			waterDist: new Float32Array(0),
			waterDepth: new Float32Array(0),
			waterSurface: new Float32Array(0),
			waterCarve: new Float32Array(0),
			carveVer: 0,
			carveSig: 0,
			channelDepth: GLASS_RELIEF.CHANNEL_DEPTH,
			freeboard: GLASS_RELIEF.FREEBOARD,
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
		state.waterDepth = new Float32Array(n);
		state.waterSurface = new Float32Array(n);
		state.waterCarve = new Float32Array(n);
		state.carveSig = 0;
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
		const M = GLASS_RELIEF.MARGIN;
		const minT = GLASS_RELIEF.MIN_THETA;
		const mask = state.maskPool;
		const thL = state.thL;
		const thR = state.thR;
		const thT = state.thT;
		const thB = state.thB;
		thL.fill(1);
		thR.fill(1);
		thT.fill(1);
		thB.fill(1);
		let xs = state.scanXs;
		let inside = 0;
		const invDx = 1 / dx;
		const invDy = 1 / dy;

		// horizontal sweep: fill inside mask and record sub-cell left/right cut-cell fractions
		for (let row = M; row < G - M; row++) {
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
			const rOff = row * G;
			for (let k = 0; k + 1 < m; k += 2) {
				const uL = (xs[k] - ox) * invDx;
				const uR = (xs[k + 1] - ox) * invDx;
				let c0 = Math.ceil(uL);
				let c1 = Math.floor(uR);
				if (c0 < M) c0 = M;
				if (c1 > G - M - 1) c1 = G - M - 1;
				if (c0 > c1) continue;
				for (let c = c0; c <= c1; c++) {
					mask[base + rOff + c] = 1;
					inside++;
				}
				const dl = c0 - uL;
				const dr = uR - c1;
				if (dl >= 0 && dl < 1) thL[rOff + c0] = dl < minT ? minT : dl;
				if (dr >= 0 && dr < 1) thR[rOff + c1] = dr < minT ? minT : dr;
			}
		}

		// vertical sweep: record sub-cell top/bottom cut-cell fractions for smooth isotropic rims
		for (let col = M; col < G - M; col++) {
			const x = ox + col * dx;
			let m = 0;
			for (let l = 0; l < loops.length; l++) {
				const lp = loops[l];
				const len = lp.length;
				for (let i = 0; i < len; i++) {
					const a = lp[i];
					const b = lp[i + 1 < len ? i + 1 : 0];
					const ax = nx[a];
					const bx = nx[b];
					if ((ax > x) === (bx > x)) continue;
					if (m >= xs.length) {
						const next = new Float64Array(xs.length * 2);
						next.set(xs);
						xs = state.scanXs = next;
						state.allocs++;
					}
					const y = ny[a] + ((x - ax) / (bx - ax)) * (ny[b] - ny[a]);
					let k = m - 1;
					while (k >= 0 && xs[k] > y) {
						xs[k + 1] = xs[k];
						k--;
					}
					xs[k + 1] = y;
					m++;
				}
			}
			for (let k = 0; k + 1 < m; k += 2) {
				const vT = (xs[k] - oy) * invDy;
				const vB = (xs[k + 1] - oy) * invDy;
				let r0 = Math.ceil(vT);
				let r1 = Math.floor(vB);
				if (r0 < M) r0 = M;
				if (r1 > G - M - 1) r1 = G - M - 1;
				if (r0 > r1) continue;
				const dt = r0 - vT;
				const db = vB - r1;
				if (mask[base + r0 * G + col] && dt >= 0 && dt < 1) thT[r0 * G + col] = dt < minT ? minT : dt;
				if (mask[base + r1 * G + col] && db >= 0 && db < 1) thB[r1 * G + col] = db < minT ? minT : db;
			}
		}
		return inside;
	},

	extrapolateGhost(state, base) {
		const G = GLASS_RELIEF.GRID;
		const G2 = GLASS_RELIEF.G2;
		const mask = state.maskPool;
		const h = state.hPool;
		const gm = state.ghostMask;
		const tmp = state.ghostTmp;
		for (let i = 0; i < G2; i++) gm[i] = mask[base + i];
		// two linear-tangent rings prevent the 4-tap bicubic B-spline from flattening the rim contact slope
		for (let pass = 0; pass < 2; pass++) {
			for (let row = 0; row < G; row++) {
				const rOff = row * G;
				for (let col = 0; col < G; col++) {
					const li = rOff + col;
					if (gm[li]) continue;
					let sum = 0;
					let cnt = 0;
					if (col + 1 < G && gm[li + 1]) {
						const v1 = h[base + li + 1];
						sum += col + 2 < G && gm[li + 2] ? 2 * v1 - h[base + li + 2] : -v1;
						cnt++;
					}
					if (col > 0 && gm[li - 1]) {
						const v1 = h[base + li - 1];
						sum += col >= 2 && gm[li - 2] ? 2 * v1 - h[base + li - 2] : -v1;
						cnt++;
					}
					if (row + 1 < G && gm[li + G]) {
						const v1 = h[base + li + G];
						sum += row + 2 < G && gm[li + 2 * G] ? 2 * v1 - h[base + li + 2 * G] : -v1;
						cnt++;
					}
					if (row > 0 && gm[li - G]) {
						const v1 = h[base + li - G];
						sum += row >= 2 && gm[li - 2 * G] ? 2 * v1 - h[base + li - 2 * G] : -v1;
						cnt++;
					}
					if (cnt > 0) tmp[li] = sum / cnt;
					else tmp[li] = NaN;
				}
			}
			for (let i = 0; i < G2; i++) {
				if (!gm[i] && tmp[i] === tmp[i]) {
					h[base + i] = tmp[i];
					gm[i] = 1;
				}
			}
		}
	},

	solveFace(state, slot, faceId, groupIdx, loops, nx, ny, pressure, area, hue, gain, dense) {
		const G = GLASS_RELIEF.GRID;
		const G2 = GLASS_RELIEF.G2;
		const M = GLASS_RELIEF.MARGIN;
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
		const active = Math.max(G - 2 * M - 1, 2);
		const dx = spanX / active;
		const dy = spanY / active;
		const ox = minX - M * dx;
		const oy = minY - M * dy;
		const cx = nPts > 0 ? sumX / nPts : (minX + maxX) * 0.5;
		const cy = nPts > 0 ? sumY / nPts : (minY + maxY) * 0.5;

		const mask = state.maskPool;
		const h = state.hPool;
		mask.fill(0, base, base + G2);
		h.fill(0, base, base + G2);

		const inside = GLASS_RELIEF.rasterizeLoops(state, loops, nx, ny, ox, oy, dx, dy, base);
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
			const invDx2 = 2 / (dx * dx);
			const invDy2 = 2 / (dy * dy);
			const thL = state.thL;
			const thR = state.thR;
			const thT = state.thT;
			const thB = state.thB;
			const swWL = state.swWL;
			const swWR = state.swWR;
			const swWT = state.swWT;
			const swWB = state.swWB;
			const swRhs = state.swRhs;
			const activeIdx = state.activeIdx;
			const omega = GLASS_RELIEF.SOR_OMEGA;
			const om1 = 1 - omega;
			let activeCount = 0;
			for (let row = M; row < G - M; row++) {
				const rOff = row * G;
				for (let col = M; col < G - M; col++) {
					const li = rOff + col;
					const gi = base + li;
					if (!mask[gi]) continue;
					const tL = mask[gi - 1] ? 1 : thL[li];
					const tR = mask[gi + 1] ? 1 : thR[li];
					const tT = mask[gi - G] ? 1 : thT[li];
					const tB = mask[gi + G] ? 1 : thB[li];
					const wL = invDx2 / (tL * (tL + tR));
					const wR = invDx2 / (tR * (tL + tR));
					const wT = invDy2 / (tT * (tT + tB));
					const wB = invDy2 / (tB * (tT + tB));
					const k = omega / (wL + wR + wT + wB);
					swWL[activeCount] = wL * k;
					swWR[activeCount] = wR * k;
					swWT[activeCount] = wT * k;
					swWB[activeCount] = wB * k;
					swRhs[activeCount] = p * k;
					activeIdx[activeCount] = gi;
					activeCount++;
				}
			}
			const iters = dense ? GLASS_RELIEF.SOR_ITERS_DENSE : GLASS_RELIEF.SOR_ITERS;
			for (let it = 0; it < iters; it++) {
				for (let a = 0; a < activeCount; a++) {
					const gi = activeIdx[a];
					h[gi] = om1 * h[gi]
						+ swWL[a] * h[gi - 1] + swWR[a] * h[gi + 1]
						+ swWT[a] * h[gi - G] + swWB[a] * h[gi + G]
						+ swRhs[a];
				}
			}
			for (let a = 0; a < activeCount; a++) {
				const gi = activeIdx[a];
				const v = h[gi] > 0 ? h[gi] * scale : 0;
				h[gi] = v;
				if (v > apex) {
					apex = v;
					const li = gi - base;
					const row = (li / G) | 0;
					apexX = ox + (li - row * G) * dx;
					apexY = oy + row * dy;
				}
			}
			GLASS_RELIEF.extrapolateGhost(state, base);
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

	// C2-continuous uniform cubic B-spline height and analytical gradient over the ghost-padded Poisson grid
	sampleBSpline(state, slot, x, y, outGrad) {
		const G = GLASS_RELIEF.GRID;
		const base = slot * GLASS_RELIEF.G2;
		const invDx = state.fInvDx[slot];
		const invDy = state.fInvDy[slot];
		let u = (x - state.fOx[slot]) * invDx;
		let v = (y - state.fOy[slot]) * invDy;
		if (u < 1) u = 1;
		else if (u > G - 2.0001) u = G - 2.0001;
		if (v < 1) v = 1;
		else if (v > G - 2.0001) v = G - 2.0001;
		const c0 = u | 0;
		const r0 = v | 0;
		const tx = u - c0;
		const ty = v - r0;
		const tx2 = tx * tx;
		const tx3 = tx2 * tx;
		const ty2 = ty * ty;
		const ty3 = ty2 * ty;
		const k6 = 1 / 6;
		const wx0 = (1 - 3 * tx + 3 * tx2 - tx3) * k6;
		const wx1 = (4 - 6 * tx2 + 3 * tx3) * k6;
		const wx2 = (1 + 3 * tx + 3 * tx2 - 3 * tx3) * k6;
		const wx3 = tx3 * k6;
		const wy0 = (1 - 3 * ty + 3 * ty2 - ty3) * k6;
		const wy1 = (4 - 6 * ty2 + 3 * ty3) * k6;
		const wy2 = (1 + 3 * ty + 3 * ty2 - 3 * ty3) * k6;
		const wy3 = ty3 * k6;
		const h = state.hPool;
		const p0 = base + (r0 - 1) * G + (c0 - 1);
		const p1 = p0 + G;
		const p2 = p1 + G;
		const p3 = p2 + G;
		const s0 = wx0 * h[p0] + wx1 * h[p0 + 1] + wx2 * h[p0 + 2] + wx3 * h[p0 + 3];
		const s1 = wx0 * h[p1] + wx1 * h[p1 + 1] + wx2 * h[p1 + 2] + wx3 * h[p1 + 3];
		const s2 = wx0 * h[p2] + wx1 * h[p2 + 1] + wx2 * h[p2 + 2] + wx3 * h[p2 + 3];
		const s3 = wx0 * h[p3] + wx1 * h[p3 + 1] + wx2 * h[p3 + 2] + wx3 * h[p3 + 3];
		const val = wy0 * s0 + wy1 * s1 + wy2 * s2 + wy3 * s3;
		if (outGrad) {
			const dx0 = -0.5 * (1 - tx) * (1 - tx);
			const dx1 = 1.5 * tx2 - 2 * tx;
			const dx2 = -1.5 * tx2 + tx + 0.5;
			const dx3 = 0.5 * tx2;
			const dy0 = -0.5 * (1 - ty) * (1 - ty);
			const dy1 = 1.5 * ty2 - 2 * ty;
			const dy2 = -1.5 * ty2 + ty + 0.5;
			const dy3 = 0.5 * ty2;
			const gx0 = dx0 * h[p0] + dx1 * h[p0 + 1] + dx2 * h[p0 + 2] + dx3 * h[p0 + 3];
			const gx1 = dx0 * h[p1] + dx1 * h[p1 + 1] + dx2 * h[p1 + 2] + dx3 * h[p1 + 3];
			const gx2 = dx0 * h[p2] + dx1 * h[p2 + 1] + dx2 * h[p2 + 2] + dx3 * h[p2 + 3];
			const gx3 = dx0 * h[p3] + dx1 * h[p3 + 1] + dx2 * h[p3 + 2] + dx3 * h[p3 + 3];
			outGrad.gx = (wy0 * gx0 + wy1 * gx1 + wy2 * gx2 + wy3 * gx3) * invDx;
			outGrad.gy = (dy0 * s0 + dy1 * s1 + dy2 * s2 + dy3 * s3) * invDy;
		}
		return val > 0 ? val : 0;
	},

	sampleHeight(state, slot, x, y) {
		return GLASS_RELIEF.sampleBSpline(state, slot, x, y, null);
	},

	sampleGrad(state, slot, x, y, out) {
		GLASS_RELIEF.sampleBSpline(state, slot, x, y, out);
		return out;
	},

	solveWaterFromMask(state, nx, ny, heights, wetMask, tilt, params) {
		GLASS_RELIEF.ensureWater(state, nx, ny);
		if (wetMask !== state.wetScratch.wetMask) state.wetScratch.wetMask.set(wetMask);
		const dist = state.waterDist;
		const depth = state.waterDepth;
		const surf = state.waterSurface;
		const carve = state.waterCarve;
		const baseD = params && params.baseWaterDepth !== undefined ? params.baseWaterDepth : GLASS_RELIEF.BASE_WATER_DEPTH;
		const mAmp = params && params.meniscusAmp !== undefined ? params.meniscusAmp : GLASS_RELIEF.MENISCUS_AMP;
		const mW = Math.max(params && params.meniscusWidth !== undefined ? params.meniscusWidth : GLASS_RELIEF.DEFAULT_MENISCUS_WIDTH, 0.25);
		const gain = Math.max(params && params.channelDepth !== undefined ? params.channelDepth : GLASS_RELIEF.CHANNEL_DEPTH, 0);
		const free = Math.min(Math.max(params && params.freeboard !== undefined ? params.freeboard : GLASS_RELIEF.FREEBOARD, 0), gain > 0 ? gain : GLASS_RELIEF.FREEBOARD);
		const s2 = GLASS_RELIEF.SQRT2;
		const n = nx * ny;

		let wetCount = 0;
		let sig = 5381;
		for (let i = 0; i < n; i++) {
			const wet = wetMask[i] ? 1 : 0;
			sig = (Math.imul(sig, 33) + wet) | 0;
			if (!wet) {
				dist[i] = 0;
				depth[i] = 0;
				carve[i] = 0;
				surf[i] = heights[i];
				continue;
			}
			dist[i] = 1e6;
			depth[i] = 0;
			carve[i] = 0;
			wetCount++;
		}
		state.wetCount = wetCount;
		state.channelDepth = gain;
		state.freeboard = free;
		const key = sig ^ Math.imul(Math.round(gain * 1e5), 2654435761) ^ Math.imul(Math.round(free * 1e5), 40503);
		if (key !== state.carveSig) {
			state.carveSig = key;
			state.carveVer = (state.carveVer + 1) | 0;
		}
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
		let maxDist = 1;
		for (let i = 0; i < n; i++) if (wetMask[i] && dist[i] > maxDist) maxDist = dist[i];
		const poolW = Math.max(maxDist * 0.8, 2);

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
					carve[i] = 0;
					surf[i] = heights[i] + tiltY;
					continue;
				}
				if (x > 0 && x < nx - 1 && y > 0 && y < ny - 1
					&& wetMask[i - 1] && wetMask[i + 1] && wetMask[i - nx] && wetMask[i + nx]) {
					interior++;
				}
				// U-shaped cross-section: steep at the shore, flat floor, zero slope at the centre
				const u = Math.min(Math.max((dist[i] - 1) / poolW, 0), 1);
				const prof = 1 - (1 - u) * (1 - u);
				carve[i] = free + gain * prof;
				const edge = dist[i] > 1 ? dist[i] - 1 : 0;
				const meniscus = mAmp * Math.exp(-edge / mW);
				const bed = heights[i] + tiltY - carve[i];
				let d = gain * prof + meniscus;
				if (d < baseD) d = baseD;
				else if (d > GLASS_RELIEF.MAX_WATER_DEPTH) d = GLASS_RELIEF.MAX_WATER_DEPTH;
				const top = heights[i] + tiltY;
				let surface = bed + d;
				if (surface > top) surface = top;
				depth[i] = surface - bed;
				surf[i] = surface;
				if (depth[i] > maxD) maxD = depth[i];
				vol += depth[i];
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
			const dense = groups.length > 64;
			let slot = 0;
			for (let g = 0; g < groups.length; g++) {
				const grp = groups[g];
				const f = grp.face;
				if (!GLASS_RELIEF.isBubbleFace(sim, f, grp)) continue;
				GLASS_RELIEF.ensureFaces(state, slot + 1);
				GLASS_RELIEF.solveFace(state, slot, f, g, grp.loops, nx, ny, fP[f], farea[f], fhue[f], gain, dense);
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
