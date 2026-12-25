// owns: scratch diagnosis for subdivide smoothness, path loss and flow after connections
// edit for: diagnosis scenarios only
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
const BED = require('../bed.js');

const steps = Number(process.argv[2] || 20000);
const noise = Number(process.argv[3] || 0.1);
const scene = process.argv[4] || 'default';

const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, noise);
let path;
if (scene === 'curved') {
	path = BED.curvePath(map, 16, 120, 0.2);
	BED.dig(map, path, RIVER.BAND);
} else {
	path = BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND);
}
const river = RIVER.create(map, path);
WATER.seedSediment(river, LAW.SOURCE_SEDIMENT);
WATER.ledgerStart(map, river);

const length = s => {
	let L = 0;
	for (let i = 1; i < s.length; i++) L += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
	return L;
};

// turn angle between consecutive segments in degrees, plus zigzag (second difference of heading)
const smoothness = samples => {
	let maxTurn = 0;
	let sumAbs = 0;
	let zig = 0;
	let n = 0;
	let prevHeading = null;
	for (let i = 1; i < samples.length; i++) {
		const th = Math.atan2(samples[i].y - samples[i - 1].y, samples[i].x - samples[i - 1].x);
		if (prevHeading !== null) {
			let d = th - prevHeading;
			while (d > Math.PI) d -= 2 * Math.PI;
			while (d < -Math.PI) d += 2 * Math.PI;
			const deg = Math.abs(d) * 180 / Math.PI;
			sumAbs += deg;
			if (deg > maxTurn) maxTurn = deg;
			n++;
		}
		prevHeading = th;
	}
	// zigzag: |turn[i+1] - turn[i]| where turn is signed heading change
	const turns = [];
	for (let i = 1; i < samples.length; i++) {
		const th = Math.atan2(samples[i].y - samples[i - 1].y, samples[i].x - samples[i - 1].x);
		if (turns.length) {
			let d = th - turns[turns.length - 1].t;
			while (d > Math.PI) d -= 2 * Math.PI;
			while (d < -Math.PI) d += 2 * Math.PI;
			turns.push({ t: th, d });
		} else turns.push({ t: th, d: 0 });
	}
	for (let i = 2; i < turns.length; i++) zig += Math.abs(turns[i].d - turns[i - 1].d) * 180 / Math.PI;
	return { maxTurn, meanTurn: n ? sumAbs / n : 0, zig: turns.length > 2 ? zig / (turns.length - 2) : 0 };
};

const report = tag => {
	const main = river.reaches[0];
	const sm = smoothness(main.samples);
	let closed = 0;
	let closedLen = 0;
	let totalLen = 0;
	let stations = 0;
	for (const r of river.reaches) {
		totalLen += length(r.samples);
		stations += r.samples.length;
		if (r.closed) {
			closed++;
			closedLen += length(r.samples);
		}
	}
	let dry = 0;
	for (const s of main.samples) if (!(s.q > 0) || !(s.speed > 0)) dry++;
	const rec = WATER.ledgerReconcile(map, river);
	const st = RIVER.topoStats;
	let remMax = 0;
	let remPts = 0;
	if (river.remnants) {
		for (const r of river.remnants) {
			remPts += r.samples.length;
			if (r.samples.length > remMax) remMax = r.samples.length;
		}
	}
	console.log([
		tag,
		'reaches=' + river.reaches.length,
		'closed=' + closed,
		'remnants=' + (river.remnants ? river.remnants.length : 0),
		'remPts=' + remPts,
		'remMax=' + remMax,
		'topo(w/x/xr/cl/dt/ab/cap/sk)=' + [st.weld, st.cross, st.crossReach, st.clean, st.detach, st.absorb, st.cap, st.skip].join('/'),
		'mainN=' + main.samples.length,
		'mainLen=' + length(main.samples).toFixed(1),
		'totalLen=' + totalLen.toFixed(1),
		'closedLen=' + closedLen.toFixed(1),
		'stations=' + stations,
		'dryMain=' + dry,
		'maxTurn=' + sm.maxTurn.toFixed(1),
		'meanTurn=' + sm.meanTurn.toFixed(2),
		'zig=' + sm.zig.toFixed(2),
		'drift=' + rec.drift.toExponential(1),
		'eroded=' + rec.eroded.toFixed(2),
	].join(' '));
};

report('step=0');
for (let i = 1; i <= steps; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	if (i % Math.max(1, Math.round(steps / 10)) === 0) report('step=' + i);
}
