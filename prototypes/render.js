// owns: canvas sizing, terrain and river drawing, and diagnostic color ramps
// edit for: viewport, channel geometry, render layers, and debug overlays

var RENDER = {
	canvas: null,
	ctx: null,
	width: 0,
	height: 0,
	dpr: 1,
	scale: 1,
	offsetX: 0,
	offsetY: 0,
	colors: ['#40b9d5', '#58c8b5', '#80d49a', '#d0d675', '#efa35e', '#e97863'],
	tiltGradient: null,

	init(canvas) {
		RENDER.canvas = canvas;
		RENDER.ctx = canvas.getContext('2d');
		window.addEventListener('resize', RENDER.resize);
		RENDER.resize();
	},

	resize() {
		if (!RENDER.canvas) return;
		const box = RENDER.canvas.getBoundingClientRect();
		RENDER.dpr = Math.min(2, window.devicePixelRatio || 1);
		RENDER.width = Math.max(1, box.width);
		RENDER.height = Math.max(1, box.height);
		RENDER.canvas.width = Math.round(RENDER.width * RENDER.dpr);
		RENDER.canvas.height = Math.round(RENDER.height * RENDER.dpr);
		RENDER.scale = Math.min(RENDER.width / MAP.width, RENDER.height / MAP.height);
		RENDER.offsetX = (RENDER.width - MAP.width * RENDER.scale) / 2;
		RENDER.offsetY = (RENDER.height - MAP.height * RENDER.scale) / 2;
		RENDER.ctx.setTransform(RENDER.dpr * RENDER.scale, 0, 0, RENDER.dpr * RENDER.scale, RENDER.dpr * RENDER.offsetX, RENDER.dpr * RENDER.offsetY);
		RENDER.tiltGradient = RENDER.ctx.createLinearGradient(0, 0, MAP.width, 0);
		RENDER.tiltGradient.addColorStop(0, 'rgba(4, 17, 20, 0)');
		RENDER.tiltGradient.addColorStop(1, 'rgba(4, 17, 20, 1)');
	},

	worldPoint(event) {
		const box = RENDER.canvas.getBoundingClientRect();
		return {
			x: (event.clientX - box.left - RENDER.offsetX) / RENDER.scale,
			y: (event.clientY - box.top - RENDER.offsetY) / RENDER.scale
		};
	},

	ramp(value, mode) {
		let t = value;
		if (mode === 'suspended') t = Math.log1p(Math.max(0, value)) / Math.log(101);
		else if (mode === 'width') t = value / Math.max(1, LAW.wEq(20, LAW.p.slope) * 2);
		else if (mode === 'speed') t = value / 2;
		else if (mode === 'pressure') t = value / 200;
		t = Math.max(0, Math.min(0.999, t));
		return RENDER.colors[Math.floor(t * RENDER.colors.length)];
	},

	draw(graph, mode, geometry) {
		const ctx = RENDER.ctx;
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, RENDER.canvas.width, RENDER.canvas.height);
		ctx.fillStyle = '#091b20';
		ctx.fillRect(0, 0, RENDER.canvas.width, RENDER.canvas.height);
		ctx.setTransform(RENDER.dpr, 0, 0, RENDER.dpr, 0, 0);
		ctx.drawImage(MAP.canvas, RENDER.offsetX, RENDER.offsetY, MAP.width * RENDER.scale, MAP.height * RENDER.scale);
		ctx.save();
		ctx.setTransform(RENDER.dpr * RENDER.scale, 0, 0, RENDER.dpr * RENDER.scale, RENDER.dpr * RENDER.offsetX, RENDER.dpr * RENDER.offsetY);
		RENDER.terrainTilt(ctx);
		RENDER.fillPass(ctx, graph, mode, geometry);
		RENDER.overlayPass(ctx, graph, mode, geometry);
		ctx.restore();
	},

	terrainTilt(ctx) {
		const strength = Math.min(0.35, MAP.tilt * 2.2);
		if (!(strength > 0)) return;
		ctx.globalAlpha = strength;
		ctx.fillStyle = RENDER.tiltGradient;
		ctx.fillRect(0, 0, MAP.width, MAP.height);
		ctx.globalAlpha = 1;
	},

	fillPass(ctx, state, mode, geometry) {
		if (geometry === 'shores' && state.faces) {
			const faces = state.faces, verts = state.verts, edges = state.edges;
			ctx.beginPath();
			for (let i = 0; i < faces.length; i++) {
				const bv = faces[i].bv;
				if (bv.length < 3) continue;
				ctx.moveTo(verts[bv[0]].x, verts[bv[0]].y);
				for (let j = 1; j < bv.length; j++) ctx.lineTo(verts[bv[j]].x, verts[bv[j]].y);
				ctx.closePath();
			}
			ctx.fillStyle = mode === 'water' ? 'rgba(30, 125, 153, .78)' : 'rgba(11, 35, 41, .9)';
			ctx.fill();
			ctx.beginPath();
			for (let i = 0; i < faces.length; i++) {
				if (!faces[i].reach || !faces[i].reach.loop) continue;
				const bv = faces[i].bv;
				if (bv.length < 3) continue;
				ctx.moveTo(verts[bv[0]].x, verts[bv[0]].y);
				for (let j = 1; j < bv.length; j++) ctx.lineTo(verts[bv[j]].x, verts[bv[j]].y);
				ctx.closePath();
			}
			ctx.fillStyle = 'rgba(89, 148, 126, .78)';
			ctx.fill();
			ctx.beginPath();
			const hf = state.heFace, ho = state.heOrigin, hd = state.heDest;
			for (let i = 0; i < edges.length; i++) {
				if ((hf[2 * i] >= 0) === (hf[2 * i + 1] >= 0)) continue;
				const a = verts[ho[2 * i]], b = verts[hd[2 * i]];
				if (!a || !b) continue;
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(b.x, b.y);
			}
			ctx.strokeStyle = 'rgba(120, 209, 195, .62)';
			ctx.lineWidth = 0.7;
			ctx.stroke();
			return;
		}
		for (let i = 0; i < state.edges.length; i++) {
			const edge = state.edges[i];
			if (!edge.reach) continue;
			const shore = edge.reach.shore;
			const spine = shore.spine;
			if (!spine.valid || spine.n < 2) continue;
			ctx.beginPath();
			if (geometry === 'shores') {
				ctx.moveTo(shore.lx[0], shore.ly[0]);
				for (let j = 1; j < shore.ln; j++) ctx.lineTo(shore.lx[j], shore.ly[j]);
				for (let j = shore.rn - 1; j >= 0; j--) ctx.lineTo(shore.rx[j], shore.ry[j]);
			} else {
				ctx.moveTo(spine.x[0], spine.y[0] - spine.w[0] / 2);
				for (let j = 1; j < spine.n; j++) ctx.lineTo(spine.x[j], spine.y[j] - spine.w[j] / 2);
				for (let j = spine.n - 1; j >= 0; j--) ctx.lineTo(spine.x[j], spine.y[j] + spine.w[j] / 2);
			}
			ctx.closePath();
			ctx.fillStyle = edge.loop ? 'rgba(89, 148, 126, .78)' : mode === 'water' ? 'rgba(30, 125, 153, .78)' : 'rgba(11, 35, 41, .9)';
			ctx.fill();
			ctx.strokeStyle = 'rgba(120, 209, 195, .62)';
			ctx.lineWidth = 0.7;
			ctx.stroke();
		}
	},

	overlayPass(ctx, state, mode, geometry) {
		if (mode === 'water') {
			RENDER.depositPass(ctx, state, geometry);
		} else if (mode === 'pressure') {
			RENDER.pressurePass(ctx, state);
		} else {
			RENDER.metricPass(ctx, state, mode, geometry);
		}
	},

	metricPass(ctx, state, mode, geometry) {
		const p = LAW.p, list = state.reaches || state.edges;
		for (let i = 0; i < list.length; i++) {
			const item = list[i], reach = item.shore ? item : item.reach;
			if (!reach) continue;
			const q = item.shore ? reach.shore.q : item.q, s = reach.shore.spine;
			if (!s.valid || s.n < 2) continue;
			ctx.lineWidth = geometry === 'shores' ? 1.4 : 1.1;
			ctx.lineCap = 'round';
			for (let j = 1; j < s.n; j++) {
				let value = 0;
				if (mode === 'speed') value = LAW.speedNorm(q, s.w[j]);
				if (mode === 'width') value = s.w[j];
				if (mode === 'suspended') value = reach.m[j];
				ctx.beginPath();
				ctx.moveTo(s.x[j - 1], s.y[j - 1]);
				ctx.lineTo(s.x[j], s.y[j]);
				ctx.strokeStyle = RENDER.ramp(value, mode);
				ctx.stroke();
			}
			if (mode === 'width' && q > 0) {
				const reference = LAW.wEq(q, p.slope) * 0.5;
				ctx.strokeStyle = 'rgba(248, 238, 190, .8)';
				ctx.lineWidth = 0.55;
				for (let j = 8; j < s.n - 1; j += 24) {
					const dx = s.x[j + 1] - s.x[j - 1], dy = s.y[j + 1] - s.y[j - 1];
					const length = Math.hypot(dx, dy);
					if (!(length > 0)) continue;
					const nx = -dy / length * reference, ny = dx / length * reference;
					ctx.beginPath();
					ctx.moveTo(s.x[j] - nx, s.y[j] - ny);
					ctx.lineTo(s.x[j] + nx, s.y[j] + ny);
					ctx.stroke();
				}
			}
		}
	},

	depositPass(ctx, state, geometry) {
		const list = state.reaches || state.edges;
		for (let i = 0; i < list.length; i++) {
			const item = list[i], reach = item.shore ? item : item.reach;
			if (!reach) continue;
			const s = reach.shore.spine;
			if (!s.valid) continue;
			for (let j = 2; j < s.n; j += 4) {
				if (!(reach.m[j] > 0.05)) continue;
				ctx.fillStyle = 'rgba(226, 186, 105, .7)';
				ctx.beginPath();
				ctx.arc(s.x[j], s.y[j], Math.min(1.5, s.w[j] * 0.12), 0, Math.PI * 2);
				ctx.fill();
			}
		}
	},

	pressurePass(ctx, state) {
		const list = state.reaches || state.edges;
		for (let i = 0; i < list.length; i++) {
			const item = list[i], reach = item.shore ? item : item.reach;
			if (!reach) continue;
			const q = item.shore ? reach.shore.q : item.q, s = reach.shore.spine;
			if (!s.valid || s.n < 2) continue;
			ctx.beginPath();
			ctx.moveTo(s.x[0], s.y[0]);
			for (let j = 1; j < s.n; j++) ctx.lineTo(s.x[j], s.y[j]);
			ctx.strokeStyle = RENDER.ramp(q, 'pressure');
			ctx.lineWidth = 0.7 + 2.6 * Math.min(1, q / 100);
			ctx.stroke();
		}
		if (state.verts) {
			for (let i = 0; i < state.verts.length; i++) {
				const v = state.verts[i];
				if (!v.kind) continue;
				const q = v.kind === 'source' ? (v.sourceQ || 0) : 10;
				ctx.beginPath();
				ctx.arc(v.x, v.y, 1.5 + Math.sqrt(Math.max(0, q)) * 0.22, 0, Math.PI * 2);
				ctx.fillStyle = v.kind === 'source' ? '#f6d278' : v.kind === 'sink' ? '#e7e5d0' : '#d79775';
				ctx.fill();
			}
			return;
		}
		for (let i = 0; i < state.nodes.length; i++) {
			const node = state.nodes[i];
			let x = node.x, y = node.y;
			if (!Number.isFinite(x) || !Number.isFinite(y)) {
				const edge = node.outgoing[0] || node.incoming[0];
				if (edge && edge.reach) {
					const s = edge.reach.shore.spine;
					const head = edge.from === node;
					x = s.x[head ? 0 : s.n - 1]; y = s.y[head ? 0 : s.n - 1];
				}
			}
			if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
			ctx.beginPath();
			ctx.arc(x, y, 1.5 + Math.sqrt(Math.max(0, node.q)) * 0.22, 0, Math.PI * 2);
			ctx.fillStyle = node.kind === 'source' ? '#f6d278' : node.kind === 'sink' ? '#e7e5d0' : '#d79775';
			ctx.fill();
		}
	},

	legend(mode) {
		if (mode === 'water') return 'Water · banks and bed';
		if (mode === 'speed') return 'Speed · slow → fast';
		if (mode === 'width') return 'Width · Manning reference marked';
		if (mode === 'suspended') return 'Suspended load · log scale';
		return 'Pressure · discharge and flow split';
	}
};

if (typeof module !== 'undefined') module.exports = RENDER;
