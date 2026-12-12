// owns: the law constants and the rates of one section; the only physics file
// edit for: rate formulas, threshold semantics, turn damping

var Q_REF = 3;
var W_REF = 6;
var V_FLOOR = 0.05;

function lawBalance(v, veq, c, ero) {
	var x = v / veq;
	var e = ero * settings.k_e * Math.max(0, x - settings.thr_e);
	var a = settings.k_d * Math.max(0, settings.thr_d - x) * (0.5 + 0.5 * Math.min(Math.max(c, 0) / settings.c_ref, 2));
	return e - a;
}

function lawGturn(theta) {
	var t = Math.abs(theta) / (settings.thetaMaxDeg * Math.PI / 180);
	if (settings.brake === 'elastic banks') return Math.max(0, 1 - t * t);
	if (settings.brake === 'sin law') return Math.sin(Math.min(1.5 * Math.abs(theta), Math.PI));
	return Math.max(0.2, 1 / (1 + t * t));
}

function lawMig(v, ktEff, w, theta) {
	return settings.k_m * v * ktEff * w * lawGturn(theta);
}

if (typeof module !== 'undefined') module.exports = { Q_REF, W_REF, V_FLOOR, lawBalance, lawGturn, lawMig };
