// owns: drawing of water between two shores — coloured water, bank bands, outlines, hover rows, old-bed tint
// edit for: water opacity, band width, bed tint, hover rows

const SHOREVIEW = {
	WATER_ALPHA: 225,
	PLAIN: 'rgba(65, 174, 157, 0.34)',
	OUTLINE: '#60d5c2',
	OLD_BED: [16, 40, 66],
	OLD_BED_SHARE: 0.6,
	// width of the coloured band along a bank, in cells
	BAND: 0.8,
	BAND_COLORS: 32,
	// a bank this close to the pointer answers for it, in cells
	NEAR_BANK: 1.5,

	buffer: null,
	bufferCtx: null,
	image: null,
	tint: null,

	// water keeps its look for any view it has no number for
	draw(ctx, map, shore, fit, view, ramp, range) {
		range.valid = SHOREMETRICS.has(view);
		if (range.valid) {
			SHOREMETRICS.prepare(map, view);
			SHOREMETRICS.scale(view, range);
		}
		ctx.save();
		ctx.lineJoin = 'round';
		ctx.beginPath();
		this.trace(ctx, shore, fit, false);
		if (range.valid) ctx.clip('evenodd');
		if (range.valid && SHOREMETRICS.WATER[view]) this.drawWater(ctx, shore, fit, view, ramp, range);
		else {
			ctx.fillStyle = this.PLAIN;
			ctx.fill('evenodd');
			if (range.valid) this.drawBanks(ctx, shore, fit, ramp, range);
		}
		ctx.restore();
		ctx.strokeStyle = this.OUTLINE;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		this.trace(ctx, shore, fit, true);
		ctx.stroke();
	},

	drawWater(ctx, shore, fit, view, ramp, range) {
		const F = SHOREFLOW;
		this.paint(view, ramp, range);
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(this.buffer, fit.x + (shore.x0 + 0.5) * fit.scale, fit.y + (shore.y0 + 0.5) * fit.scale,
			F.gx * F.H * fit.scale, F.gy * F.H * fit.scale);
	},

	// One path per colour; the clip keeps the inner half of the line, so each bank shows its own side.
	drawBanks(ctx, shore, fit, ramp, range) {
		const { x, y, next } = shore;
		const { bank } = SHOREMETRICS;
		const last = this.BAND_COLORS - 1;
		if (!this.tint || this.tint.length < shore.size) this.tint = new Int16Array(shore.cap);
		const { tint } = this;
		for (let i = 0; i < shore.size; i++) {
			tint[i] = -1;
			if (next[i] < 0 || shore.isEdge(i)) continue;
			const t = ((bank[i] + bank[next[i]]) * 0.5 - range.cmin) / (range.cmax - range.cmin);
			tint[i] = Math.round(last * Math.max(0, Math.min(1, t)));
		}
		const ox = fit.x + 0.5 * fit.scale;
		const oy = fit.y + 0.5 * fit.scale;
		ctx.lineWidth = Math.max(4, 2 * this.BAND * fit.scale);
		ctx.lineCap = 'round';
		for (let c = 0; c <= last; c++) {
			RENDER.rampColor(ramp, c / last, RENDER.rgb);
			ctx.strokeStyle = RENDER.rgbString();
			ctx.beginPath();
			for (let i = 0; i < shore.size; i++) {
				if (tint[i] !== c) continue;
				ctx.moveTo(ox + x[i] * fit.scale, oy + y[i] * fit.scale);
				ctx.lineTo(ox + x[next[i]] * fit.scale, oy + y[next[i]] * fit.scale);
			}
			ctx.stroke();
		}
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
			RENDER.rampColor(ramp, (SHOREMETRICS.value(view, k) - range.cmin) / span, rgb);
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
		const M = SHOREMETRICS;
		const i = Math.min(map.nx - 1, wx | 0) + Math.min(map.ny - 1, wy | 0) * map.nx;
		render.tooltipRow('bed left', (100 * map.reserve[i] / map.depth).toFixed(0) + '%');
		const k = F.cellAt(SHORE, wx - 0.5, wy - 0.5);
		if (k >= 0) {
			render.tooltipRow('v', F.speed[k].toFixed(3));
			render.tooltipRow('load', M.value('sediments', k).toFixed(4));
			render.tooltipRow('sat', M.saturation(k).toFixed(2));
			render.tooltipRow('bend', M.value('curvature', k).toFixed(3));
			render.tooltipRow('slope', M.value('slope', k).toExponential(1));
			render.tooltipRow('wl', F.level[F.cell[k]].toFixed(4));
		}
		this.bankRows(render, map, wx - 0.5, wy - 0.5);
	},

	// what moves the bank under the pointer, in cells per time unit: + takes land, − gives it back
	bankRows(render, map, x, y) {
		const S = SHORE;
		let best = this.NEAR_BANK * this.NEAR_BANK;
		let at = -1;
		for (let i = 0; i < S.size; i++) {
			if (S.next[i] < 0 || TWOSHORES.water[i] < 0 || !(S.span[i] > 0)) continue;
			const d2 = (S.x[i] - x) ** 2 + (S.y[i] - y) ** 2;
			if (d2 >= best) continue;
			best = d2;
			at = i;
		}
		if (at < 0) return;
		const f = TWOSHORES.force;
		TWOSHORES.forces(map, at, 1);
		render.tooltipRow('bank cut', BALANCE.fmtSigned(f.cut), BALANCE.color(0));
		render.tooltipRow('bank silt', BALANCE.fmtSigned(-f.silt), BALANCE.color(2));
		render.tooltipRow('bank push', BALANCE.fmtSigned(f.push));
		render.tooltipRow('land ahead', (f.column / map.depth).toFixed(2) + ' depths');
	},
};

if (typeof module !== 'undefined') module.exports = SHOREVIEW;
