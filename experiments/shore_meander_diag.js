// owns: two-shores meander diagnostic — centreline travel vs central-line and the shore drive chain
// edit for: scenes, step windows, metric keys

const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const SHOREFACES = require('../shore_faces.js');
global.SHOREFACES = SHOREFACES;
const SHORE = require('../shores.js');

// the per-step cut bookings each mode keeps: dn (geometric, central's migration input)
// and dw (visible volume / d·ds, the shore bank move input)
function cutLine(samples) {
	let n = 0, dnL = 0, dnR = 0, dwL = 0, dwR = 0, dnAsym = 0, dwAsym = 0, dSum = 0, wSum = 0;
	for (let i = 1; i < samples.length - 1; i++) {
		const s = samples[i];
		n++;
		dnL += Math.abs(s.dnL || 0);
		dnR += Math.abs(s.dnR || 0);
		dwL += Math.abs(s.dwL || 0);
		dwR += Math.abs(s.dwR || 0);
		dnAsym += Math.abs((s.dnL || 0) - (s.dnR || 0));
		dwAsym += Math.abs((s.dwL || 0) - (s.dwR || 0));
		dSum += s.d;
		wSum += s.w;
	}
	const f = (v) => (n ? v / n : 0).toExponential(1);
	return 'dnL=' + f(dnL) + ' dnR=' + f(dnR) +
		' dwL=' + f(dwL) + ' dwR=' + f(dwR) +
		' dnAsym=' + f(dnAsym) + ' dwAsym=' + f(dwAsym) +
		' d=' + (n ? dSum / n : 0).toFixed(3) +
		' w=' + (n ? wSum / n : 0).toFixed(2);
}

// the app's default and curved scenes: seed 7, noise 0.1, tilt 0.2, drop 0.2
function build(scene) {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	MAP.generate(map, 7, 0.1);
	const path = scene === 'curved'
		? BED.curvePath(map, 16, 120, 0.2)
		: BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND);
	BED.dig(map, path, RIVER.BAND);
	return { map, path };
}

function distanceToInitial(initial, x, y) {
	let best = Infinity;
	for (let i = 1; i < initial.length; i++) {
		const ax = initial[i - 1][0];
		const ay = initial[i - 1][1];
		const vx = initial[i][0] - ax;
		const vy = initial[i][1] - ay;
		const l2 = vx * vx + vy * vy;
		let t = l2 > 0 ? ((x - ax) * vx + (y - ay) * vy) / l2 : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const dx = x - (ax + vx * t);
		const dy = y - (ay + vy * t);
		const d = dx * dx + dy * dy;
		if (d < best) best = d;
	}
	return Math.sqrt(best);
}

function travelOf(samples, initial) {
	let sum = 0;
	for (const s of samples) sum += distanceToInitial(initial, s.x, s.y);
	return sum / samples.length;
}

function widthMean(samples) {
	let sum = 0;
	for (const s of samples) sum += s.w;
	return sum / samples.length;
}

// the shared drive chain, sampled on whatever samples the mode currently runs
function driveLine(samples) {
	let n = 0, speed = 0, kAbs = 0, kEff = 0, bend = 0, drive = 0;
	let satHigh = 0, blocked = 0, q0 = 0, dwAsym = 0;
	const gains = CURVE.bendGains(samples, WATER.gainScratch) || WATER.gainScratch;
	WATER.gainScratch = gains;
	for (let i = 1; i < samples.length - 1; i++) {
		const s = samples[i];
		const span = WATER.sectionLength(samples, i);
		const d = WATER.erosionDrives(s, i, samples, gains, 0.25, WATER.driveOut);
		n++;
		speed += s.speed;
		kAbs += Math.abs(s.kappa);
		kEff += Math.abs(d.kappa);
		bend += d.bendDrive;
		drive += d.driveL + d.driveR;
		if (LAW.saturation(s.load, span, s.q) >= 0.5) satHigh++;
		if (!(LAW.capacity(span, s.q) - s.load > 0)) blocked++;
		if (!(s.q > 0)) q0++;
		dwAsym += Math.abs((s.dwL || 0) - (s.dwR || 0));
	}
	const f = (v) => (n ? v / n : 0).toExponential(1);
	return 'n=' + n +
		' speed=' + (n ? speed / n : 0).toFixed(4) +
		' kappa=' + f(kAbs) +
		' kEff=' + f(kEff) +
		' bend=' + f(bend) +
		' drive=' + f(drive) +
		' satHigh=' + satHigh +
		' blocked=' + blocked +
		' q0=' + q0 +
		' dwAsym=' + (n ? dwAsym / n : 0).toExponential(1);
}

function runCentral(scene, steps, window_) {
	const { map, path } = build(scene);
	const river = { reaches: [RIVER.create(map, path).reaches[0]] };
	WATER.seedSediment(river, 0);
	WATER.ledgerStart(map, river);
	const initial = river.reaches[0].samples.map(s => [s.x, s.y]);
	let eroded = 0;
	let rejected = 0;
	for (let step = 1; step <= steps; step++) {
		WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
		eroded += WATER.riverResult.eroded;
		rejected += WATER.riverResult.rejected;
		if (step % window_ === 0) {
			const samples = river.reaches[0].samples;
			console.log(
				'scene=' + scene + ' mode=central win=' + step / window_ +
				' travel=' + travelOf(samples, initial).toFixed(3) +
				' wMean=' + widthMean(samples).toFixed(2) +
				' eroded=' + eroded.toFixed(3) +
				' rejected=' + rejected +
				' ' + driveLine(samples) + ' ' + cutLine(samples));
			eroded = 0;
			rejected = 0;
		}
	}
}

function runShores(scene, steps, window_) {
	const { map, path } = build(scene);
	const river = { reaches: [RIVER.create(map, path).reaches[0]] };
	SHORE.seed(river, 0);
	if (!SHORE.current) {
		console.log('scene=' + scene + ' mode=shores seed=dropped');
		return;
	}
	const initial = SHORE.current.reaches[0].samples.map(s => [s.x, s.y]);
	let eroded = 0;
	let deposited = 0;
	let rejected = 0;
	for (let step = 1; step <= steps; step++) {
		SHORE.step(map, 0.25, { recycle: false });
		eroded += SHORE.stepResult.eroded;
		deposited += SHORE.stepResult.deposited;
		rejected += SHORE.stepResult.rejected;
		if (step % window_ === 0) {
			const samples = SHORE.current.reaches[0].samples;
			console.log(
				'scene=' + scene + ' mode=shores win=' + step / window_ +
				' travel=' + travelOf(samples, initial).toFixed(3) +
				' wMean=' + widthMean(samples).toFixed(2) +
				' eroded=' + eroded.toFixed(3) +
				' deposited=' + deposited.toFixed(3) +
				' rejected=' + rejected +
				' ' + driveLine(samples) + ' ' + cutLine(samples));
			eroded = 0;
			deposited = 0;
			rejected = 0;
		}
	}
}

function main() {
	const scenes = process.argv[2] && process.argv[2] !== 'all'
		? [process.argv[2]]
		: ['default', 'curved'];
	const steps = Number(process.argv[3]) || 5000;
	const window_ = Number(process.argv[4]) || 1000;
	for (const scene of scenes) {
		runCentral(scene, steps, window_);
		runShores(scene, steps, window_);
	}
}

if (require.main === module) main();
