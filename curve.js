// owns: one curve's section series: resample, grow, neighbours, curvature, cutoff
// edit for: arc-length grid, curvature/lag formulas, neck detection, paired resample/split

var CURVE_CAP = 4096;

var geo = {
	nx: new Float32Array(CURVE_CAP),
	ny: new Float32Array(CURVE_CAP),
	tx: new Float32Array(CURVE_CAP),
	ty: new Float32Array(CURVE_CAP),
	k: new Float32Array(CURVE_CAP),
	kt: new Float32Array(CURVE_CAP),
	keff: new Float32Array(CURVE_CAP),
	theta: new Float32Array(CURVE_CAP),
	arc: new Float32Array(CURVE_CAP)
};

var rsXY = new Float32Array(2 * CURVE_CAP);
var rsXY2 = new Float32Array(2 * CURVE_CAP);
var rsW = new Float32Array(CURVE_CAP);
var rsC = new Float32Array(CURVE_CAP);

function curveMake() {
	return {
		xy: new Float32Array(2 * CURVE_CAP),
		w: new Float32Array(CURVE_CAP),
		c: new Float32Array(CURVE_CAP),
		n: 0
	};
}

function curveGrow(cv, x, y, w0, c0) {
	var i = cv.n;
	cv.xy[2 * i] = x;
	cv.xy[2 * i + 1] = y;
	cv.w[i] = w0;
	cv.c[i] = c0;
	cv.n = i + 1;
}

function curveResample(cv, minDs, maxDs) {
	var n = cv.n;
	if (n < 3) return;
	var arc = geo.arc;
	arc[0] = 0;
	for (var i = 1; i < n; i++) {
		var dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	var L = arc[n - 1];
	if (L < minDs) return;
	var m = Math.max(2, Math.round(L / (0.5 * (minDs + maxDs))) + 1);
	if (m > CURVE_CAP) m = CURVE_CAP;
	var j = 0;
	for (var s = 0; s < m; s++) {
		var target = L * s / (m - 1);
		while (j < n - 2 && arc[j + 1] < target) j++;
		var s0 = arc[j], s1 = arc[j + 1];
		var t = s1 > s0 ? (target - s0) / (s1 - s0) : 0;
		rsXY[2 * s] = cv.xy[2 * j] + (cv.xy[2 * j + 2] - cv.xy[2 * j]) * t;
		rsXY[2 * s + 1] = cv.xy[2 * j + 1] + (cv.xy[2 * j + 3] - cv.xy[2 * j + 1]) * t;
		rsW[s] = cv.w[j] + (cv.w[j + 1] - cv.w[j]) * t;
		rsC[s] = cv.c[j] + (cv.c[j + 1] - cv.c[j]) * t;
	}
	for (var p = 0; p < m; p++) {
		cv.xy[2 * p] = rsXY[2 * p];
		cv.xy[2 * p + 1] = rsXY[2 * p + 1];
		cv.w[p] = rsW[p];
		cv.c[p] = rsC[p];
	}
	cv.n = m;
}

// both shores interpolate at the same medial (j, t): section i stays one cross-section (0.2)
function curveResamplePair(A, B, C, minDs, maxDs) {
	var n = A.n;
	if (n < 3 || B.n !== n) return;
	var arc = geo.arc;
	arc[0] = 0;
	for (var i = 1; i < n; i++) {
		var dx = 0.5 * (A.xy[2 * i] + B.xy[2 * i]) - 0.5 * (A.xy[2 * i - 2] + B.xy[2 * i - 2]);
		var dy = 0.5 * (A.xy[2 * i + 1] + B.xy[2 * i + 1]) - 0.5 * (A.xy[2 * i - 1] + B.xy[2 * i - 1]);
		arc[i] = arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	var L = arc[n - 1];
	if (L < minDs) return;
	var m = Math.max(2, Math.round(L / (0.5 * (minDs + maxDs))) + 1);
	if (m > CURVE_CAP) m = CURVE_CAP;
	var j = 0;
	for (var s = 0; s < m; s++) {
		var target = L * s / (m - 1);
		while (j < n - 2 && arc[j + 1] < target) j++;
		var s0 = arc[j], s1 = arc[j + 1];
		var t = s1 > s0 ? (target - s0) / (s1 - s0) : 0;
		rsXY[2 * s] = A.xy[2 * j] + (A.xy[2 * j + 2] - A.xy[2 * j]) * t;
		rsXY[2 * s + 1] = A.xy[2 * j + 1] + (A.xy[2 * j + 3] - A.xy[2 * j + 1]) * t;
		rsXY2[2 * s] = B.xy[2 * j] + (B.xy[2 * j + 2] - B.xy[2 * j]) * t;
		rsXY2[2 * s + 1] = B.xy[2 * j + 1] + (B.xy[2 * j + 3] - B.xy[2 * j + 1]) * t;
		rsC[s] = C[j] + (C[j + 1] - C[j]) * t;
	}
	for (var p = 0; p < m; p++) {
		A.xy[2 * p] = rsXY[2 * p];
		A.xy[2 * p + 1] = rsXY[2 * p + 1];
		B.xy[2 * p] = rsXY2[2 * p];
		B.xy[2 * p + 1] = rsXY2[2 * p + 1];
		C[p] = rsC[p];
	}
	A.n = m;
	B.n = m;
}

// dst takes sections j..end inclusive, src keeps 0..j: the shared section is the split point (0.2)
function curveSplit(src, j, dst) {
	var m = src.n - j;
	for (var s = 0; s < m; s++) {
		var from = j + s;
		dst.xy[2 * s] = src.xy[2 * from];
		dst.xy[2 * s + 1] = src.xy[2 * from + 1];
		dst.w[s] = src.w[from];
		dst.c[s] = src.c[from];
	}
	dst.n = m;
	src.n = j + 1;
}

function curveGeometry(cv) {
	var n = cv.n;
	geo.arc[0] = 0;
	for (var i = 1; i < n; i++) {
		var dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		geo.arc[i] = geo.arc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	for (i = 0; i < n; i++) {
		var a = i > 0 ? i - 1 : 0, b = i < n - 1 ? i + 1 : n - 1;
		var tx = cv.xy[2 * b] - cv.xy[2 * a], ty = cv.xy[2 * b + 1] - cv.xy[2 * a + 1];
		var tl = Math.sqrt(tx * tx + ty * ty) || 1;
		geo.tx[i] = tx / tl;
		geo.ty[i] = ty / tl;
		geo.nx[i] = -ty / tl;
		geo.ny[i] = tx / tl;
	}
	// a 1-2 point curve has no bend to read; theta[-1] would leak NaN into m
	if (n < 3) {
		for (i = 0; i < n; i++) {
			geo.k[i] = 0;
			geo.kt[i] = 0;
			geo.keff[i] = 0;
			geo.theta[i] = 0;
		}
		return;
	}
	for (i = 1; i < n - 1; i++) {
		var ax = cv.xy[2 * i] - cv.xy[2 * i - 2], ay = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		var bx = cv.xy[2 * i + 2] - cv.xy[2 * i], by = cv.xy[2 * i + 3] - cv.xy[2 * i + 1];
		var la = Math.sqrt(ax * ax + ay * ay) || 1e-6;
		var lb = Math.sqrt(bx * bx + by * by) || 1e-6;
		var cx = bx + ax, cy = by + ay;
		var lc = Math.sqrt(cx * cx + cy * cy) || 1e-6;
		var cross = ax * by - ay * bx;
		var turn = Math.atan2(cross, ax * bx + ay * by);
		// sign: k > 0 puts the outer bank on +n (index.md), i.e. right turns are positive
		var k = -2 * cross / (la * lb * lc);
		var w = Math.max(cv.w[i], 1);
		var kMax = 2 / w;
		if (k > kMax) k = kMax;
		else if (k < -kMax) k = -kMax;
		geo.k[i] = k;
		if (i > 1 && k * geo.k[i - 1] < 0) geo.theta[i] = turn;
		else geo.theta[i] = geo.theta[i - 1] + turn;
	}
	geo.k[0] = geo.k[1] || 0;
	geo.k[n - 1] = geo.k[n - 2] || 0;
	geo.theta[0] = 0;
	geo.theta[n - 1] = geo.theta[n - 2];
	// one causal pass downstream: local k cannot translate a bend (index.md)
	var kt = 0;
	for (i = 0; i < n; i++) {
		var ds = i > 0 ? geo.arc[i] - geo.arc[i - 1] : 1;
		var alpha = Math.min(ds / (2.5 * Math.max(cv.w[i], 1)), 1);
		kt += (geo.k[i] - kt) * alpha;
		geo.kt[i] = kt;
		var w2 = Math.max(cv.w[i], 1);
		geo.keff[i] = kt / (1 + (3 * kt * w2) * (3 * kt * w2));
	}
}

function curveFindNeck(cv, out) {
	var n = cv.n;
	out.i = -1;
	out.j = -1;
	var best = 1e9;
	for (var i = 0; i < n; i++) {
		for (var j = i + 21; j < n; j++) {
			var dx = cv.xy[2 * j] - cv.xy[2 * i], dy = cv.xy[2 * j + 1] - cv.xy[2 * i + 1];
			var lim = 0.5 * (cv.w[i] + cv.w[j]);
			var d2 = dx * dx + dy * dy;
			if (d2 < lim * lim && d2 < best) {
				best = d2;
				out.i = i;
				out.j = j;
			}
		}
	}
	return out.i >= 0 ? 1 : -1;
}

function curveCutRange(cv, i, j, target) {
	var m = j - i - 1;
	for (var s = 0; s < m; s++) {
		var src = i + 1 + s, dst = target.n + s;
		target.xy[2 * dst] = cv.xy[2 * src];
		target.xy[2 * dst + 1] = cv.xy[2 * src + 1];
		target.w[dst] = cv.w[src];
		target.c[dst] = cv.c[src];
	}
	target.n += m;
	var tail = cv.n - j;
	for (s = 0; s < tail; s++) {
		var src2 = j + s, dst2 = i + 1 + s;
		cv.xy[2 * dst2] = cv.xy[2 * src2];
		cv.xy[2 * dst2 + 1] = cv.xy[2 * src2 + 1];
		cv.w[dst2] = cv.w[src2];
		cv.c[dst2] = cv.c[src2];
	}
	cv.n = i + 1 + tail;
}

if (typeof module !== 'undefined') module.exports = { CURVE_CAP, geo, curveMake, curveGrow, curveResample, curveResamplePair, curveSplit, curveGeometry, curveFindNeck, curveCutRange };
