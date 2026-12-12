// owns: canvas, aspect-preserving draw, view modes
// edit for: draw layers, colors, debug views

var CELL = 2;

var vctx = null;
var vcanv = null;
var mapImg = null;
var mapImg32 = null;
var RAMP = [];

function renderInit() {
	for (var i = 0; i < 64; i++) {
		var t = i / 63;
		RAMP.push('rgb(' + (40 + 215 * t | 0) + ',' + (90 + 60 * (1 - t) | 0) + ',' + (220 - 180 * t | 0) + ')');
	}
	vcanv = document.getElementById('canv');
	vcanv.width = MAPW * CELL;
	vcanv.height = MAPH * CELL;
	vctx = vcanv.getContext('2d');
	mapImg = vctx.createImageData(MAPW * CELL, MAPH * CELL);
	mapImg32 = new Uint32Array(mapImg.data.buffer);
}

// canvas client point -> map cell, undoing the object-fit letterbox
function renderPick(cx, cy, out) {
	if (!vcanv) return false;
	var r = vcanv.getBoundingClientRect();
	var s = Math.min(r.width / vcanv.width, r.height / vcanv.height);
	if (!(s > 0)) return false;
	out.x = (cx - r.left - (r.width - vcanv.width * s) / 2) / (s * CELL);
	out.y = (cy - r.top - (r.height - vcanv.height * s) / 2) / (s * CELL);
	return out.x >= 0 && out.x < MAPW && out.y >= 0 && out.y < MAPH;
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

// bands are added to one path and filled once: crossing rivers read as one wet shape (0.2)
function renderBandTo(cv, geoIn) {
	var n = cv.n;
	if (n < 2) return;
	vctx.moveTo((cv.xy[0] + geoIn.nx[0] * cv.w[0] / 2) * CELL, (cv.xy[1] + geoIn.ny[0] * cv.w[0] / 2) * CELL);
	for (var i = 1; i < n; i++) {
		vctx.lineTo((cv.xy[2 * i] + geoIn.nx[i] * cv.w[i] / 2) * CELL, (cv.xy[2 * i + 1] + geoIn.ny[i] * cv.w[i] / 2) * CELL);
	}
	for (i = n - 1; i >= 0; i--) {
		vctx.lineTo((cv.xy[2 * i] - geoIn.nx[i] * cv.w[i] / 2) * CELL, (cv.xy[2 * i + 1] - geoIn.ny[i] * cv.w[i] / 2) * CELL);
	}
	vctx.closePath();
}

// the drawn band is the true shore pair, not a medial offset (0.2)
function renderShoresBand(L, R) {
	var n = L.n;
	if (n < 2) return;
	vctx.moveTo(L.xy[0] * CELL, L.xy[1] * CELL);
	for (var i = 1; i < n; i++) vctx.lineTo(L.xy[2 * i] * CELL, L.xy[2 * i + 1] * CELL);
	for (i = n - 1; i >= 0; i--) vctx.lineTo(R.xy[2 * i] * CELL, R.xy[2 * i + 1] * CELL);
	vctx.closePath();
}

// every oxbow is a closed {L, R} pair in both modes (0.2)
function renderLake(ob) {
	var L = ob.L, R = ob.R, n = L.n;
	if (n < 2) return;
	vctx.beginPath();
	vctx.moveTo(L.xy[0] * CELL, L.xy[1] * CELL);
	for (var i = 1; i < n; i++) vctx.lineTo(L.xy[2 * i] * CELL, L.xy[2 * i + 1] * CELL);
	for (i = n - 1; i >= 0; i--) vctx.lineTo(R.xy[2 * i] * CELL, R.xy[2 * i + 1] * CELL);
	vctx.closePath();
	vctx.fillStyle = 'rgba(70,130,200,0.85)';
	vctx.fill();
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

function renderSources(pickIn) {
	for (var i = 0; i < sources.length; i++) {
		vctx.beginPath();
		vctx.arc(sources[i].x * CELL, sources[i].y * CELL, 4, 0, 6.2831853);
		vctx.fillStyle = 'rgba(255,206,110,0.95)';
		vctx.fill();
	}
	if (!pickIn.on) return;
	vctx.beginPath();
	vctx.arc(pickIn.x * CELL, pickIn.y * CELL, pickIn.src >= 0 ? 8 : 4, 0, 6.2831853);
	vctx.strokeStyle = '#ffffff';
	vctx.lineWidth = 2;
	vctx.stroke();
	vctx.lineWidth = 1;
}

function renderDraw(riversIn, geoIn, wtrIn, pickIn) {
	renderMap();
	var r, riv, i;
	for (r = 0; r < riversIn.length; r++) {
		riv = riversIn[r];
		for (i = 0; i < riv.oxbows.length; i++) renderLake(riv.oxbows[i]);
	}
	vctx.beginPath();
	for (r = 0; r < riversIn.length; r++) {
		riv = riversIn[r];
		if (settings.mode === 'shores') renderShoresBand(riv.L, riv.R);
		else {
			curveGeometry(riv.cv);
			renderBandTo(riv.cv, geoIn);
		}
	}
	vctx.fillStyle = 'rgba(60,120,220,0.85)';
	vctx.fill();
	for (r = 0; r < riversIn.length; r++) {
		riv = riversIn[r];
		renderTrace(riv.cv);
		// step scratch holds only the last river stepped, so v is refreshed per river
		if (settings.view === 'v') {
			curveGeometry(riv.cv);
			if (settings.mode === 'shores') {
				waterGroundShores(riv);
				waterRatesShores(riv, riv.src.Q);
			} else {
				waterGround(riv.cv, geoIn);
				waterRates(riv.cv, geoIn, riv.src.Q);
			}
		}
		renderDebug(riv.cv, geoIn, wtrIn);
	}
	renderSources(pickIn);
}

if (typeof module !== 'undefined') module.exports = { CELL, renderInit, renderDraw, renderPick };
