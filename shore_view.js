// owns: drawing of water between two shores — metric colours, outlines, hover rows, old-bed tint
// edit for: which river views the shore mode offers, water opacity, bed tint, view captions

const SHOREVIEW = {
	WATER_ALPHA: 225,
	PLAIN: 'rgba(65, 174, 157, 0.34)',
	OUTLINE: '#60d5c2',
	OLD_BED: [16, 40, 66],
	OLD_BED_SHARE: 0.6,
	// emptier half-cells hold too little water to set the scale
	MIN_AREA: 0.5,
	DESC: {
		speed: 'Flow speed of the water between the shores.',
		sediments: 'Suspended sediment per cell of water. It rises along cut banks and falls where bars grow.',
		saturation: 'Suspended sediment against what the water can carry at its speed. At 1 it cannot cut any more.',
		curvature: 'Bend the flow feels, carried downstream from the shores. Opposite colors mark left and right bends.',
		ka: 'Bend the flow feels, regardless of the turn direction.',
		slope: 'Slope of the water surface along the flow.',
		bal_sat: 'Suspended sediment level (2 · sat). 0 (red) = clear water, 1 (green) = half of the capacity, 2 (blue) = full.',
	},

	buffer: null,
	bufferCtx: null,
	image: null,

	describe(view) {
		return this.DESC[view] || 'Drawn along a centre line only: not available between two shores.';
	},

	value(view, k) {
		const F = SHOREFLOW;
		const c = F.cell[k];
		if (view === 'speed') return F.speed[k];
		if (view === 'sediments') return F.load[c] / (F.area[c] * F.H * F.H);
		if (view === 'curvature') return F.bend[k];
		if (view === 'ka') return Math.abs(F.bend[k]);
		if (view === 'slope') return (F.speed[k] / TWOSHORES.conveyance) ** 2;
		const capacity = TWOSHORES.capacity(k);
		const share = capacity > 0 ? F.load[c] / capacity : 0;
		return view === 'bal_sat' ? 2 * share : share;
	},

	// water keeps its look for any view it has no number for
	draw(ctx, shore, fit, view, ramp, range) {
		range.valid = !!this.DESC[view] && SHOREFLOW.n > 0;
		if (range.valid) this.scale(view, range);
		ctx.save();
		ctx.lineJoin = 'round';
		ctx.beginPath();
		this.trace(ctx, shore, fit, false);
		if (range.valid) {
			ctx.clip('evenodd');
			this.paint(view, ramp, range);
			const F = SHOREFLOW;
			ctx.imageSmoothingEnabled = true;
			ctx.drawImage(this.buffer, fit.x + (shore.x0 + 0.5) * fit.scale, fit.y + (shore.y0 + 0.5) * fit.scale,
				F.gx * F.H * fit.scale, F.gy * F.H * fit.scale);
		} else {
			ctx.fillStyle = this.PLAIN;
			ctx.fill('evenodd');
		}
		ctx.restore();
		ctx.strokeStyle = this.OUTLINE;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		this.trace(ctx, shore, fit, true);
		ctx.stroke();
	},

	scale(view, range) {
		range.cmin = 0;
		range.cmax = view === 'saturation' ? 1 : 2;
		if (view === 'saturation' || view === 'bal_sat') return;
		const F = SHOREFLOW;
		let top = 1e-9;
		for (let k = 0; k < F.n; k++) {
			if (F.area[F.cell[k]] < this.MIN_AREA) continue;
			const v = Math.abs(this.value(view, k));
			if (v > top) top = v;
		}
		range.cmax = top;
		if (view === 'curvature') range.cmin = -top;
	},

	// Dry half-cells beside the water take its colour, so the smoothed image has no pale rim
	// inside the shore; the clip hides the rest.
	paint(view, ramp, range) {
		const F = SHOREFLOW;
		const { gx, gy, stride, n, cell, pos } = F;
		this.ensureBuffer(gx, gy);
		const { data } = this.image;
		data.fill(0);
		const rgb = RENDER.rgb;
		const span = range.cmax - range.cmin;
		for (let k = 0; k < n; k++) {
			RENDER.rampColor(ramp, (this.value(view, k) - range.cmin) / span, rgb);
			const x = cell[k] % stride;
			const y = (cell[k] / stride) | 0;
			for (let j = Math.max(0, y - 1); j <= y + 1 && j < gy; j++) {
				for (let i = Math.max(0, x - 1); i <= x + 1 && i < gx; i++) {
					const own = i === x && j === y;
					if (!own && pos[i + j * stride] >= 0) continue;
					const p = (i + j * gx) * 4;
					data[p] = rgb[0];
					data[p + 1] = rgb[1];
					data[p + 2] = rgb[2];
					data[p + 3] = this.WATER_ALPHA;
				}
			}
		}
		this.bufferCtx.putImageData(this.image, 0, 0);
	},

	ensureBuffer(w, h) {
		if (this.buffer && this.buffer.width === w && this.buffer.height === h) return;
		this.buffer = document.createElement('canvas');
		this.buffer.width = w;
		this.buffer.height = h;
		this.bufferCtx = this.buffer.getContext('2d');
		this.image = this.bufferCtx.createImageData(w, h);
	},

	// Shores are closed loops with islands wound the other way, so one path holds all water.
	// A mouth on the map edge closes the water but is not a shore: it gets no line.
	trace(ctx, shore, fit, skipMouths) {
		const { x, y, next } = shore;
		// node coordinates put a map cell's centre on the integer
		const ox = fit.x + 0.5 * fit.scale;
		const oy = fit.y + 0.5 * fit.scale;
		for (let k = 0; k < shore.loopCount; k++) {
			const start = shore.loops[k].start;
			let i = start;
			ctx.moveTo(ox + x[i] * fit.scale, oy + y[i] * fit.scale);
			do {
				const j = next[i];
				if (skipMouths && shore.isEdge(i)) ctx.moveTo(ox + x[j] * fit.scale, oy + y[j] * fit.scale);
				else ctx.lineTo(ox + x[j] * fit.scale, oy + y[j] * fit.scale);
				i = j;
			} while (i !== start);
		}
	},

	// an old bed is a hollow below the water level, which the stored height cannot show
	tintBed(map, i, rgb) {
		const share = this.OLD_BED_SHARE * Math.max(0, 1 - map.reserve[i] / map.depth);
		for (let c = 0; c < 3; c++) rgb[c] += (this.OLD_BED[c] - rgb[c]) * share;
	},

	tooltip(render, map, wx, wy) {
		const F = SHOREFLOW;
		const i = Math.min(map.nx - 1, wx | 0) + Math.min(map.ny - 1, wy | 0) * map.nx;
		render.tooltipRow('bed left', (100 * map.reserve[i] / map.depth).toFixed(0) + '%');
		const k = F.cellAt(SHORE, wx - 0.5, wy - 0.5);
		if (k < 0) return;
		const c = F.cell[k];
		const capacity = TWOSHORES.capacity(k);
		render.tooltipRow('v', F.speed[k].toFixed(3));
		render.tooltipRow('load', this.value('sediments', k).toFixed(4));
		render.tooltipRow('sat', (capacity > 0 ? F.load[c] / capacity : 0).toFixed(2));
		render.tooltipRow('bend', F.bend[k].toFixed(3));
		render.tooltipRow('slope', this.value('slope', k).toExponential(1));
		render.tooltipRow('wl', F.level[c].toFixed(4));
	},
};

if (typeof module !== 'undefined') module.exports = SHOREVIEW;
