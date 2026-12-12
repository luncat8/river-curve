// owns: the step pipeline and the solvers (central line, two shores)
// edit for: step order, hydraulics, solver modes

var wtr = {
	grad: { x: 0, y: 0 },
	ground: new Float32Array(CURVE_CAP),
	groundL: new Float32Array(CURVE_CAP),
	groundR: new Float32Array(CURVE_CAP),
	ero: new Float32Array(CURVE_CAP),
	eroL: new Float32Array(CURVE_CAP),
	eroR: new Float32Array(CURVE_CAP),
	s: new Float32Array(CURVE_CAP),
	d: new Float32Array(CURVE_CAP),
	v: new Float32Array(CURVE_CAP),
	veq: new Float32Array(CURVE_CAP),
	weq: new Float32Array(CURVE_CAP),
	bal: new Float32Array(CURVE_CAP),
	mig: new Float32Array(CURVE_CAP),
	rateL: new Float32Array(CURVE_CAP),
	rateR: new Float32Array(CURVE_CAP)
};

function waterStep(dt) {
	for (var r = 0; r < rivers.length; r++) waterStepRiver(rivers[r], dt);
	// the reach network is two-shores topology; central line keeps its 0.1 behavior
	if (settings.mode === 'shores') riverNetwork();
}

function waterStepRiver(riv, dt) {
	// a click only registers the source; the step seeds its reach (gui.1)
	if (riv.cv.n === 0) riverSeed(riv);
	if (settings.mode === 'shores') return waterStepShores(riv, dt);
	var cv = riv.cv;
	curveResample(cv, 1, 2);
	curveGeometry(cv);
	waterGround(cv, geo);
	waterRates(cv, geo, riv.src.Q);
	waterApply(cv, geo, dt);
	riverGrow(riv, dt);
	// re-derive v on the post-apply widths: the pull's displacement must satisfy v*w = Q/d
	// against the same w the load mass is weighted with, or the ledger drifts (0.2)
	waterHydro(cv, riv.src.Q);
	riverAdvect(riv, wtr.bal, wtr.v, dt);
	riverCutoff(riv);
}

function waterStepShores(riv, dt) {
	var cv = riv.cv;
	// stale L/R (seeded in central mode, or a direct settings write) re-derive from the medial
	if (riv.L.n !== cv.n) shoresFromMedial(riv);
	curveResamplePair(riv.L, riv.R, cv.c, 1, 2);
	shoresSync(riv);
	curveGeometry(cv);
	waterGroundShores(riv);
	// the network's Q carries a junction's through-flow; src.Q is the single-source case (0.5)
	var q = riv.Q || riv.src.Q;
	waterRatesShores(riv, q);
	waterApplyShores(riv, dt);
	riverGrow(riv, dt);
	waterHydro(cv, q); // post-apply v for the pull, see waterStepRiver
	riverAdvect(riv, wtr.bal, wtr.v, dt);
	riverCutoff(riv);
}

// cv is derived from the shores each step; c is the state that lives on it
function shoresSync(riv) {
	var L = riv.L, R = riv.R, cv = riv.cv;
	var n = L.n;
	for (var i = 0; i < n; i++) {
		var lx = L.xy[2 * i], ly = L.xy[2 * i + 1];
		var rx = R.xy[2 * i], ry = R.xy[2 * i + 1];
		cv.xy[2 * i] = 0.5 * (lx + rx);
		cv.xy[2 * i + 1] = 0.5 * (ly + ry);
		var dx = lx - rx, dy = ly - ry;
		cv.w[i] = Math.sqrt(dx * dx + dy * dy);
	}
	cv.n = n;
}

// central -> shores (and any medial without shores): offset w/2 along the medial normal (0.2)
function shoresFromMedial(riv) {
	var cv = riv.cv, n = cv.n;
	if (n === 0) return;
	if (n === 1) {
		mapGrad(cv.xy[0], cv.xy[1], wtr.grad);
		var sx = wtr.grad.x, sy = wtr.grad.y - S_REF * settings.tilt;
		var sl = Math.sqrt(sx * sx + sy * sy) || 1;
		// flow is the descent; left normal of (-sx,-sy) is (sy,-sx), L seeded on +n
		geo.nx[0] = sy / sl;
		geo.ny[0] = -sx / sl;
	} else {
		curveGeometry(cv);
	}
	var L = riv.L, R = riv.R;
	for (var i = 0; i < n; i++) {
		var h = cv.w[i] * 0.5;
		L.xy[2 * i] = cv.xy[2 * i] + geo.nx[i] * h;
		L.xy[2 * i + 1] = cv.xy[2 * i + 1] + geo.ny[i] * h;
		R.xy[2 * i] = cv.xy[2 * i] - geo.nx[i] * h;
		R.xy[2 * i + 1] = cv.xy[2 * i + 1] - geo.ny[i] * h;
	}
	L.n = n;
	R.n = n;
	shoresSync(riv);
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

// ground under each shore's own normal, not under the medial: one bank resists, the other gives (0.2)
function waterGroundShores(riv) {
	var cv = riv.cv, L = riv.L, R = riv.R, n = cv.n;
	for (var i = 0; i < n; i++) {
		var nx = geo.nx[i], ny = geo.ny[i];
		wtr.groundL[i] = mapSample(L.xy[2 * i] + nx * 2, L.xy[2 * i + 1] + ny * 2);
		wtr.eroL[i] = mapEro(wtr.groundL[i]);
		wtr.groundR[i] = mapSample(R.xy[2 * i] - nx * 2, R.xy[2 * i + 1] - ny * 2);
		wtr.eroR[i] = mapEro(wtr.groundR[i]);
		wtr.s[i] = waterSlope(cv.xy[2 * i], cv.xy[2 * i + 1], geo.tx[i], geo.ty[i]);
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

// one law, two outputs: bal is the width rate (load), rateL/rateR are the bank rates (0.2)
function waterRatesShores(riv, q) {
	var cv = riv.cv;
	waterHydro(cv, q);
	var n = cv.n;
	for (var i = 0; i < n; i++) {
		var v = wtr.v[i], veq = wtr.veq[i], c = cv.c[i];
		var eroL = wtr.eroL[i], eroR = wtr.eroR[i];
		wtr.bal[i] = lawBalance(v, veq, c, 0.5 * (eroL + eroR));
		var gout = geo.k[i] > 0 ? eroL : eroR;
		var mig = lawMig(v, geo.keff[i], cv.w[i], geo.theta[i]);
		wtr.rateL[i] = 0.5 * lawBalance(v, veq, c, eroL) + mig * gout;
		wtr.rateR[i] = 0.5 * lawBalance(v, veq, c, eroR) - mig * gout;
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

// each rate moves its shore along its own outward normal: +n for L, -n for R (0.2)
function waterApplyShores(riv, dt) {
	var cv = riv.cv, L = riv.L, R = riv.R, n = cv.n;
	for (var i = 0; i < n; i++) {
		var nx = geo.nx[i] * dt, ny = geo.ny[i] * dt;
		var lx = L.xy[2 * i] + nx * wtr.rateL[i];
		var ly = L.xy[2 * i + 1] + ny * wtr.rateL[i];
		var rx = R.xy[2 * i] - nx * wtr.rateR[i];
		var ry = R.xy[2 * i + 1] - ny * wtr.rateR[i];
		L.xy[2 * i] = lx < 0 ? 0 : lx > MAPW - 1 ? MAPW - 1 : lx;
		L.xy[2 * i + 1] = ly < 0 ? 0 : ly > MAPH - 1 ? MAPH - 1 : ly;
		R.xy[2 * i] = rx < 0 ? 0 : rx > MAPW - 1 ? MAPW - 1 : rx;
		R.xy[2 * i + 1] = ry < 0 ? 0 : ry > MAPH - 1 ? MAPH - 1 : ry;
	}
	waterFloorShores(riv);
	shoresSync(riv);
}

// the draft's "shores cant cross by design", made mechanical: w >= 1 px, last word each step
function waterFloorShores(riv) {
	var L = riv.L, R = riv.R, n = L.n;
	for (var i = 0; i < n; i++) {
		var dx = L.xy[2 * i] - R.xy[2 * i];
		var dy = L.xy[2 * i + 1] - R.xy[2 * i + 1];
		var w = Math.sqrt(dx * dx + dy * dy);
		if (w >= 1) continue;
		var ux = w > 1e-6 ? dx / w : geo.nx[i];
		var uy = w > 1e-6 ? dy / w : geo.ny[i];
		var push = 0.5 * (1 - w);
		L.xy[2 * i] += ux * push;
		L.xy[2 * i + 1] += uy * push;
		R.xy[2 * i] -= ux * push;
		R.xy[2 * i + 1] -= uy * push;
	}
}

if (typeof module !== 'undefined') module.exports = { wtr, waterStep, waterSlope, waterSpawnW, shoresSync, shoresFromMedial };
