// owns: canvas heightmap image, water polygon (centerline ± w/2 along normals), debug colour views
// edit for: canvas scale, colours, debug views
var rendCv = null;
var rendCtx = null;
var rendOff = null;
var rendOffCtx = null;
var rendImg = null;
var rendPx = null;
var rendRamp = new Uint8Array(256 * 3);
var rendHeat = [];
var rendDiv = [];
var rendScale = 1;
var rendWaterCol = 'rgb(38,110,190)';
function rendLerpPal(stops, count, out, asStr) {
	for (var i = 0; i < count; i++) {
		var t = i / (count - 1);
		var s = 0;
		while (s < stops.length - 2 && t > stops[s + 1][0]) s++;
		var a = stops[s];
		var b = stops[s + 1];
		var f = (t - a[0]) / (b[0] - a[0]);
		if (f < 0) f = 0;
		if (f > 1) f = 1;
		var r = Math.round(a[1][0] + (b[1][0] - a[1][0]) * f);
		var g = Math.round(a[1][1] + (b[1][1] - a[1][1]) * f);
		var bl = Math.round(a[1][2] + (b[1][2] - a[1][2]) * f);
		if (asStr) {
			out[i] = 'rgb(' + r + ',' + g + ',' + bl + ')';
		} else {
			out[i * 3] = r;
			out[i * 3 + 1] = g;
			out[i * 3 + 2] = bl;
		}
	}
}
function rendResize() {
	if (!rendCv) return;
	var availW = window.innerWidth - 262;
	var availH = window.innerHeight - 16;
	var sc = Math.floor(Math.min(availW / hmW, availH / hmH));
	if (sc < 1) sc = 1;
	rendScale = sc;
	rendCv.width = hmW * sc;
	rendCv.height = hmH * sc;
	rendCtx.imageSmoothingEnabled = false;
}
function rendInit(cv) {
	rendCv = cv;
	rendCtx = cv.getContext('2d');
	rendOff = document.createElement('canvas');
	rendOff.width = hmW;
	rendOff.height = hmH;
	rendOffCtx = rendOff.getContext('2d');
	rendImg = rendOffCtx.createImageData(hmW, hmH);
	rendPx = rendImg.data;
	rendLerpPal([[0, [44, 72, 46]], [0.2, [86, 116, 70]], [0.4, [140, 150, 92]], [0.7, [176, 158, 102]], [0.9, [196, 178, 124]], [1, [210, 192, 132]]], 256, rendRamp, false);
	rendLerpPal([[0, [30, 60, 170]], [0.35, [30, 160, 200]], [0.65, [90, 200, 120]], [0.85, [240, 210, 80]], [1, [220, 60, 40]]], 65, rendHeat, true);
	rendLerpPal([[0, [40, 90, 200]], [0.5, [120, 124, 128]], [1, [210, 60, 40]]], 129, rendDiv, true);
	window.addEventListener('resize', rendResize);
	rendResize();
}
function rendClampIdx(v, max) {
	if (v < 0) return 0;
	if (v > max) return max;
	return Math.round(v);
}
function rendDraw(view) {
	if (!rendCv || !rendPx) return;
	var px = rendPx;
	var debug = view !== 'height';
	for (var i = 0; i < hmW * hmH; i++) {
		var o = i * 4;
		var h = hmData[i];
		if (hmMask[i]) {
			if (debug) {
				px[o] = 24;
				px[o + 1] = 58;
				px[o + 2] = 92;
			} else {
				px[o] = 36;
				px[o + 1] = 104;
				px[o + 2] = 178;
			}
		} else if (debug) {
			var g = 26 + Math.round(Math.min(h, 0.5) * 260);
			px[o] = g;
			px[o + 1] = g;
			px[o + 2] = g;
		} else {
			var ri = rendClampIdx(Math.min(h, 0.5) * 510, 255) * 3;
			px[o] = rendRamp[ri];
			px[o + 1] = rendRamp[ri + 1];
			px[o + 2] = rendRamp[ri + 2];
		}
		px[o + 3] = 255;
	}
	rendOffCtx.putImageData(rendImg, 0, 0);
	rendCtx.drawImage(rendOff, 0, 0, rendCv.width, rendCv.height);
	if (rvN < 2) return;
	var p = riverParams();
	var sc = rendScale;
	for (i = 1; i < rvN; i++) {
		var j = i - 1;
		var col = rendWaterCol;
		if (view === 'speed') {
			col = rendHeat[rendClampIdx(rvVel[j] / 2 * 64, 64)];
		} else if (view === 'curvature') {
			col = rendDiv[rendClampIdx(64 + rvKeff[j] * rvW[j] * 120, 128)];
		} else if (view === 'load') {
			var cap = flowCapacity(rvVel[j], p.capK, p.capExp);
			col = rendHeat[rendClampIdx(cap > 0 ? rvLoad[j] / cap * 40 : 0, 64)];
		} else if (view === 'width') {
			col = rendDiv[rendClampIdx(64 + rvErr[j] * 300, 128)];
		}
		rendCtx.fillStyle = col;
		rendCtx.beginPath();
		rendCtx.moveTo((rvX[j] + rvNx[j] * rvW[j] * 0.5) * sc, (rvY[j] + rvNy[j] * rvW[j] * 0.5) * sc);
		rendCtx.lineTo((rvX[j] - rvNx[j] * rvW[j] * 0.5) * sc, (rvY[j] - rvNy[j] * rvW[j] * 0.5) * sc);
		rendCtx.lineTo((rvX[i] - rvNx[i] * rvW[i] * 0.5) * sc, (rvY[i] - rvNy[i] * rvW[i] * 0.5) * sc);
		rendCtx.lineTo((rvX[i] + rvNx[i] * rvW[i] * 0.5) * sc, (rvY[i] + rvNy[i] * rvW[i] * 0.5) * sc);
		rendCtx.closePath();
		rendCtx.fill();
	}
	if (rvHasSrc) {
		var sx = p.srcX * sc;
		var sy = p.srcY * sc;
		var rad = Math.max(3, sc * 1.4);
		rendCtx.beginPath();
		rendCtx.arc(sx, sy, rad, 0, 6.2832);
		rendCtx.fillStyle = 'rgb(20,24,26)';
		rendCtx.fill();
		rendCtx.lineWidth = Math.max(1, sc * 0.3);
		rendCtx.strokeStyle = 'rgb(240,210,80)';
		rendCtx.stroke();
	}
}
