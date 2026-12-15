// owns: canvas sizing, aspect-preserving terrain drawing and view modes
// edit for: draw layers, colors, debug views

const RENDER = {
	canvas: null,
	ctx: null,
	off: null,
	offCtx: null,
	image: null,
	palette: null,
	gradientPalette: null,
	gradientScale: 0.006,
	mode: 'height',
	app: null,
	observer: null,
	view: { scale: 1, ox: 0, oy: 0, dpr: 1, w: 1, h: 1 },

	init(app, canvas) {
		this.app = app;
		this.canvas = canvas;
		if (!canvas) return;
		this.ctx = canvas.getContext('2d');
		if (!this.ctx) return;
		this.off = document.createElement('canvas');
		this.off.width = app.map.nx;
		this.off.height = app.map.ny;
		this.offCtx = this.off.getContext('2d');
		if (!this.offCtx) return;
		this.image = this.offCtx.createImageData(app.map.nx, app.map.ny);
		this.palette = RENDER.buildPalette();
		this.gradientPalette = RENDER.buildGradientPalette();
		this.fit(app.map);
		this.draw(app.map);
		const resize = () => {
			if (!this.app) return;
			this.fit(this.app.map);
			this.draw(this.app.map);
		};
		if (typeof window !== 'undefined') window.addEventListener('resize', resize);
		if (typeof ResizeObserver === 'function') {
			// keep a strong reference so the observer is not collected
			this.observer = new ResizeObserver(resize);
			this.observer.observe(canvas);
		}
	},

	setView(mode) {
		this.mode = mode === 'gradient' ? 'gradient' : 'height';
		if (this.app) this.draw(this.app.map);
	},

	// one 256-entry ramp from dark lowland to pale high ground
	buildPalette() {
		return RENDER.buildRamp([
			[0.00, 9, 16, 24],
			[0.35, 20, 42, 52],
			[0.62, 72, 92, 62],
			[0.82, 132, 118, 84],
			[1.00, 202, 186, 146],
		]);
	},

	// slope ramp: flat ground stays dark, steep ground warms up
	buildGradientPalette() {
		return RENDER.buildRamp([
			[0.00, 8, 16, 30],
			[0.35, 18, 52, 80],
			[0.62, 34, 92, 86],
			[0.82, 132, 126, 64],
			[1.00, 216, 188, 128],
		]);
	},

	buildRamp(stops) {
		const palette = new Uint8Array(256 * 3);
		for (let i = 0; i < 256; i++) {
			const t = i / 255;
			let low = stops[0];
			let high = stops[stops.length - 1];
			for (let k = 0; k < stops.length - 1; k++) {
				if (t >= stops[k][0] && t <= stops[k + 1][0]) {
					low = stops[k];
					high = stops[k + 1];
					break;
				}
			}
			const span = high[0] - low[0];
			const f = span > 0 ? (t - low[0]) / span : 0;
			palette[i * 3] = low[1] + (high[1] - low[1]) * f;
			palette[i * 3 + 1] = low[2] + (high[2] - low[2]) * f;
			palette[i * 3 + 2] = low[3] + (high[3] - low[3]) * f;
		}
		return palette;
	},

	// fit the world into the canvas without distortion; canvas backing pixels follow DPR
	fit(map) {
		const canvas = this.canvas;
		if (!canvas || !map) return;
		const rect = canvas.getBoundingClientRect();
		const w = Math.max(1, rect.width);
		const h = Math.max(1, rect.height);
		const dpr = Math.min((typeof window === 'undefined' ? 1 : window.devicePixelRatio) || 1, 2);
		const pw = Math.round(w * dpr);
		const ph = Math.round(h * dpr);
		if (canvas.width !== pw) canvas.width = pw;
		if (canvas.height !== ph) canvas.height = ph;
		const scale = Math.min(w / map.nx, h / map.ny);
		const view = this.view;
		view.w = w;
		view.h = h;
		view.dpr = dpr;
		view.scale = scale;
		view.ox = (w - map.nx * scale) / 2;
		view.oy = (h - map.ny * scale) / 2;
	},

	draw(map) {
		if (!this.ctx || !map || !this.image) return;
		const { dpr, w, h } = this.view;
		const ctx = this.ctx;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#05070b';
		ctx.fillRect(0, 0, w, h);
		if (!(this.view.scale > 0)) return;
		if (this.mode === 'gradient') this.paintGradient(map);
		else this.paintHeight(map);
		this.blit(ctx, map);
	},

	paintHeight(map) {
		const heights = map.heights;
		const data = this.image.data;
		const palette = this.palette;
		for (let i = 0; i < heights.length; i++) {
			let t = heights[i] * 8;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
			const p = (t * 255) | 0;
			const o = i << 2;
			data[o] = palette[p * 3];
			data[o + 1] = palette[p * 3 + 1];
			data[o + 2] = palette[p * 3 + 2];
			data[o + 3] = 255;
		}
		this.offCtx.putImageData(this.image, 0, 0);
	},

	paintGradient(map) {
		const nx = map.nx;
		const ny = map.ny;
		const data = this.image.data;
		const palette = this.gradientPalette;
		const scale = this.gradientScale;
		for (let y = 0; y < ny; y++) {
			for (let x = 0; x < nx; x++) {
				const i = x + y * nx;
				const left = x > 0 ? i - 1 : i;
				const right = x < nx - 1 ? i + 1 : i;
				const up = y > 0 ? i - nx : i;
				const down = y < ny - 1 ? i + nx : i;
				const gx = (MAP.ground(map, right) - MAP.ground(map, left)) * 0.5;
				const gy = (MAP.ground(map, down) - MAP.ground(map, up)) * 0.5;
				const m = Math.sqrt(gx * gx + gy * gy);
				let t = m / scale;
				if (t < 0) t = 0;
				else if (t > 1) t = 1;
				const p = (t * 255) | 0;
				const o = i << 2;
				data[o] = palette[p * 3];
				data[o + 1] = palette[p * 3 + 1];
				data[o + 2] = palette[p * 3 + 2];
				data[o + 3] = 255;
			}
		}
		this.offCtx.putImageData(this.image, 0, 0);
	},

	blit(ctx, map) {
		const { scale, ox, oy } = this.view;
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(this.off, ox, oy, map.nx * scale, map.ny * scale);
		ctx.strokeStyle = 'rgba(223,232,242,0.16)';
		ctx.lineWidth = 1;
		ctx.strokeRect(ox + 0.5, oy + 0.5, map.nx * scale - 1, map.ny * scale - 1);
	},
};

if (typeof module !== 'undefined') module.exports = RENDER;
