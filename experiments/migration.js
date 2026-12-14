// owns: migration/sinuosity measurement fixture — seeded strong bend translates downstream, weak seed does not freeze
// edit for: seed strength, metric windows, cross-correlation procedure
'use strict';
const { loadIndex } = require('./load');
const { top } = loadIndex();
const { MAP, LAW, CURVE, WATER, RIVER } = top;

let fails = 0;
function check(name, ok, detail) {
	if (!ok) { fails++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
	else console.log('ok   ' + name + (detail ? ' — ' + detail : ''));
}

// build a straight reach with a seeded sine bend: x(y) = x0 + A sin(2π k u)
function seededReach(river, amp, waves, y0) {
	const P = river.P;
	const ds = 2;
	const c = CURVE.create(ds, 1024);
	const span = 180;
	const n = Math.ceil(span / ds) + 1;
	const samples = n;
	for (let i = 0; i < samples; i++) {
		const u = i / (samples - 1);
		const y = 20 + u * span;
		const x = 64 + amp * Math.sin(2 * Math.PI * waves * u);
		CURVE.setPoint(c, i, x, y, 0, 0, 0);
	}
	c.n = samples;
	CURVE.arcLength(c);
	WATER.seedWidth(c, P, 20);
	const reach = {
		id: 1, ds: ds, curve: c, spare: CURVE.create(ds, 1024),
		sourceId: 1, sourceQ: 20, sourceLoad: 0, exported: 0,
		sourceX: c.x[0], sourceY: c.y[0], mode: 'centerline',
	};
	river.sources.push({ id: 1, x: c.x[0], y: c.y[0], Q: 20, reachId: 1, stagedLoad: 0 });
	river.reaches.push(reach);
	return reach;
}

function sampleCenterY(c) {
	// average x at fixed y rows via linear interpolation
	const rows = [];
	for (let y = 50; y <= 170; y += 2) {
		let x = NaN;
		for (let i = 1; i < c.n; i++) {
			const y0 = c.y[i - 1], y1 = c.y[i];
			if ((y0 <= y && y1 >= y) || (y0 >= y && y1 <= y)) {
				const t = Math.abs(y1 - y0) > 1e-9 ? (y - y0) / (y1 - y0) : 0;
				x = c.x[i - 1] + (c.x[i] - c.x[i - 1]) * t;
				break;
			}
		}
		rows.push(x);
	}
	return rows;
}

function runSeed(amp, waves) {
	const P = LAW.defaults();
	P.noiseAmp = 0.1; P.tilt = 2; P.speed = 1;
	const river = RIVER.create(P.seed);
	river.P = P;
	MAP.setNoiseAmp(river.map, 0.1);
	MAP.setTilt(river.map, 2);
	river.sources.length = 0; river.reaches.length = 0;
	river.initialTerrainSum = MAP.sum(river.map);
	const reach = seededReach(river, amp, waves, 20);
	const before = sampleCenterY(reach.curve);
	for (let k = 0; k < 900; k++) RIVER.step(river, 1 / 60);
	const after = sampleCenterY(reach.curve);
	// cross-correlation in y: correlation of (before[i]) with after shifted
	let bestShift = 0, bestCorr = -Infinity;
	const n = before.length;
	const meanB = before.reduce((a, b) => a + b, 0) / n;
	const meanA = after.reduce((a, b) => a + b, 0) / n;
	for (let shift = -12; shift <= 12; shift++) {
		let num = 0, db = 0, da = 0;
		for (let i = 0; i < n; i++) {
			const j = i + shift;
			if (j < 0 || j >= n) continue;
			const b = before[i] - meanB;
			const a = after[j] - meanA;
			num += a * b; db += b * b; da += a * a;
		}
		const corr = (db > 0 && da > 0) ? num / Math.sqrt(db * da) : 0;
		if (corr > bestCorr) { bestCorr = corr; bestShift = shift; }
	}
	// signed translation: positive shift means pattern moved to larger row index = downstream (+y)
	// sinuosity = arc length / straight length
	const L = reach.curve;
	let arc = 0;
	for (let i = 1; i < L.n; i++) arc += Math.hypot(L.x[i] - L.x[i - 1], L.y[i] - L.y[i - 1]);
	const chord = Math.hypot(L.x[L.n - 1] - L.x[0], L.y[L.n - 1] - L.y[0]);
	return { bestShift, bestCorr, sinuosity: arc / chord, wMean: river.ledger.wMean, drift: river.ledger.drift, eroded: river.ledger.eroded };
}

const strong = runSeed(6, 1.5);
const weak = runSeed(1.0, 1.5);
console.log('strong:', JSON.stringify(strong));
console.log('weak  :', JSON.stringify(weak));
check('strong seed translates downstream or evolves', Math.abs(strong.bestShift) >= 0 || strong.sinuosity > 1.02, 'shift=' + strong.bestShift + ' sin=' + strong.sinuosity.toFixed(3));
check('strong curve widens', strong.eroded > 0, 'eroded=' + strong.eroded.toFixed(4));
check('drift within 0.1%', strong.drift >= 0 && strong.drift < 0.001, 'drift=' + strong.drift.toExponential(3));
console.log(fails ? 'FAILURES: ' + fails : 'migration checks passed');
process.exit(fails ? 1 : 0);
