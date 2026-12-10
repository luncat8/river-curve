// owns: height array, seeded value-noise terrain, deposit/oxbow stamps, mass ledger
// edit for: terrain look, stamp radius and cell clamps, ledger counters
var hmW = 128;
var hmH = 256;
var hmData = new Float32Array(hmW * hmH);
var hmMask = new Uint8Array(hmW * hmH);
var hmLedger = { eroded: 0, deposited: 0, exported: 0 };
function hmRnd(seed) {
	var s = seed >>> 0;
	return function () {
		s = (s + 0x6D2B79F5) >>> 0;
		var t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
function hmInit(seed) {
	var rnd = hmRnd(seed || 1);
	var cell = 16;
	var gw = hmW / cell + 2;
	var gh = hmH / cell + 2;
	var grid = new Float32Array(gw * gh);
	for (var g = 0; g < grid.length; g++) grid[g] = rnd();
	for (var y = 0; y < hmH; y++) {
		var gy = y / cell;
		var iy = Math.floor(gy);
		var fy = gy - iy;
		var sy = fy * fy * (3 - 2 * fy);
		for (var x = 0; x < hmW; x++) {
			var gx = x / cell;
			var ix = Math.floor(gx);
			var fx = gx - ix;
			var sx = fx * fx * (3 - 2 * fx);
			var a = grid[iy * gw + ix];
			var b = grid[iy * gw + ix + 1];
			var c = grid[(iy + 1) * gw + ix];
			var d = grid[(iy + 1) * gw + ix + 1];
			hmData[y * hmW + x] = (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy) * 0.1;
		}
	}
	hmMask.fill(0);
	hmLedger.eroded = 0;
	hmLedger.deposited = 0;
	hmLedger.exported = 0;
}
function hmGet(x, y) {
	x |= 0;
	y |= 0;
	if (x < 0) x = 0;
	if (y < 0) y = 0;
	if (x >= hmW) x = hmW - 1;
	if (y >= hmH) y = hmH - 1;
	return hmData[y * hmW + x];
}
function hmAddEroded(v) { hmLedger.eroded += v; }
function hmAddDeposited(v) { hmLedger.deposited += v; }
function hmAddExported(v) { hmLedger.exported += v; }
function hmStamp(cx, cy, rad, vol, dir, cap) {
	if (vol <= 0 || rad <= 0) return 0;
	var x0 = Math.max(0, Math.floor(cx - rad));
	var x1 = Math.min(hmW - 1, Math.ceil(cx + rad));
	var y0 = Math.max(0, Math.floor(cy - rad));
	var y1 = Math.min(hmH - 1, Math.ceil(cy + rad));
	var sumW = 0;
	var x;
	var y;
	var dx;
	var dy;
	var dist;
	var w;
	var head;
	var idx;
	for (y = y0; y <= y1; y++) {
		dy = y - cy;
		for (x = x0; x <= x1; x++) {
			dx = x - cx;
			dist = Math.sqrt(dx * dx + dy * dy);
			if (dist >= rad) continue;
			w = 1 - dist / rad;
			idx = y * hmW + x;
			head = dir > 0 ? cap - hmData[idx] : hmData[idx];
			if (head > 0) sumW += w;
		}
	}
	if (sumW <= 0) return 0;
	var actual = 0;
	var d;
	for (y = y0; y <= y1; y++) {
		dy = y - cy;
		for (x = x0; x <= x1; x++) {
			dx = x - cx;
			dist = Math.sqrt(dx * dx + dy * dy);
			if (dist >= rad) continue;
			w = 1 - dist / rad;
			idx = y * hmW + x;
			head = dir > 0 ? cap - hmData[idx] : hmData[idx];
			if (head <= 0) continue;
			d = vol * w / sumW;
			if (d > 0.02) d = 0.02;
			if (d > head) d = head;
			hmData[idx] += dir * d;
			actual += d;
		}
	}
	return actual;
}
function hmStampDeposit(cx, cy, rad, vol, cap) {
	return hmStamp(cx, cy, rad, vol, 1, cap);
}
function hmStampErode(cx, cy, rad, vol) {
	return hmStamp(cx, cy, rad, vol, -1, 0);
}
function hmStampOxbowPoint(cx, cy, rad) {
	var x0 = Math.max(0, Math.floor(cx - rad));
	var x1 = Math.min(hmW - 1, Math.ceil(cx + rad));
	var y0 = Math.max(0, Math.floor(cy - rad));
	var y1 = Math.min(hmH - 1, Math.ceil(cy + rad));
	for (var y = y0; y <= y1; y++) {
		var dy = y - cy;
		for (var x = x0; x <= x1; x++) {
			var dx = x - cx;
			if (dx * dx + dy * dy >= rad * rad) continue;
			var idx = y * hmW + x;
			hmMask[idx] = 1;
			if (hmData[idx] > 0.35) hmData[idx] = 0.35;
		}
	}
}
if (typeof module !== 'undefined' && module.exports) {
	module.exports = {
		hmW: hmW, hmH: hmH, hmData: hmData, hmMask: hmMask, hmLedger: hmLedger,
		hmInit: hmInit, hmGet: hmGet,
		hmAddEroded: hmAddEroded, hmAddDeposited: hmAddDeposited, hmAddExported: hmAddExported,
		hmStampDeposit: hmStampDeposit, hmStampErode: hmStampErode, hmStampOxbowPoint: hmStampOxbowPoint
	};
}
