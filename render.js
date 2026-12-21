// owns: canvas sizing, aspect-preserving world draw, map/river views, legend, overlay and tooltip
// edit for: draw layers, palettes, debug views, colorbar caption, cursor probe

const MAP_VIEWS = ['height', 'total', 'gradient', 'plain'];
const RIVER_VIEWS = [
	'speed', 'sediments', 'width', 'curvature',
	'ka', 'saturation', 'slope', 'q', 'dq',
	'bal_net', 'bal_curv', 'bal_curv_raw', 'bal_speed', 'bal_sat',
	'bal_bend_dep', 'bal_gain', 'bal_local', 'bal_cap', 'bal_elastic',
];
const HEIGHT_VIEW_RANGE = 0.15;
const GRADIENT_VIEW_RANGE = 0.004;
const Q_VIEW_MAX = 0.08;
const WIDTH_VIEW_MAX = 10;
const GRADIENT_ARROW_STRIDE = 6;
const PROBE_RADIUS = 3;
const TOOLTIP_PAD = 8;
const TOOLTIP_LINE = 14.5;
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
const FALLBACK_TITLES = {
	speed: 'Speed',
	sediments: 'Sediments',
	width: 'Width',
	curvature: 'Curvature κ',
	ka: '|κ|',
	saturation: 'Saturation',
	slope: 'Slope',
	q: 'Discharge Q',
	dq: 'ΔQ (repo − draw)',
};

const RENDER = {
	canvas: null,
	ctx: null,
	buffer: null,
	bufferCtx: null,
	image: null,
	barCanvas: null,
	barKey: '',
	width: 0,
	height: 0,
	dpr: 1,
	mapView: 'height',
	riverView: 'speed',
	rgb: new Float32Array(3),
	bankLX: null,
	bankLY: null,
	bankRX: null,
	bankRY: null,
	mapViews: MAP_VIEWS,
	riverViews: RIVER_VIEWS,
	layers: {
		banks: false,
		center: true,
		arrows: false,
		labels: false,
		flowWidth: false,
		nodes: true,
		grid: false,
		snapNearest: false,
		widthScale: 1,
		subdiv: 1,
	},
	pointer: { active: false, x: 0, y: 0 },
	probe: { wx: 0, wy: 0, height: 0, ground: 0, gx: 0, gy: 0, mag: 0, near: false, reachIndex: -1, index: -1, distance: 0, span: 0, sample: null },
	rows: [],
	rowCount: 0,
	reachFactors: [],
	lastRange: { cmin: 0, cmax: 1, valid: false },
	hideTooltipOnce: false,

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

	// one world transform keeps the 128x256 terrain aspect; pointer mapping uses the same fit
	fit(map) {
		const scale = Math.min(this.width / map.nx, this.height / map.ny);
		const w = map.nx * scale;
		const h = map.ny * scale;
		return { scale, x: (this.width - w) / 2, y: (this.height - h) / 2, w, h };
	},

	toWorld(px, py, fit) {
		return { x: (px - fit.x) / fit.scale, y: (py - fit.y) / fit.scale };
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
		if (this.layers.grid) this.drawGrid(ctx, fit);

		const overlay = scene.overlay || null;
		const hasOverlay = !!(overlay && overlay.active);
		const river = scene.river || null;
		const needFactors = !scene.shore && typeof BALANCE !== 'undefined' && (
			BALANCE.isBalance(this.riverView) ||
			(this.pointer.active && !this.hideTooltipOnce) ||
			hasOverlay
		);
		if (river && needFactors) {
			BALANCE.evaluateRiver(river, scene.dt || 0.25, this.reachFactors);
		}
		if (river && hasOverlay && typeof NETWORK !== 'undefined') {
			NETWORK.evaluateOverlayFactors(river, this.reachFactors, overlay, scene.dt || 0.25, scene.depth || map.depth || 0.05, overlay.vSrc || 'auto', scene.strokes);
		}

		this.lastRange.valid = false;
		if (scene.shore) this.drawShores(ctx, scene.shore, fit);
		else if (river) {
			if (hasOverlay) this.drawOverlay(ctx, river, overlay, scene, fit);
			else this.drawRiver(ctx, river, fit);
		}
		if (scene.current && scene.current.pts && scene.current.pts.length >= 2) {
			this.drawLiveStroke(ctx, scene.current, fit);
		}
		if (hasOverlay) {
			this.drawMarker(ctx, overlay.inlet, fit, 'INLET', '#22a858');
			this.drawMarker(ctx, overlay.outlet, fit, 'OUTLET', '#d14338');
		}
		if (typeof BALANCE !== 'undefined' && (this.layers.grid || hasOverlay || (river && river.pasted))) {
			this.drawScaleBar(ctx, fit);
		}
		if (!scene.shore && typeof BALANCE !== 'undefined' && river && this.width >= 300) {
			this.drawLegend(ctx, scene);
		}
		if (!scene.shore && this.pointer.active && !this.hideTooltipOnce) {
			const hover = this.findHover(scene, fit);
			if (hover) this.drawHoverHighlight(ctx, hover, scene, fit);
			this.drawTooltip(ctx, scene, fit, hover);
		}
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
		out.reachIndex = -1;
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
				out.reachIndex = r;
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

	findHover(scene, fit) {
		if (typeof NETWORK === 'undefined') return null;
		const overlay = scene.overlay && scene.overlay.active ? scene.overlay : null;
		if (!overlay && !this.layers.snapNearest) return null;
		const w = this.toWorld(this.pointer.x, this.pointer.y, fit);
		return NETWORK.hitTest(w.x, w.y, fit.scale, overlay, scene.river, this.layers.nodes, this.layers.snapNearest, this.layers.flowWidth);
	},

	drawHoverHighlight(ctx, hover, scene, fit) {
		if (typeof ctx.arc !== 'function') return;
		ctx.save();
		if (hover.kind === 'node') {
			const sx = fit.x + hover.pt.x * fit.scale;
			const sy = fit.y + hover.pt.y * fit.scale;
			ctx.strokeStyle = '#ffd166';
			ctx.lineWidth = 2.5;
			ctx.beginPath();
			ctx.arc(sx, sy, 9, 0, Math.PI * 2);
			ctx.stroke();
		} else if (hover.proj) {
			const sx = fit.x + hover.proj.x * fit.scale;
			const sy = fit.y + hover.proj.y * fit.scale;
			ctx.fillStyle = '#ffd166';
			ctx.strokeStyle = '#0b1014';
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			ctx.arc(sx, sy, 4, 0, Math.PI * 2);
			if (typeof ctx.fill === 'function') ctx.fill();
			ctx.stroke();
		}
		ctx.restore();
	},

	tooltipRow(key, value, dot, active) {
		let row = this.rows[this.rowCount];
		if (!row) row = this.rows[this.rowCount] = { key: '', value: '', dot: '', active: false };
		row.key = key;
		row.value = value;
		row.dot = dot || '';
		row.active = !!active;
		this.rowCount++;
	},

	appendBalanceTooltip(f, k) {
		if (!f || typeof BALANCE === 'undefined') return;
		const at = arr => BALANCE.sampleAt(arr, f.n, k);
		const fmt = v => BALANCE.fmt(v);
		const view = this.riverView;
		const net = at(f.net);
		if (!BALANCE.isBalance(view)) {
			this.tooltipRow('balance', `${net.toFixed(2)}  κ${at(f.curv).toFixed(2)} v${at(f.speed).toFixed(2)} s${at(f.sat).toFixed(2)}`, BALANCE.color(net));
			return;
		}
		const add = (id, label, score, detail) => {
			this.tooltipRow(label, `${score.toFixed(3)} (${detail})`, BALANCE.color(score), view === id);
		};
		const dep = at(f.dep);
		const depLim = at(f.depWant) > dep * 1.001 + 1e-12 ? ' lim' : '';
		add('bal_net', 'net', net, `E=${fmt(at(f.erode))} D=${fmt(dep)}${depLim}`);
		add('bal_curv', 'κ_eff', at(f.curv), `${BALANCE.fmtSigned(at(f.kappaEff))} b=${fmt(at(f.bend))}`);
		add('bal_curv_raw', 'raw κ', at(f.curvRaw), `${BALANCE.fmtSigned(at(f.kappa))} lag=${BALANCE.fmtSigned(at(f.kappaLag))}`);
		add('bal_speed', 'speed', at(f.speed), `v=${fmt(at(f.v))} eq=${fmt(f.vEq)}`);
		add('bal_sat', 'sat', at(f.sat), `${at(f.satRaw).toFixed(2)} cl=${at(f.clean).toFixed(2)}`);
		add('bal_bend_dep', 'bend dep', at(f.bendDep), `r=${at(f.r).toFixed(2)} r³=${at(f.r3).toFixed(2)}`);
		add('bal_gain', 'gain', at(f.gain), at(f.gainRaw).toFixed(3));
		add('bal_local', 'local', at(f.local), at(f.localRaw).toFixed(3));
		add('bal_cap', 'cap', at(f.cap), at(f.capScale).toFixed(3));
		add('bal_elastic', 'elastic', at(f.elastic), (1 - at(f.elastic)).toFixed(3));
		this.tooltipRow('src', `v=${f.vSrc} load=${f.loadSrc}`);
	},

	drawTooltip(ctx, scene, fit, hover) {
		const px = this.pointer.x;
		const py = this.pointer.y;
		const map = scene.map;
		const wx = (px - fit.x) / fit.scale;
		const wy = (py - fit.y) / fit.scale;
		const inMap = wx >= 0 && wy >= 0 && wx <= map.nx - 1 && wy <= map.ny - 1;
		if (!inMap && !hover) return;

		this.rowCount = 0;
		const fmt = typeof BALANCE !== 'undefined' ? v => BALANCE.fmt(v) : v => (v || 0).toFixed(3);
		const overlay = scene.overlay && scene.overlay.active ? scene.overlay : null;

		if (hover && hover.kind === 'node' && overlay && overlay.graph && typeof NETWORK !== 'undefined') {
			const info = NETWORK.nodeCurrents(overlay.graph, overlay.sol, overlay.solAlt, hover.v);
			this.tooltipRow(info.name, `${info.kind} (deg ${info.deg})`, '', true);
			if (info.head !== null) this.tooltipRow('head h', fmt(info.head));
			for (const it of info.incoming) {
				const alt = it.qAlt !== null ? ` [${fmt(it.qAlt)}${it.reversedAlt ? ' rev' : ''}]` : '';
				this.tooltipRow(`IN ${it.edge.name}`, `${fmt(it.q)} (${(100 * it.share).toFixed(0)}%) ← ${it.otherName}${alt}`, '#38bdf8');
			}
			for (const it of info.outgoing) {
				const alt = it.qAlt !== null ? ` [${fmt(it.qAlt)}${it.reversedAlt ? ' rev' : ''}]` : '';
				this.tooltipRow(`OUT ${it.edge.name}`, `${fmt(it.q)} (${(100 * it.share).toFixed(0)}%) → ${it.otherName}${alt}`, '#fbbf24');
			}
			for (const it of info.stagnant) {
				this.tooltipRow(`0 ${it.edge.name}`, it.selfLoop ? 'self-loop' : `→ ${it.otherName}`, '#64748b');
			}
			this.tooltipRow('ΣQ_in / out', `${fmt(info.sumIn)} / ${fmt(info.sumOut)}`);
			this.tooltipRow('balance', typeof BALANCE !== 'undefined' ? BALANCE.fmtSigned(info.balance) : info.balance.toFixed(4));
		} else {
			let p = null;
			if (inMap) {
				p = this.probePoint(scene, wx, wy);
				const angle = Math.atan(p.mag) * 180 / Math.PI;
				this.tooltipRow('cell', wx.toFixed(1) + ', ' + wy.toFixed(1));
				this.tooltipRow('height', p.height.toFixed(4));
				this.tooltipRow('ground', p.ground.toFixed(4));
				this.tooltipRow('tilt', '±' + (map.tilt || 0).toFixed(2) + '  ' + (Math.atan(2 * (map.tilt || 0) / Math.max(1, map.ny - 1)) * 180 / Math.PI).toFixed(3) + '°');
				this.tooltipRow('grad', p.gx.toFixed(4) + ', ' + p.gy.toFixed(4));
				this.tooltipRow('|grad|', p.mag.toFixed(5) + '  ' + angle.toFixed(3) + '°');
			}
			let s = p && p.sample ? p.sample : null;
			let rIdx = p ? p.reachIndex : -1;
			let sIdx = p ? p.index : -1;
			let span = p ? p.span : 0;
			let distTxt = p ? p.distance.toFixed(1) : '0.0';
			if (!s && hover && (hover.kind === 'reach' || hover.kind === 'remnant')) {
				const list = hover.kind === 'reach' ? scene.river.reaches : scene.river.remnants;
				const sm = list && list[hover.r] ? list[hover.r].samples : null;
				if (sm && sm.length) {
					sIdx = Math.min(sm.length - 1, Math.round(hover.segIdx + hover.t));
					rIdx = hover.kind === 'reach' ? hover.r : -1;
					s = sm[sIdx];
					span = typeof WATER !== 'undefined' ? WATER.sectionLength(sm, sIdx) : (s.ds || 1);
					distTxt = (hover.dPx / fit.scale).toFixed(1);
				}
			}
			if (s && typeof LAW !== 'undefined') {
				const cap = LAW.capacity(span, s.q);
				const loadOk = Number.isFinite(s.load);
				const sat = loadOk ? LAW.saturation(s.load, span, s.q) : (Number.isFinite(s.saturation) ? s.saturation : 0);
				this.tooltipRow('river', '#' + sIdx + '  ' + distTxt + ' cells');
				this.tooltipRow('q', (s.q || 0).toFixed(4));
				this.tooltipRow('w', (s.w || 0).toFixed(2));
				this.tooltipRow('v', (s.speed || 0).toFixed(3));
				this.tooltipRow('load', loadOk ? s.load.toFixed(4) : '—');
				this.tooltipRow('cap', cap.toFixed(4));
				this.tooltipRow('sat', sat.toFixed(2));
				this.tooltipRow('slope', (s.slope || 0).toExponential(1) + '  ' + (Math.atan(s.slope || 0) * 180 / Math.PI).toFixed(3) + '°');
				this.tooltipRow('wl', (s.wl || 0).toFixed(4));
				this.tooltipRow('gap', ((p ? p.ground : 0) - (s.wl || 0)).toFixed(4));
				this.tooltipRow('kappa', Number.isFinite(s.kappa) ? s.kappa.toFixed(3) : '—');
				this.tooltipRow('lag', Number.isFinite(s.kappaLag) ? s.kappaLag.toFixed(3) : '—');
			}
			if (hover && hover.kind === 'edge' && overlay && overlay.graph) {
				const e = overlay.graph.edges[hover.ei];
				const sol = overlay.sol;
				const active = !!(e.active && sol);
				const dir = e.selfLoop ? 'loop (0)' : active && sol.dir[hover.ei]
					? `${NETWORK.nodeName(overlay.graph, sol.dir[hover.ei][0])}→${NETWORK.nodeName(overlay.graph, sol.dir[hover.ei][1])}`
					: 'unconnected';
				this.tooltipRow(e.name || e.label, `${dir} · ${e.origin === 'drawn' ? 'drawn' : e.label}`, '', true);
				if (active) {
					this.tooltipRow(`Q (${overlay.law})`, `${fmt(sol.Q[hover.ei])} (${(100 * sol.share[hover.ei]).toFixed(1)}%)`);
					if (overlay.solAlt && overlay.solDraw && overlay.solRepo) {
						const dq = overlay.solRepo.Q[hover.ei] - overlay.solDraw.Q[hover.ei];
						this.tooltipRow('ΔQ (r−d)', typeof BALANCE !== 'undefined' ? BALANCE.fmtSigned(dq) : dq.toFixed(4));
					}
					this.tooltipRow('v (solved)', fmt(sol.v[hover.ei]));
				}
				this.tooltipRow('L / W', `${fmt(e.L)} / ${fmt(e.W)}`);
				this.tooltipRow('Rc / turn', `${e.Rc > 0 ? fmt(e.Rc) : 'straight'} / ${e.turn.toFixed(2)}`);
				if (e.factors) this.appendBalanceTooltip(e.factors, hover.segIdx + hover.t);
			} else if (rIdx >= 0 && this.reachFactors[rIdx]) {
				this.appendBalanceTooltip(this.reachFactors[rIdx], sIdx);
			}
		}

		const count = this.rowCount;
		if (!count) return;
		const rows = this.rows;
		ctx.save();
		ctx.font = '11.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
		ctx.textBaseline = 'top';
		let keyWidth = 0;
		let valueWidth = 0;
		let hasDot = false;
		for (let k = 0; k < count; k++) {
			const row = rows[k];
			if (row.dot) hasDot = true;
			const kw = ctx.measureText(row.key).width;
			const vw = ctx.measureText(row.value).width;
			if (kw > keyWidth) keyWidth = kw;
			if (vw > valueWidth) valueWidth = vw;
		}
		const dotW = hasDot ? 11 : 0;
		const bw = TOOLTIP_PAD * 3 + dotW + keyWidth + valueWidth;
		const bh = count * TOOLTIP_LINE + TOOLTIP_PAD * 2 - 2;
		let bx = px + 16;
		let by = py + 16;
		if (bx + bw > this.width - 4) bx = px - bw - 16;
		if (by + bh > this.height - 4) by = py - bh - 16;
		if (bx < 4) bx = 4;
		if (by < 4) by = 4;
		ctx.fillStyle = 'rgba(9, 14, 20, 0.92)';
		ctx.fillRect(bx, by, bw, bh);
		ctx.strokeStyle = 'rgba(120, 170, 220, 0.45)';
		ctx.lineWidth = 1;
		ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
		const keyX = bx + TOOLTIP_PAD + dotW;
		const valueX = keyX + TOOLTIP_PAD + keyWidth;
		for (let k = 0; k < count; k++) {
			const row = rows[k];
			const y = by + TOOLTIP_PAD + k * TOOLTIP_LINE;
			if (row.dot) {
				ctx.fillStyle = row.dot;
				ctx.fillRect(bx + TOOLTIP_PAD, y + 3, 7, 7);
			}
			ctx.fillStyle = row.active ? '#ffffff' : '#8fa6bd';
			ctx.fillText(row.key, keyX, y);
			ctx.fillStyle = row.active ? '#ffffff' : '#dbe7f3';
			ctx.fillText(row.value, valueX, y);
		}
		ctx.restore();
	},

	drawMap(ctx, map, fit) {
		const view = this.mapView;
		if (view === 'plain') {
			ctx.fillStyle = '#151c24';
			ctx.fillRect(fit.x, fit.y, fit.w, fit.h);
			ctx.strokeStyle = '#2a3746';
			ctx.lineWidth = 1;
			ctx.strokeRect(fit.x + 0.5, fit.y + 0.5, fit.w - 1, fit.h - 1);
			return;
		}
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
					RENDER.rampColor(SLOPE_RAMP, Math.sqrt(gx * gx + gy * gy) / GRADIENT_VIEW_RANGE, RENDER.rgb);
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

	drawGrid(ctx, fit) {
		const step = 16 * fit.scale;
		if (!(step >= 8)) return;
		ctx.save();
		ctx.strokeStyle = 'rgba(180, 205, 230, 0.08)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (let x = fit.x; x <= fit.x + fit.w + 0.5; x += step) {
			ctx.moveTo(x, fit.y);
			ctx.lineTo(x, fit.y + fit.h);
		}
		for (let y = fit.y; y <= fit.y + fit.h + 0.5; y += step) {
			ctx.moveTo(fit.x, y);
			ctx.lineTo(fit.x + fit.w, y);
		}
		ctx.stroke();
		ctx.restore();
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

	rampFor(view) {
		if (typeof BALANCE !== 'undefined' && BALANCE.MODES[view]) return BALANCE.MODES[view].ramp;
		if (view === 'speed') return SPEED_RAMP;
		if (view === 'sediments') return LOAD_RAMP;
		if (view === 'width') return WIDTH_RAMP;
		if (view === 'curvature' || view === 'dq') return CURVATURE_RAMP;
		return typeof BALANCE !== 'undefined' ? BALANCE.TURBO : SPEED_RAMP;
	},

	metricValue(view, s, factors, i) {
		if (typeof BALANCE !== 'undefined' && BALANCE.MODES[view]) {
			const f = factors && factors[BALANCE.MODES[view].field];
			return f && i < factors.n ? f[i] : NaN;
		}
		if (view === 'speed') return Number.isFinite(s.speed) ? s.speed : 0;
		if (view === 'sediments') return Number.isFinite(s.load) ? s.load : NaN;
		if (view === 'width') return Number.isFinite(s.w) ? s.w : 0;
		if (view === 'curvature') return Number.isFinite(s.kappa) ? s.kappa : 0;
		if (view === 'ka') return Number.isFinite(s.kappa) ? Math.abs(s.kappa) : 0;
		if (view === 'slope') return Number.isFinite(s.slope) ? s.slope : 0;
		if (view === 'q') return Number.isFinite(s.q) ? s.q : 0;
		if (view === 'saturation') {
			if (factors && i < factors.n) return factors.satRaw[i];
			return Number.isFinite(s.saturation) ? s.saturation : 0;
		}
		return NaN;
	},

	ensureBankScratch(n) {
		if (!this.bankLX || this.bankLX.length < n) {
			this.bankLX = new Float64Array(n);
			this.bankLY = new Float64Array(n);
			this.bankRX = new Float64Array(n);
			this.bankRY = new Float64Array(n);
		}
	},

	computeBanks(pts, wAt, ws, n) {
		this.ensureBankScratch(n);
		const lx = this.bankLX;
		const ly = this.bankLY;
		const rx = this.bankRX;
		const ry = this.bankRY;
		for (let i = 0; i < n; i++) {
			const a = pts[i > 0 ? i - 1 : 0];
			const b = pts[i < n - 1 ? i + 1 : n - 1];
			let dx = b.x - a.x;
			let dy = b.y - a.y;
			const len = Math.hypot(dx, dy) || 1;
			dx /= len;
			dy /= len;
			const hw = 0.5 * wAt(i) * ws;
			lx[i] = pts[i].x - dy * hw;
			ly[i] = pts[i].y + dx * hw;
			rx[i] = pts[i].x + dy * hw;
			ry[i] = pts[i].y - dx * hw;
		}
	},

	drawBankRibbon(ctx, pts, n, colorAtSeg, fit, outline) {
		if (n < 2) return;
		const lx = this.bankLX;
		const ly = this.bankLY;
		const rx = this.bankRX;
		const ry = this.bankRY;
		if (typeof ctx.fill === 'function') {
			for (let j = 0; j < n - 1; j++) {
				ctx.fillStyle = colorAtSeg(j);
				ctx.beginPath();
				ctx.moveTo(fit.x + lx[j] * fit.scale, fit.y + ly[j] * fit.scale);
				ctx.lineTo(fit.x + lx[j + 1] * fit.scale, fit.y + ly[j + 1] * fit.scale);
				ctx.lineTo(fit.x + rx[j + 1] * fit.scale, fit.y + ry[j + 1] * fit.scale);
				ctx.lineTo(fit.x + rx[j] * fit.scale, fit.y + ry[j] * fit.scale);
				if (typeof ctx.closePath === 'function') ctx.closePath();
				ctx.fill();
			}
		}
		if (outline) {
			ctx.strokeStyle = outline;
			ctx.lineWidth = 1;
			ctx.beginPath();
			for (let i = 0; i < n; i++) {
				const sx = fit.x + lx[i] * fit.scale;
				const sy = fit.y + ly[i] * fit.scale;
				if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
			}
			for (let i = 0; i < n; i++) {
				const sx = fit.x + rx[i] * fit.scale;
				const sy = fit.y + ry[i] * fit.scale;
				if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
			}
			ctx.stroke();
		}
	},

	drawArrows(ctx, pts, n, fit, reversed, spacing, color) {
		if (n < 2) return;
		ctx.strokeStyle = color;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		let acc = spacing * 0.5;
		for (let i = 0; i < n - 1; i++) {
			const a = pts[i];
			const b = pts[i + 1];
			const seg = Math.hypot(b.x - a.x, b.y - a.y) * fit.scale;
			if (!(seg > 0.5)) continue;
			while (acc <= seg) {
				const t = acc / seg;
				const sx = fit.x + (a.x + (b.x - a.x) * t) * fit.scale;
				const sy = fit.y + (a.y + (b.y - a.y) * t) * fit.scale;
				const ang = Math.atan2(b.y - a.y, b.x - a.x) + (reversed ? Math.PI : 0);
				const sz = 5;
				ctx.moveTo(sx - Math.cos(ang - 0.55) * sz, sy - Math.sin(ang - 0.55) * sz);
				ctx.lineTo(sx, sy);
				ctx.lineTo(sx - Math.cos(ang + 0.55) * sz, sy - Math.sin(ang + 0.55) * sz);
				acc += spacing;
			}
			acc -= seg;
		}
		ctx.stroke();
	},

	drawRemnants(ctx, river, fit) {
		const remnants = river && river.remnants;
		if (!remnants || !remnants.length) return;
		for (let r = 0; r < remnants.length; r++) {
			const sm = remnants[r].samples || [];
			if (sm.length < 2) continue;
			if (this.layers.banks) {
				this.computeBanks(sm, i => sm[i].w || 1.5, this.layers.widthScale, sm.length);
				this.drawBankRibbon(ctx, sm, sm.length, () => 'rgba(176, 134, 92, 0.28)', fit, 'rgba(196, 150, 104, 0.55)');
			}
			if (this.layers.center) {
				ctx.save();
				if (typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 3]);
				ctx.strokeStyle = 'rgba(196, 150, 104, 0.78)';
				ctx.lineWidth = 1.5;
				ctx.beginPath();
				for (let i = 0; i < sm.length; i++) {
					const sx = fit.x + sm[i].x * fit.scale;
					const sy = fit.y + sm[i].y * fit.scale;
					if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
				}
				ctx.stroke();
				ctx.restore();
			}
		}
	},

	// the drawn water body is the union of every corridor: one tone for the fill, and
	// only edges whose dry-side probe escapes all corridors join the outline — overlapped
	// reaches read as one connected shore instead of overprinted rectangles
	drawShores(ctx, shore, fit) {
		const reaches = shore.reaches;
		if (!reaches || !reaches.length) return;
		if (!this.shoreMask || this.shoreMask.width !== this.canvas.width ||
			this.shoreMask.height !== this.canvas.height) {
			this.shoreMask = document.createElement('canvas');
			this.shoreMask.width = this.canvas.width;
			this.shoreMask.height = this.canvas.height;
			this.shoreMaskCtx = this.shoreMask.getContext('2d');
		}
		const mctx = this.shoreMaskCtx;
		mctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		mctx.clearRect(0, 0, this.width, this.height);
		mctx.fillStyle = '#ffffff';
		for (let r = 0; r < reaches.length; r++) {
			const bank = reaches[r];
			if (bank.n < 2) continue;
			mctx.beginPath();
			for (let i = 0; i < bank.n; i++) {
				const x = fit.x + bank.leftX[i] * fit.scale;
				const y = fit.y + bank.leftY[i] * fit.scale;
				if (i === 0) mctx.moveTo(x, y); else mctx.lineTo(x, y);
			}
			for (let i = bank.n - 1; i >= 0; i--) {
				mctx.lineTo(fit.x + bank.rightX[i] * fit.scale, fit.y + bank.rightY[i] * fit.scale);
			}
			mctx.closePath();
			mctx.fill();
		}
		mctx.globalCompositeOperation = 'source-in';
		mctx.fillStyle = 'rgba(65, 174, 157, 0.16)';
		mctx.fillRect(0, 0, this.width, this.height);
		mctx.globalCompositeOperation = 'source-over';
		ctx.drawImage(this.shoreMask, 0, 0, this.width, this.height);
		const count = this.shoreBoxes(reaches);
		ctx.save();
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.lineWidth = 1.5;
		ctx.strokeStyle = 'rgba(207, 224, 232, 0.7)';
		ctx.beginPath();
		for (let r = 0; r < reaches.length; r++) this.shoreEdges(ctx, reaches, count, r, -1, fit);
		ctx.stroke();
		ctx.strokeStyle = '#60d5c2';
		ctx.beginPath();
		for (let r = 0; r < reaches.length; r++) this.shoreEdges(ctx, reaches, count, r, 0, fit);
		ctx.stroke();
		ctx.strokeStyle = '#f0bc6b';
		ctx.beginPath();
		for (let r = 0; r < reaches.length; r++) this.shoreEdges(ctx, reaches, count, r, 1, fit);
		ctx.stroke();
		ctx.restore();
	},

	// flat per-reach bounds for the coverage probe, grown only when the count grows
	shoreBoxes(reaches) {
		const count = reaches.length;
		if (!this.shoreBox || this.shoreBox.length < count * 4) {
			this.shoreBox = new Float64Array(count * 4);
		}
		const box = this.shoreBox;
		for (let r = 0; r < count; r++) {
			const bank = reaches[r];
			const o = r * 4;
			let minX = Infinity;
			let minY = Infinity;
			let maxX = -Infinity;
			let maxY = -Infinity;
			for (let i = 0; i < bank.n; i++) {
				const lx = bank.leftX[i];
				const ly = bank.leftY[i];
				const rx = bank.rightX[i];
				const ry = bank.rightY[i];
				if (lx < minX) minX = lx;
				if (lx > maxX) maxX = lx;
				if (ly < minY) minY = ly;
				if (ly > maxY) maxY = ly;
				if (rx < minX) minX = rx;
				if (rx > maxX) maxX = rx;
				if (ry < minY) minY = ry;
				if (ry > maxY) maxY = ry;
			}
			box[o] = minX;
			box[o + 1] = minY;
			box[o + 2] = maxX;
			box[o + 3] = maxY;
		}
		return count;
	},

	// ray cast against one corridor polygon: left chain forward, right chain back
	shoreInside(bank, px, py) {
		const n = bank.n;
		let inside = false;
		for (let i = 0; i < n - 1; i++) {
			if (this.shoreCross(bank.leftX[i], bank.leftY[i], bank.leftX[i + 1], bank.leftY[i + 1], px, py)) inside = !inside;
		}
		if (this.shoreCross(bank.leftX[n - 1], bank.leftY[n - 1], bank.rightX[n - 1], bank.rightY[n - 1], px, py)) inside = !inside;
		for (let i = n - 1; i > 0; i--) {
			if (this.shoreCross(bank.rightX[i], bank.rightY[i], bank.rightX[i - 1], bank.rightY[i - 1], px, py)) inside = !inside;
		}
		if (this.shoreCross(bank.rightX[0], bank.rightY[0], bank.leftX[0], bank.leftY[0], px, py)) inside = !inside;
		return inside;
	},

	shoreCross(ax, ay, bx, by, px, py) {
		return (ay > py) !== (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax;
	},

	// the probe point must sit outside every corridor for the edge to be shoreline
	shoreOpen(reaches, count, px, py) {
		const box = this.shoreBox;
		for (let r = 0; r < count; r++) {
			const o = r * 4;
			if (px < box[o] || px > box[o + 2] || py < box[o + 1] || py > box[o + 3]) continue;
			if (this.shoreInside(reaches[r], px, py)) return false;
		}
		return true;
	},

	// one boundary edge: probe the dry side, keep the edge only when no corridor covers it.
	// The dry side is found on the edge's own normal, not by pointing away from the other
	// bank: a bank that curls back over itself (meander omega) aims that cross-section
	// secant across its own water and the edge vanishes from the outline
	shoreEdge(ctx, fit, reaches, count, r, ax, ay, bx, by, ux, uy) {
		const dx = bx - ax;
		const dy = by - ay;
		const elen = Math.sqrt(dx * dx + dy * dy);
		if (elen > 1e-12) {
			const mx = (ax + bx) * 0.5;
			const my = (ay + by) * 0.5;
			const nx = -dy / elen * 0.2;
			const ny = dx / elen * 0.2;
			const inA = this.shoreInside(reaches[r], mx + nx, my + ny);
			const inB = this.shoreInside(reaches[r], mx - nx, my - ny);
			let px;
			let py;
			if (inA && inB) return;
			if (inA !== inB) {
				px = mx + (inA ? -nx : nx);
				py = my + (inA ? -ny : ny);
			} else {
				// both probes overshot a corridor thinner than the probe: fall back
				// to the cross-section secant the outline historically used
				const len = Math.sqrt(ux * ux + uy * uy);
				if (len <= 1e-12) return;
				px = mx + (ux / len) * 0.2;
				py = my + (uy / len) * 0.2;
			}
			if (!this.shoreOpen(reaches, count, px, py)) return;
		}
		ctx.moveTo(fit.x + ax * fit.scale, fit.y + ay * fit.scale);
		ctx.lineTo(fit.x + bx * fit.scale, fit.y + by * fit.scale);
	},

	// one reach's boundary edges for a chain (-1 = banks plus both mouths), mapped
	// through fit; the outward side points away from the corridor it belongs to
	shoreEdges(ctx, reaches, count, r, chain, fit) {
		const bank = reaches[r];
		const n = bank.n;
		if (n < 2) return;
		if (chain === 0 || chain === -1) {
			for (let i = 0; i < n - 1; i++) {
				const ax = bank.leftX[i];
				const ay = bank.leftY[i];
				const bx = bank.leftX[i + 1];
				const by = bank.leftY[i + 1];
				this.shoreEdge(ctx, fit, reaches, count, r, ax, ay, bx, by,
					(ax + bx) * 0.5 - (bank.rightX[i] + bank.rightX[i + 1]) * 0.5,
					(ay + by) * 0.5 - (bank.rightY[i] + bank.rightY[i + 1]) * 0.5);
			}
		}
		if (chain === -1 && !bank.seam) {
			const s = bank.samples;
			const ex = s ? s[n - 1].x - s[n - 2].x : 0;
			const ey = s ? s[n - 1].y - s[n - 2].y : 0;
			this.shoreEdge(ctx, fit, reaches, count, r,
				bank.leftX[n - 1], bank.leftY[n - 1], bank.rightX[n - 1], bank.rightY[n - 1], ex, ey);
			const sx = s ? s[0].x - s[1].x : 0;
			const sy = s ? s[0].y - s[1].y : 0;
			this.shoreEdge(ctx, fit, reaches, count, r,
				bank.rightX[0], bank.rightY[0], bank.leftX[0], bank.leftY[0], sx, sy);
		}
		if (chain === 1 || chain === -1) {
			for (let i = 0; i < n - 1; i++) {
				const ax = bank.rightX[i];
				const ay = bank.rightY[i];
				const bx = bank.rightX[i + 1];
				const by = bank.rightY[i + 1];
				this.shoreEdge(ctx, fit, reaches, count, r, ax, ay, bx, by,
					(ax + bx) * 0.5 - (bank.leftX[i] + bank.leftX[i + 1]) * 0.5,
					(ay + by) * 0.5 - (bank.leftY[i] + bank.leftY[i + 1]) * 0.5);
			}
		}
	},


	drawRiver(ctx, river, fit) {
		const reaches = river && river.reaches;
		if (!reaches || !reaches.length) {
			this.drawRemnants(ctx, river, fit);
			return;
		}
		const view = this.riverView;
		const bm = typeof BALANCE !== 'undefined' ? BALANCE.MODES[view] : null;
		const ramp = this.rampFor(view);
		let cmin = 0;
		let cmax = 0;
		let valid = false;
		if (bm) {
			cmin = bm.cmin;
			cmax = bm.cmax;
			valid = true;
		} else {
			cmin = Infinity;
			cmax = -Infinity;
			for (let r = 0; r < reaches.length; r++) {
				const sm = reaches[r].samples || [];
				const f = this.reachFactors[r];
				for (let i = 0; i < sm.length; i++) {
					const v = this.metricValue(view, sm[i], f, i);
					if (!Number.isFinite(v)) continue;
					if (v < cmin) cmin = v;
					if (v > cmax) cmax = v;
					valid = true;
				}
			}
			if (valid) {
				if (view === 'curvature') {
					const a = Math.max(Math.abs(cmin), Math.abs(cmax));
					cmin = -a;
					cmax = a;
				} else if (view === 'q') {
					cmin = 0;
					if (cmax < Q_VIEW_MAX) cmax = Q_VIEW_MAX;
				} else if (view === 'width') {
					cmin = 0;
					if (cmax < WIDTH_VIEW_MAX) cmax = WIDTH_VIEW_MAX;
				} else if (view !== 'saturation' && cmin > 0) {
					cmin = 0;
				} else if (view === 'saturation') {
					cmin = 0;
					cmax = 1;
				}
			}
		}
		this.lastRange.cmin = cmin;
		this.lastRange.cmax = cmax;
		this.lastRange.valid = valid;
		const span = cmax - cmin;
		const norm = v => !Number.isFinite(v) ? 0.5 : (span > 0 ? (v - cmin) / span : 0.5);

		this.drawRemnants(ctx, river, fit);
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		const useBanks = this.layers.banks;
		const useSub = this.layers.subdiv > 1 && typeof NETWORK !== 'undefined';
		const bankOutline = this.mapView === 'plain' ? 'rgba(220, 234, 248, 0.32)' : 'rgba(10, 18, 26, 0.65)';
		const total = reaches.length;

		for (let r = 0; r < total; r++) {
			const reach = reaches[r];
			const sm = reach.samples || [];
			if (sm.length < 2) continue;
			const f = this.reachFactors[r];
			const pts = useSub ? NETWORK.smoothPts(sm, this.layers.subdiv) : sm;
			const sub = useSub ? this.layers.subdiv : 1;
			const sampleK = j => (j + 0.5) / sub;
			const segColor = j => {
				if (!valid) return '#64748b';
				const k = sampleK(j);
				const i0 = Math.floor(k);
				const i1 = i0 + 1 < sm.length ? i0 + 1 : i0;
				const t = k - i0;
				const a = this.metricValue(view, sm[i0], f, i0);
				const b = this.metricValue(view, sm[i1], f, i1);
				const v = Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * t : (Number.isFinite(a) ? a : b);
				RENDER.rampColor(ramp, norm(v), RENDER.rgb);
				return RENDER.rgbString();
			};

			if (useBanks) {
				const wAt = i => {
					const k = i / sub;
					const i0 = Math.floor(k);
					const i1 = i0 + 1 < sm.length ? i0 + 1 : i0;
					return (sm[i0].w || 1) + ((sm[i1].w || 1) - (sm[i0].w || 1)) * (k - i0);
				};
				this.computeBanks(pts, wAt, this.layers.widthScale, pts.length);
				this.drawBankRibbon(ctx, pts, pts.length, segColor, fit, bankOutline);
				if (this.layers.center) {
					ctx.save();
					if (reach.closed && typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 3]);
					ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
					ctx.lineWidth = 1;
					ctx.beginPath();
					for (let i = 0; i < pts.length; i++) {
						const sx = fit.x + pts[i].x * fit.scale;
						const sy = fit.y + pts[i].y * fit.scale;
						if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
					}
					ctx.stroke();
					ctx.restore();
				}
			} else if (this.layers.center) {
				for (let j = 1; j < sm.length; j++) {
					ctx.strokeStyle = segColor(j - 1);
					ctx.lineWidth = 2;
					ctx.beginPath();
					ctx.moveTo(fit.x + sm[j - 1].x * fit.scale, fit.y + sm[j - 1].y * fit.scale);
					ctx.lineTo(fit.x + sm[j].x * fit.scale, fit.y + sm[j].y * fit.scale);
					ctx.stroke();
				}
			}
			if (this.layers.arrows) this.drawArrows(ctx, pts, pts.length, fit, false, 64, 'rgba(12, 22, 32, 0.72)');
			if (this.layers.labels) {
				this.drawHaloText(ctx, `r${r}${reach.closed ? ' closed' : ''}`, fit.x + sm[0].x * fit.scale + 5, fit.y + sm[0].y * fit.scale - 5);
			}
		}
	},

	drawOverlay(ctx, river, overlay, scene, fit) {
		this.drawRemnants(ctx, river, fit);
		const strokes = scene.strokes || [];
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		for (let s = 0; s < strokes.length; s++) {
			const st = strokes[s];
			if (!st.pts || st.pts.length < 2) continue;
			ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
			ctx.lineWidth = Math.max(2, st.W * fit.scale * this.layers.widthScale);
			ctx.beginPath();
			for (let i = 0; i < st.pts.length; i++) {
				const sx = fit.x + st.pts[i].x * fit.scale;
				const sy = fit.y + st.pts[i].y * fit.scale;
				if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
			}
			ctx.stroke();
		}

		const g = overlay.graph;
		const sol = overlay.sol;
		const view = this.riverView;
		const bm = typeof BALANCE !== 'undefined' ? BALANCE.MODES[view] : null;
		const ramp = this.rampFor(view);
		let cmin = 0;
		let cmax = 0;
		let valid = false;

		if (bm) {
			cmin = bm.cmin;
			cmax = bm.cmax;
			valid = true;
		} else {
			cmin = Infinity;
			cmax = -Infinity;
			const push = v => { if (Number.isFinite(v)) { if (v < cmin) cmin = v; if (v > cmax) cmax = v; valid = true; } };
			for (let ei = 0; ei < g.edges.length; ei++) {
				const e = g.edges[ei];
				if (view === 'q' && sol && e.active) push(sol.Q[ei]);
				else if (view === 'dq' && e.active && overlay.solDraw && overlay.solRepo) push(overlay.solRepo.Q[ei] - overlay.solDraw.Q[ei]);
				else if (view === 'width') push(e.W);
				else if (view === 'speed' && sol && e.active && overlay.vSrc !== 'live') push(sol.v[ei]);
				else if (e.origin === 'reach' && e.reach) {
					const sm = e.reach.samples;
					const f = this.reachFactors[e.sourceIndex];
					for (let i = 0; i < sm.length; i++) push(this.metricValue(view, sm[i], f, i));
				} else if (view === 'speed' && sol && e.active) push(sol.v[ei]);
			}
			if (valid) {
				if (view === 'curvature' || view === 'dq') {
					const a = Math.max(Math.abs(cmin), Math.abs(cmax));
					cmin = -a;
					cmax = a;
				} else if (view === 'saturation') { cmin = 0; cmax = 1; }
				else if (cmin > 0) cmin = 0;
			}
		}
		this.lastRange.cmin = cmin;
		this.lastRange.cmax = cmax;
		this.lastRange.valid = valid;
		const span = cmax - cmin;
		const norm = v => !Number.isFinite(v) ? 0.5 : (span > 0 ? (v - cmin) / span : 0.5);
		const zeroQ = sol ? Math.max(1e-12, sol.Qt * 1e-7) : 1e-12;

		for (let ei = 0; ei < g.edges.length; ei++) {
			const e = g.edges[ei];
			const pts = e.pts;
			if (pts.length < 2) continue;
			const edgeColor = j => {
				if (!valid) return '#64748b';
				if (bm) {
					const arr = e.factors && e.factors[bm.field];
					if (!arr) return '#64748b';
					const v = 0.5 * (arr[j] + arr[j + 1]);
					RENDER.rampColor(ramp, norm(v), RENDER.rgb);
					return RENDER.rgbString();
				}
				let v = NaN;
				if (view === 'q' && sol && e.active) v = sol.Q[ei];
				else if (view === 'dq' && e.active && overlay.solDraw && overlay.solRepo) v = overlay.solRepo.Q[ei] - overlay.solDraw.Q[ei];
				else if (view === 'width') v = e.wPts ? 0.5 * (e.wPts[j] + e.wPts[j + 1]) : e.W;
				else if (view === 'speed' && sol && e.active && (e.origin === 'drawn' || overlay.vSrc === 'solved' || (overlay.vSrc === 'auto' && strokes.length))) v = sol.v[ei];
				else if (e.origin === 'reach' && e.reach && e.kPts) {
					const k = 0.5 * (e.kPts[j] + e.kPts[j + 1]);
					const i0 = Math.min(e.reach.samples.length - 1, Math.round(k));
					v = this.metricValue(view, e.reach.samples[i0], this.reachFactors[e.sourceIndex], i0);
				}
				if (!Number.isFinite(v)) return '#64748b';
				RENDER.rampColor(ramp, norm(v), RENDER.rgb);
				return RENDER.rgbString();
			};

			ctx.save();
			if (!e.active && g.ok) ctx.globalAlpha = 0.42;
			if (this.layers.flowWidth && sol && e.active) {
				const lw = 3 + 12 * (sol.Q[ei] / (sol.Qmax || 1));
				for (let j = 0; j < pts.length - 1; j++) {
					ctx.strokeStyle = edgeColor(j);
					ctx.lineWidth = lw;
					ctx.beginPath();
					ctx.moveTo(fit.x + pts[j].x * fit.scale, fit.y + pts[j].y * fit.scale);
					ctx.lineTo(fit.x + pts[j + 1].x * fit.scale, fit.y + pts[j + 1].y * fit.scale);
					ctx.stroke();
				}
			} else if (e.origin === 'reach' && e.wPts && this.layers.banks) {
				this.computeBanks(pts, i => e.wPts[i], this.layers.widthScale, pts.length);
				this.drawBankRibbon(ctx, pts, pts.length, edgeColor, fit, 'rgba(200, 224, 245, 0.35)');
			} else {
				const lw = Math.max(2.5, e.W * fit.scale * this.layers.widthScale);
				if (this.layers.banks) {
					ctx.strokeStyle = 'rgba(200, 224, 245, 0.45)';
					ctx.lineWidth = lw + 2;
					ctx.beginPath();
					for (let i = 0; i < pts.length; i++) {
						const sx = fit.x + pts[i].x * fit.scale;
						const sy = fit.y + pts[i].y * fit.scale;
						if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
					}
					ctx.stroke();
				}
				for (let j = 0; j < pts.length - 1; j++) {
					ctx.strokeStyle = edgeColor(j);
					ctx.lineWidth = lw;
					ctx.beginPath();
					ctx.moveTo(fit.x + pts[j].x * fit.scale, fit.y + pts[j].y * fit.scale);
					ctx.lineTo(fit.x + pts[j + 1].x * fit.scale, fit.y + pts[j + 1].y * fit.scale);
					ctx.stroke();
				}
			}
			if (this.layers.center) {
				if ((e.closed || e.selfLoop) && typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 3]);
				ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
				ctx.lineWidth = 1;
				ctx.beginPath();
				for (let i = 0; i < pts.length; i++) {
					const sx = fit.x + pts[i].x * fit.scale;
					const sy = fit.y + pts[i].y * fit.scale;
					if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
				}
				ctx.stroke();
			}
			ctx.restore();

			if (this.layers.arrows && !e.selfLoop && e.active && sol && sol.Q[ei] > zeroQ && sol.dir[ei]) {
				this.drawArrows(ctx, pts, pts.length, fit, sol.dir[ei][0] === e.b, 64, 'rgba(10, 20, 30, 0.8)');
			}
			if (this.layers.labels && e.active) {
				const mp = pts[pts.length >> 1];
				const fmt = v => BALANCE.fmt(v);
				let tag = e.name;
				if (bm && e.factors) {
					const mv = BALANCE.mean(e.factors[bm.field], e.factors.n);
					if (mv !== null) tag = `${e.name}: ${mv.toFixed(2)}`;
				} else if (sol) {
					tag = view === 'dq' && overlay.solDraw && overlay.solRepo
						? `${e.name}: ${BALANCE.fmtSigned(overlay.solRepo.Q[ei] - overlay.solDraw.Q[ei])}`
						: `${e.name}: ${fmt(sol.Q[ei])}`;
				}
				this.drawHaloText(ctx, tag, fit.x + mp.x * fit.scale + 6, fit.y + mp.y * fit.scale - 6);
			}
		}

		if (this.layers.nodes && g.ok && typeof NETWORK !== 'undefined') {
			for (const v of NETWORK.visibleNodes(g)) {
				if (v === g.nIn || v === g.nOut) continue;
				const sx = fit.x + g.nodes[v].x * fit.scale;
				const sy = fit.y + g.nodes[v].y * fit.scale;
				if (typeof ctx.arc === 'function') {
					ctx.fillStyle = '#0f161e';
					ctx.strokeStyle = '#64c8ff';
					ctx.lineWidth = 2;
					ctx.beginPath();
					ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
					if (typeof ctx.fill === 'function') ctx.fill();
					ctx.stroke();
				}
				this.drawHaloText(ctx, NETWORK.nodeName(g, v), sx + 7, sy - 5);
			}
		}
	},

	drawLiveStroke(ctx, cur, fit) {
		ctx.save();
		if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 4]);
		ctx.strokeStyle = '#64c8ff';
		ctx.lineWidth = Math.max(2, cur.W * fit.scale * this.layers.widthScale * 0.5);
		ctx.beginPath();
		for (let i = 0; i < cur.pts.length; i++) {
			const sx = fit.x + cur.pts[i].x * fit.scale;
			const sy = fit.y + cur.pts[i].y * fit.scale;
			if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
		}
		ctx.stroke();
		ctx.restore();
	},

	drawMarker(ctx, pt, fit, label, color) {
		if (!pt) return;
		const sx = fit.x + pt.x * fit.scale;
		const sy = fit.y + pt.y * fit.scale;
		ctx.save();
		if (typeof ctx.arc === 'function') {
			ctx.fillStyle = color;
			ctx.strokeStyle = '#fff';
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
			if (typeof ctx.fill === 'function') ctx.fill();
			ctx.stroke();
		}
		this.drawHaloText(ctx, label, sx + 9, sy + 3);
		ctx.restore();
	},

	drawHaloText(ctx, text, x, y) {
		ctx.save();
		ctx.font = 'bold 10.5px system-ui, -apple-system, sans-serif';
		ctx.textBaseline = 'alphabetic';
		if (typeof ctx.strokeText === 'function') {
			ctx.strokeStyle = 'rgba(11, 16, 20, 0.9)';
			ctx.lineWidth = 3;
			ctx.strokeText(text, x, y);
		}
		ctx.fillStyle = '#eaf2fa';
		ctx.fillText(text, x, y);
		ctx.restore();
	},

	drawScaleBar(ctx, fit) {
		const raw = 90 / fit.scale;
		const pow = Math.pow(10, Math.floor(Math.log10(raw || 1)));
		const f = raw / pow;
		const nice = (f >= 5 ? 5 : f >= 2 ? 2 : 1) * pow;
		const px = nice * fit.scale;
		const x = 16;
		const y = this.height - 16;
		ctx.save();
		ctx.strokeStyle = 'rgba(220, 234, 248, 0.8)';
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(x, y - 4);
		ctx.lineTo(x, y);
		ctx.lineTo(x + px, y);
		ctx.lineTo(x + px, y - 4);
		ctx.stroke();
		ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.fillStyle = 'rgba(220, 234, 248, 0.85)';
		ctx.textBaseline = 'bottom';
		ctx.fillText(`${BALANCE.fmt(nice)} cells`, x, y - 6);
		ctx.restore();
	},

	ensureBarCanvas(view, ramp) {
		if (this.barCanvas && this.barKey === view) return this.barCanvas;
		if (!this.barCanvas) {
			this.barCanvas = document.createElement('canvas');
			this.barCanvas.width = 14;
			this.barCanvas.height = 148;
		}
		const bctx = this.barCanvas.getContext('2d');
		if (bctx) {
			const h = this.barCanvas.height;
			for (let y = 0; y < h; y++) {
				this.rampColor(ramp, 1 - y / (h - 1), this.rgb);
				bctx.fillStyle = this.rgbString();
				bctx.fillRect(0, y, 14, 1);
			}
		}
		this.barKey = view;
		return this.barCanvas;
	},

	wrapLines(ctx, text, maxW) {
		const words = text.split(/\s+/);
		const lines = [];
		let cur = '';
		for (let i = 0; i < words.length; i++) {
			const next = cur ? `${cur} ${words[i]}` : words[i];
			if (cur && ctx.measureText(next).width > maxW) {
				lines.push(cur);
				cur = words[i];
			} else {
				cur = next;
			}
		}
		if (cur) lines.push(cur);
		return lines;
	},

	drawLegend(ctx, scene) {
		const view = this.riverView;
		const bm = BALANCE.MODES[view];
		const overlay = scene && scene.overlay && scene.overlay.active ? scene.overlay : null;
		const title = bm ? bm.label : (view === 'q' && overlay ? `Q (${overlay.law})` : (FALLBACK_TITLES[view] || view));
		const desc = BALANCE.DESC[view] || '';
		const ramp = this.rampFor(view);
		const boxW = Math.min(206, this.width - 28);
		const boxX = this.width - 14 - boxW;
		const topY = 14;
		const pad = 9;
		const barH = 148;
		const barW = 14;
		const valid = this.lastRange.valid;

		ctx.save();
		ctx.font = '11px system-ui, -apple-system, sans-serif';
		const noteText = valid ? desc : `${desc} (No data yet.)`;
		const lines = noteText ? this.wrapLines(ctx, noteText, boxW - pad * 2) : [];
		const lineH = 14;
		const barBlockH = valid ? barH + 10 : 0;
		const headH = 18;
		const boxH = pad * 2 + headH + barBlockH + (lines.length ? lines.length * lineH + 4 : 0);

		ctx.fillStyle = 'rgba(13, 19, 26, 0.86)';
		ctx.fillRect(boxX, topY, boxW, boxH);
		ctx.strokeStyle = 'rgba(66, 86, 108, 0.85)';
		ctx.lineWidth = 1;
		ctx.strokeRect(boxX + 0.5, topY + 0.5, boxW - 1, boxH - 1);

		ctx.font = 'bold 11.5px system-ui, -apple-system, sans-serif';
		ctx.fillStyle = '#eaf2fa';
		ctx.textBaseline = 'top';
		ctx.textAlign = 'left';
		ctx.fillText(title, boxX + pad, topY + pad);

		let y = topY + pad + headH;
		if (valid) {
			const bx = boxX + boxW - pad - barW;
			const bar = this.ensureBarCanvas(view, ramp);
			ctx.drawImage(bar, bx, y, barW, barH);
			ctx.strokeStyle = 'rgba(180, 200, 220, 0.55)';
			ctx.strokeRect(bx + 0.5, y + 0.5, barW - 1, barH - 1);
			const ticks = bm ? [bm.ticks[2], bm.ticks[1], bm.ticks[0]] : [
				BALANCE.fmt(this.lastRange.cmax),
				BALANCE.fmt(0.5 * (this.lastRange.cmin + this.lastRange.cmax)),
				BALANCE.fmt(this.lastRange.cmin),
			];
			ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
			ctx.fillStyle = '#c7d4e1';
			ctx.textAlign = 'right';
			ctx.textBaseline = 'top';
			ctx.fillText(ticks[0], bx - 6, y);
			ctx.textBaseline = 'middle';
			ctx.fillText(ticks[1], bx - 6, y + barH * 0.5);
			ctx.textBaseline = 'bottom';
			ctx.fillText(ticks[2], bx - 6, y + barH);
			y += barBlockH;
		}

		if (lines.length) {
			ctx.strokeStyle = 'rgba(66, 86, 108, 0.55)';
			ctx.beginPath();
			ctx.moveTo(boxX + pad, y);
			ctx.lineTo(boxX + boxW - pad, y);
			ctx.stroke();
			y += 6;
			ctx.font = '11px system-ui, -apple-system, sans-serif';
			ctx.fillStyle = '#b7c7d8';
			ctx.textAlign = 'left';
			ctx.textBaseline = 'top';
			for (let i = 0; i < lines.length; i++) {
				ctx.fillText(lines[i], boxX + pad, y + i * lineH);
			}
		}
		ctx.restore();
	},

	exportPNG(scene) {
		if (!this.canvas || typeof this.canvas.toDataURL !== 'function') return '';
		this.hideTooltipOnce = true;
		let url = '';
		try {
			this.draw(scene);
			url = this.canvas.toDataURL('image/png');
		} finally {
			this.hideTooltipOnce = false;
			this.draw(scene);
		}
		return url;
	},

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

	setLayer(key, value) {
		if (!(key in this.layers)) return false;
		this.layers[key] = value;
		return true;
	},
};

if (typeof module !== 'undefined') module.exports = RENDER;
