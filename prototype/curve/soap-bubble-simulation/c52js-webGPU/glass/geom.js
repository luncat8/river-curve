// owns: zero-alloc 3D CPU mesh builders for terrain, dish, Poisson membrane shells, mercury water, ribbons and gallery presets
// edit for: vertex layouts, subdivision density, hole bridging, water skirt geometry, gallery shell arrangements

const GLASS_GEOM = {
	STRIDE_TERRAIN: 8,
	STRIDE_SOLID: 8,
	STRIDE_WATER: 10,
	STRIDE_GLASS: 10,
	MAX_GALLERY: 64,
	GALLERY_STRIDE: 8,
	CORNER_SEGS: 10,
	MAX_BEADS: 512,
	// 180k verts * 40 B = 7.2 MB, well below the default 256 MB WebGPU maxBufferSize even in dense foam
	MAX_GLASS_VERTS: 180000,
	// open scratch for K <= 10 barycentric/polar wedge grid: (K+1)*(K+2)/2 = 66 vertices
	GRID_V_MAX: 80,

	makeF32(initialFloats) {
		return {
			data: new Float32Array(initialFloats || 1024),
			n: 0,
			allocs: 0,
		};
	},

	needF32(buf, extra) {
		const want = buf.n + extra;
		if (want <= buf.data.length) return;
		let cap = buf.data.length > 0 ? buf.data.length : 1024;
		while (cap < want) cap *= 2;
		const next = new Float32Array(cap);
		next.set(buf.data.subarray(0, buf.n));
		buf.data = next;
		buf.allocs++;
	},

	makeU32(initialInts) {
		return {
			data: new Uint32Array(initialInts || 1024),
			n: 0,
			allocs: 0,
		};
	},

	needU32(buf, extra) {
		const want = buf.n + extra;
		if (want <= buf.data.length) return;
		let cap = buf.data.length > 0 ? buf.data.length : 1024;
		while (cap < want) cap *= 2;
		const next = new Uint32Array(cap);
		next.set(buf.data.subarray(0, buf.n));
		buf.data = next;
		buf.allocs++;
	},

	create() {
		const g = {
			terrainV: GLASS_GEOM.makeF32(128 * 256 * 8),
			terrainI: GLASS_GEOM.makeU32(127 * 255 * 6),
			terrainIsDish: false,
			terrainDirty: true,
			terrainIdxNx: 0,
			terrainIdxNy: 0,
			terrainMap: null,
			terrainVer: -1,
			terrainTilt: NaN,
			terrainHScale: NaN,
			terrainCarveVer: -1,
			terrainHeightDirty: true,
			terrainH: new Float32Array(0),
			terrainH0: new Float32Array(0),

			solidV: GLASS_GEOM.makeF32(65536),
			waterV: GLASS_GEOM.makeF32(128 * 128 * 10),
			glassV: GLASS_GEOM.makeF32(16384 * 10),
			gallery: new Float32Array(GLASS_GEOM.MAX_GALLERY * GLASS_GEOM.GALLERY_STRIDE),
			galleryCount: 0,

			shellCap: 128,
			shellCount: 0,
			faceFirst: new Int32Array(128),
			faceCount: new Int32Array(128),
			faceId: new Int32Array(128),
			faceCx: new Float32Array(128),
			faceCy: new Float32Array(128),
			faceCz: new Float32Array(128),
			faceApex: new Float32Array(128),
			faceOrder: new Int32Array(128),
			faceDist2: new Float32Array(128),
			rimCount: 0,
			rimMaxH: 0,
			waterCellQuads: 0,

			triGroups: null,
			triData: new Int32Array(8192),
			triDataLen: 0,
			triOff: new Int32Array(128).fill(-1),
			triLen: new Int32Array(128),
			triScratch: MESH.createTriScratch(),
			mergedLoop: [],
			tmpLoop: [],
			holeUsed: new Uint8Array(64),
			rectPts: new Float32Array((GLASS_GEOM.CORNER_SEGS + 1) * 8),

			stamp: 0,
			nodeStamp: new Int32Array(2048),
			nodeDeg: new Uint8Array(2048),
			nodeAdj: new Int32Array(2048 * 6),
			gradScratch: { gx: 0, gy: 0 },
			// flat barycentric vertex scratch: x, baseY, z, h, nx, ny, nz, isRim
			baryScratch: new Float32Array(GLASS_GEOM.GRID_V_MAX * 8),
			ringFrac: new Float32Array(12),
			starFlag: new Uint8Array(128),
			starCx: new Float64Array(128),
			starCy: new Float64Array(128),
			allocs: 0,
		};
		GLASS_GEOM.fillGalleryPreset(g, 1);
		return g;
	},

	totalAllocs(g) {
		return g.allocs + g.terrainV.allocs + g.terrainI.allocs
			+ g.solidV.allocs + g.waterV.allocs + g.glassV.allocs;
	},

	ensureShellCap(g, want) {
		if (want <= g.shellCap) return;
		let cap = g.shellCap;
		while (cap < want) cap *= 2;
		g.faceFirst = new Int32Array(cap);
		g.faceCount = new Int32Array(cap);
		g.faceId = new Int32Array(cap);
		g.faceCx = new Float32Array(cap);
		g.faceCy = new Float32Array(cap);
		g.faceCz = new Float32Array(cap);
		g.faceApex = new Float32Array(cap);
		g.faceOrder = new Int32Array(cap);
		g.faceDist2 = new Float32Array(cap);
		g.shellCap = cap;
		g.allocs++;
	},

	ensureNodeStamp(g, n) {
		if (n <= g.nodeStamp.length) return;
		let cap = g.nodeStamp.length;
		while (cap < n) cap *= 2;
		g.nodeStamp = new Int32Array(cap);
		g.nodeDeg = new Uint8Array(cap);
		g.nodeAdj = new Int32Array(cap * 6);
		g.allocs++;
	},

	stampEdge(g, a, b) {
		const st = g.stamp;
		if (g.nodeStamp[a] !== st) {
			g.nodeStamp[a] = st;
			g.nodeDeg[a] = 0;
		}
		const d = g.nodeDeg[a];
		if (d < 6) {
			g.nodeAdj[a * 6 + d] = b;
			g.nodeDeg[a] = d + 1;
		}
	},

	hasStampedEdge(g, a, b) {
		if (g.nodeStamp[a] !== g.stamp) return false;
		const d = g.nodeDeg[a];
		const base = a * 6;
		for (let i = 0; i < d; i++) {
			if (g.nodeAdj[base + i] === b) return true;
		}
		return false;
	},

	signedArea(loop, nx, ny) {
		let a = 0;
		const len = loop.length;
		for (let i = 0; i < len; i++) {
			const u = loop[i];
			const v = loop[i + 1 < len ? i + 1 : 0];
			a += nx[u] * ny[v] - nx[v] * ny[u];
		}
		return a * 0.5;
	},

	bridgeLoops(g, loops, nx, ny) {
		if (loops.length === 1) return loops[0];
		let outerIdx = 0;
		let bestArea = -1;
		for (let l = 0; l < loops.length; l++) {
			const a = Math.abs(GLASS_GEOM.signedArea(loops[l], nx, ny));
			if (a > bestArea) {
				bestArea = a;
				outerIdx = l;
			}
		}
		const merged = g.mergedLoop;
		merged.length = 0;
		const outer = loops[outerIdx];
		for (let i = 0; i < outer.length; i++) merged.push(outer[i]);
		if (loops.length > g.holeUsed.length) {
			g.holeUsed = new Uint8Array(loops.length * 2);
			g.allocs++;
		}
		g.holeUsed.fill(0, 0, loops.length);
		g.holeUsed[outerIdx] = 1;
		const outerSign = GLASS_GEOM.signedArea(outer, nx, ny) >= 0 ? 1 : -1;

		for (let step = 1; step < loops.length; step++) {
			let pickL = -1;
			let pickV = 0;
			let maxX = -Infinity;
			for (let l = 0; l < loops.length; l++) {
				if (g.holeUsed[l] || loops[l].length < 3) continue;
				const lp = loops[l];
				for (let i = 0; i < lp.length; i++) {
					const x = nx[lp[i]];
					if (x > maxX) {
						maxX = x;
						pickL = l;
						pickV = i;
					}
				}
			}
			if (pickL < 0) break;
			g.holeUsed[pickL] = 1;
			const hole = loops[pickL];
			const hv = hole[pickV];
			const hx = nx[hv];
			const hy = ny[hv];
			let bestO = 0;
			let bestD2 = Infinity;
			for (let i = 0; i < merged.length; i++) {
				const ov = merged[i];
				const dx = nx[ov] - hx;
				const dy = ny[ov] - hy;
				const d2 = dx * dx + dy * dy;
				const prefer = dx >= -1e-4 ? d2 : d2 * 4 + 1e6;
				if (prefer < bestD2) {
					bestD2 = prefer;
					bestO = i;
				}
			}
			const holeSign = GLASS_GEOM.signedArea(hole, nx, ny) >= 0 ? 1 : -1;
			const rev = holeSign === outerSign;
			const tmp = g.tmpLoop;
			tmp.length = 0;
			for (let i = 0; i <= bestO; i++) tmp.push(merged[i]);
			const hLen = hole.length;
			for (let k = 0; k < hLen; k++) {
				const idx = rev ? (pickV - k + hLen) % hLen : (pickV + k) % hLen;
				tmp.push(hole[idx]);
			}
			tmp.push(hole[pickV]);
			for (let i = bestO; i < merged.length; i++) tmp.push(merged[i]);
			merged.length = 0;
			for (let i = 0; i < tmp.length; i++) merged.push(tmp[i]);
		}
		return merged;
	},

	isStarShaped(loop, cx, cy, nx, ny) {
		const len = loop.length;
		if (len < 3) return false;
		let sign = 0;
		for (let i = 0; i < len; i++) {
			const a = loop[i];
			const b = loop[i + 1 < len ? i + 1 : 0];
			const cross = (nx[a] - cx) * (ny[b] - cy) - (ny[a] - cy) * (nx[b] - cx);
			if (Math.abs(cross) <= 1e-4) return false;
			const s = cross > 0 ? 1 : -1;
			if (sign === 0) sign = s;
			else if (s !== sign) return false;
		}
		return sign !== 0;
	},

	emitGlassSubTri(buf, bs, K, flip, rEff, slot, hue) {
		let rowStart = 0;
		for (let iu = 0; iu < K; iu++) {
			const nextStart = rowStart + (K - iu + 1);
			for (let iv = 0; iv < K - iu; iv++) {
				const a = rowStart + iv;
				const b = rowStart + iv + 1;
				const c = nextStart + iv;
				if (flip) {
					GLASS_GEOM.pushGlassVert(buf, bs, a, rEff, slot, hue);
					GLASS_GEOM.pushGlassVert(buf, bs, c, rEff, slot, hue);
					GLASS_GEOM.pushGlassVert(buf, bs, b, rEff, slot, hue);
				} else {
					GLASS_GEOM.pushGlassVert(buf, bs, a, rEff, slot, hue);
					GLASS_GEOM.pushGlassVert(buf, bs, b, rEff, slot, hue);
					GLASS_GEOM.pushGlassVert(buf, bs, c, rEff, slot, hue);
				}
				if (iv + 1 < K - iu) {
					const d = nextStart + iv + 1;
					if (flip) {
						GLASS_GEOM.pushGlassVert(buf, bs, b, rEff, slot, hue);
						GLASS_GEOM.pushGlassVert(buf, bs, c, rEff, slot, hue);
						GLASS_GEOM.pushGlassVert(buf, bs, d, rEff, slot, hue);
					} else {
						GLASS_GEOM.pushGlassVert(buf, bs, b, rEff, slot, hue);
						GLASS_GEOM.pushGlassVert(buf, bs, d, rEff, slot, hue);
						GLASS_GEOM.pushGlassVert(buf, bs, c, rEff, slot, hue);
					}
				}
			}
			rowStart = nextStart;
		}
	},

	cacheTriangulations(g, groups, relief, nx, ny) {
		const ng = groups ? groups.length : 0;
		if (g.triGroups !== groups) {
			g.triGroups = groups;
			if (ng > g.triOff.length) {
				let cap = g.triOff.length;
				while (cap < ng) cap *= 2;
				g.triOff = new Int32Array(cap);
				g.triLen = new Int32Array(cap);
				g.allocs++;
			}
			// -1 marks un-triangulated groups so ambient background faces with many holes are skipped
			g.triOff.fill(-1, 0, ng);
			g.triLen.fill(0, 0, ng);
			g.triDataLen = 0;
		}
		if (!relief || relief.count === 0) return;
		const scratch = g.triScratch;
		for (let slot = 0; slot < relief.count; slot++) {
			if (g.starFlag[slot]) continue;
			const i = relief.fGroup[slot];
			if (i < 0 || i >= ng || g.triOff[i] !== -1) continue;
			const loops = groups[i].loops;
			if (!loops || loops.length === 0) {
				g.triOff[i] = 0;
				g.triLen[i] = 0;
				continue;
			}
			const loop = GLASS_GEOM.bridgeLoops(g, loops, nx, ny);
			scratch.out.length = 0;
			MESH.triangulateLoop(loop, nx, ny, scratch);
			const cnt = scratch.out.length;
			const off = g.triDataLen;
			if (off + cnt > g.triData.length) {
				let cap = g.triData.length;
				while (cap < off + cnt) cap *= 2;
				const next = new Int32Array(cap);
				next.set(g.triData.subarray(0, off));
				g.triData = next;
				g.allocs++;
			}
			for (let k = 0; k < cnt; k++) g.triData[off + k] = scratch.out[k];
			g.triOff[i] = off;
			g.triLen[i] = cnt;
			g.triDataLen = off + cnt;
		}
	},

	sampleGroundY(sim, x, y, hScale) {
		if (!sim || !SIM.isRiverScene(sim.scene) || !sim.map) return 0;
		const map = sim.map;
		const nx = map.nx;
		const ny = map.ny;
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		let fx = ((x - x0) / (2 * sim.hx)) * (nx - 1);
		let fy = ((y - y0) / (2 * sim.hy)) * (ny - 1);
		if (fx < 0) fx = 0; else if (fx > nx - 1) fx = nx - 1;
		if (fy < 0) fy = 0; else if (fy > ny - 1) fy = ny - 1;
		const ix = Math.floor(fx);
		const iy = Math.floor(fy);
		const ix1 = ix + 1 < nx ? ix + 1 : ix;
		const iy1 = iy + 1 < ny ? iy + 1 : iy;
		const tx = fx - ix;
		const ty = fy - iy;
		const h = map.heights;
		const i00 = ix + iy * nx;
		const h0 = h[i00] + (h[ix1 + iy * nx] - h[i00]) * tx;
		const i01 = ix + iy1 * nx;
		const h1 = h[i01] + (h[ix1 + iy1 * nx] - h[i01]) * tx;
		const tilt = map.tilt > 0 ? map.tilt : 0;
		const lastY = ny > 1 ? ny - 1 : 1;
		const tiltY = tilt * (1 - (2 * fy) / lastY);
		return (h0 + (h1 - h0) * ty + tiltY) * hScale;
	},

	buildTerrain(g, sim, hScale, relief) {
		const isRiver = !!sim && SIM.isRiverScene(sim.scene) && !!sim.map;
		g.terrainDirty = false;
		g.terrainHeightDirty = false;
		if (!sim) {
			g.terrainV.n = 0;
			g.terrainI.n = 0;
			return;
		}
		if (!isRiver) {
			const key = (Math.imul(Math.round(sim.cx * 4), 73856093)
				^ Math.imul(Math.round(sim.cy * 4), 19349663)
				^ Math.imul(Math.round(sim.hx * 4), 83492791)
				^ Math.imul(Math.round(sim.hy * 4), 297121507)
				^ Math.imul(Math.round(sim.corner * 16), 12582917)) | 0;
			const changed = !g.terrainIsDish || g.terrainMap !== null
				|| g.terrainHScale !== hScale
				|| g.terrainVer !== key;
			if (!changed) return;
			g.terrainIsDish = true;
			g.terrainMap = null;
			g.terrainHScale = hScale;
			g.terrainCarveVer = -1;
			g.terrainVer = key;
			const x0 = sim.cx - sim.hx;
			const y0 = sim.cy - sim.hy;
			const bw = 2 * sim.hx;
			const bh = 2 * sim.hy;
			const pts = g.rectPts;
			const pc = MESH.roundedRect(x0, y0, x0 + bw, y0 + bh, sim.corner, GLASS_GEOM.CORNER_SEGS, pts);
			const tv = g.terrainV;
			const ti = g.terrainI;
			tv.n = 0;
			ti.n = 0;
			GLASS_GEOM.needF32(tv, (pc + 1) * 8);
			GLASS_GEOM.needU32(ti, pc * 3);
			const vd = tv.data;
			const id = ti.data;
			vd[0] = sim.cx; vd[1] = 0; vd[2] = sim.cy;
			vd[3] = 0; vd[4] = 1; vd[5] = 0;
			vd[6] = 0.5; vd[7] = 0.5;
			for (let i = 0; i < pc; i++) {
				const px = pts[i * 2];
				const py = pts[i * 2 + 1];
				const o = (i + 1) * 8;
				vd[o] = px; vd[o + 1] = 0; vd[o + 2] = py;
				vd[o + 3] = 0; vd[o + 4] = 1; vd[o + 5] = 0;
				vd[o + 6] = (px - x0) / bw;
				vd[o + 7] = (py - y0) / bh;
				const next = i + 1 < pc ? i + 2 : 1;
				const io = i * 3;
				// roundedRect walks clockwise in XZ; swap to stay CCW facing +Y
				id[io] = 0;
				id[io + 1] = next;
				id[io + 2] = i + 1;
			}
			tv.n = (pc + 1) * 8;
			ti.n = pc * 3;
			g.terrainIdxNx = 0;
			g.terrainIdxNy = 0;
			g.terrainDirty = true;
			if (g.terrainH.length === 0) {
				g.terrainH = new Float32Array(4);
				g.terrainH0 = new Float32Array(4);
				g.terrainHeightDirty = true;
			}
			return;
		}

		const map = sim.map;
		const tilt = map.tilt > 0 ? map.tilt : 0;
		const ver = sim.mapVersion | 0;
		const carve = relief && relief.hasWater ? relief.waterCarve : null;
		const carveVer = carve ? relief.carveVer : -1;
		if (!g.terrainIsDish && g.terrainMap === map && g.terrainVer === ver
			&& g.terrainTilt === tilt && g.terrainHScale === hScale && g.terrainCarveVer === carveVer) {
			return;
		}
		g.terrainIsDish = false;
		g.terrainMap = map;
		g.terrainVer = ver;
		g.terrainTilt = tilt;
		g.terrainHScale = hScale;
		g.terrainCarveVer = carveVer;
		const nx = map.nx;
		const ny = map.ny;
		const count = nx * ny;
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		const cellW = (2 * sim.hx) / Math.max(nx - 1, 1);
		const cellH = (2 * sim.hy) / Math.max(ny - 1, 1);
		const lastY = ny > 1 ? ny - 1 : 1;
		const invNx = nx > 1 ? 1 / (nx - 1) : 0;
		const invNy = ny > 1 ? 1 / (ny - 1) : 0;
		const h = map.heights;

		const tv = g.terrainV;
		tv.n = 0;
		GLASS_GEOM.needF32(tv, count * 8);
		const vd = tv.data;
		for (let iy = 0; iy < ny; iy++) {
			const row = iy * nx;
			const z = y0 + iy * cellH;
			const tiltY = tilt * (1 - (2 * iy) / lastY);
			const iyU = iy > 0 ? iy - 1 : 0;
			const iyD = iy + 1 < ny ? iy + 1 : ny - 1;
			const tiltU = tilt * (1 - (2 * iyU) / lastY);
			const tiltD = tilt * (1 - (2 * iyD) / lastY);
			const invDz = 1 / (Math.max(iyD - iyU, 1) * cellH);
			const vCoord = iy * invNy;
			for (let ix = 0; ix < nx; ix++) {
				const i = row + ix;
				const ixL = ix > 0 ? ix - 1 : 0;
				const ixR = ix + 1 < nx ? ix + 1 : nx - 1;
				const cC = carve ? carve[i] : 0;
				const cL = carve ? carve[row + ixL] : 0;
				const cR = carve ? carve[row + ixR] : 0;
				const cU = carve ? carve[iyU * nx + ix] : 0;
				const cD = carve ? carve[iyD * nx + ix] : 0;
				const yC = (h[i] + tiltY - cC) * hScale;
				const yL = (h[row + ixL] + tiltY - cL) * hScale;
				const yR = (h[row + ixR] + tiltY - cR) * hScale;
				const yU = (h[iyU * nx + ix] + tiltU - cU) * hScale;
				const yD = (h[iyD * nx + ix] + tiltD - cD) * hScale;
				const gx = (yR - yL) / (Math.max(ixR - ixL, 1) * cellW);
				const gz = (yD - yU) * invDz;
				const invL = 1 / Math.hypot(gx, 1, gz);
				const o = i * 8;
				vd[o] = x0 + ix * cellW;
				vd[o + 1] = yC;
				vd[o + 2] = z;
				vd[o + 3] = -gx * invL;
				vd[o + 4] = invL;
				vd[o + 5] = -gz * invL;
				vd[o + 6] = ix * invNx;
				vd[o + 7] = vCoord;
			}
		}
		tv.n = count * 8;

		if (g.terrainIdxNx !== nx || g.terrainIdxNy !== ny) {
			g.terrainIdxNx = nx;
			g.terrainIdxNy = ny;
			const ti = g.terrainI;
			ti.n = 0;
			const qCount = (nx - 1) * (ny - 1);
			GLASS_GEOM.needU32(ti, qCount * 6);
			const id = ti.data;
			let k = 0;
			for (let iy = 0; iy < ny - 1; iy++) {
				const row = iy * nx;
				for (let ix = 0; ix < nx - 1; ix++) {
					const i00 = row + ix;
					const i10 = i00 + 1;
					const i01 = i00 + nx;
					const i11 = i01 + 1;
					id[k++] = i00; id[k++] = i01; id[k++] = i10;
					id[k++] = i10; id[k++] = i01; id[k++] = i11;
				}
			}
			ti.n = k;
		}
		g.terrainDirty = true;

		if (g.terrainH.length !== count) {
			g.terrainH = new Float32Array(count);
			g.terrainH0 = new Float32Array(count);
			g.allocs++;
		}
		g.terrainH.set(h);
		if (sim.erosion && sim.erosion.initialHeights && sim.erosion.initialHeights.length === count) {
			g.terrainH0.set(sim.erosion.initialHeights);
		} else {
			g.terrainH0.set(h);
		}
		g.terrainHeightDirty = true;
	},

	pushWaterVert(buf, x, y, z, nx, ny, nz, depth, dist, u, v) {
		GLASS_GEOM.needF32(buf, 10);
		const d = buf.data;
		let o = buf.n;
		d[o++] = x; d[o++] = y; d[o++] = z;
		d[o++] = nx; d[o++] = ny; d[o++] = nz;
		d[o++] = depth; d[o++] = dist; d[o++] = u; d[o++] = v;
		buf.n = o;
	},

	waterCornerY(wet, surf, nx, ny, cx, cy, fallback, hScale) {
		let sum = 0;
		let cnt = 0;
		for (let dy = -1; dy <= 0; dy++) {
			const py = cy + dy;
			if (py < 0 || py >= ny) continue;
			const row = py * nx;
			for (let dx = -1; dx <= 0; dx++) {
				const px = cx + dx;
				if (px < 0 || px >= nx) continue;
				const idx = row + px;
				if (wet[idx]) {
					sum += surf[idx];
					cnt++;
				}
			}
		}
		return (cnt > 0 ? sum / cnt : fallback) * hScale;
	},

	pushWaterQuad(buf, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz,
		nxv, nyv, nzv, d0, k0, d1, k1, u0, v0, u1, v1) {
		GLASS_GEOM.pushWaterVert(buf, ax, ay, az, nxv, nyv, nzv, d0, k0, u0, v0);
		GLASS_GEOM.pushWaterVert(buf, bx, by, bz, nxv, nyv, nzv, d0, k0, u0, v1);
		GLASS_GEOM.pushWaterVert(buf, cx, cy, cz, nxv, nyv, nzv, d1, k1, u1, v0);
		GLASS_GEOM.pushWaterVert(buf, cx, cy, cz, nxv, nyv, nzv, d1, k1, u1, v0);
		GLASS_GEOM.pushWaterVert(buf, bx, by, bz, nxv, nyv, nzv, d0, k0, u0, v1);
		GLASS_GEOM.pushWaterVert(buf, dx, dy, dz, nxv, nyv, nzv, d1, k1, u1, v1);
	},

	buildWater(g, sim, relief, hScale) {
		const buf = g.waterV;
		buf.n = 0;
		g.waterCellQuads = 0;
		if (!sim || !relief || !relief.hasWater || !sim.map) return;
		const nx = relief.wNx;
		const ny = relief.wNy;
		const wet = relief.wetScratch.wetMask;
		const surf = relief.waterSurface;
		const depth = relief.waterDepth;
		const dist = relief.waterDist;
		const heights = sim.map.heights;
		const tilt = sim.map.tilt > 0 ? sim.map.tilt : 0;
		const lastY = ny > 1 ? ny - 1 : 1;
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		const cellW = (2 * sim.hx) / Math.max(nx - 1, 1);
		const cellH = (2 * sim.hy) / Math.max(ny - 1, 1);
		const hw = cellW * 0.5;
		const hh = cellH * 0.5;
		const invNx = nx > 1 ? 1 / (nx - 1) : 0;
		const invNy = ny > 1 ? 1 / (ny - 1) : 0;
		const cornerY = GLASS_GEOM.waterCornerY;
		const pushQuad = GLASS_GEOM.pushWaterQuad;

		for (let iy = 0; iy < ny; iy++) {
			const row = iy * nx;
			const zc = y0 + iy * cellH;
			const tiltY = tilt * (1 - (2 * iy) / lastY);
			const vc = iy * invNy;
			for (let ix = 0; ix < nx; ix++) {
				const i = row + ix;
				if (!wet[i]) continue;
				const xc = x0 + ix * cellW;
				const uc = ix * invNx;
				const sC = surf[i];
				const dC = depth[i];
				const kC = dist[i];
				const bedY = (heights[i] + tiltY - (relief.waterCarve ? relief.waterCarve[i] : 0)) * hScale - 0.2;

				const y00 = cornerY(wet, surf, nx, ny, ix, iy, sC, hScale);
				const y10 = cornerY(wet, surf, nx, ny, ix + 1, iy, sC, hScale);
				const y01 = cornerY(wet, surf, nx, ny, ix, iy + 1, sC, hScale);
				const y11 = cornerY(wet, surf, nx, ny, ix + 1, iy + 1, sC, hScale);
				const sL = ix > 0 && wet[i - 1] ? surf[i - 1] : sC;
				const sR = ix + 1 < nx && wet[i + 1] ? surf[i + 1] : sC;
				const sU = iy > 0 && wet[i - nx] ? surf[i - nx] : sC;
				const sD = iy + 1 < ny && wet[i + nx] ? surf[i + nx] : sC;
				const gx = ((sR - sL) * hScale) / (2 * cellW);
				const gz = ((sD - sU) * hScale) / (2 * cellH);
				const invL = 1 / Math.hypot(gx, 1, gz);
				const nxx = -gx * invL;
				const nyy = invL;
				const nzz = -gz * invL;

				pushQuad(
					buf,
					xc - hw, y00, zc - hh,
					xc - hw, y01, zc + hh,
					xc + hw, y10, zc - hh,
					xc + hw, y11, zc + hh,
					nxx, nyy, nzz, dC, kC, dC, kC, uc, vc, uc, vc,
				);
				g.waterCellQuads++;

				if (ix === 0 || !wet[i - 1]) {
					pushQuad(
						buf,
						xc - hw, y00, zc - hh,
						xc - hw, bedY, zc - hh,
						xc - hw, y01, zc + hh,
						xc - hw, bedY, zc + hh,
						-1, 0.25, 0, dC, 0.5, dC, 0.5, uc, vc, uc, vc,
					);
				}
				if (ix + 1 >= nx || !wet[i + 1]) {
					pushQuad(
						buf,
						xc + hw, y11, zc + hh,
						xc + hw, bedY, zc + hh,
						xc + hw, y10, zc - hh,
						xc + hw, bedY, zc - hh,
						1, 0.25, 0, dC, 0.5, dC, 0.5, uc, vc, uc, vc,
					);
				}
				if (iy === 0 || !wet[i - nx]) {
					pushQuad(
						buf,
						xc + hw, y10, zc - hh,
						xc + hw, bedY, zc - hh,
						xc - hw, y00, zc - hh,
						xc - hw, bedY, zc - hh,
						0, 0.25, -1, dC, 0.5, dC, 0.5, uc, vc, uc, vc,
					);
				}
				if (iy + 1 >= ny || !wet[i + nx]) {
					pushQuad(
						buf,
						xc - hw, y01, zc + hh,
						xc - hw, bedY, zc + hh,
						xc + hw, y11, zc + hh,
						xc + hw, bedY, zc + hh,
						0, 0.25, 1, dC, 0.5, dC, 0.5, uc, vc, uc, vc,
					);
				}
			}
		}
	},

	pushSolidVert(buf, x, y, z, nx, ny, nz, kind, load) {
		GLASS_GEOM.needF32(buf, 8);
		const d = buf.data;
		let o = buf.n;
		d[o++] = x; d[o++] = y; d[o++] = z;
		d[o++] = nx; d[o++] = ny; d[o++] = nz;
		d[o++] = kind; d[o++] = load;
		buf.n = o;
	},

	pushRibbonSeg(buf, ax, ay, az, bx, by, bz, halfW, height, kind, load) {
		const dx = bx - ax;
		const dz = bz - az;
		const len = Math.hypot(dx, dz);
		if (len < 1e-4) return;
		const px = (-dz / len) * halfW;
		const pz = (dx / len) * halfW;
		const nLen = Math.hypot(height, halfW) || 1;
		const snx = (-dz / len) * (height / nLen);
		const snz = (dx / len) * (height / nLen);
		const sny = halfW / nLen;
		const ax0 = ax - px, az0 = az - pz;
		const ax1 = ax + px, az1 = az + pz;
		const bx0 = bx - px, bz0 = bz - pz;
		const bx1 = bx + px, bz1 = bz + pz;
		const at = ay + height;
		const bt = by + height;
		GLASS_GEOM.pushSolidVert(buf, ax1, ay, az1, snx, sny, snz, kind, load);
		GLASS_GEOM.pushSolidVert(buf, bx1, by, bz1, snx, sny, snz, kind, load);
		GLASS_GEOM.pushSolidVert(buf, ax, at, az, 0, 1, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, ax, at, az, 0, 1, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, bx1, by, bz1, snx, sny, snz, kind, load);
		GLASS_GEOM.pushSolidVert(buf, bx, bt, bz, 0, 1, 0, kind, load);

		GLASS_GEOM.pushSolidVert(buf, ax, at, az, 0, 1, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, bx, bt, bz, 0, 1, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, ax0, ay, az0, -snx, sny, -snz, kind, load);
		GLASS_GEOM.pushSolidVert(buf, ax0, ay, az0, -snx, sny, -snz, kind, load);
		GLASS_GEOM.pushSolidVert(buf, bx, bt, bz, 0, 1, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, bx0, by, bz0, -snx, sny, -snz, kind, load);
	},

	pushBead(buf, x, y, z, r, kind, load) {
		const top = y + r * 1.15;
		GLASS_GEOM.pushSolidVert(buf, x, y, z + r, 0, 0.45, 0.89, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x + r, y, z, 0.89, 0.45, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x, top, z, 0, 1, 0, kind, load);

		GLASS_GEOM.pushSolidVert(buf, x + r, y, z, 0.89, 0.45, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x, y, z - r, 0, 0.45, -0.89, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x, top, z, 0, 1, 0, kind, load);

		GLASS_GEOM.pushSolidVert(buf, x, y, z - r, 0, 0.45, -0.89, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x - r, y, z, -0.89, 0.45, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x, top, z, 0, 1, 0, kind, load);

		GLASS_GEOM.pushSolidVert(buf, x - r, y, z, -0.89, 0.45, 0, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x, y, z + r, 0, 0.45, 0.89, kind, load);
		GLASS_GEOM.pushSolidVert(buf, x, top, z, 0, 1, 0, kind, load);
	},

	buildRibbons(g, sim, relief, hScale, showBeads) {
		const buf = g.solidV;
		buf.n = 0;
		if (!sim) return;
		const { nx, ny, ea, eb, eL, eR, ealive, ewall, nalive, npinned, adj, friver } = sim;
		const isRiver = SIM.isRiverScene(sim.scene);
		const isBanks = sim.scene === 'banks' && typeof BANKS !== 'undefined';
		const nE = ea.length;
		for (let e = 0; e < nE; e++) {
			if (!ealive[e]) continue;
			const a = ea[e];
			const b = eb[e];
			const ax = nx[a], az = ny[a];
			const bx = nx[b], bz = ny[b];
			const ay = isRiver ? GLASS_GEOM.sampleGroundY(sim, ax, az, hScale) + 0.4 : 0.2;
			const by = isRiver ? GLASS_GEOM.sampleGroundY(sim, bx, bz, hScale) + 0.4 : 0.2;
			if (ewall[e]) {
				GLASS_GEOM.pushRibbonSeg(buf, ax, ay, az, bx, by, bz, 2.2, 5.5, 1, 0);
				continue;
			}
			const L = eL[e];
			const R = eR[e];
			const riverEdge = isRiver && ((L >= 0 && friver[L] === 1) || (R >= 0 && friver[R] === 1));
			if (riverEdge) {
				const lift = 2.6;
				const load = isBanks ? Math.min(1, BANKS.edgeFill(sim, e)) : 0;
				GLASS_GEOM.pushRibbonSeg(buf, ax, ay + lift, az, bx, by + lift, bz, 1.5, 2.6, 2, load);
			} else {
				GLASS_GEOM.pushRibbonSeg(buf, ax, ay, az, bx, by, bz, 1.15, 2.0, 0, 0);
			}
		}

		const nN = nx.length;
		for (let i = 0; i < nN; i++) {
			if (!nalive[i]) continue;
			const isPin = npinned[i] === 1;
			const isJunc = !isPin && adj[i] && adj[i].length >= 3;
			if (!isPin && !isJunc) continue;
			const x = nx[i];
			const z = ny[i];
			const y = isRiver ? GLASS_GEOM.sampleGroundY(sim, x, z, hScale) + 1.4 : 0.8;
			GLASS_GEOM.pushBead(buf, x, y, z, isPin ? 3.2 : 2.3, 3, isPin ? 1 : 0.35);
		}

		if (showBeads && sim.particles && sim.particles.length > 0) {
			const parts = sim.particles;
			const cap = parts.length < GLASS_GEOM.MAX_BEADS ? parts.length : GLASS_GEOM.MAX_BEADS;
			const invSed = sim.params && sim.params.sedimentCapacity > 1e-6 ? 1 / sim.params.sedimentCapacity : 0;
			const isEro = SIM.isErosionScene(sim.scene);
			for (let i = 0; i < cap; i++) {
				const p = parts[i];
				const y = isRiver
					? GLASS_GEOM.sampleGroundY(sim, p.x, p.y, hScale) + 2.8
					: 1.6;
				const load = isEro ? Math.min(1, (p.sediment || 0) * invSed) : 0.25;
				GLASS_GEOM.pushBead(buf, p.x, y, p.y, Math.max(1.8, (p.radius || 3) * 0.72), 4, load);
			}
		}
	},

	pushGlassVert(buf, bs, idx, rEff, slot, hue) {
		GLASS_GEOM.needF32(buf, 10);
		const d = buf.data;
		let o = buf.n;
		const s = idx * 8;
		d[o++] = bs[s];
		d[o++] = bs[s + 1];
		d[o++] = bs[s + 2];
		d[o++] = bs[s + 4];
		d[o++] = bs[s + 5];
		d[o++] = bs[s + 6];
		d[o++] = bs[s + 3];
		d[o++] = rEff;
		d[o++] = slot;
		d[o++] = hue;
		buf.n = o;
	},

	buildBubbles(g, sim, groups, relief, hScale) {
		const buf = g.glassV;
		buf.n = 0;
		g.shellCount = 0;
		g.rimCount = 0;
		g.rimMaxH = 0;
		if (!sim || !groups || !relief || relief.count === 0) return;
		const count = relief.count;
		GLASS_GEOM.ensureShellCap(g, count);
		if (count > g.starFlag.length) {
			let cap = g.starFlag.length;
			while (cap < count) cap *= 2;
			g.starFlag = new Uint8Array(cap);
			g.starCx = new Float64Array(cap);
			g.starCy = new Float64Array(cap);
			g.allocs++;
		}
		const { nx, ny } = sim;
		let needEarClip = false;
		for (let slot = 0; slot < count; slot++) {
			const grp = groups[relief.fGroup[slot]];
			const loops = grp.loops;
			if (loops.length === 1 && loops[0].length >= 3) {
				const cx = relief.fCx[slot];
				const cy = relief.fCy[slot];
				// prefer the continuously moving centroid so the fan center never pops across Poisson grid cells
				if (GLASS_GEOM.isStarShaped(loops[0], cx, cy, nx, ny)) {
					g.starFlag[slot] = 1;
					g.starCx[slot] = cx;
					g.starCy[slot] = cy;
					continue;
				}
				const ax = relief.fApexX[slot];
				const ay = relief.fApexY[slot];
				if (GLASS_GEOM.isStarShaped(loops[0], ax, ay, nx, ny)) {
					g.starFlag[slot] = 1;
					g.starCx[slot] = ax;
					g.starCy[slot] = ay;
					continue;
				}
			}
			g.starFlag[slot] = 0;
			needEarClip = true;
		}
		if (needEarClip) {
			GLASS_GEOM.ensureNodeStamp(g, nx.length);
			GLASS_GEOM.cacheTriangulations(g, groups, relief, nx, ny);
		}

		let totalTris = 0;
		for (let slot = 0; slot < count; slot++) {
			const gi = relief.fGroup[slot];
			if (g.starFlag[slot]) totalTris += groups[gi].loops[0].length;
			else if (gi >= 0 && gi < groups.length) totalTris += (g.triLen[gi] / 3) | 0;
		}
		const maxVerts = GLASS_GEOM.MAX_GLASS_VERTS;
		const isRiver = SIM.isRiverScene(sim.scene) && !!sim.map;
		let K = count <= 8 ? 8 : count <= 24 ? 6 : count <= 64 ? 4 : 3;
		while (K > 1 && totalTris * K * K * 3 > maxVerts) K--;
		const triVerts = K * K * 3;
		const invK = 1 / K;
		const ringFrac = g.ringFrac;
		for (let iu = 0; iu <= K; iu++) {
			// gentle clustering toward the steeper rim; exact 1 at rim (iu=0) and 0 at apex (iu=K)
			ringFrac[iu] = iu === 0 ? 1 : iu === K ? 0 : 1 - Math.pow(iu * invK, 1.25);
		}
		const bs = g.baryScratch;
		const grad = g.gradScratch;
		const triData = g.triData;

		for (let slot = 0; slot < count; slot++) {
			const gIdx = relief.fGroup[slot];
			const grp = groups[gIdx];
			const loops = grp.loops;
			const firstVert = buf.n / 10;
			const rEff = relief.fReff[slot];
			const hue = relief.fHue[slot];

			if (g.starFlag[slot]) {
				const lp = loops[0];
				const len = lp.length;
				const cx = g.starCx[slot];
				const cy = g.starCy[slot];
				// polar centroid-fan eliminates long skinny ear-clipped chords across rounded bubbles
				for (let ei = 0; ei < len; ei++) {
					if (buf.n / 10 + triVerts > maxVerts) break;
					const i1 = lp[ei];
					const i2 = lp[ei + 1 < len ? ei + 1 : 0];
					const x1 = nx[i1], y1 = ny[i1];
					const x2 = nx[i2], y2 = ny[i2];
					const cross = (x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx);
					if (Math.abs(cross) < 1e-6) continue;
					const flip = cross < 0;
					let vIdx = 0;
					for (let iu = 0; iu <= K; iu++) {
						const r = ringFrac[iu];
						const ir = 1 - r;
						const m = K - iu;
						const invM = m > 0 ? 1 / m : 0;
						const isRim = iu === 0;
						for (let iv = 0; iv <= m; iv++) {
							const f = iv * invM;
							const rx = x2 + (x1 - x2) * f;
							const ry = y2 + (y1 - y2) * f;
							const px = cx * ir + rx * r;
							const py = cy * ir + ry * r;
							const sampled = GLASS_RELIEF.sampleBSpline(relief, slot, px, py, grad);
							const hVal = isRim ? 0 : sampled;
							if (isRim) {
								g.rimCount++;
								if (hVal > g.rimMaxH) g.rimMaxH = hVal;
							}
							const invL = 1 / Math.hypot(grad.gx, 1, grad.gy);
							const baseY = isRiver ? GLASS_GEOM.sampleGroundY(sim, px, py, hScale) : 0;
							const s = vIdx * 8;
							bs[s] = px;
							bs[s + 1] = baseY;
							bs[s + 2] = py;
							bs[s + 3] = hVal;
							bs[s + 4] = -grad.gx * invL;
							bs[s + 5] = invL;
							bs[s + 6] = -grad.gy * invL;
							bs[s + 7] = isRim ? 1 : 0;
							vIdx++;
						}
					}
					GLASS_GEOM.emitGlassSubTri(buf, bs, K, flip, rEff, slot, hue);
				}
			} else {
				g.stamp = (g.stamp + 1) | 0;
				if (g.stamp === 0) {
					g.nodeStamp.fill(0);
					g.stamp = 1;
				}
				for (let l = 0; l < loops.length; l++) {
					const lp = loops[l];
					const len = lp.length;
					for (let i = 0; i < len; i++) {
						const a = lp[i];
						const b = lp[i + 1 < len ? i + 1 : 0];
						GLASS_GEOM.stampEdge(g, a, b);
						GLASS_GEOM.stampEdge(g, b, a);
					}
				}
				const tOff = g.triOff[gIdx];
				const tLen = g.triLen[gIdx];
				for (let t = 0; t < tLen; t += 3) {
					if (buf.n / 10 + triVerts > maxVerts) break;
					const i0 = triData[tOff + t];
					const i1 = triData[tOff + t + 1];
					const i2 = triData[tOff + t + 2];
					const x0 = nx[i0], y0 = ny[i0];
					const x1 = nx[i1], y1 = ny[i1];
					const x2 = nx[i2], y2 = ny[i2];
					const cross = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
					if (Math.abs(cross) < 1e-6) continue;
					// barycentric grid steps (v, u) run opposite to (i0, i1, i2), and 2D +Y maps to 3D +Z
					const flip = cross < 0;
					const e01 = GLASS_GEOM.hasStampedEdge(g, i0, i1);
					const e12 = GLASS_GEOM.hasStampedEdge(g, i1, i2);
					const e20 = GLASS_GEOM.hasStampedEdge(g, i2, i0);
					let vIdx = 0;
					for (let iu = 0; iu <= K; iu++) {
						const u = iu * invK;
						for (let iv = 0; iv <= K - iu; iv++) {
							const iw = K - iu - iv;
							const v = iv * invK;
							const w = iw * invK;
							const px = x0 * u + x1 * v + x2 * w;
							const py = y0 * u + y1 * v + y2 * w;
							const isRim = iu === K || iv === K || iw === K
								|| (iw === 0 && e01)
								|| (iu === 0 && e12)
								|| (iv === 0 && e20);
							const sampled = GLASS_RELIEF.sampleBSpline(relief, slot, px, py, grad);
							const hVal = isRim ? 0 : sampled;
							if (isRim) {
								g.rimCount++;
								if (hVal > g.rimMaxH) g.rimMaxH = hVal;
							}
							const invL = 1 / Math.hypot(grad.gx, 1, grad.gy);
							const baseY = isRiver ? GLASS_GEOM.sampleGroundY(sim, px, py, hScale) : 0;
							const s = vIdx * 8;
							bs[s] = px;
							bs[s + 1] = baseY;
							bs[s + 2] = py;
							bs[s + 3] = hVal;
							bs[s + 4] = -grad.gx * invL;
							bs[s + 5] = invL;
							bs[s + 6] = -grad.gy * invL;
							bs[s + 7] = isRim ? 1 : 0;
							vIdx++;
						}
					}
					GLASS_GEOM.emitGlassSubTri(buf, bs, K, flip, rEff, slot, hue);
				}
			}

			const vCount = buf.n / 10 - firstVert;
			const cx = relief.fCx[slot];
			const cz = relief.fCy[slot];
			const cy = (isRiver ? GLASS_GEOM.sampleGroundY(sim, cx, cz, hScale) : 0) + relief.fApex[slot] * 0.5;
			g.faceFirst[slot] = firstVert;
			g.faceCount[slot] = vCount;
			g.faceId[slot] = relief.fIndex[slot];
			g.faceCx[slot] = cx;
			g.faceCy[slot] = cy;
			g.faceCz[slot] = cz;
			g.faceApex[slot] = relief.fApex[slot];
		}
		g.shellCount = count;
	},

	sortShellsBackToFront(g, camEye) {
		const n = g.shellCount;
		const order = g.faceOrder;
		const d2 = g.faceDist2;
		const ex = camEye[0], ey = camEye[1], ez = camEye[2];
		for (let i = 0; i < n; i++) {
			const dx = g.faceCx[i] - ex;
			const dy = g.faceCy[i] - ey;
			const dz = g.faceCz[i] - ez;
			d2[i] = dx * dx + dy * dy + dz * dz;
			order[i] = i;
		}
		for (let i = 1; i < n; i++) {
			const key = order[i];
			const kd = d2[key];
			let j = i - 1;
			while (j >= 0 && d2[order[j]] < kd) {
				order[j + 1] = order[j];
				j--;
			}
			order[j + 1] = key;
		}
	},

	fillGalleryPreset(g, count) {
		const out = g.gallery;
		out.fill(0);
		if (count === 1) {
			out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1.35;
			out[4] = 1; out[5] = 0.25; out[6] = 1; out[7] = 0;
			g.galleryCount = 1;
			return;
		}
		if (count === 4) {
			const specs = [
				-0.95, 0.12, 0.35, 0.92, 0.18,
				0.98, -0.05, 0.42, 0.82, 0.48,
				0.05, 0.42, -1.05, 0.88, 0.72,
				-0.18, -0.68, -0.35, 0.62, 0.32,
			];
			for (let i = 0; i < 4; i++) {
				const o = i * 8;
				const s = i * 5;
				out[o] = specs[s]; out[o + 1] = specs[s + 1]; out[o + 2] = specs[s + 2]; out[o + 3] = specs[s + 3];
				out[o + 4] = 1; out[o + 5] = specs[s + 4]; out[o + 6] = 1; out[o + 7] = 0;
			}
			g.galleryCount = 4;
			return;
		}
		const n = Math.min(Math.max(count | 0, 1), GLASS_GEOM.MAX_GALLERY);
		let seed = 133791;
		function rand() {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return seed / 4294967296;
		}
		const golden = Math.PI * (3 - Math.sqrt(5));
		let placed = 0;
		for (let i = 0; i < n; i++) {
			const t = (i + 0.5) / n;
			const y = 1 - 2 * t;
			const ring = Math.sqrt(Math.max(0, 1 - y * y));
			const theta = golden * i;
			const rad = 0.28 + 0.26 * (1 - 0.55 * t) * (0.8 + 0.4 * rand());
			let shellDist = i < 3 ? 0.55 + i * 0.32 : 1.35 + 1.05 * Math.pow(t, 0.45);
			let cx = Math.cos(theta) * ring * shellDist;
			let cy = y * shellDist * 0.78;
			let cz = Math.sin(theta) * ring * shellDist;
			for (let tries = 0; tries < 24; tries++) {
				let hit = false;
				for (let j = 0; j < placed; j++) {
					const jo = j * 8;
					const minD = rad + out[jo + 3] + 0.08;
					const dx = cx - out[jo];
					const dy = cy - out[jo + 1];
					const dz = cz - out[jo + 2];
					const d2 = dx * dx + dy * dy + dz * dz;
					if (d2 < minD * minD) {
						const d = Math.sqrt(d2) || 0.01;
						const push = (minD - d) + 0.04;
						cx += (dx / d) * push;
						cy += (dy / d) * push;
						cz += (dz / d) * push;
						hit = true;
					}
				}
				if (!hit) break;
			}
			const o = placed * 8;
			out[o] = cx; out[o + 1] = cy; out[o + 2] = cz; out[o + 3] = rad;
			out[o + 4] = 1; out[o + 5] = (i * 0.19) % 1; out[o + 6] = 1; out[o + 7] = 0;
			placed++;
		}
		g.galleryCount = placed;
	},

	setGalleryShells(g, list) {
		const out = g.gallery;
		out.fill(0);
		if (!list || list.length === 0) {
			g.galleryCount = 0;
			return;
		}
		const n = Math.min(list.length, GLASS_GEOM.MAX_GALLERY);
		for (let i = 0; i < n; i++) {
			const s = list[i];
			const o = i * 8;
			out[o] = s.x || 0;
			out[o + 1] = s.y || 0;
			out[o + 2] = s.z || 0;
			out[o + 3] = s.r > 0 ? s.r : 0;
			out[o + 4] = s.wallScale !== undefined ? s.wallScale : 1;
			out[o + 5] = s.hue !== undefined ? s.hue : 0;
			out[o + 6] = s.densityScale !== undefined ? s.densityScale : 1;
			out[o + 7] = s.flags || 0;
		}
		g.galleryCount = n;
	},

	buildLive(g, sim, groups, relief, params) {
		const hScale = params && params.hScale !== undefined ? params.hScale : GLASS_RELIEF.H_SCALE;
		const showTerrain = !params || params.showTerrain !== false;
		const showWater = !params || params.showWater !== false;
		const showRibbons = !params || params.showRibbons !== false;
		const showBubbles = !params || params.showBubbles !== false;
		const showBeads = !params || params.showBeads !== false;
		if (showTerrain) {
			GLASS_GEOM.buildTerrain(g, sim, hScale, relief);
		} else {
			g.terrainV.n = 0;
			g.terrainI.n = 0;
			g.terrainDirty = true;
			g.terrainMap = null;
			g.terrainIsDish = false;
			g.terrainVer = -1;
		}
		if (showWater) GLASS_GEOM.buildWater(g, sim, relief, hScale);
		else { g.waterV.n = 0; g.waterCellQuads = 0; }
		if (showRibbons) GLASS_GEOM.buildRibbons(g, sim, relief, hScale, showBeads);
		else g.solidV.n = 0;
		if (showBubbles) GLASS_GEOM.buildBubbles(g, sim, groups, relief, hScale);
		else { g.glassV.n = 0; g.shellCount = 0; g.rimCount = 0; g.rimMaxH = 0; }
	},
};

if (typeof window !== 'undefined') window.GLASS_GEOM = GLASS_GEOM;
if (typeof module !== 'undefined') module.exports = GLASS_GEOM;
