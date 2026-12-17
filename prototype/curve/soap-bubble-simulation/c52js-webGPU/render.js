// owns: terrain heightmap RGBA rasterizer and Canvas2D fallback renderer
// edit for: terrain color ramps, contours, hillshade, 2D fallback layers

const RENDER = {
	TWO_PI: Math.PI * 2,
	HEIGHT_VIEW_RANGE: 0.15,
	EROSION_HEIGHT_MIN: -0.025,
	EROSION_HEIGHT_SPAN: 0.16,
	DELTA_VIEW_RANGE: 0.04,
	CONTOUR_STEP: 0.02,
	GRADIENT_VIEW_RANGE: 0.004,
	GRADIENT_ARROW_STRIDE: 6,
	TERRAIN_RAMP: [
		0.00, 16, 26, 36,
		0.10, 26, 52, 62,
		0.25, 46, 84, 68,
		0.45, 104, 118, 76,
		0.65, 154, 146, 112,
		0.82, 196, 186, 170,
		1.00, 246, 248, 250,
	],
	SLOPE_RAMP: [
		0.00, 14, 24, 34,
		0.30, 30, 74, 96,
		0.55, 66, 128, 104,
		0.78, 150, 160, 96,
		1.00, 236, 214, 128,
	],
	DELTA_RAMP: [
		0.00, 22, 122, 186,
		0.25, 48, 172, 206,
		0.50, 24, 30, 42,
		0.75, 206, 148, 68,
		1.00, 248, 212, 128,
	],
	SED_BAND_CUTS: [-1, 0.35, 0.65, 1.0, Infinity],
	SED_BAND_FILLS: ['#86e4ff', '#d8f6ff', '#f6dc9b', '#ffb65c'],
	SPEED_BAND_FILLS: ['#7ad6ff', '#c6f2ff', '#f6fdff'],
	BANK_BAND_CUTS: [-1, 0.25, 0.6, 1.0, Infinity],
	BANK_BAND_STROKES: [
		'rgba(220,242,255,0.82)',
		'rgba(248,236,196,0.92)',
		'rgba(252,196,92,0.96)',
		'rgba(242,118,52,1.00)',
	],
	BANK_BAND_WIDTHS: [1.5, 2.1, 2.7, 3.4],
	terrainCache: {
		width: 0,
		height: 0,
		data: null,
		canvas: null,
		ctx: null,
		image: null,
		map: null,
		erosion: null,
		version: -1,
		view: '',
		isErosion: false,
		canvasDirty: true,
	},
	rgbScratch: new Float32Array(3),

	rampColor(ramp, t, out) {
		const v = t < 0 ? 0 : t > 1 ? 1 : t;
		let k = 0;
		while (k + 4 < ramp.length && v > ramp[k + 4]) k += 4;
		if (k + 4 >= ramp.length) k = ramp.length - 8;
		const span = ramp[k + 4] - ramp[k];
		const a = span > 0 ? Math.min(1, Math.max(0, (v - ramp[k]) / span)) : 0;
		out[0] = ramp[k + 1] + (ramp[k + 5] - ramp[k + 1]) * a;
		out[1] = ramp[k + 2] + (ramp[k + 6] - ramp[k + 2]) * a;
		out[2] = ramp[k + 3] + (ramp[k + 7] - ramp[k + 3]) * a;
	},

	// returns cached { width, height, data } without touching DOM canvas so WebGPU uploads directly
	ensureTerrainImage(map, version, view, erosion, isErosion) {
		const mode = view === 'delta' && !erosion ? 'total' : view;
		const tc = RENDER.terrainCache;
		if (
			tc.data &&
			tc.map === map &&
			tc.erosion === (erosion || null) &&
			tc.version === version &&
			tc.view === mode &&
			tc.isErosion === isErosion
		) {
			return tc;
		}
		const nx = map.nx;
		const ny = map.ny;
		if (!tc.data || tc.width !== nx || tc.height !== ny) {
			tc.width = nx;
			tc.height = ny;
			tc.data = new Uint8ClampedArray(nx * ny * 4);
		}
		const data = tc.data;
		const rgb = RENDER.rgbScratch;
		const h = map.heights;
		const h0 = erosion ? erosion.initialHeights : null;
		const tilt = map.tilt > 0 ? map.tilt : 0;
		const totalRange = RENDER.HEIGHT_VIEW_RANGE + 2 * tilt;
		const totalBase = -tilt - (isErosion ? 0.025 : 0);
		const invTotal = 1 / (totalRange + (isErosion ? 0.025 : 0));
		const invDelta = 1 / (2 * RENDER.DELTA_VIEW_RANGE);
		const contourStep = RENDER.CONTOUR_STEP;
		for (let y = 0; y < ny; y++) {
			const upOff = y > 0 ? -nx : 0;
			const dnOff = y < ny - 1 ? nx : 0;
			const invDy = y > 0 && y < ny - 1 ? 0.5 : 1;
			for (let x = 0; x < nx; x++) {
				const i = x + y * nx;
				const hi = h[i];
				const lt = x > 0 ? i - 1 : i;
				const rt = x < nx - 1 ? i + 1 : i;
				const invDx = x > 0 && x < nx - 1 ? 0.5 : 1;
				if (mode === 'delta') {
					RENDER.rampColor(RENDER.DELTA_RAMP, 0.5 + (hi - h0[i]) * invDelta, rgb);
					const hx = (h[rt] - h[lt]) * invDx;
					const hy = (h[i + dnOff] - h[i + upOff]) * invDy;
					const shade = Math.max(0.76, Math.min(1.24, 1 - (hx + hy) * 58));
					rgb[0] *= shade;
					rgb[1] *= shade;
					rgb[2] *= shade;
				} else if (mode === 'height') {
					const t = isErosion
						? (hi - RENDER.EROSION_HEIGHT_MIN) / RENDER.EROSION_HEIGHT_SPAN
						: hi / RENDER.HEIGHT_VIEW_RANGE;
					RENDER.rampColor(RENDER.TERRAIN_RAMP, t, rgb);
				} else if (mode === 'total') {
					RENDER.rampColor(RENDER.TERRAIN_RAMP, (map.groundAt(i) - totalBase) * invTotal, rgb);
				} else {
					const gx = (map.groundAt(rt) - map.groundAt(lt)) * invDx;
					const gy = (map.groundAt(i + dnOff) - map.groundAt(i + upOff)) * invDy;
					RENDER.rampColor(RENDER.SLOPE_RAMP, Math.sqrt(gx * gx + gy * gy) / RENDER.GRADIENT_VIEW_RANGE, rgb);
				}
				if (isErosion && (mode === 'height' || mode === 'total')) {
					const hx = (h[rt] - h[lt]) * invDx;
					const hy = (h[i + dnOff] - h[i + upOff]) * invDy;
					let shade = Math.max(0.74, Math.min(1.28, 1 - (hx * 0.78 + hy * 0.62) * 86));
					const gMag = Math.hypot(hx, hy);
					if (gMag > 0.0005) {
						const phase = ((hi / contourStep) % 1 + 1) % 1;
						const dist = phase < 0.5 ? phase : 1 - phase;
						const lineW = Math.min(0.18, (gMag / contourStep) * 0.75);
						if (dist < lineW) shade *= 0.88 + 0.12 * (dist / lineW);
					}
					let r = rgb[0] * shade;
					let g = rgb[1] * shade;
					let b = rgb[2] * shade;
					if (h0) {
						const dh = hi - h0[i];
						if (dh > 0.002) {
							const a = Math.min(0.32, (dh - 0.002) * 14);
							r += (244 - r) * a;
							g += (206 - g) * a;
							b += (132 - b) * a;
						} else if (dh < -0.002) {
							const a = Math.min(0.28, (-dh - 0.002) * 6.5);
							r += (22 - r) * a;
							g += (58 - g) * a;
							b += (88 - b) * a;
						}
					}
					rgb[0] = r;
					rgb[1] = g;
					rgb[2] = b;
				}
				const p = i * 4;
				data[p] = rgb[0];
				data[p + 1] = rgb[1];
				data[p + 2] = rgb[2];
				data[p + 3] = 255;
			}
		}
		tc.map = map;
		tc.erosion = erosion || null;
		tc.version = version;
		tc.view = mode;
		tc.isErosion = isErosion;
		tc.canvasDirty = true;
		return tc;
	},

	ensureTerrainCanvas(map, version, view, erosion, isErosion) {
		const tc = RENDER.ensureTerrainImage(map, version, view, erosion, isErosion);
		if (!tc.canvas || tc.canvas.width !== tc.width || tc.canvas.height !== tc.height) {
			tc.canvas = document.createElement('canvas');
			tc.canvas.width = tc.width;
			tc.canvas.height = tc.height;
			tc.ctx = tc.canvas.getContext('2d');
			tc.image = tc.ctx.createImageData(tc.width, tc.height);
			tc.canvasDirty = true;
		}
		if (tc.canvasDirty) {
			tc.image.data.set(tc.data);
			tc.ctx.putImageData(tc.image, 0, 0);
			tc.canvasDirty = false;
		}
		return tc.canvas;
	},

	drawDownhillArrows(ctx, map, x0, y0, w, h) {
		const nx = map.nx;
		const ny = map.ny;
		const sx = w / nx;
		const sy = h / ny;
		const len = Math.min(sx, sy) * 2.1;
		const stride = RENDER.GRADIENT_ARROW_STRIDE;
		ctx.strokeStyle = 'rgba(238, 246, 255, 0.36)';
		ctx.lineWidth = 0.9;
		ctx.beginPath();
		for (let y = stride / 2; y < ny; y += stride) {
			for (let x = stride / 2; x < nx; x += stride) {
				const i = x + y * nx;
				const left = x > 0 ? i - 1 : i;
				const right = x < nx - 1 ? i + 1 : i;
				const up = y > 0 ? i - nx : i;
				const down = y < ny - 1 ? i + nx : i;
				const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
				const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
				const mag = Math.sqrt(gx * gx + gy * gy);
				if (!(mag > 1e-9)) continue;
				const ux = -gx / mag;
				const uy = -gy / mag;
				const cx = x0 + (x + 0.5) * sx;
				const cy = y0 + (y + 0.5) * sy;
				const tx = cx + ux * len;
				const ty = cy + uy * len;
				ctx.moveTo(cx - ux * len, cy - uy * len);
				ctx.lineTo(tx, ty);
				ctx.lineTo(tx - (ux * 0.65 - uy * 0.45) * 3.2, ty - (uy * 0.65 + ux * 0.45) * 3.2);
				ctx.moveTo(tx, ty);
				ctx.lineTo(tx - (ux * 0.65 + uy * 0.45) * 3.2, ty - (uy * 0.65 - ux * 0.45) * 3.2);
			}
		}
		ctx.stroke();
	},

	borderPath(ctx, sim) {
		const x0 = sim.cx - sim.hx;
		const y0 = sim.cy - sim.hy;
		const x1 = sim.cx + sim.hx;
		const y1 = sim.cy + sim.hy;
		const r = sim.corner;
		ctx.beginPath();
		ctx.moveTo(x0 + r, y0);
		ctx.arcTo(x1, y0, x1, y1, r);
		ctx.arcTo(x1, y1, x0, y1, r);
		ctx.arcTo(x0, y1, x0, y0, r);
		ctx.arcTo(x0, y0, x1, y0, r);
		ctx.closePath();
	},

	draw(ctx, sim, view, opts) {
		const TWO_PI = RENDER.TWO_PI;
		const { scale, ox, oy, dpr, w, h } = view;
		const { nx, ny, nalive, nwall, npinned, adj, ea, eb, ealive, ewall } = sim;
		const isRiver = SIM.isRiverScene(sim.scene);
		const isErosion = SIM.isErosionScene(sim.scene);
		const isBanks = sim.scene === 'banks';
		const mapView = opts.mapView || (isErosion ? 'height' : 'total');
		const lite = opts.lite;

		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#05070b';
		ctx.fillRect(0, 0, w, h);
		ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
		ctx.lineJoin = 'round';
		ctx.lineCap = 'butt';

		RENDER.borderPath(ctx, sim);
		if (isRiver && sim.map && mapView !== 'off') {
			ctx.save();
			ctx.clip();
			const x0 = sim.cx - sim.hx;
			const y0 = sim.cy - sim.hy;
			const bw = 2 * sim.hx;
			const bh = 2 * sim.hy;
			const tex = RENDER.ensureTerrainCanvas(sim.map, sim.mapVersion, mapView, isErosion ? sim.erosion : null, isErosion);
			ctx.imageSmoothingEnabled = true;
			ctx.drawImage(tex, x0, y0, bw, bh);
			ctx.fillStyle = mapView === 'gradient' || mapView === 'delta'
				? 'rgba(5,8,14,0.12)'
				: isErosion
					? 'rgba(5,8,14,0.20)'
					: 'rgba(5,8,14,0.30)';
			ctx.fillRect(x0, y0, bw, bh);
			if (mapView === 'gradient' && !lite) RENDER.drawDownhillArrows(ctx, sim.map, x0, y0, bw, bh);
			ctx.restore();
		} else {
			const bg = ctx.createRadialGradient(sim.cx, sim.cy * 0.8, 0, sim.cx, sim.cy, Math.max(sim.hx, sim.hy) * 1.1);
			bg.addColorStop(0, '#0d1422');
			bg.addColorStop(1, '#070a12');
			ctx.fillStyle = bg;
			ctx.fill();
		}

		if (opts.fill) RENDER.drawCells(ctx, sim, isRiver, isErosion, mapView);

		const nE = ea.length;
		ctx.beginPath();
		for (let e = 0; e < nE; e++) {
			if (!ealive[e] || ewall[e]) continue;
			ctx.moveTo(nx[ea[e]], ny[ea[e]]);
			ctx.lineTo(nx[eb[e]], ny[eb[e]]);
		}
		if (!lite) {
			if (isErosion) {
				ctx.strokeStyle = 'rgba(6,12,20,0.42)';
				ctx.lineWidth = 4.6;
				ctx.stroke();
			}
			ctx.strokeStyle = isRiver ? 'rgba(120,210,255,0.22)' : 'rgba(140,200,255,0.10)';
			ctx.lineWidth = isRiver ? 6 : 5;
			ctx.stroke();
		}
		if (isBanks) {
			if (!lite) {
				ctx.beginPath();
				for (let e = 0; e < nE; e++) {
					if (!ealive[e] || ewall[e] || BANKS.edgeFill(sim, e) <= 0.6) continue;
					ctx.moveTo(nx[ea[e]], ny[ea[e]]);
					ctx.lineTo(nx[eb[e]], ny[eb[e]]);
				}
				ctx.strokeStyle = 'rgba(255,172,72,0.34)';
				ctx.lineWidth = 6.8;
				ctx.lineCap = 'round';
				ctx.stroke();
			}
			ctx.lineCap = 'round';
			for (let band = 0; band < 4; band++) {
				const lo = RENDER.BANK_BAND_CUTS[band];
				const hi = RENDER.BANK_BAND_CUTS[band + 1];
				ctx.beginPath();
				for (let e = 0; e < nE; e++) {
					if (!ealive[e] || ewall[e]) continue;
					const fill = BANKS.edgeFill(sim, e);
					if (fill <= lo || fill > hi) continue;
					ctx.moveTo(nx[ea[e]], ny[ea[e]]);
					ctx.lineTo(nx[eb[e]], ny[eb[e]]);
				}
				ctx.strokeStyle = RENDER.BANK_BAND_STROKES[band];
				ctx.lineWidth = RENDER.BANK_BAND_WIDTHS[band];
				ctx.stroke();
			}
			ctx.lineCap = 'butt';
		} else {
			ctx.strokeStyle = isRiver ? 'rgba(236,248,255,0.88)' : 'rgba(222,238,255,0.58)';
			ctx.lineWidth = isRiver ? 1.6 : 1.1;
			ctx.stroke();
		}

		ctx.beginPath();
		for (let e = 0; e < nE; e++) {
			if (!ealive[e] || !ewall[e]) continue;
			ctx.moveTo(nx[ea[e]], ny[ea[e]]);
			ctx.lineTo(nx[eb[e]], ny[eb[e]]);
		}
		if (!lite) {
			ctx.strokeStyle = 'rgba(160,205,255,0.10)';
			ctx.lineWidth = 7;
			ctx.stroke();
		}
		ctx.strokeStyle = 'rgba(240,246,255,0.8)';
		ctx.lineWidth = 1.5;
		ctx.stroke();

		const nN = nx.length;
		if (opts.dots) {
			ctx.beginPath();
			for (let i = 0; i < nN; i++) {
				if (!nalive[i] || !nwall[i] || adj[i].length >= 3) continue;
				const x = nx[i];
				const y = ny[i];
				if (lite) {
					ctx.rect(x - 1, y - 1, 2, 2);
				} else {
					ctx.moveTo(x + 1.15, y);
					ctx.arc(x, y, 1.15, 0, TWO_PI);
				}
			}
			ctx.fillStyle = 'rgba(240,246,255,0.75)';
			ctx.fill();
			ctx.beginPath();
			for (let i = 0; i < nN; i++) {
				if (!nalive[i] || nwall[i] || adj[i].length >= 3) continue;
				const x = nx[i];
				const y = ny[i];
				if (lite) {
					ctx.rect(x - 1.6, y - 1.6, 3.2, 3.2);
				} else {
					ctx.moveTo(x + 1.75, y);
					ctx.arc(x, y, 1.75, 0, TWO_PI);
				}
			}
			ctx.fillStyle = '#f4faff';
			ctx.fill();
		}

		ctx.beginPath();
		for (let i = 0; i < nN; i++) {
			if (!nalive[i] || adj[i].length < 3) continue;
			ctx.moveTo(nx[i] + 5.2, ny[i]);
			ctx.arc(nx[i], ny[i], 5.2, 0, TWO_PI);
		}
		ctx.fillStyle = 'rgba(255,184,107,0.16)';
		ctx.fill();
		ctx.beginPath();
		for (let i = 0; i < nN; i++) {
			if (!nalive[i] || adj[i].length < 3) continue;
			ctx.moveTo(nx[i] + 2.6, ny[i]);
			ctx.arc(nx[i], ny[i], 2.6, 0, TWO_PI);
		}
		ctx.fillStyle = '#ffb86b';
		ctx.fill();

		if (isRiver && !lite) {
			ctx.beginPath();
			ctx.arc(sim.riverSpawnX, sim.riverCrownY + 8, Math.max(8, sim.riverSpawnHalfW * 0.55), 0, TWO_PI);
			ctx.fillStyle = 'rgba(255,184,107,0.10)';
			ctx.fill();
		}
		for (let i = 0; i < nN; i++) {
			if (!nalive[i] || !npinned[i]) continue;
			ctx.beginPath();
			ctx.arc(nx[i], ny[i], 4.5, 0, TWO_PI);
			ctx.strokeStyle = 'rgba(255,184,107,0.9)';
			ctx.lineWidth = 1.2;
			ctx.stroke();
			ctx.beginPath();
			ctx.arc(nx[i], ny[i], 1.5, 0, TWO_PI);
			ctx.fillStyle = '#ffb86b';
			ctx.fill();
		}

		if (isRiver) RENDER.drawRiverParticles(ctx, sim, isErosion, lite);
		else RENDER.drawFreeParticles(ctx, sim, lite);
		RENDER.drawBrush(ctx, sim, opts, isRiver);
	},

	drawCells(ctx, sim, isRiver, isErosion, mapView) {
		const { nx, ny } = sim;
		const groups = sim.getFaceLoops();
		const hover = sim.hoverFace;
		for (let g = 0; g < groups.length; g++) {
			const f = groups[g].face;
			const loops = groups[g].loops;
			const labBubble = sim.scene === 'lab' && sim.friver[f] !== 1 && sim.farea[f] < 0.12 * sim.boxArea;
			if (isRiver && !labBubble) {
				const riverCell = sim.friver[f] === 1;
				if (!riverCell && f !== hover) continue;
				ctx.beginPath();
				for (let l = 0; l < loops.length; l++) {
					const loop = loops[l];
					ctx.moveTo(nx[loop[0]], ny[loop[0]]);
					for (let i = 1; i < loop.length; i++) ctx.lineTo(nx[loop[i]], ny[loop[i]]);
					ctx.closePath();
				}
				ctx.fillStyle = riverCell
					? isErosion
						? (mapView === 'delta'
							? (f === hover ? 'rgba(62,188,248,0.22)' : 'rgba(38,162,232,0.14)')
							: (f === hover ? 'rgba(56,178,240,0.36)' : 'rgba(32,150,220,0.26)'))
						: (f === hover ? 'rgba(62,188,248,0.44)' : 'rgba(38,162,232,0.34)')
					: 'rgba(255,255,255,0.03)';
				ctx.fill('evenodd');
				continue;
			}
			const hue = 172 + sim.fhue[f] * 158;
			let a = 0.15 + (sim.fP[f] - 1) * 0.7;
			if (a < 0.05) a = 0.05;
			else if (a > 0.5) a = 0.5;
			if (f === hover) a += 0.07;
			ctx.beginPath();
			for (let l = 0; l < loops.length; l++) {
				const loop = loops[l];
				ctx.moveTo(nx[loop[0]], ny[loop[0]]);
				for (let i = 1; i < loop.length; i++) ctx.lineTo(nx[loop[i]], ny[loop[i]]);
				ctx.closePath();
			}
			ctx.fillStyle = `hsla(${hue.toFixed(0)},78%,62%,${a.toFixed(3)})`;
			ctx.fill('evenodd');
		}
	},

	drawRiverParticles(ctx, sim, isErosion, lite) {
		const TWO_PI = RENDER.TWO_PI;
		const parts = sim.particles;
		const nP = parts.length;
		const invMax = 1 / Math.max(1, sim.params.maxSpeed);
		const invSed = 1 / Math.max(1e-6, sim.params.sedimentCapacity * 0.85);
		if (!lite && nP > 0) {
			if (isErosion) {
				for (let warm = 0; warm < 2; warm++) {
					ctx.beginPath();
					for (let i = 0; i < nP; i++) {
						const p = parts[i];
						if (((p.sediment || 0) * invSed >= 0.65) !== (warm === 1)) continue;
						let tx = p.vx * 0.048;
						let ty = p.vy * 0.048;
						const m2 = tx * tx + ty * ty;
						if (m2 > 225) {
							const s = 15 / Math.sqrt(m2);
							tx *= s;
							ty *= s;
						}
						ctx.moveTo(p.x - tx, p.y - ty);
						ctx.lineTo(p.x, p.y);
					}
					ctx.strokeStyle = warm === 0 ? 'rgba(134,228,255,0.44)' : 'rgba(255,204,118,0.52)';
					ctx.lineWidth = 1.5;
					ctx.stroke();
				}
			} else {
				ctx.beginPath();
				for (let i = 0; i < nP; i++) {
					const p = parts[i];
					let tx = p.vx * 0.045;
					let ty = p.vy * 0.045;
					const m2 = tx * tx + ty * ty;
					if (m2 > 196) {
						const s = 14 / Math.sqrt(m2);
						tx *= s;
						ty *= s;
					}
					ctx.moveTo(p.x - tx, p.y - ty);
					ctx.lineTo(p.x, p.y);
				}
				ctx.strokeStyle = 'rgba(148,232,255,0.45)';
				ctx.lineWidth = 1.5;
				ctx.stroke();
			}
			ctx.beginPath();
			for (let i = 0; i < nP; i++) {
				const p = parts[i];
				const rr = p.radius + 2.4;
				ctx.moveTo(p.x + rr, p.y);
				ctx.arc(p.x, p.y, rr, 0, TWO_PI);
			}
			ctx.fillStyle = isErosion ? 'rgba(96,208,255,0.14)' : 'rgba(96,208,255,0.18)';
			ctx.fill();
		}
		if (isErosion) {
			for (let band = 0; band < 4; band++) {
				const lo = RENDER.SED_BAND_CUTS[band];
				const hi = RENDER.SED_BAND_CUTS[band + 1];
				ctx.beginPath();
				for (let i = 0; i < nP; i++) {
					const p = parts[i];
					const t = (p.sediment || 0) * invSed;
					if (t <= lo || t > hi) continue;
					ctx.moveTo(p.x + p.radius, p.y);
					ctx.arc(p.x, p.y, p.radius, 0, TWO_PI);
				}
				ctx.fillStyle = RENDER.SED_BAND_FILLS[band];
				ctx.fill();
			}
		} else {
			for (let band = 0; band < 3; band++) {
				const lo = band === 0 ? -1 : band === 1 ? 0.35 : 0.7;
				const hi = band === 0 ? 0.35 : band === 1 ? 0.7 : Infinity;
				ctx.beginPath();
				for (let i = 0; i < nP; i++) {
					const p = parts[i];
					const t = Math.hypot(p.vx, p.vy) * invMax;
					if (t <= lo || t > hi) continue;
					ctx.moveTo(p.x + p.radius, p.y);
					ctx.arc(p.x, p.y, p.radius, 0, TWO_PI);
				}
				ctx.fillStyle = RENDER.SPEED_BAND_FILLS[band];
				ctx.fill();
			}
		}
	},

	drawFreeParticles(ctx, sim, lite) {
		const TWO_PI = RENDER.TWO_PI;
		const fill = sim.params.gravity ? '#ffc782' : '#c3f2ff';
		const parts = sim.particles;
		for (let i = 0; i < parts.length; i++) {
			const p = parts[i];
			if (!lite) {
				ctx.beginPath();
				ctx.moveTo(p.previousX, p.previousY);
				ctx.lineTo(p.x, p.y);
				ctx.strokeStyle = 'rgba(126,220,255,0.42)';
				ctx.lineWidth = 1.2;
				ctx.stroke();
			}
			ctx.beginPath();
			ctx.arc(p.x, p.y, p.radius + 2.2, 0, TWO_PI);
			ctx.fillStyle = 'rgba(110,210,255,0.18)';
			ctx.fill();
			ctx.beginPath();
			ctx.arc(p.x, p.y, p.radius, 0, TWO_PI);
			ctx.fillStyle = fill;
			ctx.fill();
		}
	},

	drawBrush(ctx, sim, opts, isRiver) {
		const TWO_PI = RENDER.TWO_PI;
		const br = sim.brush;
		const mode = isRiver ? 0 : sim.gasMode;
		const tint = mode > 0 ? '255,196,120' : mode < 0 ? '255,120,160' : '255,255,255';
		if (br.r > 1) {
			const M = sim.params.magnet;
			const band = SIM.haloWidth(br.r);
			if (M !== 0) {
				const halo = ctx.createRadialGradient(br.x, br.y, br.r, br.x, br.y, br.r + band);
				const c = M > 0 ? '255,205,140' : '140,205,255';
				halo.addColorStop(0, `rgba(${c},${(0.11 * Math.abs(M)).toFixed(3)})`);
				halo.addColorStop(1, `rgba(${c},0)`);
				ctx.beginPath();
				ctx.arc(br.x, br.y, br.r + band, 0, TWO_PI);
				ctx.arc(br.x, br.y, br.r, 0, TWO_PI, true);
				ctx.fillStyle = halo;
				ctx.fill('evenodd');
			}
			ctx.beginPath();
			ctx.arc(br.x, br.y, br.r, 0, TWO_PI);
			ctx.fillStyle = `rgba(${tint},${mode !== 0 ? 0.08 : 0.03})`;
			ctx.fill();
			ctx.strokeStyle = `rgba(${tint},0.85)`;
			ctx.lineWidth = 1.3;
			ctx.stroke();
			if (mode !== 0) {
				const pulse = (sim.time * 1.6) % 1;
				const rr = mode > 0 ? br.r * (0.25 + 0.75 * pulse) : br.r * (1 - 0.75 * pulse);
				ctx.beginPath();
				ctx.arc(br.x, br.y, rr, 0, TWO_PI);
				ctx.strokeStyle = `rgba(${tint},${(0.55 * (1 - pulse)).toFixed(3)})`;
				ctx.lineWidth = 1;
				ctx.stroke();
			}
			ctx.beginPath();
			ctx.moveTo(br.x - 4, br.y);
			ctx.lineTo(br.x + 4, br.y);
			if (mode >= 0) {
				ctx.moveTo(br.x, br.y - 4);
				ctx.lineTo(br.x, br.y + 4);
			}
			ctx.strokeStyle = `rgba(${tint},0.7)`;
			ctx.lineWidth = 1;
			ctx.stroke();
		} else if (opts.cursorShown) {
			ctx.beginPath();
			ctx.arc(opts.cursorX, opts.cursorY, sim.params.brushRadius, 0, TWO_PI);
			ctx.setLineDash([3, 5]);
			ctx.strokeStyle = 'rgba(255,255,255,0.35)';
			ctx.lineWidth = 1;
			ctx.stroke();
			ctx.setLineDash([]);
		}
	},
};

if (typeof module !== 'undefined') module.exports = RENDER;
