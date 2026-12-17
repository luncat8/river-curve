// owns: canvas sizing, aspect-preserving world draw, map and river view modes
// edit for: draw layers, palettes, debug views

const MAP_VIEWS = ['height', 'total', 'gradient'];
const RIVER_VIEWS = ['speed', 'sediments', 'width', 'curvature'];
const HEIGHT_VIEW_RANGE = 0.15;
const GRADIENT_VIEW_RANGE = 0.004;
const GRADIENT_ARROW_STRIDE = 6;
// cursor probe: section lookup radius in cells and tooltip metrics
const PROBE_RADIUS = 3;
const TOOLTIP_PAD = 8;
const TOOLTIP_LINE = 15;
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
const WIDTH_RAMP = [
	0.00, 24, 72, 128,
	0.35, 40, 166, 174,
	0.70, 240, 190, 88,
	1.00, 236, 92, 72,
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
	pointer: { active: false, x: 0, y: 0 },
	probe: { wx: 0, wy: 0, height: 0, ground: 0, gx: 0, gy: 0, mag: 0, near: false, index: -1, distance: 0, span: 0, sample: null },
	rows: [],
	rowCount: 0,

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
		if (this.pointer.active) this.drawTooltip(ctx, scene, fit);
	},

	setPointer(clientX, clientY) {
		const rect = this.canvas.getBoundingClientRect();
		this.pointer.x = clientX - rect.left;
		this.pointer.y = clientY - rect.top;
		this.pointer.active = true;
	},

	clearPointer() {
		this.pointer.active = false;
	},

	// bilinear sample at a cell-space point; ground uses the map's live potential, height the raw field
	samplePoint(map, x, y, ground) {
		const nx = map.nx;
		const ny = map.ny;
		const cx = x < 0 ? 0 : x > nx - 1 ? nx - 1 : x;
		const cy = y < 0 ? 0 : y > ny - 1 ? ny - 1 : y;
		const x0 = Math.floor(cx);
		const y0 = Math.floor(cy);
		const x1 = x0 < nx - 1 ? x0 + 1 : x0;
		const y1 = y0 < ny - 1 ? y0 + 1 : y0;
		const fx = cx - x0;
		const fy = cy - y0;
		const h = map.heights;
		const i00 = x0 + y0 * nx;
		const i10 = x1 + y0 * nx;
		const i01 = x0 + y1 * nx;
		const i11 = x1 + y1 * nx;
		const a = ground ? map.groundAt(i00) : h[i00];
		const b = ground ? map.groundAt(i10) : h[i10];
		const c = ground ? map.groundAt(i01) : h[i01];
		const d = ground ? map.groundAt(i11) : h[i11];
		return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
	},

	// cursor probe: stored height, live ground gradient and the nearest river section within the radius
	probePoint(scene, wx, wy) {
		const map = scene.map;
		const out = this.probe;
		out.wx = wx;
		out.wy = wy;
		out.height = this.samplePoint(map, wx, wy, false);
		out.ground = this.samplePoint(map, wx, wy, true);
		const gx = wx < 0.5 ? 0.5 : wx > map.nx - 1.5 ? map.nx - 1.5 : wx;
		const gy = wy < 0.5 ? 0.5 : wy > map.ny - 1.5 ? map.ny - 1.5 : wy;
		out.gx = this.samplePoint(map, gx + 0.5, gy, true) - this.samplePoint(map, gx - 0.5, gy, true);
		out.gy = this.samplePoint(map, gx, gy + 0.5, true) - this.samplePoint(map, gx, gy - 0.5, true);
		out.mag = Math.sqrt(out.gx * out.gx + out.gy * out.gy);
		out.near = false;
		out.index = -1;
		out.distance = 0;
		out.span = 0;
		out.sample = null;
		const reaches = scene.river && scene.river.reaches;
		if (!reaches) return out;
		let best = PROBE_RADIUS * PROBE_RADIUS;
		for (let r = 0; r < reaches.length; r++) {
			const samples = reaches[r].samples || [];
			for (let i = 0; i < samples.length; i++) {
				const s = samples[i];
				const dx = s.x - wx;
				const dy = s.y - wy;
				const d2 = dx * dx + dy * dy;
				if (!(d2 < best)) continue;
				best = d2;
				out.near = true;
				out.index = i;
				out.distance = Math.sqrt(d2);
				out.sample = s;
				const ds = s.ds || 0;
				if (i === 0) out.span = ds * 0.5;
				else if (i === samples.length - 1) out.span = (samples[i - 1].ds || ds) * 0.5;
				else out.span = ((samples[i - 1].ds || 0) + ds) * 0.5;
			}
		}
		return out;
	},

	// tooltip next to the cursor as key/value rows; counts and river parameters are diagnostics, never sim inputs
	drawTooltip(ctx, scene, fit) {
		const px = this.pointer.x;
		const py = this.pointer.y;
		const map = scene.map;
		const wx = (px - fit.x) / fit.scale;
		const wy = (py - fit.y) / fit.scale;
		if (!(wx >= 0 && wy >= 0 && wx <= map.nx - 1 && wy <= map.ny - 1)) return;
		const p = this.probePoint(scene, wx, wy);
		const rows = this.rows;
		this.rowCount = 0;
		// slope angle of the live ground gradient, so global tilt shows up as an angle on flat terrain
		const angle = Math.atan(p.mag) * 180 / Math.PI;
		this.tooltipRow('cell', wx.toFixed(1) + ', ' + wy.toFixed(1));
		this.tooltipRow('height', p.height.toFixed(4));
		this.tooltipRow('ground', p.ground.toFixed(4));
		this.tooltipRow('tilt', '±' + (map.tilt || 0).toFixed(2) + '  ' + (Math.atan(2 * (map.tilt || 0) / Math.max(1, map.ny - 1)) * 180 / Math.PI).toFixed(3) + '°');
		this.tooltipRow('grad', p.gx.toFixed(4) + ', ' + p.gy.toFixed(4));
		this.tooltipRow('|grad|', p.mag.toFixed(5) + '  ' + angle.toFixed(3) + '°');
		const s = p.sample;
		if (s) {
			const cap = LAW.SEDIMENT_CAPACITY * p.span;
			const sat = cap > 0 && s.load > 0 ? Math.min(1, s.load / cap) : 0;
			this.tooltipRow('river', '#' + p.index + '  ' + p.distance.toFixed(1) + ' cells');
			this.tooltipRow('q', (s.q || 0).toFixed(3));
			this.tooltipRow('w', (s.w || 0).toFixed(2));
			this.tooltipRow('v', (s.speed || 0).toFixed(3));
			this.tooltipRow('load', (s.load || 0).toFixed(3));
			this.tooltipRow('cap', cap.toFixed(3));
			this.tooltipRow('sat', sat.toFixed(2));
			this.tooltipRow('slope', (s.slope || 0).toExponential(1) + '  ' + (Math.atan(s.slope || 0) * 180 / Math.PI).toFixed(3) + '°');
			this.tooltipRow('wl', (s.wl || 0).toFixed(4));
			this.tooltipRow('gap', (p.ground - (s.wl || 0)).toFixed(4));
			this.tooltipRow('kappa', (s.kappa || 0).toFixed(3));
			this.tooltipRow('lag', (s.kappaLag || 0).toFixed(3));
		}
		const count = this.rowCount;
		ctx.save();
		ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
		ctx.textBaseline = 'top';
		let keyWidth = 0;
		let valueWidth = 0;
		for (let k = 0; k < count; k++) {
			const row = rows[k];
			const kw = ctx.measureText(row.key).width;
			const vw = ctx.measureText(row.value).width;
			if (kw > keyWidth) keyWidth = kw;
			if (vw > valueWidth) valueWidth = vw;
		}
		const bw = TOOLTIP_PAD * 3 + keyWidth + valueWidth;
		const bh = count * TOOLTIP_LINE + TOOLTIP_PAD * 2 - 2;
		let bx = px + 16;
		let by = py + 16;
		if (bx + bw > this.width - 4) bx = px - bw - 16;
		if (by + bh > this.height - 4) by = py - bh - 16;
		if (bx < 4) bx = 4;
		if (by < 4) by = 4;
		ctx.fillStyle = 'rgba(9, 14, 20, 0.88)';
		ctx.fillRect(bx, by, bw, bh);
		ctx.strokeStyle = 'rgba(120, 170, 220, 0.45)';
		ctx.lineWidth = 1;
		ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
		const keyX = bx + TOOLTIP_PAD;
		const valueX = bx + TOOLTIP_PAD * 2 + keyWidth;
		for (let k = 0; k < count; k++) {
			const row = rows[k];
			const y = by + TOOLTIP_PAD + k * TOOLTIP_LINE;
			ctx.fillStyle = '#8fa6bd';
			ctx.fillText(row.key, keyX, y);
			ctx.fillStyle = '#dbe7f3';
			ctx.fillText(row.value, valueX, y);
		}
		ctx.restore();
	},

	tooltipRow(key, value) {
		let row = this.rows[this.rowCount];
		if (!row) row = this.rows[this.rowCount] = { key: '', value: '' };
		row.key = key;
		row.value = value;
		this.rowCount++;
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
		const tilt = map.tilt > 0 ? map.tilt : 0;
		const totalRange = HEIGHT_VIEW_RANGE + 2 * tilt;
		const totalBase = -tilt;
		for (let y = 0; y < ny; y++) {
			for (let x = 0; x < nx; x++) {
				const i = x + y * nx;
				if (view === 'height') {
					RENDER.rampColor(TERRAIN_RAMP, map.heights[i] / HEIGHT_VIEW_RANGE, RENDER.rgb);
				} else if (view === 'total') {
					RENDER.rampColor(TERRAIN_RAMP, (map.groundAt(i) - totalBase) / totalRange, RENDER.rgb);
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
		let maxWidth = 0;
		let maxKappa = 0;
		for (const reach of reaches) {
			const samples = reach.samples || [];
			for (const sample of samples) {
				if (sample.speed > maxSpeed) maxSpeed = sample.speed;
				if (sample.load > maxLoad) maxLoad = sample.load;
				if (sample.w > maxWidth) maxWidth = sample.w;
				const kappa = Math.abs(sample.kappa || 0);
				if (kappa > maxKappa) maxKappa = kappa;
			}
		}
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		const remnants = river.remnants;
		const count = reaches.length + (remnants ? remnants.length : 0);
		for (let r = 0; r < count; r++) {
			const reach = r < reaches.length ? reaches[r] : remnants[r - reaches.length];
			const samples = reach.samples || [];
			if (samples.length < 2) continue;
			for (let j = 1; j < samples.length; j++) {
				const a = samples[j - 1];
				const b = samples[j];
				ctx.strokeStyle = this.riverColor(view, a, b, maxSpeed, maxLoad, maxKappa, maxWidth);
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.moveTo(fit.x + a.x * fit.scale, fit.y + a.y * fit.scale);
				ctx.lineTo(fit.x + b.x * fit.scale, fit.y + b.y * fit.scale);
				ctx.stroke();
			}
		}
	},

	riverColor(view, a, b, maxSpeed, maxLoad, maxKappa, maxWidth) {
		let t = 0.5;
		if (view === 'speed') {
			const speed = ((a.speed || 0) + (b.speed || 0)) * 0.5;
			t = maxSpeed > 0 ? speed / maxSpeed : 0;
			RENDER.rampColor(SPEED_RAMP, t, RENDER.rgb);
		} else if (view === 'sediments') {
			const load = ((a.load || 0) + (b.load || 0)) * 0.5;
			t = maxLoad > 0 ? load / maxLoad : 0;
			RENDER.rampColor(LOAD_RAMP, t, RENDER.rgb);
		} else if (view === 'width') {
			const width = ((a.w || 0) + (b.w || 0)) * 0.5;
			t = maxWidth > 0 ? width / maxWidth : 0;
			RENDER.rampColor(WIDTH_RAMP, t, RENDER.rgb);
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
