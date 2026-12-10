// owns: node measurement of the seeded scenario through the guarded sim exports
// edit for: scenario defaults, asserted thresholds, printed keys
const hm = require('../js/heightmap.js');
const fl = require('../js/flow.js');
const rv = require('../js/river.js');
function fail(msg) {
	process.stderr.write('FAIL ' + msg + '\n');
	process.exit(2);
}
var geo = fl.flowHydGeo(9);
if (Math.abs(geo[0] - 6) > 0.001) fail('hydGeo w=' + geo[0]);
if (Math.abs(geo[1] - Math.pow(9, 0.4)) > 0.001) fail('hydGeo d=' + geo[1]);
if (Math.abs(fl.flowVel(9, geo[0], geo[1]) * geo[0] * geo[1] - 9) > 0.0001) fail('continuity');
if (Math.abs(fl.flowWeq(9, geo[1], 0.01, 0.3) - 6.24) > 0.05) fail('wEq=' + fl.flowWeq(9, geo[1], 0.01, 0.3));
var steps = 5000;
var seed = 1;
for (var a = 2; a < process.argv.length; a++) {
	if (process.argv[a].indexOf('--steps=') === 0) steps = parseInt(process.argv[a].slice(8), 10);
	if (process.argv[a].indexOf('--seed=') === 0) seed = parseInt(process.argv[a].slice(7), 10);
}
const deps = {
	hydGeo: fl.flowHydGeo, vel: fl.flowVel, weq: fl.flowWeq, capacity: fl.flowCapacity,
	relaxWidth: fl.flowRelaxWidth, deposit: hm.hmStampDeposit, erode: hm.hmStampErode,
	oxbow: hm.hmStampOxbowPoint, addEroded: hm.hmAddEroded,
	addDeposited: hm.hmAddDeposited, addExported: hm.hmAddExported
};
const params = {
	seed: seed, spacing: 1.5, mapW: hm.hmW, mapH: hm.hmH,
	srcX: 64, srcY: 32, srcQ: 9,
	S: 0.01, n: 0.3, capExp: 2.5, capK: 1,
	eroTh: 0.02, depTh: 0.02, migRate: 1, thetaMax: 1.222,
	widthRate: 0.03, waterline: 0.45, bankH: 0.45, tight: 'damp', smooth: 0.02
};
hm.hmInit(seed);
rv.riverInit(params, deps);
var load0 = rv.riverLoadSum();
var t0 = Date.now();
for (var s = 0; s < steps; s++) rv.stepChannel(1);
var elapsed = Date.now() - t0;
var xmin = 1e9;
var xmax = -1e9;
var len = 0;
for (var i = 0; i < rv.rvN; i++) {
	if (rv.rvX[i] < xmin) xmin = rv.rvX[i];
	if (rv.rvX[i] > xmax) xmax = rv.rvX[i];
	if (i > 0) len += Math.hypot(rv.rvX[i] - rv.rvX[i - 1], rv.rvY[i] - rv.rvY[i - 1]);
}
var L = hm.hmLedger;
var drift = (L.eroded - L.deposited - L.exported - (rv.riverLoadSum() - load0)) / Math.max(1, L.eroded) * 100;
var xr = xmax - xmin;
process.stdout.write(
	'steps=' + steps +
	' w_err_pct=' + rv.rvWidthErrPct.toFixed(2) +
	' mass_drift_pct=' + drift.toFixed(3) +
	' max_turn_deg=' + rv.rvMaxTurnDeg.toFixed(1) +
	' cutoffs=' + rv.rvCutoffs +
	' seed=' + seed +
	' length_cells=' + len.toFixed(1) +
	' x_range_cells=' + xr.toFixed(1) +
	' dep_pct=' + (100 * L.deposited / Math.max(1, L.eroded)).toFixed(1) +
	' step_ms=' + (elapsed / steps).toFixed(4) +
	'\n'
);
if (Math.abs(drift) > 1) process.exit(1);
if (rv.rvWidthErrPct > 10) process.exit(1);
if (xr < 5) process.exit(1);
