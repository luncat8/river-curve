// owns: canvas, aspect-preserving fit, pointer mapping and capture, draw layers, view modes
// edit for: draw layers, colors, debug views, pointer interaction
const RENDER = {
	PALETTE: null,
	create(canvas, stage, river) {
		const r = {
			canvas: canvas,
			stage: stage,
			ctx: canvas.getContext('2d'),
			dpr: 1,
			w: 1, h: 1,
			scale: 1,
			ox: 0, oy: 0,
			terrain: document.createElement('canvas'),
			terrainCtx: null,
			terrainVersion: -1,
			tiltVersion: -1,
			image: null,
			hudLabel: '',
			hudKey: '',
			hooks: { select: null, move: null, remove: null },
			selectedId: 0,
			dragId: 0,
			pointerCaptured: false,
			metrics: { fps: 60, msStep: 0 },
		};
		r.terrain.width = MAP.NX;
		r.terrain.height = MAP.NY;
		r.terrainCtx = r.terrain.getContext('2d');
		r.image = r.terrainCtx.createImageData(MAP.NX, MAP.NY);
		RENDER.buildPalette();
		RENDER.resize(r);
		RENDER.bind(r);
		return r;
	},
	buildPalette() {
		if (RENDER.PALETTE) return RENDER.PALETTE;
		const steps = 32;
		const p = new Array(steps);
		for (let i = 0; i < steps; i++) {
			const t = i / (steps - 1);
			const r = Math.round(40 + 215 * t);
			const g = Math.round(90 + 150 * Math.max(0, 1 - Math.abs(t - 0.55) * 2.2));
			const b = Math.round(230 * (1 - t) + 40);
			p[i] = 'rgb(' + r + ',' + g + ',' + b + ')';
		}
		RENDER.PALETTE = p;
		return p;
	},
	resize(r) {
		const rect = r.stage.getBoundingClientRect();
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const w = Math.max(1, rect.width);
		const h = Math.max(1, rect.height);
		r.dpr = dpr;
		r.w = w;
		r.h = h;
		const cw = Math.round(w * dpr);
		const ch = Math.round(h * dpr);
		if (r.canvas.width !== cw) r.canvas.width = cw;
		if (r.canvas.height !== ch) r.canvas.height = ch;
		const scale = Math.min(w / MAP.NX, h / MAP.NY);
		r.scale = scale > 0 ? scale : 1;
		r.ox = (w - MAP.NX * r.scale) / 2;
		r.oy = (h - MAP.NY * r.scale) / 2;
	},
	toWorld(r, clientX, clientY) {
		const rect = r.canvas.getBoundingClientRect();
		return {
			x: ((clientX - rect.left) - r.ox) / r.scale,
			y: ((clientY - rect.top) - r.oy) / r.scale,
		};
	},
	bind(r) {
		const canvas = r.canvas;
		if (!canvas) return;
		window.addEventListener('resize', () => RENDER.resize(r));
		if (typeof ResizeObserver !== 'undefined') {
			new ResizeObserver(() => RENDER.resize(r)).observe(r.stage);
		}
		canvas.addEventListener('contextmenu', e => e.preventDefault());
		canvas.addEventListener('auxclick', e => e.preventDefault());
		canvas.addEventListener('wheel', e => e.preventDefault(), { passive: false });
		canvas.addEventListener('pointerdown', e => {
			if (e.button === 2 || e.altKey) {
				e.preventDefault();
				const p = RENDER.toWorld(r, e.clientX, e.clientY);
				if (r.hooks.remove) r.hooks.remove(p.x, p.y);
				return;
			}
			if (e.button === 0 && e.pointerType === 'mouse') e.preventDefault();
			RENDER.resize(r);
			const p = RENDER.toWorld(r, e.clientX, e.clientY);
			if (canvas.setPointerCapture) {
				try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture unavailable */ }
			}
			r.pointerCaptured = true;
			if (r.hooks.select) r.hooks.select(p.x, p.y);
		});
		canvas.addEventListener('pointermove', e => {
			if (!r.pointerCaptured) return;
			const p = RENDER.toWorld(r, e.clientX, e.clientY);
			if (r.hooks.move) r.hooks.move(p.x, p.y);
		});
		const end = e => {
			if (!r.pointerCaptured) return;
			r.pointerCaptured = false;
			if (canvas.releasePointerCapture) {
				try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
			}
		};
		canvas.addEventListener('pointerup', end);
		canvas.addEventListener('pointercancel', end);
	},
	paintTerrain(r, river) {
		const map = river.map;
		if (r.terrainVersion === map.version && r.tiltVersion === map.tilt) return;
		r.terrainVersion = map.version;
		r.tiltVersion = map.tilt;
		const nx = map.nx, ny = map.ny, h = map.heights, data = r.image.data;
		for (let iy = 0; iy < ny; iy++) {
			const t = map.tilt * (1 - iy / ny);
			for (let ix = 0; ix < nx; ix++) {
				const idx = iy * nx + ix;
				const v = h[idx];
				const shade = Math.max(0, Math.min(1, 0.22 + v * 0.9 - t * 0.12));
				const o = idx * 4;
				const rC = Math.round(34 + 108 * shade);
				const gC = Math.round(44 + 96 * shade);
				const bC = Math.round(38 + 66 * shade);
				data[o] = rC;
				data[o + 1] = gC;
				data[o + 2] = bC;
				data[o + 3] = 255;
			}
		}
		r.terrainCtx.putImageData(r.image, 0, 0);
	},
	viewValue(P, c, i) {
		switch (P.view) {
			case 'sediment': return c.load[i];
			case 'width': return c.w[i];
			case 'Q': return c.q[i];
			case 'slope': return c.slope[i];
			case 'pressure': return 0;
			default: return c.v[i];
		}
	},
	viewScale(P, river) {
		switch (P.view) {
			case 'sediment': return 1;
			case 'width': return 8;
			case 'Q': return Math.max(1, P.Q) * 1.2;
			case 'slope': return 0.02;
			case 'pressure': return 1;
			default: return 4;
		}
	},
	paletteColor(t) {
		const p = RENDER.PALETTE;
		let i = Math.round(Math.max(0, Math.min(1, t)) * (p.length - 1));
		if (i < 0) i = 0;
		if (i >= p.length) i = p.length - 1;
		return p[i];
	},
	drawReach(ctx, reach, P, scale, river) {
		const c = reach.curve;
		const n = c.n;
		if (n < 2) return;
		const x = c.x, y = c.y, w = c.w;
		const metricScale = RENDER.viewScale(P, river);
		const isDefault = P.view === 'speed';
		for (let i = 0; i < n - 1; i++) {
			const ax = x[i], ay = y[i], bx = x[i + 1], by = y[i + 1];
			let tx = bx - ax, ty = by - ay;
			const tl = Math.sqrt(tx * tx + ty * ty);
			if (!(tl > 1e-9)) continue;
			tx /= tl;
			ty /= tl;
			const nx = -ty, ny = tx;
			const wa = Math.max(0.35, w[i]) * 0.5;
			const wb = Math.max(0.35, w[i + 1]) * 0.5;
			const p1x = ax + nx * wa, p1y = ay + ny * wa;
			const p2x = bx + nx * wb, p2y = by + ny * wb;
			const p3x = bx - nx * wb, p3y = by - ny * wb;
			const p4x = ax - nx * wa, p4y = ay - ny * wa;
			let col;
			if (isDefault) {
				col = RENDER.paletteColor(c.v[i] / metricScale);
			} else {
				col = RENDER.paletteColor(RENDER.viewValue(P, c, i) / metricScale);
			}
			ctx.fillStyle = col;
			ctx.beginPath();
			ctx.moveTo(p1x, p1y);
			ctx.lineTo(p2x, p2y);
			ctx.lineTo(p3x, p3y);
			ctx.lineTo(p4x, p4y);
			ctx.closePath();
			ctx.fill();
		}
		if (P.mode === 'centerline') {
			ctx.strokeStyle = 'rgba(220,240,255,0.35)';
			ctx.lineWidth = 1 / scale * 0.75;
			ctx.beginPath();
			ctx.moveTo(x[0], y[0]);
			for (let i = 1; i < n; i++) ctx.lineTo(x[i], y[i]);
			ctx.stroke();
		}
	},
	drawOverlay(r, ctx, river, P) {
		const map = river.map;
		const sources = river.sources;
		for (let i = 0; i < sources.length; i++) {
			const s = sources[i];
			const on = s.id === r.selectedId;
			ctx.beginPath();
			ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2);
			ctx.fillStyle = on ? 'rgba(255,214,102,0.95)' : 'rgba(120,210,255,0.85)';
			ctx.fill();
			ctx.strokeStyle = 'rgba(10,16,24,0.9)';
			ctx.lineWidth = 0.7;
			ctx.stroke();
		}
		// sink: open bottom boundary
		ctx.strokeStyle = 'rgba(120,200,255,0.45)';
		ctx.lineWidth = 1.4;
		ctx.beginPath();
		ctx.moveTo(0, map.ny - 1.5);
		ctx.lineTo(map.nx, map.ny - 1.5);
		ctx.stroke();
	},
	draw(r, river) {
		const ctx = r.ctx;
		const { dpr, w, h, scale, ox, oy } = r;
		const P = river.P;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#0b0f14';
		ctx.fillRect(0, 0, w, h);
		RENDER.paintTerrain(r, river);
		ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(r.terrain, 0, 0, MAP.NX, MAP.NY);
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		for (let i = 0; i < river.reaches.length; i++) {
			RENDER.drawReach(ctx, river.reaches[i], P, scale, river);
		}
		RENDER.drawOverlay(r, ctx, river, P);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const key = P.mode + '/' + P.view;
		if (r.hudKey !== key) {
			r.hudKey = key;
			r.hudLabel = P.mode + ' · ' + P.view + ' view';
		}
		ctx.fillStyle = 'rgba(220,235,250,0.85)';
		ctx.font = '12px system-ui, sans-serif';
		ctx.textBaseline = 'top';
		ctx.fillText(r.hudLabel, 10, 8);
	},
};

if (typeof module !== 'undefined' && module.exports) module.exports = RENDER;
