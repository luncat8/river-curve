// owns: centerline buffers, spline curvature, resample, migration, load advection, bend damping, cutoff
// edit for: migration rates, bend/cutoff rules, step order
var rvMax = 2048;
var rvX = new Float32Array(rvMax);
var rvY = new Float32Array(rvMax);
var rvW = new Float32Array(rvMax);
var rvD = new Float32Array(rvMax);
var rvQ = new Float32Array(rvMax);
var rvLoad = new Float32Array(rvMax);
var rvNx = new Float32Array(rvMax);
var rvNy = new Float32Array(rvMax);
var rvTx = new Float32Array(rvMax);
var rvTy = new Float32Array(rvMax);
var rvKap = new Float32Array(rvMax);
var rvKeff = new Float32Array(rvMax);
var rvKeff2 = new Float32Array(rvMax);
var rvGain = new Float32Array(rvMax);
var rvBend = new Float32Array(rvMax);
var rvVel = new Float32Array(rvMax);
var rvErr = new Float32Array(rvMax);
var rvLoad2 = new Float32Array(rvMax);
var rvMX = new Float32Array(rvMax);
var rvMY = new Float32Array(rvMax);
var rvSX = new Float32Array(rvMax);
var rvSY = new Float32Array(rvMax);
var rvSW = new Float32Array(rvMax);
var rvSD = new Float32Array(rvMax);
var rvSQ = new Float32Array(rvMax);
var rvSL = new Float32Array(rvMax);
var rvHashNext = new Int32Array(rvMax);
var rvHashHead = new Int32Array(8192);
var rvN = 0;
var rvSteps = 0;
var rvCutoffs = 0;
var rvMaxTurnDeg = 0;
var rvWidthErrPct = 0;
var rvHasSrc = false;
var rvCutEvents = [];
var rvP = {
	seed: 1, spacing: 1.5, mapW: 128, mapH: 256,
	srcX: 64, srcY: 32, srcQ: 9,
	S: 0.01, n: 0.3, capExp: 2.5, capK: 1,
	eroTh: 0.02, depTh: 0.02, migRate: 1, thetaMax: 1.222,
	widthRate: 0.03, waterline: 0.45, bankH: 0.45, tight: 'damp', smooth: 0.02
};
var rvDeps = null;
var rvKeys = ['seed', 'spacing', 'mapW', 'mapH', 'srcX', 'srcY', 'srcQ', 'S', 'n', 'capExp', 'capK', 'eroTh', 'depTh', 'migRate', 'thetaMax', 'widthRate', 'waterline', 'bankH', 'tight', 'smooth'];
function rvCopyParams(p) {
	if (!p) return;
	for (var i = 0; i < rvKeys.length; i++) {
		var k = rvKeys[i];
		if (p[k] !== undefined) rvP[k] = p[k];
	}
}
function rvClamp(v, lo, hi) {
	if (v < lo) return lo;
	if (v > hi) return hi;
	return v;
}
function rvWrap(a) {
	while (a > Math.PI) a -= 2 * Math.PI;
	while (a < -Math.PI) a += 2 * Math.PI;
	return a;
}
function rvSeedRnd(seed) {
	var s = (seed >>> 0) || 1;
	return function () {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
}
function riverInit(p, deps) {
	rvDeps = deps;
	rvCopyParams(p);
	rvHasSrc = rvP.srcQ > 0;
	rvBuildChannel();
}
function riverSetParams(p) {
	rvCopyParams(p);
}
function riverParams() {
	return rvP;
}
function riverSetQ(q) {
	rvP.srcQ = q;
	var geo = rvDeps.hydGeo(q);
	for (var i = 0; i < rvN; i++) {
		rvQ[i] = q;
		rvD[i] = geo[1];
	}
}
function riverSetSource(x, y) {
	rvP.srcX = rvClamp(Math.round(x), 6, rvP.mapW - 6);
	rvP.srcY = rvClamp(Math.round(y), 2, rvP.mapH - 30);
	rvHasSrc = true;
	rvBuildChannel();
}
function riverClear() {
	rvHasSrc = false;
	rvN = 0;
}
function rvBuildChannel() {
	rvSteps = 0;
	rvCutoffs = 0;
	rvMaxTurnDeg = 0;
	rvWidthErrPct = 0;
	rvCutEvents = [];
	var total = rvP.mapH - 1 - rvP.srcY;
	var count = Math.floor(total / rvP.spacing) + 1;
	if (count > rvMax) count = rvMax;
	var geo = rvDeps.hydGeo(rvP.srcQ);
	var vel = rvDeps.vel(rvP.srcQ, geo[0], geo[1]);
	var cap = rvDeps.capacity(vel, rvP.capK, rvP.capExp);
	var rnd = rvSeedRnd(rvP.seed);
	var off = 0;
	for (var i = 0; i < count; i++) {
		off = off * 0.92 + (rnd() - 0.5) * 0.3;
		if (off > 0.75) off = 0.75;
		if (off < -0.75) off = -0.75;
		rvX[i] = rvClamp(rvP.srcX + off, 8, rvP.mapW - 8);
		rvY[i] = rvP.srcY + i * rvP.spacing;
		if (rvY[i] > rvP.mapH - 1) rvY[i] = rvP.mapH - 1;
		rvW[i] = geo[0];
		rvD[i] = geo[1];
		rvQ[i] = rvP.srcQ;
		rvLoad[i] = cap * 0.25;
		rvErr[i] = 0;
	}
	rvN = count;
	rvComputeGeometry();
}
function rvComputeGeometry() {
	var sp = rvP.spacing;
	var n = rvN;
	if (n < 2) return;
	var i;
	for (i = 0; i < n; i++) {
		var a = i > 0 ? i - 1 : i;
		var b = i < n - 1 ? i + 1 : i;
		var dx = rvX[b] - rvX[a];
		var dy = rvY[b] - rvY[a];
		var len = Math.sqrt(dx * dx + dy * dy) || 1;
		rvTx[i] = dx / len;
		rvTy[i] = dy / len;
		rvNx[i] = -rvTy[i];
		rvNy[i] = rvTx[i];
	}
	for (i = 0; i < n; i++) {
		var p = i > 0 ? i - 1 : 0;
		var q = i < n - 1 ? i + 1 : n - 1;
		var ap = Math.atan2(rvTy[p], rvTx[p]);
		var aq = Math.atan2(rvTy[q], rvTx[q]);
		rvKap[i] = rvWrap(aq - ap) / (2 * sp);
	}
	rvKap[0] = rvKap[1];
	rvKap[n - 1] = rvKap[n - 2];
	// bending resistance is per bend: maximal same-sign curvature run (plan 0.1)
	var maxTheta = 0;
	var start = 0;
	while (start < n) {
		var sgn = 0;
		if (rvKap[start] > 0.000001) sgn = 1;
		if (rvKap[start] < -0.000001) sgn = -1;
		var theta = 0;
		var end = start;
		while (end < n) {
			var s2 = 0;
			if (rvKap[end] > 0.000001) s2 = 1;
			if (rvKap[end] < -0.000001) s2 = -1;
			if (s2 !== sgn) break;
			theta += Math.abs(rvKap[end]) * sp;
			end++;
		}
		if (theta > maxTheta) maxTheta = theta;
		for (i = start; i < end; i++) rvBend[i] = theta;
		start = end;
	}
	rvMaxTurnDeg = maxTheta * 180 / Math.PI;
	var thMax = rvP.thetaMax;
	for (i = 0; i < n; i++) {
		var kap = rvKap[i];
		var w = rvW[i];
		var bend = rvBend[i];
		var gain = 1;
		if (rvP.tight === 'sin') {
			rvKeff[i] = kap;
			gain = Math.sin(Math.min(bend, Math.PI));
			if (gain < 0) gain = 0;
		} else if (rvP.tight === 'elastic') {
			rvKeff[i] = kap;
			gain = 1 / (1 + (bend / thMax) * (bend / thMax));
		} else {
			var kw = 2 * kap * w;
			rvKeff[i] = kap / (1 + kw * kw);
			gain = 1 / (1 + (bend / thMax) * (bend / thMax));
			if (gain < 0.2) gain = 0.2;
		}
		rvGain[i] = gain;
	}
	// downstream-weighted curvature: migration peaks downstream of the apex, which grows and translates bends (plan 0.1 polish)
	var lag = Math.round(rvW[0] / sp);
	if (lag < 1) lag = 1;
	if (lag > 12) lag = 12;
	for (i = 0; i < n; i++) {
		var sum = 0;
		var wSum = 0;
		for (var k2 = 0; k2 <= lag; k2++) {
			var j2 = i + k2;
			if (j2 >= n) j2 = n - 1;
			var wk = 1 - k2 / (lag + 1);
			sum += rvKeff[j2] * wk;
			wSum += wk;
		}
		rvKeff2[i] = sum / wSum;
	}
	for (i = 0; i < n; i++) rvKeff[i] = rvKeff2[i];
}
function rvNeedsResample() {
	if (rvN < 3) return false;
	var sp = rvP.spacing;
	for (var i = 1; i < rvN; i++) {
		var dx = rvX[i] - rvX[i - 1];
		var dy = rvY[i] - rvY[i - 1];
		var len = Math.sqrt(dx * dx + dy * dy);
		if (len > 1.4 * sp || len < 0.65 * sp) return true;
	}
	return false;
}
function rvResample() {
	var n = rvN;
	var sp = rvP.spacing;
	if (n < 2) return;
	var oldLoadSum = 0;
	for (var li = 0; li < n; li++) oldLoadSum += rvLoad[li];
	rvMX[0] = rvX[0];
	rvMY[0] = rvY[0];
	rvMX[n - 1] = rvX[n - 1];
	rvMY[n - 1] = rvY[n - 1];
	for (var i = 1; i < n - 1; i++) {
		rvMX[i] = rvX[i] + 0.2 * (rvX[i - 1] - 2 * rvX[i] + rvX[i + 1]);
		rvMY[i] = rvY[i] + 0.2 * (rvY[i - 1] - 2 * rvY[i] + rvY[i + 1]);
	}
	var m = 0;
	rvSX[m] = rvMX[0];
	rvSY[m] = rvMY[0];
	rvSW[m] = rvW[0];
	rvSD[m] = rvD[0];
	rvSQ[m] = rvQ[0];
	rvSL[m] = rvLoad[0];
	m++;
	var target = sp;
	var acc = 0;
	for (i = 0; i < n - 1 && m < rvMax; i++) {
		var dx = rvMX[i + 1] - rvMX[i];
		var dy = rvMY[i + 1] - rvMY[i];
		var seg = Math.sqrt(dx * dx + dy * dy);
		if (seg <= 0) continue;
		while (acc + seg >= target && m < rvMax) {
			var f = (target - acc) / seg;
			rvSX[m] = rvMX[i] + dx * f;
			rvSY[m] = rvMY[i] + dy * f;
			rvSW[m] = rvW[i] + (rvW[i + 1] - rvW[i]) * f;
			rvSD[m] = rvD[i] + (rvD[i + 1] - rvD[i]) * f;
			rvSQ[m] = rvQ[i] + (rvQ[i + 1] - rvQ[i]) * f;
			rvSL[m] = rvLoad[i] + (rvLoad[i + 1] - rvLoad[i]) * f;
			m++;
			target += sp;
		}
		acc += seg;
	}
	if (m < rvMax) {
		var lastD = (rvSX[m - 1] - rvMX[n - 1]) * (rvSX[m - 1] - rvMX[n - 1]) + (rvSY[m - 1] - rvMY[n - 1]) * (rvSY[m - 1] - rvMY[n - 1]);
		if (lastD > 0.0001) {
			rvSX[m] = rvMX[n - 1];
			rvSY[m] = rvMY[n - 1];
			rvSW[m] = rvW[n - 1];
			rvSD[m] = rvD[n - 1];
			rvSQ[m] = rvQ[n - 1];
			rvSL[m] = rvLoad[n - 1];
			m++;
		}
	}
	for (i = 0; i < m; i++) {
		rvX[i] = rvSX[i];
		rvY[i] = rvSY[i];
		rvW[i] = rvSW[i];
		rvD[i] = rvSD[i];
		rvQ[i] = rvSQ[i];
		rvLoad[i] = rvSL[i];
	}
	rvN = m;
	var newLoadSum = 0;
	for (i = 0; i < m; i++) newLoadSum += rvLoad[i];
	if (newLoadSum > 0 && oldLoadSum > 0) {
		var scale = oldLoadSum / newLoadSum;
		for (i = 0; i < m; i++) rvLoad[i] *= scale;
	}
}
function rvAdvect(dt) {
	var sp = rvP.spacing;
	var n = rvN;
	var exported = 0;
	var aPrev = 0;
	for (var i = 0; i < n; i++) {
		var a = rvVel[i] * dt / sp;
		if (a > 1) a = 1;
		if (a < 0) a = 0;
		if (i === 0) {
			rvLoad2[i] = rvLoad[i] * (1 - a);
		} else {
			rvLoad2[i] = rvLoad[i] * (1 - a) + rvLoad[i - 1] * aPrev;
		}
		if (i === n - 1) exported = rvLoad[i] * a;
		aPrev = a;
	}
	for (i = 0; i < n; i++) rvLoad[i] = rvLoad2[i];
	if (exported > 0) rvDeps.addExported(exported);
}
function rvShiftFrom(at, count) {
	for (var i = at; i + count < rvN; i++) {
		rvX[i] = rvX[i + count];
		rvY[i] = rvY[i + count];
		rvW[i] = rvW[i + count];
		rvD[i] = rvD[i + count];
		rvQ[i] = rvQ[i + count];
		rvLoad[i] = rvLoad[i + count];
	}
	rvN -= count;
}
function rvCheckCutoff() {
	var n = rvN;
	if (n < 4) return;
	var wSum = 0;
	for (var i = 0; i < n; i++) wSum += rvW[i];
	var wMean = wSum / n;
	var cell = rvClamp(2 * wMean, 3, 64);
	var gw = Math.ceil(rvP.mapW / cell);
	var gh = Math.ceil(rvP.mapH / cell);
	if (gw * gh > rvHashHead.length) return;
	rvHashHead.fill(-1, 0, gw * gh);
	for (i = 0; i < n; i++) {
		var bx = rvClamp(Math.floor(rvX[i] / cell), 0, gw - 1);
		var by = rvClamp(Math.floor(rvY[i] / cell), 0, gh - 1);
		var bk = by * gw + bx;
		rvHashNext[i] = rvHashHead[bk];
		rvHashHead[bk] = i;
	}
	var bestA = -1;
	var bestB = -1;
	var bestD2 = 0;
	for (i = 0; i < n; i++) {
		var cx = Math.floor(rvX[i] / cell);
		var cy = Math.floor(rvY[i] / cell);
		var reach = 2 * rvW[i];
		for (var oy = -1; oy <= 1; oy++) {
			for (var ox = -1; ox <= 1; ox++) {
				var nx2 = cx + ox;
				var ny2 = cy + oy;
				if (nx2 < 0 || ny2 < 0 || nx2 >= gw || ny2 >= gh) continue;
				var j = rvHashHead[ny2 * gw + nx2];
				while (j >= 0) {
					if (j > i && (j - i) * rvP.spacing > 8 * rvW[i]) {
						var dx = rvX[j] - rvX[i];
						var dy = rvY[j] - rvY[i];
						var d2 = dx * dx + dy * dy;
						if (d2 < reach * reach && (bestA < 0 || d2 < bestD2)) {
							bestA = i;
							bestB = j;
							bestD2 = d2;
						}
					}
					j = rvHashNext[j];
				}
			}
		}
	}
	if (bestA < 0 || bestB - bestA < 2) return;
	rvDoCutoff(bestA, bestB);
}
function rvDoCutoff(a, b) {
	var loopLoad = 0;
	for (var i = a + 1; i < b; i++) {
		loopLoad += rvLoad[i];
		rvDeps.oxbow(rvX[i], rvY[i], rvW[i] * 0.7);
	}
	rvLoad[b] += loopLoad;
	var wEq = rvDeps.weq(rvQ[b], rvD[b], rvP.S, rvP.n);
	rvShiftFrom(a + 1, b - a - 1);
	rvW[a] = wEq;
	if (a + 1 < rvN) rvW[a + 1] = wEq;
	rvCutoffs++;
	rvCutEvents.push({ step: rvSteps, i: a, j: b });
	rvResample();
}
function rvSubStep(dt) {
	var n = rvN;
	var i;
	rvSteps++;
	if (rvNeedsResample()) rvResample();
	n = rvN;
	rvComputeGeometry();
	var errSum = 0;
	for (i = 0; i < n; i++) {
		var wEq = rvDeps.weq(rvQ[i], rvD[i], rvP.S, rvP.n);
		rvVel[i] = rvDeps.vel(rvQ[i], rvW[i], rvD[i]);
		rvErr[i] = wEq > 0 ? (rvW[i] - wEq) / wEq : 0;
		errSum += Math.abs(rvErr[i]);
		rvW[i] = rvClamp(rvDeps.relaxWidth(rvW[i], wEq, rvP.widthRate, dt), 1.5, 32);
	}
	n = rvN;
	rvWidthErrPct = n > 0 ? errSum / n * 100 : 0;
	rvAdvect(dt);
	for (i = 0; i < n; i++) {
		rvMX[i] = rvX[i];
		rvMY[i] = rvY[i];
	}
	var maxMove = 0.25 * rvP.spacing;
	for (i = 1; i < n; i++) {
		var kap = rvKap[i];
		if (kap > -0.0000001 && kap < 0.0000001) continue;
		var disp = -rvKeff[i] * rvVel[i] * rvP.migRate * rvGain[i] * dt;
		if (disp > maxMove) disp = maxMove;
		if (disp < -maxMove) disp = -maxMove;
		if (disp === 0) continue;
		if (i < 4) disp *= i * 0.25;
		var cap = rvDeps.capacity(rvVel[i], rvP.capK, rvP.capExp);
		var cut = Math.abs(disp) * rvP.spacing * rvP.bankH;
		var w = rvW[i];
		var sgn = disp > 0 ? 1 : -1;
		// migration always moves the bank; capacity decides where the cut volume goes:
		// into transport below capacity, onto the inner bank above it (paired cut/fill)
		var ox = rvX[i] + rvNx[i] * sgn * (w * 0.5 + 0.5);
		var oy = rvY[i] + rvNy[i] * sgn * (w * 0.5 + 0.5);
		rvDeps.erode(ox, oy, 1 + w * 0.6, cut);
		rvDeps.addEroded(cut);
		var ix = rvX[i] - rvNx[i] * sgn * (w * 0.5 + 1);
		var iy = rvY[i] - rvNy[i] * sgn * (w * 0.5 + 1);
		var headroom = cap * (1 - rvP.eroTh) - rvLoad[i];
		var intoLoad = cut;
		if (headroom >= 0 && headroom < cut) intoLoad = headroom;
		if (headroom < 0) intoLoad = 0;
		var rest = cut - intoLoad;
		var filled = 0;
		if (rest > 0) {
			filled = rvDeps.deposit(ix, iy, 1.2 + w * 0.55, rest, rvP.waterline);
			if (filled > 0) rvDeps.addDeposited(filled);
		}
		rvLoad[i] += intoLoad + rest - filled;
		rvMX[i] += rvNx[i] * disp;
		rvMY[i] += rvNy[i] * disp;
		if (rvLoad[i] > cap * (1 + rvP.depTh)) {
			var fill = (rvLoad[i] - cap) * 0.4;
			var actual = rvDeps.deposit(ix, iy, 1.2 + w * 0.55, fill, rvP.waterline);
			rvLoad[i] -= actual;
			if (actual > 0) rvDeps.addDeposited(actual);
		}
	}
	// tension: short waves decay fast, long bends barely notice
	for (i = 0; i < n; i++) {
		rvSX[i] = rvMX[i];
		rvSY[i] = rvMY[i];
	}
	for (i = 1; i < n - 1; i++) {
		rvMX[i] = rvSX[i] + rvP.smooth * (rvSX[i - 1] - 2 * rvSX[i] + rvSX[i + 1]);
		rvMY[i] = rvSY[i] + rvP.smooth * (rvSY[i - 1] - 2 * rvSY[i] + rvSY[i + 1]);
	}
	for (i = 0; i < n; i++) {
		var lo = rvW[i] * 0.5 + 0.5;
		var hi = rvP.mapW - rvW[i] * 0.5 - 0.5;
		rvX[i] = rvClamp(rvMX[i], lo, hi);
		rvY[i] = rvClamp(rvMY[i], 0, rvP.mapH - 1);
	}
	rvCheckCutoff();
}
function stepChannel(dt) {
	if (!rvHasSrc || rvN < 2) return;
	var remain = dt > 0 ? dt : 1;
	if (remain > 8) remain = 8;
	while (remain > 0) {
		var h = remain > 1 ? 1 : remain;
		rvSubStep(h);
		remain -= h;
	}
}
function channelWidthAt(s) {
	if (rvN < 1) return 0;
	if (s <= 0 || rvN < 2) return rvW[0];
	var acc = 0;
	for (var i = 1; i < rvN; i++) {
		var dx = rvX[i] - rvX[i - 1];
		var dy = rvY[i] - rvY[i - 1];
		var seg = Math.sqrt(dx * dx + dy * dy);
		if (acc + seg >= s) {
			var f = seg > 0 ? (s - acc) / seg : 0;
			return rvW[i - 1] + (rvW[i] - rvW[i - 1]) * f;
		}
		acc += seg;
	}
	return rvW[rvN - 1];
}
function channelCutoffEvents() {
	return rvCutEvents;
}
function riverLoadSum() {
	var sum = 0;
	for (var i = 0; i < rvN; i++) sum += rvLoad[i];
	return sum;
}
if (typeof module !== 'undefined' && module.exports) {
	module.exports = {
		rvX: rvX, rvY: rvY, rvW: rvW, rvD: rvD, rvQ: rvQ, rvLoad: rvLoad,
		rvNx: rvNx, rvNy: rvNy, rvVel: rvVel, rvErr: rvErr, rvKeff: rvKeff, rvKap: rvKap,
		get rvN() { return rvN; },
		get rvSteps() { return rvSteps; },
		get rvCutoffs() { return rvCutoffs; },
		get rvMaxTurnDeg() { return rvMaxTurnDeg; },
		get rvWidthErrPct() { return rvWidthErrPct; },
		riverInit: riverInit, riverSetParams: riverSetParams, riverParams: riverParams,
		riverSetQ: riverSetQ, riverSetSource: riverSetSource, riverClear: riverClear,
		stepChannel: stepChannel, channelWidthAt: channelWidthAt, channelCutoffEvents: channelCutoffEvents,
		riverLoadSum: riverLoadSum
	};
}
