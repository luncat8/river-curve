// owns: canvas sizing, aspect-preserving world draw, map and river view modes
// edit for: draw layers, palettes, debug views

const MAP_VIEWS = ['height', 'gradient'];
const RIVER_VIEWS = ['speed', 'sediments', 'curvature'];
const HEIGHT_VIEW_RANGE = 0.15;
const GRADIENT_VIEW_RANGE = 0.004;
const GRADIENT_ARROW_STRIDE = 6;
const TERRAIN_RAMP = [
	0.00, 16, 26, 36,
	0.10, 26, 52, 62,
	0.25, 46, 84, 68,
	0.45, 104, 118, 76,
	0.65, 154, 146, 112,
	0.82, 196, 186, 170,
	1.00, 246, 248, 250,
];
const SLOPE_RAMP = [
	0.00, 14, 24, 34,
	0.30, 30, 74, 96,
	0.55, 66, 128, 104,
	0.78, 150, 160, 96,
	1.00, 236, 214, 128,
];
const SPEED_RAMP = [
	0.00, 18, 42, 82,
	0.35, 26, 104, 154,
	0.65, 46, 186, 190,
	1.00, 255, 244, 204,
];
const LOAD_RAMP = [
	0.00, 28, 36, 44,
	0.35, 104, 82, 50,
	0.70, 186, 138, 72,
	1.00, 255, 224, 150,
];
const CURVATURE_RAMP = [
	0.00, 46, 104, 220,
	0.50, 236, 242, 246,
	1.00, 232, 86, 74,
];

const RENDER = {
	canvas: null,
	ctx: null,
	buffer: null,
	bufferCtx: null,
	image: null,
	width: 0,
	height: 0,
	dpr: 1,
	mapView: 'height',
	riverView: 'speed',
	rgb: new Float32Array(3),
	mapViews: MAP_VIEWS,
	riverViews: RIVER_VIEWS,

	init(canvas) {
		this.canvas = canvas;
		this.ctx = canvas.getContext('2d');
		this.resize();
	},

	resize() {
		const rect = this.canvas.getBoundingClientRect();
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		this.width = Math.max(1, rect.width);
		this.height = Math.max(1, rect.height);
		this.dpr = dpr;
		this.canvas.width = Math.round(this.width * dpr);
		this.canvas.height = Math.round(this.height * dpr);
	},

	// one world transform keeps the 128x256 terrain aspect; pointer mapping must use the same fit
	fit(map) {
		const scale = Math.min(this.width / map.nx, this.height / map.ny);
		const w = map.nx * scale;
		const h = map.ny * scale;
		return { scale, x: (this.width - w) / 2, y: (this.height - h) / 2, w, h };
	},

	draw(scene) {
		const ctx = this.ctx;
		const map = scene && scene.map;
		if (!ctx || !map) return;
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		ctx.clearRect(0, 0, this.width, this.height);
		ctx.fillStyle = '#0b1014';
		ctx.fillRect(0, 0, this.width, this.height);
		const fit = this.fit(map);
		this.drawMap(ctx, map, fit);
		if (scene.river) this.drawRiver(ctx, scene.river, fit);
	},

	drawMap(ctx, map, fit) {
		const nx = map.nx;
		const ny = map.ny;
		if (!this.buffer || this.buffer.width !== nx || this.buffer.height !== ny) {
			this.buffer = document.createElement('canvas');
			this.buffer.width = nx;
			this.buffer.height = ny;
			this.bufferCtx = this.buffer.getContext('2d');
			this.image = this.bufferCtx.createImageData(nx, ny);
		}
		const data = this.image.data;
		const view = this.mapView;
		for (let y = 0; y < ny; y++) {
			for (let x = 0; x < nx; x++) {
				const i = x + y * nx;
				if (view === 'height') {
					RENDER.rampColor(TERRAIN_RAMP, map.heights[i] / HEIGHT_VIEW_RANGE, RENDER.rgb);
				} else {
					const left = x > 0 ? i - 1 : i;
					const right = x < nx - 1 ? i + 1 : i;
					const up = y > 0 ? i - nx : i;
					const down = y < ny - 1 ? i + nx : i;
					const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
					const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
					const mag = Math.sqrt(gx * gx + gy * gy);
					RENDER.rampColor(SLOPE_RAMP, mag / GRADIENT_VIEW_RANGE, RENDER.rgb);
				}
				const p = i * 4;
				data[p] = RENDER.rgb[0];
				data[p + 1] = RENDER.rgb[1];
				data[p + 2] = RENDER.rgb[2];
				data[p + 3] = 255;
			}
		}
		this.bufferCtx.putImageData(this.image, 0, 0);
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(this.buffer, fit.x, fit.y, fit.w, fit.h);
		if (view === 'gradient') this.drawGradientArrows(ctx, map, fit);
	},

	drawGradientArrows(ctx, map, fit) {
		const nx = map.nx;
		const ny = map.ny;
		ctx.save();
		ctx.strokeStyle = 'rgba(238, 246, 255, 0.42)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let y = GRADIENT_ARROW_STRIDE / 2; y < ny; y += GRADIENT_ARROW_STRIDE) {
			for (let x = GRADIENT_ARROW_STRIDE / 2; x < nx; x += GRADIENT_ARROW_STRIDE) {
				const i = x + y * nx;
				const left = x > 0 ? i - 1 : i;
				const right = x < nx - 1 ? i + 1 : i;
				const up = y > 0 ? i - nx : i;
				const down = y < ny - 1 ? i + nx : i;
				const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
				const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
				const mag = Math.sqrt(gx * gx + gy * gy);
				if (!(mag > 1e-9)) continue;
				const ux = gx / mag;
				const uy = gy / mag;
				const cx = fit.x + (x + 0.5) * fit.scale;
				const cy = fit.y + (y + 0.5) * fit.scale;
				const len = fit.scale * 2.4;
				ctx.moveTo(cx - ux * len, cy - uy * len);
				ctx.lineTo(cx + ux * len, cy + uy * len);
			}
		}
		ctx.stroke();
		ctx.restore();
	},

	// scene.river: reaches of arc-length samples {x,y,w,d,load,speed,kappa} in cell units
	drawRiver(ctx, river, fit) {
		const reaches = river && river.reaches;
		if (!reaches || !reaches.length) return;
		const view = this.riverView;
		let maxSpeed = 0;
		let maxLoad = 0;
		let maxKappa = 0;
		for (const reach of reaches) {
			const samples = reach.samples || [];
			for (const sample of samples) {
				if (sample.speed > maxSpeed) maxSpeed = sample.speed;
				if (sample.load > maxLoad) maxLoad = sample.load;
				const kappa = Math.abs(sample.kappa || 0);
				if (kappa > maxKappa) maxKappa = kappa;
			}
		}
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		for (const reach of reaches) {
			const samples = reach.samples || [];
			if (samples.length < 2) continue;
			let width = 0;
			for (const sample of samples) width += sample.w || 0;
			width /= samples.length;
			ctx.strokeStyle = 'rgba(112, 205, 255, 0.16)';
			ctx.lineWidth = Math.max(1, Math.min(18, width * fit.scale));
			ctx.beginPath();
			ctx.moveTo(fit.x + samples[0].x * fit.scale, fit.y + samples[0].y * fit.scale);
			for (let j = 1; j < samples.length; j++) {
				ctx.lineTo(fit.x + samples[j].x * fit.scale, fit.y + samples[j].y * fit.scale);
			}
			ctx.stroke();
			for (let j = 1; j < samples.length; j++) {
				const a = samples[j - 1];
				const b = samples[j];
				ctx.strokeStyle = this.riverColor(view, a, b, maxSpeed, maxLoad, maxKappa);
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.moveTo(fit.x + a.x * fit.scale, fit.y + a.y * fit.scale);
				ctx.lineTo(fit.x + b.x * fit.scale, fit.y + b.y * fit.scale);
				ctx.stroke();
			}
		}
	},

	riverColor(view, a, b, maxSpeed, maxLoad, maxKappa) {
		let t = 0.5;
		if (view === 'speed') {
			const speed = ((a.speed || 0) + (b.speed || 0)) * 0.5;
			t = maxSpeed > 0 ? speed / maxSpeed : 0;
			RENDER.rampColor(SPEED_RAMP, t, RENDER.rgb);
		} else if (view === 'sediments') {
			const load = ((a.load || 0) + (b.load || 0)) * 0.5;
			t = maxLoad > 0 ? load / maxLoad : 0;
			RENDER.rampColor(LOAD_RAMP, t, RENDER.rgb);
		} else if (view === 'curvature') {
			const kappa = ((a.kappa || 0) + (b.kappa || 0)) * 0.5;
			t = maxKappa > 0 ? 0.5 + 0.5 * kappa / maxKappa : 0.5;
			RENDER.rampColor(CURVATURE_RAMP, t, RENDER.rgb);
		}
		return RENDER.rgbString();
	},

	rampColor(ramp, t, out) {
		const v = t < 0 ? 0 : t > 1 ? 1 : t;
		let k = 0;
		while (k + 4 < ramp.length && v > ramp[k + 4]) k += 4;
		if (k + 4 >= ramp.length) k = ramp.length - 4;
		const span = ramp[k + 4] - ramp[k];
		const a = span > 0 ? Math.min(1, Math.max(0, (v - ramp[k]) / span)) : 0;
		out[0] = ramp[k + 1] + (ramp[k + 5] - ramp[k + 1]) * a;
		out[1] = ramp[k + 2] + (ramp[k + 6] - ramp[k + 2]) * a;
		out[2] = ramp[k + 3] + (ramp[k + 7] - ramp[k + 3]) * a;
	},

	rgbString() {
		return `rgb(${RENDER.rgb[0] | 0}, ${RENDER.rgb[1] | 0}, ${RENDER.rgb[2] | 0})`;
	},

	setMapView(view) {
		if (MAP_VIEWS.indexOf(view) < 0) return false;
		this.mapView = view;
		return true;
	},

	setRiverView(view) {
		if (RIVER_VIEWS.indexOf(view) < 0) return false;
		this.riverView = view;
		return true;
	},
};

if (typeof module !== 'undefined') module.exports = RENDER;
