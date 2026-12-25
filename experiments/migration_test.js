// owns: centerline migration fixtures — lag/elastic gain, displacement smoothing, remap conservation
// edit for: moving-sine translation, seed strength, arc remap cases

const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');

const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// curvature lag is causal downstream: a single positive pulse's lagged peak sits downstream of the raw peak
const bend = [];
for (let i = 0; i < 60; i++) bend.push({ kappa: i > 20 && i < 40 ? Math.sin((i - 20) / 20 * Math.PI) : 0, ds: 2, w: 6 });
CURVE.lagCurvature(bend);
let peak = 0;
let lagPeak = 0;
for (let i = 1; i < bend.length; i++) {
	if (bend[i].kappa > bend[peak].kappa) peak = i;
	if (bend[i].kappaLag > bend[lagPeak].kappaLag) lagPeak = i;
}
assert.ok(lagPeak > peak, `lag peak ${lagPeak} sits downstream of raw ${peak}`);
assert.ok(bend.every(s => Number.isFinite(s.kappaLag)), 'lagged curvature finite');
assert.equal(bend[0].kappaLag, bend[0].kappa, 'a zero-length first interval passes raw curvature through');

// Elastic gain is 1 on straight runs and decreases smoothly with accumulated turn without reaching zero.
const straight = [];
for (let i = 0; i < 10; i++) straight.push({ kappa: 0, ds: 4 });
const gStraight = CURVE.bendGains(straight, new Float32Array(10));
assert.ok(gStraight[0] === 1 && gStraight[9] === 1, 'straight run keeps full gain');
const gains = new Float32Array(32);
const mk = kappa => {
	const arr = [];
	for (let i = 0; i < 20; i++) arr.push({ kappa, ds: 4 });
 return arr;
};
const gLoose = CURVE.bendGains(mk(0.001), gains).slice();
assert.ok(gLoose[5] > 0.9 && gLoose[5] <= 1, 'loose bend keeps nearly full gain');
const gTight = CURVE.bendGains(mk(0.1), gains).slice();
assert.ok(gTight[5] > 0 && gTight[5] < gLoose[5], 'tight bends are resisted but still move');
const gPast = CURVE.bendGains(mk(0.5), gains).slice();
assert.ok(gPast[5] > 0 && gPast[5] < gTight[5], 'very tight bends retain a small nonzero response');
// taper never recovers: gain decreases monotonically as the run turn grows past the reference
let prev = 1;
for (const kappa of [0.002, 0.01, 0.04, 0.08, 0.2]) {
	const g = CURVE.bendGains(mk(kappa), gains)[5];
	assert.ok(g <= prev + 1e-9, 'gain never recovers as the bend tightens');
	prev = g;
}

// displacement smoothing: 2 convex passes keep an impulse's sign and hold the endpoints
const disp = Float64Array.from([0, 0, 0, 1, 0, 0, 0]);
WATER.smoothDisplacement(disp, disp.length);
WATER.smoothDisplacement(disp, disp.length);
assert.ok(disp[3] > 0 && disp[2] > 0 && disp[4] > 0, 'smoothing spreads the impulse with its sign');
assert.equal(disp[0], 0, 'left endpoint held');
assert.equal(disp[6], 0, 'right endpoint held');
close(disp.reduce((a, b) => a + b, 0), 1, 'convex weights preserve the sum', 1e-12);

// arc remap conserves section mass when stations are added, removed or shifted
const makeReach = (count, spacing) => {
	const samples = [];
	for (let i = 0; i < count; i++) {
		const x = 60 + Math.sin(i / 5) * 3;
		const y = i * spacing;
		const s = RIVER.section(x, y);
		s.ds = spacing;
		s.load = i === 3 ? 1.25 : i === count - 2 ? 0.75 : i === 0 ? 0.5 : 0;
		samples.push(s);
	}
	return samples;
};
let samples = makeReach(30, 4);
let before = RIVER.massOf(samples);
RIVER.remesh(samples);
close(RIVER.massOf(samples), before, 'spacing repair is a no-op at normal spacing', 1e-12);
// stretch the reach: longer spans gain midpoints, same mass
for (const s of samples) s.y *= 1.7;
before = RIVER.massOf(samples);
const nBefore = samples.length;
RIVER.remesh(samples);
assert.ok(samples.length > nBefore, 'stretched reach gains stations');
close(RIVER.massOf(samples), before, 'remesh preserves sum when stretched', 1e-12);
// compress: short spans fold stations away — the survivors keep their exact positions,
// mass is conserved and the span lands back inside the spacing band
for (const s of samples) s.y *= 0.5;
before = RIVER.massOf(samples);
const nMid = samples.length;
const survivors = new Set(samples.map(s => s.x + ',' + s.y));
RIVER.remesh(samples);
assert.ok(samples.length < nMid, `compressed reach folds stations back (${samples.length} of ${nMid})`);
close(RIVER.massOf(samples), before, 'remesh preserves sum when compressed', 1e-12);
assert.ok(samples.every(s => survivors.has(s.x + ',' + s.y)), 'folding never moves a surviving station');
const loBand = RIVER.SAMPLE_SPACING * 0.5;
const hiBand = RIVER.SAMPLE_SPACING * 1.5;
for (let i = 1; i < samples.length; i++) {
	const d = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
	assert.ok(d >= loBand - 1e-9 && d <= hiBand + 1e-9, `folded span ${d} inside the band`);
}
// a single loaded station survives subdivision without vanishing
samples = makeReach(12, 4);
for (const s of samples) { s.load = 0; s.y *= 1.7; }
samples[5].load = 0.37;
before = RIVER.massOf(samples);
RIVER.remesh(samples);
close(RIVER.massOf(samples), before, 'sparse load is preserved across remesh', 1e-12);

// moving-sine fixture: a sinusoidal bend in clear water with elastic gain below the stall must translate
// downstream. Signed shift comes from cross-correlating the detrended x(y) profile over a fixed y grid.
const map = MAP.create(0.05);
MAP.generate(map, 7, 0);
map.tilt = 0.05;
const Y0 = 12;
const DY = 2;
const COUNT = 96;
const seedSine = amplitude => {
	const samples = [];
	for (let i = 0; i < COUNT; i++) {
		const y = Y0 + i * DY;
		const x = 64 + amplitude * Math.sin(2 * Math.PI * y / 140);
		const s = RIVER.section(x, y);
		s.ds = DY;
		s.d = 0.05;
		s.q = 0.02;
		s.w = 8;
		s.wRef = 8;
		s.speed = LAW.speed(s.q, s.w, s.d);
		samples.push(s);
	}
	const reach = { samples, roughness: RIVER.ROUGHNESS, discharge: 0.02 };
	RIVER.updateWaterline(map, samples);
	RIVER.updateSlopes(samples);
	CURVE.measureSpacing(samples);
	CURVE.updateNormals(samples);
	RIVER.buildFootprints(map, reach);
	CURVE.updateCurvature(samples);
	return reach;
};
// x(y) on a fixed y grid, interpolated along the reach arc (detrended against the straight baseline x=64)
function profile(reach) {
	const s = reach.samples;
	let j = 0;
	const out = [];
	for (let y = Y0; y <= Y0 + (COUNT - 1) * DY; y += DY) {
		while (j < s.length - 2 && s[j + 1].y < y) j++;
		const a = s[j];
		const b = s[Math.min(j + 1, s.length - 1)];
		const span = b.y - a.y;
		const t = span !== 0 ? Math.min(1, Math.max(0, (y - a.y) / span)) : 0;
		out.push(a.x + (b.x - a.x) * t - 64);
	}
	return out;
}
// signed shift in grid cells: positive means the final shape moved downstream (higher y)
function shiftOf(before, after) {
	let bestLag = 0;
	let best = -Infinity;
	for (let lag = -14; lag <= 14; lag++) {
		let corr = 0;
		let count = 0;
		for (let i = 0; i < before.length; i++) {
			const j = i + lag;
			if (j < 0 || j >= after.length) continue;
			corr += before[i] * after[j];
			count++;
		}
		corr /= count || 1;
		if (corr > best) {
			best = corr;
			bestLag = lag;
		}
	}
	return bestLag;
}
function migrate(reach, steps) {
	let gains = new Float32Array(reach.samples.length);
	for (let step = 0; step < steps; step++) {
		for (const s of reach.samples) {
			s.dnL = 0;
			s.dnR = 0;
		}
		RIVER.updateWaterline(map, reach.samples);
		RIVER.updateSlopes(reach.samples);
		CURVE.updateCurvature(reach.samples);
		CURVE.lagCurvature(reach.samples);
		gains = CURVE.bendGains(reach.samples, gains);
		for (let i = 0; i < reach.samples.length; i++) {
			const sample = reach.samples[i];
			const kappa = sample.kappaLag * gains[i];
			if (!(Math.abs(kappa) > 0)) continue;
			const fp = kappa < 0 ? sample.fpOutL : sample.fpOutR;
			const result = WATER.erodeSection(map, fp, sample.wl, kappa, sample.speed, WATER.DN_MAX, 4, undefined, sample);
			if (result.dn > 0) {
				if (kappa < 0) sample.dnL += result.dn;
				else sample.dnR += result.dn;
			}
		}
		WATER.applyWidth(reach);
		WATER.migrateReach(reach);
	}
	return reach;
}
const baselineErodeRate = LAW.ERODE_RATE;
LAW.ERODE_RATE = 8;
const strong = seedSine(10);
const strongStart = profile(strong);
migrate(strong, 120);
const strongEnd = profile(strong);
const strongShift = shiftOf(strongStart, strongEnd);
assert.ok(strongShift > 0, `strong seed translates downstream (lag ${strongShift} cells)`);
let strongAmp = 0;
for (const v of strongStart) strongAmp = Math.max(strongAmp, Math.abs(v));
let strongAmpEnd = 0;
for (const v of strongEnd) strongAmpEnd = Math.max(strongAmpEnd, Math.abs(v));
assert.ok(strongAmpEnd > 0.7 * strongAmp, 'the strong bend keeps its amplitude while migrating');

const weak = seedSine(0.6);
const weakStart = profile(weak);
migrate(weak, 120);
const weakEnd = profile(weak);
let weakMove = 0;
for (let i = 0; i < weakStart.length; i++) weakMove = Math.max(weakMove, Math.abs(weakEnd[i] - weakStart[i]));
let strongMove = 0;
for (let i = 0; i < strongStart.length; i++) strongMove = Math.max(strongMove, Math.abs(strongEnd[i] - strongStart[i]));
assert.ok(strongMove > weakMove, `strong seed moves more than weak (${strongMove.toFixed(3)} vs ${weakMove.toFixed(3)})`);
LAW.ERODE_RATE = baselineErodeRate;

// a zero-width section is safe and retains its curve and history through migration
const zmap = MAP.create(0.05);
MAP.generate(zmap, 7, 0);
zmap.tilt = 0.05;
const zeroReach = seedSine(8);
for (const s of zeroReach.samples) {
	s.w = 0;
	s.wRef = 0;
	s.load = 0.25;
}
for (const s of zeroReach.samples) {
	s.dnL = 0.01;
	s.dnR = -0.01;
}
const zeroTotal = RIVER.massOf(zeroReach.samples);
WATER.migrateReach(zeroReach);
assert.ok(zeroReach.samples.every(s => Number.isFinite(s.x) && Number.isFinite(s.y)), 'zero-width migration stays finite');
close(RIVER.massOf(zeroReach.samples), zeroTotal, 'zero-width remap keeps exact load', 1e-10);

console.log('migration_fixtures=pass');
