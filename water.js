// owns: the step pipeline and the solvers of the running mode (central / shores)
// edit for: step order, hydraulics, solver modes

var MODE_CENTRAL = 'central line';
var MODE_SHORES = '2 shores';

var wtr = {
	grad: { x: 0, y: 0 },
	ground: new Float32Array(CURVE_CAP),
	ero: new Float32Array(CURVE_CAP),
	gl: new Float32Array(CURVE_CAP),
	gr: new Float32Array(CURVE_CAP),
	s: new Float32Array(CURVE_CAP),
	d: new Float32Array(CURVE_CAP),
	v: new Float32Array(CURVE_CAP),
	veq: new Float32Array(CURVE_CAP),
	weq: new Float32Array(CURVE_CAP),
	bal: new Float32Array(CURVE_CAP),
	mig: new Float32Array(CURVE_CAP)
};

// shores resample scratch: both banks and the load ride the medial arc (0.2 step 1)
var shArc = new Float32Array(CURVE_CAP);
var shL = new Float32Array(2 * CURVE_CAP);
var shR = new Float32Array(2 * CURVE_CAP);
var shC = new Float32Array(CURVE_CAP);

function waterStep(dt) {
	for (var r = 0; r < rivers.length; r++) waterStepRiver(rivers[r], dt);
}

function waterStepRiver(riv, dt) {
	if (riv.cv.n === 0) riverSeed(riv);
	waterModeSync(riv);
	if (riv.mode === MODE_SHORES) waterShoresStep(riv, dt);
	else waterCentralStep(riv, dt);
}

// mode changes rebuild each river from its own curves on the next step, no pause
function waterSyncAll() {
	for (var r = 0; r < rivers.length; r++) {
		if (rivers[r].cv.n > 0) waterModeSync(rivers[r]);
	}
}

function waterModeSync(riv) {
	if (settings.mode === MODE_SHORES) {
		if (riv.mode !== MODE_SHORES) {
			shoresBuild(riv);
			riv.mode = MODE_SHORES;
		}
	} else if (riv.mode === MODE_SHORES) {
		// cv already carries the medial curve, so central needs no rebuild
		riv.mode = MODE_CENTRAL;
	}
}

function waterCentralStep(riv, dt) {
	var cv = riv.cv;
	curveResample(cv, 1, 2);
	curveGeometry(cv);
	waterGround(cv, geo);
	waterRates(cv, geo, riv.src.Q);
	waterApply(cv, geo, dt);
	riverGrow(riv, dt);
	riverAdvect(cv, wtr.bal, wtr.v, dt);
	riverCutoff(riv);
}

function waterShoresStep(riv, dt) {
	var cv = riv.cv;
	shoresResample(riv);
	curveGeometry(cv);
	waterGroundShores(riv);
	waterShoresRates(cv, geo, riv.src.Q);
	waterApplyShores(riv, dt);
	riverGrow(riv, dt);
	shoresGrow(riv);
	riverAdvect(cv, wtr.bal, wtr.v, dt);
	riverCutoff(riv);
}

function waterSlope(x, y, tx, ty) {
	mapGrad(x, y, wtr.grad);
	return Math.max(S_REF * settings.tilt - (wtr.grad.x * tx + wtr.grad.y * ty), 0.1 * S_REF);
}

function waterSpawnW(x, y, q) {
	mapGrad(x, y, wtr.grad);
	var s = Math.max(S_REF * settings.tilt - wtr.grad.y, 0.1 * S_REF);
	return W_REF * Math.sqrt(q / Q_REF) * Math.sqrt(S_REF / s);
}

function waterGround(cv, geoIn) {
	var n = cv.n;
	for (var i = 0; i < n; i++) {
		var x = cv.xy[2 * i], y = cv.xy[2 * i + 1];
		wtr.ground[i] = mapSample(x, y);
		wtr.ero[i] = mapEro(wtr.ground[i]);
		wtr.s[i] = waterSlope(x, y, geoIn.tx[i], geoIn.ty[i]);
	}
}

// 0.2 step 4: ground under each bank's own normal, never under the medial curve
function waterGroundShores(riv) {
	var cv = riv.cv, L = riv.L, R = riv.R, n = cv.n;
	for (var i = 0; i < n; i++) {
		var x = cv.xy[2 * i], y = cv.xy[2 * i + 1];
		wtr.s[i] = waterSlope(x, y, geo.tx[i], geo.ty[i]);
		wtr.gl[i] = mapEro(mapSample(L[2 * i] + 2 * geo.nx[i], L[2 * i + 1] + 2 * geo.ny[i]));
		wtr.gr[i] = mapEro(mapSample(R[2 * i] - 2 * geo.nx[i], R[2 * i + 1] - 2 * geo.ny[i]));
	}
}

function waterHydro(cv, q) {
	var n = cv.n, dRef = settings.d0 * Math.sqrt(q / Q_REF);
	for (var i = 0; i < n; i++) {
		wtr.d[i] = dRef;
		wtr.v[i] = Math.max(q / (Math.max(cv.w[i], 1) * dRef), V_FLOOR);
		wtr.veq[i] = Math.sqrt(wtr.s[i] / S_REF);
		wtr.weq[i] = W_REF * Math.sqrt(q / Q_REF) * Math.sqrt(S_REF / wtr.s[i]);
	}
}

function waterRates(cv, geoIn, q) {
	waterHydro(cv, q);
	var n = cv.n;
	for (var i = 0; i < n; i++) {
		wtr.bal[i] = lawBalance(wtr.v[i], wtr.veq[i], cv.c[i], wtr.ero[i]);
		wtr.mig[i] = lawMig(wtr.v[i], geoIn.keff[i], cv.w[i], geoIn.theta[i]) * wtr.ero[i];
	}
}

// mig carries m * ero(g_out): the outer bank decides how fast a bend moves (0.2 step 5)
function waterShoresRates(cv, geoIn, q) {
	waterHydro(cv, q);
	var n = cv.n;
	for (var i = 0; i < n; i++) {
		var m = lawMig(wtr.v[i], geoIn.keff[i], cv.w[i], geoIn.theta[i]);
		wtr.mig[i] = m * (m > 0 ? wtr.gl[i] : wtr.gr[i]);
	}
}

function waterApply(cv, geoIn, dt) {
	var n = cv.n;
	for (var i = 0; i < n; i++) {
		var w = cv.w[i] + wtr.bal[i] * dt;
		cv.w[i] = w < 3 ? 3 : w > 40 ? 40 : w;
		var x = cv.xy[2 * i] + geoIn.nx[i] * wtr.mig[i] * dt;
		var y = cv.xy[2 * i + 1] + geoIn.ny[i] * wtr.mig[i] * dt;
		cv.xy[2 * i] = x < 0 ? 0 : x > MAPW - 1 ? MAPW - 1 : x;
		cv.xy[2 * i + 1] = y < 0 ? 0 : y > MAPH - 1 ? MAPH - 1 : y;
	}
}

// 0.2 step 5: one law, two outputs — m enters with opposite signs so it preserves w exactly
function waterApplyShores(riv, dt) {
	var cv = riv.cv, L = riv.L, R = riv.R, n = cv.n;
	for (var i = 0; i < n; i++) {
		var v = wtr.v[i], veq = wtr.veq[i], c = cv.c[i];
		var rateL = 0.5 * (lawE(v, veq, wtr.gl[i]) - lawA(v, veq, c)) + wtr.mig[i];
		var rateR = 0.5 * (lawE(v, veq, wtr.gr[i]) - lawA(v, veq, c)) - wtr.mig[i];
		var nx = geo.nx[i] * dt, ny = geo.ny[i] * dt;
		var lx = L[2 * i] + nx * rateL, ly = L[2 * i + 1] + ny * rateL;
		var rx = R[2 * i] - nx * rateR, ry = R[2 * i + 1] - ny * rateR;
		L[2 * i] = lx < 0 ? 0 : lx > MAPW - 1 ? MAPW - 1 : lx;
		L[2 * i + 1] = ly < 0 ? 0 : ly > MAPH - 1 ? MAPH - 1 : ly;
		R[2 * i] = rx < 0 ? 0 : rx > MAPW - 1 ? MAPW - 1 : rx;
		R[2 * i + 1] = ry < 0 ? 0 : ry > MAPH - 1 ? MAPH - 1 : ry;
		wtr.bal[i] = rateL + rateR;
	}
}

// central -> shores: split the curve along its own normals, w apart (mode rebuild)
function shoresBuild(riv) {
	var cv = riv.cv, n = cv.n;
	if (!riv.L) {
		riv.L = new Float32Array(2 * CURVE_CAP);
		riv.R = new Float32Array(2 * CURVE_CAP);
	}
	var L = riv.L, R = riv.R;
	for (var i = 0; i < n; i++) {
		var a = i > 0 ? i - 1 : 0, b = i < n - 1 ? i + 1 : n - 1;
		var tx = cv.xy[2 * b] - cv.xy[2 * a], ty = cv.xy[2 * b + 1] - cv.xy[2 * a + 1];
		if (a === b) { tx = 0; ty = 1; }
		var tl = Math.sqrt(tx * tx + ty * ty) || 1;
		var half = cv.w[i] * 0.5;
		L[2 * i] = cv.xy[2 * i] - ty / tl * half;
		L[2 * i + 1] = cv.xy[2 * i + 1] + tx / tl * half;
		R[2 * i] = cv.xy[2 * i] + ty / tl * half;
		R[2 * i + 1] = cv.xy[2 * i + 1] - tx / tl * half;
	}
	riv.sn = n;
}

// 0.2 step 1: resample both banks by the medial arc — same t on L and R, never independent
function shoresResample(riv) {
	var L = riv.L, R = riv.R, cv = riv.cv, n = riv.sn;
	if (n < 2) {
		cv.n = n;
		return;
	}
	shArc[0] = 0;
	for (var i = 1; i < n; i++) {
		var dx = 0.5 * (L[2 * i] + R[2 * i] - L[2 * i - 2] - R[2 * i - 2]);
		var dy = 0.5 * (L[2 * i + 1] + R[2 * i + 1] - L[2 * i - 1] - R[2 * i - 1]);
		shArc[i] = shArc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	var len = shArc[n - 1];
	if (len < 1) {
		cv.n = n;
		return;
	}
	var m = Math.round(len / 1.5) + 1;
	if (m < 2) m = 2;
	if (m > CURVE_CAP) m = CURVE_CAP;
	var j = 0;
	for (var s = 0; s < m; s++) {
		var target = len * s / (m - 1);
		while (j < n - 2 && shArc[j + 1] < target) j++;
		var s0 = shArc[j], s1 = shArc[j + 1];
		var t = s1 > s0 ? (target - s0) / (s1 - s0) : 0;
		shL[2 * s] = L[2 * j] + (L[2 * j + 2] - L[2 * j]) * t;
		shL[2 * s + 1] = L[2 * j + 1] + (L[2 * j + 3] - L[2 * j + 1]) * t;
		shR[2 * s] = R[2 * j] + (R[2 * j + 2] - R[2 * j]) * t;
		shR[2 * s + 1] = R[2 * j + 1] + (R[2 * j + 3] - R[2 * j + 1]) * t;
		shC[s] = cv.c[j] + (cv.c[j + 1] - cv.c[j]) * t;
	}
	for (var p = 0; p < m; p++) {
		L[2 * p] = shL[2 * p];
		L[2 * p + 1] = shL[2 * p + 1];
		R[2 * p] = shR[2 * p];
		R[2 * p + 1] = shR[2 * p + 1];
		cv.c[p] = shC[p];
		cv.xy[2 * p] = 0.5 * (L[2 * p] + R[2 * p]);
		cv.xy[2 * p + 1] = 0.5 * (L[2 * p + 1] + R[2 * p + 1]);
		var wdx = L[2 * p] - R[2 * p], wdy = L[2 * p + 1] - R[2 * p + 1];
		cv.w[p] = Math.sqrt(wdx * wdx + wdy * wdy);
	}
	riv.sn = m;
	cv.n = m;
}

// growth extends the medial curve; the banks follow at w/2 (0.2 keeps all three paired)
function shoresGrow(riv) {
	var cv = riv.cv, n = cv.n;
	if (riv.sn !== n - 1) return;
	var dx = cv.xy[2 * n - 2] - cv.xy[2 * n - 4], dy = cv.xy[2 * n - 1] - cv.xy[2 * n - 3];
	var tl = Math.sqrt(dx * dx + dy * dy) || 1;
	var half = cv.w[n - 1] * 0.5;
	var nx = -dy / tl * half, ny = dx / tl * half;
	riv.L[2 * n - 2] = cv.xy[2 * n - 2] + nx;
	riv.L[2 * n - 1] = cv.xy[2 * n - 1] + ny;
	riv.R[2 * n - 2] = cv.xy[2 * n - 2] - nx;
	riv.R[2 * n - 1] = cv.xy[2 * n - 1] - ny;
	riv.sn = n;
}

// 0.2 step 8: the loop leaves the banks as a closed curve pair (the oxbow), then the banks bridge
function shoresCutPair(riv, i, j, n0) {
	var L = riv.L, R = riv.R;
	var m = j - i - 1, tail = n0 - j;
	var ob = { pair: true, n: m, L: new Float32Array(2 * m), R: new Float32Array(2 * m) };
	for (var s = 0; s < m; s++) {
		var src = i + 1 + s;
		ob.L[2 * s] = L[2 * src];
		ob.L[2 * s + 1] = L[2 * src + 1];
		ob.R[2 * s] = R[2 * src];
		ob.R[2 * s + 1] = R[2 * src + 1];
	}
	for (s = 0; s < tail; s++) {
		var from = j + s, to = i + 1 + s;
		L[2 * to] = L[2 * from];
		L[2 * to + 1] = L[2 * from + 1];
		R[2 * to] = R[2 * from];
		R[2 * to + 1] = R[2 * from + 1];
	}
	riv.sn = i + 1 + tail;
	return ob;
}

if (typeof module !== 'undefined') module.exports = { MODE_CENTRAL, MODE_SHORES, wtr, waterStep, waterSyncAll, waterSlope, waterSpawnW };
