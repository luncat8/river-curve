// owns: the step pipeline and the central-line solver
// edit for: step order, hydraulics, solver modes

var wtr = {
	grad: { x: 0, y: 0 },
	ground: new Float32Array(CURVE_CAP),
	ero: new Float32Array(CURVE_CAP),
	s: new Float32Array(CURVE_CAP),
	d: new Float32Array(CURVE_CAP),
	v: new Float32Array(CURVE_CAP),
	veq: new Float32Array(CURVE_CAP),
	weq: new Float32Array(CURVE_CAP),
	bal: new Float32Array(CURVE_CAP),
	mig: new Float32Array(CURVE_CAP)
};

function waterStep(dt) {
	for (var r = 0; r < rivers.length; r++) waterStepRiver(rivers[r], dt);
}

function waterStepRiver(riv, dt) {
	// a click only registers the source; the step seeds its reach (gui.1)
	if (riv.cv.n === 0) riverSeed(riv);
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

if (typeof module !== 'undefined') module.exports = { wtr, waterStep, waterSlope, waterSpawnW };
