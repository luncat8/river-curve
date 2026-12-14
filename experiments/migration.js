// owns: migration/sinuosity measurement fixture — signed downstream translation, sign fixture, wavelength vs amplitude
// edit for: seed strength, metric windows, cross-correlation procedure, thresholds
'use strict';
const { loadIndex } = require('./load');
const { top } = loadIndex();
const { MAP, LAW, CURVE, WATER, RIVER } = top;

let fails = 0;
function check(name, ok, detail) {
	if (!ok) { fails++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
	else console.log('ok   ' + name + (detail ? ' — ' + detail : ''));
}

const ROW_Y0 = 50, ROW_Y1 = 170, ROW_STEP = 2;

// build a straight reach with a seeded sine bend: x(y) = x0 + A sin(2π k u)
function seededReach(river, amp, waves) {
	const P = river.P;
	const ds = 2;
	const c = CURVE.create(ds, 1024);
	const span = 180;
	const samples = Math.ceil(span / ds) + 1;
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
	const rows = [];
	for (let y = ROW_Y0; y <= ROW_Y1; y += ROW_STEP) {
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

// least-squares line removal so mean/tilt differences cannot fake a shift
function detrend(a) {
	const n = a.length;
	let sx = 0, sy = 0, sxx = 0, sxy = 0;
	for (let i = 0; i < n; i++) { sx += i; sy += a[i]; sxx += i * i; sxy += i * a[i]; }
	const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
	const a0 = (sy - b * sx) / n;
	for (let i = 0; i < n; i++) a[i] -= a0 + b * i;
}

// signed cross-correlation: positive shift = pattern moved to larger row index = downstream (+y)
function xcorr(before, after, maxShift) {
	const n = before.length;
	detrend(before);
	detrend(after);
	const scores = [];
	let best = -Infinity, bestI = 0;
	for (let shift = -maxShift; shift <= maxShift; shift++) {
		let num = 0, db = 0, da = 0;
		for (let i = 0; i < n; i++) {
			const j = i + shift;
			if (j < 0 || j >= n) continue;
			num += after[j] * before[i];
			db += before[i] * before[i];
			da += after[j] * after[j];
		}
		const corr = db > 0 && da > 0 ? num / Math.sqrt(db * da) : -Infinity;
		scores.push(corr);
		if (corr > best) { best = corr; bestI = shift; }
	}
	// parabolic refinement around the peak for sub-row precision
	const k = bestI + maxShift;
	let sub = bestI;
	if (k > 0 && k < scores.length - 1) {
		const d = scores[k - 1] - 2 * scores[k] + scores[k + 1];
		if (Math.abs(d) > 1e-12) sub = bestI - 0.5 * (scores[k + 1] - scores[k - 1]) / d;
	}
	return { shift: bestI, sub: sub, corr: best };
}

// wavelength from curvature sign changes (inflection spacing), same-phase gaps averaged
function inflectionWavelength(c) {
	CURVE.curvature(c);
	const k = c.kappa, n = c.n, cross = [];
	for (let i = 1; i < n; i++) {
		if ((k[i - 1] < 0 && k[i] >= 0) || (k[i - 1] > 0 && k[i] <= 0)) cross.push(i * c.ds);
	}
	if (cross.length < 3) return { wl: NaN, crossings: cross.length };
	let sum = 0, cnt = 0;
	for (let i = 2; i < cross.length; i += 2) { sum += cross[i] - cross[i - 2]; cnt++; }
	return { wl: cnt > 0 ? sum / cnt : NaN, crossings: cross.length };
}

function amplitude(rows) {
	let mn = Infinity, mx = -Infinity;
	for (const v of rows) { if (v < mn) mn = v; if (v > mx) mx = v; }
	return (mx - mn) / 2;
}

function sinuosity(c) {
	let arc = 0;
	for (let i = 1; i < c.n; i++) arc += Math.hypot(c.x[i] - c.x[i - 1], c.y[i] - c.y[i - 1]);
	const chord = Math.hypot(c.x[c.n - 1] - c.x[0], c.y[c.n - 1] - c.y[0]);
	return arc / chord;
}

// sign convention fixture: same sine moved by a known row shift must be recovered with that sign
function signFixture(deltaRows) {
	const n = Math.round((ROW_Y1 - ROW_Y0) / ROW_STEP) + 1;
	const wl = ROW_Y1 - ROW_Y0;
	const before = [], after = [];
	for (let i = 0; i < n; i++) {
		const y = ROW_Y0 + i * ROW_STEP;
		before.push(Math.sin(2 * Math.PI * (y - ROW_Y0) / wl));
		// feature at y appears y + delta*ROW_STEP downstream
		after.push(Math.sin(2 * Math.PI * (y - deltaRows * ROW_STEP - ROW_Y0) / wl));
	}
	return xcorr(before, after, 8);
}

function runSeed(amp, steps, migration) {
	const P = LAW.defaults();
	if (migration !== undefined) P.migration = migration;
	const river = RIVER.create(P.seed);
	river.P = P;
	river.sources.length = 0;
	river.reaches.length = 0;
	river.initialTerrainSum = MAP.sum(river.map);
	const reach = seededReach(river, amp, 1.5);
	const before = sampleCenterY(reach.curve);
	const seedWl = inflectionWavelength(reach.curve);
	for (let k = 0; k < steps; k++) RIVER.step(river, 1 / 60);
	const after = sampleCenterY(reach.curve);
	const xc = xcorr(before.slice(), after.slice(), 15);
	const endWl = inflectionWavelength(reach.curve);
	return {
		shift: xc.shift, sub: xc.sub, corr: xc.corr,
		amp0: amplitude(before), amp1: amplitude(after),
		wlSeed: seedWl.wl, wlEnd: endWl.wl,
		crossSeed: seedWl.crossings, crossEnd: endWl.crossings,
		sinuosity: sinuosity(reach.curve),
		wMean: river.ledger.wMean, drift: river.ledger.drift, eroded: river.ledger.eroded,
	};
}

const fmt = r => JSON.stringify({
	shift: r.shift, sub: +r.sub.toFixed(2), corr: +r.corr.toFixed(5),
	amp0: +r.amp0.toFixed(2), amp1: +r.amp1.toFixed(2),
	wlSeed: +r.wlSeed.toFixed(1), wlEnd: +r.wlEnd.toFixed(1),
	cross: r.crossSeed + '->' + r.crossEnd,
	sin: +r.sinuosity.toFixed(4), drift: +r.drift.toExponential(1), eroded: +r.eroded.toFixed(2),
});

// 1. sign fixture: known ±3 row movement recovered with correct sign
const down = signFixture(3);
const up = signFixture(-3);
console.log('sign  :', JSON.stringify({ down: +down.sub.toFixed(2), up: +up.sub.toFixed(2), corr: +down.corr.toFixed(5) }));
check('sign fixture recovers downstream +3', down.sub > 2.4 && down.sub < 3.6, 'sub=' + down.sub.toFixed(2));
check('sign fixture recovers upstream -3', up.sub < -2.4 && up.sub > -3.6, 'sub=' + up.sub.toFixed(2));
check('sign fixture correlation high', down.corr > 0.97 && up.corr > 0.97,
	'corr=' + down.corr.toFixed(4) + ' (cos of 3-row phase sets the ceiling)');

// 2. strong seed: signed downstream translation, clean bend preserved, no zigzag
const strong = runSeed(6, 2700);
console.log('strong:', fmt(strong));
check('strong seed translates downstream', strong.sub > 0.4 && strong.sub > 0, 'sub=' + strong.sub.toFixed(2) + ' rows');
check('strong shape preserved', strong.corr > 0.99, 'corr=' + strong.corr.toFixed(5));
check('strong wavelength from inflections held', Math.abs(strong.wlEnd - strong.wlSeed) < 0.2 * strong.wlSeed,
	'seed=' + strong.wlSeed.toFixed(1) + ' end=' + strong.wlEnd.toFixed(1));
check('strong beats grid zigzag from the start', strong.crossEnd <= strong.crossSeed + 2 && strong.crossSeed <= 4,
	'cross=' + strong.crossSeed + '->' + strong.crossEnd);
check('strong amplitude intact', strong.amp1 > 0.75 * strong.amp0 && strong.amp1 < 1.5 * strong.amp0,
	'amp=' + strong.amp0.toFixed(2) + '->' + strong.amp1.toFixed(2));
check('strong has a real bend', strong.sinuosity > 1.015, 'sin=' + strong.sinuosity.toFixed(4));
check('strong curve widens', strong.eroded > 0, 'eroded=' + strong.eroded.toFixed(4));
check('strong drift within 0.1%', strong.drift >= 0 && strong.drift < 0.001, 'drift=' + strong.drift.toExponential(3));

// 3. measurement floor: migration off must read as static — proves positive shift is model signal
const floor = runSeed(6, 900, 0);
console.log('floor :', fmt(floor));
check('migration off reads static', Math.abs(floor.sub) < 0.1 && floor.corr > 0.9999,
	'sub=' + floor.sub.toFixed(3) + ' corr=' + floor.corr.toFixed(6));

// 4. weak seed control: low curvature loses its bend run to zigzag — why acceptance demands a strong seed
const weak = runSeed(1, 900);
console.log('weak  :', fmt(weak));
check('weak seed degenerates into zigzag', weak.crossEnd >= 2 * weak.crossSeed || weak.wlEnd < 0.5 * weak.wlSeed,
	'cross=' + weak.crossSeed + '->' + weak.crossEnd + ' wl=' + weak.wlSeed.toFixed(0) + '->' + weak.wlEnd.toFixed(0));

console.log(fails ? 'FAILURES: ' + fails : 'migration checks passed');
process.exit(fails ? 1 : 0);
