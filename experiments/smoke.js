// owns: L1 smoke entry — runs local fixtures on a straight reach and checks the shared ledger
// edit for: fixture list
'use strict';
const { loadIndex } = require('./load');
const { top } = loadIndex();
const { MAP, LAW, CURVE, WATER, RIVER } = top;
const P = LAW.defaults();

let fails = 0;
function check(name, ok, detail) {
	if (!ok) { fails++; console.error('FAIL', name, detail || ''); }
	else console.log('ok  ', name, detail || '');
}

function straightFixture() {
	const river = RIVER.create(P.seed);
	river.P = P;
	MAP.setNoiseAmp(river.map, 0);
	MAP.setTilt(river.map, 0.1);
	river.sources.length = 0;
	river.reaches.length = 0;
	river.initialTerrainSum = MAP.sum(river.map);
	const src = { id: 1, x: 64, y: 20, Q: 12, stagedLoad: 0 };
	river.sources.push(src);
	const reach = RIVER.spawnReach(river, src);
	src.reachId = reach.id;
	reach.curve.n = 0;
	for (let i = 0; i < 100; i++) CURVE.setPoint(reach.curve, i, 64, 20 + i * 2, 0, 0, 0);
	reach.curve.n = 100;
	CURVE.arcLength(reach.curve);
	WATER.seedWidth(reach.curve, P, 12);
	river.reaches.length = 0;
	river.reaches.push(reach);
	return river;
}

// 1. straight reach Q/v conservation, no NaN
{
	const river = straightFixture();
	const reach = river.reaches[0];
	for (let k = 0; k < 20; k++) RIVER.step(river, 1 / 60);
	const c = reach.curve;
	let nan = 0, minS = Infinity;
	for (let i = 0; i < c.n; i++) {
		if (!isFinite(c.x[i]) || !isFinite(c.y[i]) || !isFinite(c.w[i]) || !isFinite(c.v[i])) nan++;
		if (c.slope[i] < minS) minS = c.slope[i];
	}
	check('straight finite', nan === 0, 'n=' + c.n);
	check('straight flow downhill only', minS >= 0, 'minS=' + minS.toFixed(5));
	let qCount = 0;
	for (let i = 0; i < c.n; i++) if (c.q[i] > 0) qCount++;
	check('straight Q everywhere', qCount === c.n, qCount + '/' + c.n);
	check('straight v=Q/(w*d)', Math.abs(c.v[c.n - 2] - c.q[c.n - 2] / (c.w[c.n - 2] * LAW.DEPTH)) < 1e-6);
	check('straight no erosion on straight', river.ledger.eroded === 0, 'eroded=' + river.ledger.eroded);
}

// 2. flat head retains, no flow, no NaN
{
	const river = RIVER.create(P.seed);
	const Pf = LAW.defaults();
	Pf.tilt = 0;
	Pf.noiseAmp = 0;
	river.P = Pf;
	MAP.setNoiseAmp(river.map, 0);
	MAP.setTilt(river.map, 0);
	river.sources.length = 0; river.reaches.length = 0;
	river.initialTerrainSum = MAP.sum(river.map);
	const src = { id: 1, x: 64, y: 20, Q: 12, stagedLoad: 0 };
	river.sources.push(src);
	const reach = RIVER.spawnReach(river, src);
	src.reachId = reach.id;
	reach.curve.n = 0;
	for (let i = 0; i < 100; i++) CURVE.setPoint(reach.curve, i, 64, 20 + i * 2, 0, 0, 0);
	reach.curve.n = 100;
	CURVE.arcLength(reach.curve);
	WATER.seedWidth(reach.curve, P, 12);
	river.reaches.length = 0; river.reaches.push(reach);
	RIVER.step(river, 1 / 60);
	const c = reach.curve;
	let qSum = 0;
	for (let i = 0; i < c.n; i++) qSum += c.q[i];
	check('flat head Q=0', qSum === 0, 'qSum=' + qSum);
	check('flat head width retained', c.w[10] > 0, 'w=' + c.w[10]);
}

// 3. widen curve, drift target for clear constant Q < 0.1%
{
	const river = RIVER.create(P.seed);
	river.P = P;
	MAP.setNoiseAmp(river.map, 0.1);
	MAP.setTilt(river.map, 2);
	river.sources.length = 0; river.reaches.length = 0;
	river.initialTerrainSum = MAP.sum(river.map);
	const src = { id: 1, x: 64, y: 30, Q: 12 };
	river.sources.push(src);
	const reach = RIVER.spawnReach(river, src);
	src.reachId = reach.id;
	river.reaches.length = 0; river.reaches.push(reach);
	const startW = river.ledger.wMean;
	for (let k = 0; k < 600; k++) RIVER.step(river, 1 / 60);
	const L = river.ledger;
	check('clear curve finite', isFinite(L.drift), '');
	check('clear drift < 0.1%', L.drift >= 0 && L.drift < 0.001, 'drift=' + L.drift.toExponential(3) + ' residual=' + L.residual.toExponential(3));
	check('clear widened', L.wMean > 0, 'wMean=' + L.wMean.toFixed(3) + ' excess=' + L.wExcess.toFixed(3) + ' eroded=' + L.eroded.toFixed(4));
	console.log('   ledger:', JSON.stringify(L));
}

console.log(fails ? 'FAILURES: ' + fails : 'all smoke checks passed');
process.exit(fails ? 1 : 0);
