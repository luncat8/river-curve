// owns: canvas, aspect-preserving draw, view modes
// edit for: draw layers, colors, debug views

var CELL = 2;

var vctx = null;
var mapImg = null;
var mapImg32 = null;
var RAMP = [];

function renderInit() {
	for (var i = 0; i < 64; i++) {
		var t = i / 63;
		RAMP.push('rgb(' + (40 + 215 * t | 0) + ',' + (90 + 60 * (1 - t) | 0) + ',' + (220 - 180 * t | 0) + ')');
	}
	var canv = document.getElementById('canv');
	canv.width = MAPW * CELL;
	canv.height = MAPH * CELL;
	vctx = canv.getContext('2d');
	mapImg = vctx.createImageData(MAPW * CELL, MAPH * CELL);
	mapImg32 = new Uint32Array(mapImg.data.buffer);
}

function renderMap() {
	for (var y = 0; y < MAPH; y++) {
		for (var x = 0; x < MAPW; x++) {
			var h = heights[y * MAPW + x];
			var g = (h - 0.35) * 850;
			g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
			var px = 0xff000000 | (g << 16) | (g << 8) | g;
			var i0 = 2 * y * MAPW * CELL + 2 * x;
			mapImg32[i0] = px;
			mapImg32[i0 + 1] = px;
			mapImg32[i0 + MAPW * CELL] = px;
			mapImg32[i0 + MAPW * CELL + 1] = px;
		}
	}
	vctx.putImageData(mapImg, 0, 0);
}

function renderBand(cv, geoIn, color) {
	var n = cv.n;
	if (n < 2) return;
	vctx.beginPath();
	for (var i = 0; i < n; i++) {
		var x = (cv.xy[2 * i] + geoIn.nx[i] * cv.w[i] / 2) * CELL;
		var y = (cv.xy[2 * i + 1] + geoIn.ny[i] * cv.w[i] / 2) * CELL;
		if (i === 0) vctx.moveTo(x, y);
		else vctx.lineTo(x, y);
	}
	for (i = n - 1; i >= 0; i--) {
		vctx.lineTo((cv.xy[2 * i] - geoIn.nx[i] * cv.w[i] / 2) * CELL, (cv.xy[2 * i + 1] - geoIn.ny[i] * cv.w[i] / 2) * CELL);
	}
	vctx.closePath();
	vctx.fillStyle = color;
	vctx.fill();
}

function renderLake(cv, color) {
	var n = cv.n;
	if (n < 2) return;
	vctx.beginPath();
	for (var i = 0; i < n; i++) {
		if (i === 0) vctx.moveTo(cv.xy[2 * i] * CELL, cv.xy[2 * i + 1] * CELL);
		else vctx.lineTo(cv.xy[2 * i] * CELL, cv.xy[2 * i + 1] * CELL);
	}
	vctx.strokeStyle = color;
	vctx.lineWidth = Math.max(cv.w[0] * CELL, 3);
	vctx.stroke();
	vctx.lineWidth = 1;
}

function renderTrace(cv) {
	var n = cv.n;
	if (n < 2) return;
	vctx.beginPath();
	for (var i = 0; i < n; i++) {
		if (i === 0) vctx.moveTo(cv.xy[2 * i] * CELL, cv.xy[2 * i + 1] * CELL);
		else vctx.lineTo(cv.xy[2 * i] * CELL, cv.xy[2 * i + 1] * CELL);
	}
	vctx.strokeStyle = 'rgba(255,255,255,0.7)';
	vctx.lineWidth = 1;
	vctx.stroke();
}

function renderDebug(cv, geoIn, wtrIn) {
	var view = settings.view;
	if (view === 'none') return;
	var arr = view === 'v' ? wtrIn.v : view === 'c' ? cv.c : cv.w;
	var scale = view === 'v' ? 0.5 : view === 'c' ? 0.5 : 0.05;
	var n = cv.n;
	vctx.lineWidth = 3;
	for (var i = 0; i < n - 1; i++) {
		var t = arr[i] * scale;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		vctx.strokeStyle = RAMP[(t * 63) | 0];
		vctx.beginPath();
		vctx.moveTo(cv.xy[2 * i] * CELL, cv.xy[2 * i + 1] * CELL);
		vctx.lineTo(cv.xy[2 * i + 2] * CELL, cv.xy[2 * i + 3] * CELL);
		vctx.stroke();
	}
	vctx.lineWidth = 1;
}

function renderDraw(riverIn, geoIn, wtrIn) {
	var cv = riverIn.cv;
	renderMap();
	for (var i = 0; i < riverIn.oxbows.length; i++) {
		renderLake(riverIn.oxbows[i], 'rgba(70,130,200,0.8)');
	}
	renderBand(cv, geoIn, 'rgba(60,120,220,0.85)');
	renderTrace(cv);
	renderDebug(cv, geoIn, wtrIn);
}

if (typeof module !== 'undefined') module.exports = { CELL, renderInit, renderDraw };
