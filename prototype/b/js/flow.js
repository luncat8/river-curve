// owns: continuity, Manning equilibrium, sediment capacity, hydraulic geometry, clamped width relaxation
// edit for: flow formulas and relaxation constants (cell units, not SI)
function flowHydGeo(q) {
	if (q <= 0) q = 0.001;
	return [2 * Math.pow(q, 0.5), Math.pow(q, 0.4)];
}
function flowVel(q, w, d) {
	return q / (w * d);
}
function flowVeq(d, s, n) {
	return Math.pow(d, 2 / 3) * Math.sqrt(Math.max(s, 0.00001)) / n;
}
function flowWeq(q, d, s, n) {
	var w = q * n / (Math.pow(d, 5 / 3) * Math.sqrt(Math.max(s, 0.00001)));
	if (w < 1.5) w = 1.5;
	if (w > 32) w = 32;
	return w;
}
function flowCapacity(v, k, capExp) {
	return k * Math.pow(Math.max(v, 0), capExp);
}
function flowRelaxWidth(w, wEq, rate, dt) {
	var d = (wEq - w) * Math.min(1, rate * dt);
	var lim = 0.05 * w;
	if (d > lim) d = lim;
	if (d < -lim) d = -lim;
	return w + d;
}
if (typeof module !== 'undefined' && module.exports) {
	module.exports = {
		flowHydGeo: flowHydGeo, flowVel: flowVel, flowVeq: flowVeq,
		flowWeq: flowWeq, flowCapacity: flowCapacity, flowRelaxWidth: flowRelaxWidth
	};
}
