// owns: capacity-driven erosion/sedimentation, hill resistance, wet-bed smoothing and sediment ledger
// edit for: brush kernel, transport capacity, helical offset, bed diffusion, talus slumping

const EROSION = {
	BRUSH_RADIUS: 4.2,
	BRUSH_RADIUS2: 4.2 * 4.2,
	INV_BRUSH_RADIUS2: 1 / (4.2 * 4.2),
	MAX_BED_HEIGHT: 0.45,
	TALUS_SLOPE: 0.004,
	BANK_PROBE_PX: 12,

	clamp(v, a, b) {
		return v < a ? a : v > b ? b : v;
	},

	sumHeights(heights) {
		let sum = 0;
		let comp = 0;
		for (let i = 0; i < heights.length; i++) {
			const y = heights[i] - comp;
			const t = sum + y;
			comp = (t - sum) - y;
			sum = t;
		}
		return sum;
	},

	create(nx, ny) {
		const size = nx * ny;
		return {
			nx,
			ny,
			size,
			initialHeights: new Float32Array(size),
			wetMask: new Uint8Array(size),
			delta: new Float32Array(size),
			scanXs: new Float64Array(256),
			ki: new Int32Array(128),
			kw: new Float32Array(128),
			terrainMass0: 0,
			input: 0,
			eroded: 0,
			deposited: 0,
			exported: 0,
			dirty: false,
			gpuCapture: false,
			gpuBrushes: null,
			gpuSmoothing: null,
			gpuCaptureUnsupported: false,
		};
	},

	beginGpuCapture(er) {
		er.gpuCapture = true;
		er.gpuBrushes = [];
		er.gpuSmoothing = null;
		er.gpuCaptureUnsupported = false;
	},

	endGpuCapture(er) {
		er.gpuCapture = false;
		return {
			brushes: er.gpuBrushes || [],
			smoothing: er.gpuSmoothing,
			unsupported: er.gpuCaptureUnsupported,
		};
	},

	resetBaseline(er, map) {
		er.initialHeights.set(map.heights);
		er.terrainMass0 = EROSION.sumHeights(map.heights);
		er.wetMask.fill(0);
		er.delta.fill(0);
		er.input = 0;
		er.eroded = 0;
		er.deposited = 0;
		er.exported = 0;
		er.dirty = true;
	},

	sampleStoredHeight(map, cx, cy) {
		const nx = map.nx;
		const ny = map.ny;
		const x = cx < 0 ? 0 : cx > nx - 1 ? nx - 1 : cx;
		const y = cy < 0 ? 0 : cy > ny - 1 ? ny - 1 : cy;
		const x0 = Math.floor(x);
		const y0 = Math.floor(y);
		const x1 = x0 < nx - 1 ? x0 + 1 : x0;
		const y1 = y0 < ny - 1 ? y0 + 1 : y0;
		const fx = x - x0;
		const fy = y - y0;
		const h = map.heights;
		const a = h[x0 + y0 * nx];
		const b = h[x1 + y0 * nx];
		const c = h[x0 + y1 * nx];
		const d = h[x1 + y1 * nx];
		return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
	},

	/**
	 * Smooth mobility factor in (0, 1] when a river wall node is pushed outward
	 * in unit direction (ux, uy). Measured against stored heights (without global tilt)
	 * so untouched hills resist outward bank migration until particles erode them down.
	 */
	bankMobility(sim, x, y, ux, uy, resistance) {
		if (!(resistance > 0) || !sim.map)
			return 1;
		const map = sim.map;
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		const sx = (map.nx - 1) / (2 * sim.hx);
		const sy = (map.ny - 1) / (2 * sim.hy);
		const outH = EROSION.sampleStoredHeight(map, (x + ux * EROSION.BANK_PROBE_PX - x0) * sx, (y + uy * EROSION.BANK_PROBE_PX - y0) * sy);
		const inH = EROSION.sampleStoredHeight(map, (x - ux * (EROSION.BANK_PROBE_PX * 0.5) - x0) * sx, (y - uy * (EROSION.BANK_PROBE_PX * 0.5) - y0) * sy);
		const dh = outH - inH;
		return dh > 0 ? Math.max(0.08, 1 / (1 + resistance * dh)) : 1;
	},

	/**
	 * Apply a smooth sub-cell brush edit to map.heights.
	 * signedAmount < 0 erodes (clamped to minHeight); > 0 deposits (clamped to MAX_BED_HEIGHT).
	 * Returns the exact signed Float32-measured terrain height sum added (<= 0 for erosion, >= 0 for deposition).
	 */
	applyBrush(er, map, cx, cy, signedAmount, minHeight, maxHeight = EROSION.MAX_BED_HEIGHT, radius = EROSION.BRUSH_RADIUS, clampBudget = false) {
		if (!(Math.abs(signedAmount) > 1e-12))
			return 0;
		const nx = er.nx;
		const ny = er.ny;
		const r = radius > 0.5 ? radius : 0.5;
		const r2 = r === EROSION.BRUSH_RADIUS ? EROSION.BRUSH_RADIUS2 : r * r;
		const invR2 = r === EROSION.BRUSH_RADIUS ? EROSION.INV_BRUSH_RADIUS2 : 1 / r2;
		const x = cx < 0 ? 0 : cx > nx - 1 ? nx - 1 : cx;
		const y = cy < 0 ? 0 : cy > ny - 1 ? ny - 1 : cy;
		const x0 = Math.max(0, Math.floor(x - r));
		const x1 = Math.min(nx - 1, Math.ceil(x + r));
		const y0 = Math.max(0, Math.floor(y - r));
		const y1 = Math.min(ny - 1, Math.ceil(y + r));
		const ki = er.ki;
		const kw = er.kw;
		const cap = ki.length;
		let count = 0;
		let wSum = 0;
		for (let iy = y0; iy <= y1; iy++) {
			const dy = iy - y;
			const dy2 = dy * dy;
			for (let ix = x0; ix <= x1; ix++) {
				const dx = ix - x;
				const d2 = dx * dx + dy2;
				if (d2 >= r2 || count >= cap)
					continue;
				const t = 1 - d2 * invR2;
				const w = t * t;
				ki[count] = ix + iy * nx;
				kw[count] = w;
				wSum += w;
				count++;
			}
		}
		if (count === 0 || !(wSum > 0))
			return 0;
		const invW = signedAmount / wSum;
		const h = map.heights;
		let measured = 0;
		if (signedAmount < 0) {
			for (let k = 0; k < count; k++) {
				const i = ki[k];
				const prev = h[i];
				if (prev <= minHeight)
					continue;
				const next = prev + kw[k] * invW;
				h[i] = next < minHeight ? minHeight : next;
				measured += h[i] - prev;
			}
		}
		else {
			for (let k = 0; k < count; k++) {
				const i = ki[k];
				const prev = h[i];
				if (prev >= maxHeight)
					continue;
				const next = prev + kw[k] * invW;
				h[i] = next > maxHeight ? maxHeight : next;
				const d = h[i] - prev;
				if (clampBudget && d > 0 && measured + d > signedAmount) {
					h[i] = prev;
					continue;
				}
				measured += d;
			}
		}
		if (measured !== 0)
			er.dirty = true;
		if (er.gpuCapture && measured !== 0) {
			if (clampBudget || r > 7 || er.gpuBrushes.length >= 256) {
				er.gpuCaptureUnsupported = true;
			} else if (!er.gpuCaptureUnsupported) {
				er.gpuBrushes.push({
					cx: x, cy: y, signedAmount, minHeight, maxHeight, radius: r, measured,
				});
			}
		}
		return measured;
	},

	/**
	 * Unified erosion-sedimentation step for one particle using deficit = capacity - sediment.
	 * Fast/bank-pressing particles are undersaturated and carve outward (eating hills behind the bank);
	 * slow/oversaturated particles deposit toward the inside of their curve (secondary helical flow -> point bars).
	 */
	exchangeParticle(er, sim, p, preSpeed, dt) {
		const P = sim.params;
		const capScale = P.sedimentCapacity;
		if (!(capScale > 0) || !sim.map)
			return;
		const maxS = Math.max(1, P.maxSpeed);
		const vNorm = EROSION.clamp(preSpeed / maxS, 0, 1.3);
		const bankW = p.bankW;
		const bankMag = bankW > 0 ? Math.hypot(p.bankX, p.bankY) : 0;
		const hasBank = bankMag > 1e-6;
		const outX = hasBank ? p.bankX / bankMag : 0;
		const outY = hasBank ? p.bankY / bankMag : 0;
		const impact = hasBank ? Math.min(2, bankW) : 0;
		const bendAbs = Math.abs(p.bend);
		// sub-quadratic power avoids dumping a choking dam on mild valley slowdowns while still starving slow inner bends
		const energy = vNorm > 0 ? Math.pow(vNorm, 1.35) : 0;
		const bendBoost = 1 + P.bankErode * (impact * 0.85 + bendAbs * 0.45);
		const capacity = capScale * energy * bendBoost;
		const deficit = capacity - p.sediment;
		if (!(Math.abs(deficit) > 1e-10))
			return;
		const map = sim.map;
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		const sx = (map.nx - 1) / (2 * sim.hx);
		const sy = (map.ny - 1) / (2 * sim.hy);
		const cx0 = (p.x - x0) * sx;
		const cy0 = (p.y - y0) * sy;
		let cx = cx0;
		let cy = cy0;
		const localBed = EROSION.sampleStoredHeight(map, cx0, cy0);
		// unit flow direction and inner-bend normal from smoothed turn angle p.bend (left normal = (-uy, ux))
		const curSpeed = Math.hypot(p.vx, p.vy);
		const fx = curSpeed > 4 ? p.vx / curSpeed : 0;
		const fy = curSpeed > 4 ? p.vy / curSpeed : 1;
		const inBendX = -fy * p.bend;
		const inBendY = fx * p.bend;
		const helical = P.helicalShift;
		if (deficit > 0 && P.erodeRate > 0) {
			const rate = P.erodeRate * (1 + P.bankErode * (impact * 1.4 + bendAbs * 0.6));
			const want = Math.min(deficit, deficit * rate * dt);
			let floor;
			if (hasBank) {
				// reach across the film wall to shave resisting hills down toward a gentle outer-bend thalweg pool
				const reach = 2.6 + 1.8 * Math.min(1, impact);
				cx += outX * reach;
				cy += outY * reach;
				floor = Math.max(P.bedFloor, localBed - 0.008);
			}
			else {
				if (helical > 0) {
					cx -= inBendX * helical * 0.6;
					cy -= inBendY * helical * 0.6;
				}
				// grade toward downstream base level so mid-channel scour never digs a self-trapping pothole
				const aheadH = EROSION.sampleStoredHeight(map, cx0 + fx * 5, cy0 + fy * 5);
				floor = Math.max(P.bedFloor, Math.min(localBed, aheadH) - 0.002);
			}
			const delta = EROSION.applyBrush(er, map, cx, cy, -want, floor);
			if (delta < 0) {
				p.sediment -= delta;
				er.eroded -= delta;
			}
		}
		else if (deficit < 0 && P.depositRate > 0 && p.sediment > 0) {
			// do not dump sediment onto the outer bank during active outward impact
			if (impact > 0.3 && (outX * p.vx + outY * p.vy) > 0)
				return;
			const excess = -deficit;
			const slowGain = 1 + 1.8 * Math.max(0, 0.5 - vNorm);
			// keep deposition gentler in straight fast reaches so sediment forms point bars instead of plugging the thalweg
			const placeGain = bendAbs > 0.08 ? 0.55 + 0.9 * bendAbs : 0.45;
			const want = Math.min(p.sediment, excess * P.depositRate * slowGain * placeGain * dt);
			if (helical > 0 && bendAbs > 0.04) {
				const sign = p.bend > 0 ? 1 : -1;
				const shift = helical * (0.45 + 0.55 * bendAbs);
				cx += -fy * sign * shift;
				cy += fx * sign * shift;
			}
			else if (hasBank) {
				cx -= outX * 2.0;
				cy -= outY * 2.0;
			}
			const ceil = Math.min(EROSION.MAX_BED_HEIGHT, localBed + 0.035);
			const delta = EROSION.applyBrush(er, map, cx, cy, want, P.bedFloor, ceil);
			if (delta > 0) {
				p.sediment -= delta;
				if (p.sediment < 0)
					p.sediment = 0;
				er.deposited += delta;
			}
		}
	},

	updateWetMask(er, sim) {
		const nx = er.nx;
		const ny = er.ny;
		const mask = er.wetMask;
		mask.fill(0);
		const { nx: px, ny: py, ea, eb, eL, eR, ealive, friver } = sim;
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		const bw = 2 * sim.hx;
		const bh = 2 * sim.hy;
		const nE = ea.length;
		let xs = er.scanXs;
		for (let row = 0; row < ny; row++) {
			const y = y0 + (row / (ny - 1)) * bh;
			let m = 0;
			for (let e = 0; e < nE; e++) {
				if (!ealive[e])
					continue;
				const L = eL[e];
				const R = eR[e];
				const rL = L >= 0 && friver[L] === 1;
				const rR = R >= 0 && friver[R] === 1;
				if (rL === rR)
					continue;
				const a = ea[e];
				const b = eb[e];
				const ay = py[a];
				const by = py[b];
				if ((ay > y) === (by > y))
					continue;
				if (m >= xs.length) {
					const next = new Float64Array(xs.length * 2);
					next.set(xs);
					xs = er.scanXs = next;
				}
				const x = px[a] + ((y - ay) / (by - ay)) * (px[b] - px[a]);
				// insertion sort: typically 2-4 crossings per scanline
				let k = m - 1;
				while (k >= 0 && xs[k] > x) {
					xs[k + 1] = xs[k];
					k--;
				}
				xs[k + 1] = x;
				m++;
			}
			const off = row * nx;
			const scale = (nx - 1) / bw;
			for (let k = 0; k + 1 < m; k += 2) {
				let c0 = Math.ceil((xs[k] - x0) * scale);
				let c1 = Math.floor((xs[k + 1] - x0) * scale);
				if (c0 < 0)
					c0 = 0;
				if (c1 >= nx)
					c1 = nx - 1;
				for (let c = c0; c <= c1; c++)
					mask[off + c] = 1;
			}
		}
	},

	/**
	 * Mass-conserving diffusion of stored heights (excluding live tilt) inside the wet river channel,
	 * plus gentle downhill talus slumping where steep dry bank cliffs border the wet bed.
	 */
	smoothRiverBed(er, sim, dt, talusSlope = EROSION.TALUS_SLOPE) {
		const P = sim.params;
		const kWet = Math.min(0.2, P.bedSmooth * dt);
		const kSlump = Math.min(0.1, P.bankSlump * dt);
		if (!(kWet > 0) && !(kSlump > 0))
			return;
		EROSION.updateWetMask(er, sim);
		const nx = er.nx;
		const ny = er.ny;
		const wet = er.wetMask;
		const h = sim.map.heights;
		const d = er.delta;
		d.fill(0);
		for (let y = 0; y < ny; y++) {
			const row = y * nx;
			for (let x = 0; x < nx; x++) {
				const i = row + x;
				const wi = wet[i];
				const hi = h[i];
				if (x + 1 < nx) {
					const j = i + 1;
					const wj = wet[j];
					if (wi && wj) {
						const f = kWet * (hi - h[j]);
						d[i] -= f;
						d[j] += f;
					}
					else if (kSlump > 0 && wi !== wj) {
						const diff = hi - h[j];
						if (wj && diff > talusSlope) {
							const f = kSlump * (diff - talusSlope);
							d[i] -= f;
							d[j] += f;
						}
						else if (wi && -diff > talusSlope) {
							const f = kSlump * (-diff - talusSlope);
							d[i] += f;
							d[j] -= f;
						}
					}
				}
				if (y + 1 < ny) {
					const j = i + nx;
					const wj = wet[j];
					if (wi && wj) {
						const f = kWet * (hi - h[j]);
						d[i] -= f;
						d[j] += f;
					}
					else if (kSlump > 0 && wi !== wj) {
						const diff = hi - h[j];
						if (wj && diff > talusSlope) {
							const f = kSlump * (diff - talusSlope);
							d[i] -= f;
							d[j] += f;
						}
						else if (wi && -diff > talusSlope) {
							const f = kSlump * (-diff - talusSlope);
							d[i] += f;
							d[j] -= f;
						}
					}
				}
			}
		}
		let moved = false;
		for (let i = 0; i < er.size; i++) {
			const di = d[i];
			if (di !== 0) {
				h[i] += di;
				moved = true;
			}
		}
		if (moved)
			er.dirty = true;
		if (er.gpuCapture) {
			if (er.gpuSmoothing) {
				er.gpuCaptureUnsupported = true;
			} else {
				er.gpuSmoothing = {
					wetMask: new Uint8Array(wet),
					kWet, kSlump, talusSlope,
				};
			}
		}
	},

	measure(er, sim) {
		EROSION.updateWetMask(er, sim);
		const h = sim.map.heights;
		const h0 = er.initialHeights;
		const terrainNow = EROSION.sumHeights(h);
		let suspended = 0;
		for (let i = 0; i < sim.particles.length; i++)
			suspended += sim.particles[i].sediment || 0;
		let minDelta = 0;
		let maxDelta = 0;
		let wetCells = 0;
		let wetGradSum = 0;
		let wetGrad0Sum = 0;
		const nx = er.nx;
		const ny = er.ny;
		const wet = er.wetMask;
		for (let y = 0; y < ny; y++) {
			const row = y * nx;
			for (let x = 0; x < nx; x++) {
				const i = row + x;
				const dh = h[i] - h0[i];
				if (dh < minDelta)
					minDelta = dh;
				if (dh > maxDelta)
					maxDelta = dh;
				if (wet[i] && x > 0 && x < nx - 1 && y > 0 && y < ny - 1 && wet[i - 1] && wet[i + 1] && wet[i - nx] && wet[i + nx]) {
					const gx = (h[i + 1] - h[i - 1]) * 0.5;
					const gy = (h[i + nx] - h[i - nx]) * 0.5;
					wetGradSum += Math.hypot(gx, gy);
					const gx0 = (h0[i + 1] - h0[i - 1]) * 0.5;
					const gy0 = (h0[i + nx] - h0[i - nx]) * 0.5;
					wetGrad0Sum += Math.hypot(gx0, gy0);
					wetCells++;
				}
			}
		}
		const drift = (terrainNow + suspended + er.exported) - (er.terrainMass0 + er.input);
		return {
			terrainDelta: terrainNow - er.terrainMass0,
			input: er.input,
			eroded: er.eroded,
			deposited: er.deposited,
			suspended,
			exported: er.exported,
			drift,
			minDelta,
			maxDelta,
			wetCells,
			wetRoughness: wetCells > 0 ? wetGradSum / wetCells : 0,
			wetRoughness0: wetCells > 0 ? wetGrad0Sum / wetCells : 0,
		};
	},
};

if (typeof module !== 'undefined') module.exports = EROSION;
