// owns: 1:2 aspect canvas fit, Uint32Array terrain/water blitting, vector/debug overlays.
// edit for: color ramps, viewport fitting, overlay hooks.

const render = {
	W: 128,
	H: 256,
	canvas: null,
	ctx: null,
	surface: null,
	surfaceCtx: null,
	imgData: null,
	pixels32: null,
	dpr: 1,
	scale: 1,
	ox: 0,
	oy: 0,
	viewW: 128,
	viewH: 256,
	viewMode: 'natural',
	init,
	resize,
	screenToMap,
	mapToScreen,
	draw,
	drawOverlay,
};

const endianProbe = new Uint8Array(4);
new Uint32Array(endianProbe.buffer)[0] = 0x01020304;
const littleEndian = endianProbe[0] === 0x04;

function init(canvas) {
	render.canvas = canvas;
	render.ctx = canvas.getContext('2d', { alpha: false });
	render.surface = document.createElement('canvas');
	render.surface.width = render.W;
	render.surface.height = render.H;
	render.surfaceCtx = render.surface.getContext('2d', { alpha: false });
	render.imgData = render.surfaceCtx.createImageData(render.W, render.H);
	render.pixels32 = new Uint32Array(render.imgData.data.buffer);
	render.resize();
	window.addEventListener('resize', render.resize);
}

function resize() {
	if (!render.canvas) return;
	const bounds = render.canvas.getBoundingClientRect();
	const vw = bounds.width;
	const vh = bounds.height;
	render.scale = Math.min(vw / render.W, vh / render.H);
	render.viewW = render.W * render.scale;
	render.viewH = render.H * render.scale;
	render.ox = (vw - render.viewW) * 0.5;
	render.oy = (vh - render.viewH) * 0.5;
	render.dpr = window.devicePixelRatio || 1;
	render.canvas.width = Math.max(1, Math.round(vw * render.dpr));
	render.canvas.height = Math.max(1, Math.round(vh * render.dpr));
	render.ctx.setTransform(render.dpr, 0, 0, render.dpr, 0, 0);
	render.ctx.imageSmoothingEnabled = false;
}

function screenToMap(clientX, clientY) {
	const bounds = render.canvas.getBoundingClientRect();
	const x = (clientX - bounds.left - render.ox) / render.scale;
	const y = (clientY - bounds.top - render.oy) / render.scale;
	if (x < 0 || y < 0 || x >= render.W || y >= render.H) return null;
	return { x, y };
}

function mapToScreen(x, y) {
	const bounds = render.canvas.getBoundingClientRect();
	return { x: bounds.left + render.ox + x * render.scale, y: bounds.top + render.oy + y * render.scale };
}

function draw() {
	if (!render.canvas) return;
	blitTerrain();
	render.surfaceCtx.putImageData(render.imgData, 0, 0);
	render.ctx.setTransform(render.dpr, 0, 0, render.dpr, 0, 0);
	render.ctx.fillStyle = '#101510';
	render.ctx.fillRect(0, 0, render.canvas.clientWidth, render.canvas.clientHeight);
	render.ctx.imageSmoothingEnabled = false;
	render.ctx.drawImage(render.surface, render.ox, render.oy, render.viewW, render.viewH);
	render.drawOverlay(render.ctx, render.scale, render.ox, render.oy);
}

function terrainLocalRelief(index) {
	const x = index % render.W;
	const left = x === 0 ? terrain.heights[index] : terrain.heights[index - 1];
	const below = index >= terrain.SIZE - render.W ? terrain.heights[index] : terrain.heights[index + render.W];
	return left - below;
}

function blitTerrain() {
	const pixels = render.pixels32;
	const heights = terrain.heights;
	const hWater = terrain.hWater;
	for (let k = 0; k < terrain.SIZE; k++) {
		const h = heights[k];
		if (render.viewMode === 'elevation') {
			const t = renderClamp((h - 0.30) / 0.25, 0, 1);
			const shade = renderClamp(0.78 + terrainLocalRelief(k) * 7, 0.45, 1.15);
			pixels[k] = packColor(28 + 180 * t * shade, 36 + 165 * t * shade, 45 + 132 * t * shade);
			continue;
		}
		if (h < hWater) {
			const t = renderClamp((h - 0.30) / (hWater - 0.30), 0, 1);
			pixels[k] = packColor(20 + 25 * t, 70 + 90 * t, 90 + 80 * t);
			continue;
		}
		if (h < 0.465) {
			const t = (h - hWater) / (0.465 - hWater);
			pixels[k] = packColor(194 - 20 * t, 169 - 17 * t, 107 - 17 * t);
			continue;
		}
		const left = k % render.W === 0 ? h : heights[k - 1];
		const below = k >= terrain.SIZE - render.W ? h : heights[k + render.W];
		const shade = renderClamp(0.58 + (left - below) * 6, 0, 1);
		pixels[k] = packColor(82 * shade, 104 * shade, 52 * shade);
	}
}

function packColor(red, green, blue) {
	const r = Math.round(red);
	const g = Math.round(green);
	const b = Math.round(blue);
	return littleEndian ?
		(255 << 24) | (b << 16) | (g << 8) | r :
		(r << 24) | (g << 16) | (b << 8) | 255;
}

function drawOverlay(ctx, scale, ox, oy) {
	if (typeof sim === 'undefined' || !sim.channel) return;
	ctx.save();
	ctx.translate(ox, oy);
	ctx.scale(scale, scale);
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	const activeGraph = typeof graph !== 'undefined' && graph && graph.reaches && graph.reaches.length > 0 && sim.graphMode;
	if (activeGraph) {
		for (const reach of graph.reaches) {
			if (!reach.active) continue;
			drawReachFill(ctx, reach.channel.view);
		}
		for (const reach of graph.reaches) {
			if (!reach.active) continue;
			drawReachBanks(ctx, reach.channel.view);
		}
		if (render.viewMode === 'speed' || render.viewMode === 'sediment' || render.viewMode === 'depth' || render.viewMode === 'curvature') {
			for (const reach of graph.reaches) {
				if (reach.active) drawReachMetric(ctx, reach.channel.view);
			}
		}
		drawLakeNodes(ctx);
	} else {
		const state = sim.channel.exportState();
		drawReachFill(ctx, state);
		drawReachBanks(ctx, state);
		if (render.viewMode === 'speed' || render.viewMode === 'sediment' || render.viewMode === 'depth' || render.viewMode === 'curvature') drawReachMetric(ctx, state);
		if (sim.debugBanks && typeof drawBankVertices === 'function') drawBankVertices(ctx, state, state.nLeft || state.n || 0, state.nRight || state.n || 0);
	}
	if (typeof gui !== 'undefined') gui.drawOverlay(ctx);
	ctx.restore();
}

function drawReachFill(ctx, state) {
	const nLeft = state.nLeft || state.n || 0;
	const nRight = state.nRight || state.n || 0;
	if (nLeft < 2 || nRight < 2) return;
	ctx.beginPath();
	traceSmoothBank(ctx, state.lx, state.ly, nLeft);
	traceSmoothBankReverse(ctx, state.rx, state.ry, nRight);
	ctx.closePath();
	ctx.fillStyle = 'rgba(45, 132, 153, 0.24)';
	ctx.fill();
}

function drawReachBanks(ctx, state) {
	const nLeft = state.nLeft || state.n || 0;
	const nRight = state.nRight || state.n || 0;
	if (nLeft < 2 || nRight < 2) return;
	ctx.beginPath();
	traceSmoothBank(ctx, state.lx, state.ly, nLeft);
	ctx.strokeStyle = 'rgba(224, 205, 148, 0.9)';
	ctx.lineWidth = 0.45;
	ctx.stroke();
	ctx.beginPath();
	traceSmoothBank(ctx, state.rx, state.ry, nRight);
	ctx.stroke();
}

// Lake nodes are drawn as smooth circles joined to the banks that meet them, so a
// confluence or cut neck reads as a basin rather than a seam.
function drawLakeNodes(ctx) {
	for (const node of graph.nodes) {
		if (!node.active) continue;
		ctx.beginPath();
		ctx.arc(node.x, node.y, Math.max(1.5, node.r), 0, Math.PI * 2);
		ctx.fillStyle = node.kind === 'sink'
			? 'rgba(45, 132, 153, 0.34)'
			: node.kind === 'source'
				? 'rgba(120, 200, 220, 0.40)'
				: 'rgba(45, 132, 153, 0.40)';
		ctx.fill();
		ctx.strokeStyle = 'rgba(224, 205, 148, 0.55)';
		ctx.lineWidth = 0.35;
		ctx.stroke();
	}
}

const metricSpeedColors = ['#2878a0', '#37b987', '#e4bb45', '#ec693f', '#bd424f'];
const metricSedimentColors = ['#31a9bd', '#54c990', '#e8d34e', '#ed8a43', '#d452be'];
const metricDepthColors = ['#4a8dd0', '#29b8bc', '#45ca86', '#d5d35a', '#f08f4b'];
const metricCurvatureColors = ['#4b7cb8', '#59bca2', '#e1cd55', '#f28d43', '#d84d52'];

function drawReachMetric(ctx, state) {
	const n = state.nSpine || state.n || 0;
	if (n < 2) return;
	const colors = render.viewMode === 'speed' ? metricSpeedColors :
		render.viewMode === 'sediment' ? metricSedimentColors :
		render.viewMode === 'depth' ? metricDepthColors : metricCurvatureColors;
	for (let i = 0; i < n - 1; i++) {
		const value = render.viewMode === 'speed' ?
			(state.v ? state.v[i] / Math.max(0.05, hydro.params.vErode) : 0) :
			render.viewMode === 'sediment' ?
				(state.load ? state.load[i] / Math.max(1e-5, state.capacity ? state.capacity[i] : 0.05) : 0) :
			render.viewMode === 'depth' ?
				(state.d ? state.d[i] / 0.20 : 0) :
				(state.kappa ? Math.abs(state.kappa[i]) * 8 : 0);
		let band = value < 0.25 ? 0 : value < 0.75 ? 1 : value < 1.25 ? 2 : value < 2.5 ? 3 : 4;
		ctx.beginPath();
		ctx.moveTo(state.x[i], state.y[i]);
		ctx.lineTo(state.x[i + 1], state.y[i + 1]);
		ctx.strokeStyle = colors[band];
		ctx.lineWidth = Math.max(1.2, ((state.w[i] + state.w[i + 1]) * 0.5) * 0.72);
		ctx.stroke();
	}
}

function traceSmoothBank(ctx, x, y, n) {
	ctx.moveTo(x[0], y[0]);
	for (let i = 1; i < n - 1; i++) {
		ctx.quadraticCurveTo(x[i], y[i], (x[i] + x[i + 1]) * 0.5, (y[i] + y[i + 1]) * 0.5);
	}
	ctx.lineTo(x[n - 1], y[n - 1]);
}

function traceSmoothBankReverse(ctx, x, y, n) {
	ctx.lineTo(x[n - 1], y[n - 1]);
	for (let i = n - 2; i > 0; i--) {
		ctx.quadraticCurveTo(x[i], y[i], (x[i] + x[i - 1]) * 0.5, (y[i] + y[i - 1]) * 0.5);
	}
	ctx.lineTo(x[0], y[0]);
}

function renderClamp(value, min, max) {
	return Math.max(min, Math.min(max, value));
}

if (typeof module !== 'undefined') module.exports = render;
