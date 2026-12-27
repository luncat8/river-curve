// owns: long-run stall profile — what decays per window and how far edits land from the curve
// edit for: window size, metric list, scene constants
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP; global.LAW = LAW; global.CURVE = CURVE;
const BED = global.BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = require('../water.js');

LAW.ERODE_RATE = 0.05;
LAW.BEND_CURVATURE_SCALE = 0.3;
LAW.SOURCE_SEDIMENT = 0;
LAW.SEDIMENT_CAPACITY = 0.76;
const STEPS = Number(process.argv[2]) || 41390;
const WINDOW = 5000;

const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, 0.2);
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND));
const baseline = Float32Array.from(map.heights);
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
const samples = river.reaches[0].samples;
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

function snapshot() { return samples.map(s => [s.x, s.y]); }
function distance(previous) {
	let sum = 0;
	for (const s of samples) {
		let best = Infinity;
		for (let i = 1; i < previous.length; i++) {
			const a = previous[i - 1], b = previous[i];
			const dx = b[0] - a[0], dy = b[1] - a[1];
			const l2 = dx * dx + dy * dy;
			const t = Math.max(0, Math.min(1, l2 > 0 ? ((s.x - a[0]) * dx + (s.y - a[1]) * dy) / l2 : 0));
			best = Math.min(best, Math.hypot(s.x - a[0] - t * dx, s.y - a[1] - t * dy));
		}
		sum += best;
	}
	return sum / samples.length;
}

let previous = snapshot();
let prevLedger = { eroded: 0, deposited: 0, exported: 0 };
const rows = [];
for (let i = 0; i < STEPS; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	if ((i + 1) % WINDOW === 0 || i === STEPS - 1) {
		RIVER.refresh(map, river.reaches[0]);
		LAW.updateReach(river.reaches[0]);
		const L = WATER.ledger;
		const spans = samples.map((s, k) => WATER.sectionLength(samples, k));
		const sat = samples.map((s, k) => LAW.saturation(s.load, spans[k]));
		let asym = 0;
		let costL = 0, costR = 0;
		for (const s of samples) {
			asym += Math.abs(s.dnL - s.dnR) * 0.5;
			for (let k = 0; k < s.fpOutL.n; k++) costL += MAP.advanceCost(map, s.fpOutL.cells[k], s.wl, s.fpOutL.cov[k]);
			for (let k = 0; k < s.fpOutR.n; k++) costR += MAP.advanceCost(map, s.fpOutR.cells[k], s.wl, s.fpOutR.cov[k]);
		}
		rows.push({
			step: i + 1,
			travel: distance(previous),
			eroded: L.eroded - prevLedger.eroded,
			deposited: L.deposited - prevLedger.deposited,
			exported: L.exported - prevLedger.exported,
			satMean: mean(sat),
			satMax: Math.max(...sat),
			satAbove9: sat.filter(v => v > 0.9).length,
			speedMean: mean(samples.map(s => s.speed)),
			head: samples[0].wl - samples[samples.length - 1].wl,
			wMean: mean(samples.map(s => s.w)),
			wMax: Math.max(...samples.map(s => s.w)),
			kappaMax: Math.max(...samples.map(s => Math.abs(s.kappa))),
			asym,
			costL: costL / samples.length,
			costR: costR / samples.length,
			loadTotal: samples.reduce((a, s) => a + s.load, 0),
			qZero: samples.filter(s => !(s.q > 0)).length,
		});
		previous = snapshot();
		prevLedger = { eroded: L.eroded, deposited: L.deposited, exported: L.exported };
	}
}
console.log(rows.map(r => JSON.stringify(r)).join('\n'));

// final-state edit locality: which cells changed vs the initial terrain, and how far from the curve
let changed = 0;
let far = 0;
let maxDist = 0;
const distHist = new Array(12).fill(0);
let hills = 0;
let maxRise = 0;
for (let y = 0; y < map.ny; y++) {
	for (let x = 0; x < map.nx; x++) {
		const i = x + y * map.nx;
		const dh = map.heights[i] - baseline[i];
		if (Math.abs(dh) < 1e-9) continue;
		changed++;
		if (dh > maxRise) maxRise = dh;
		let best = Infinity;
		for (const s of samples) best = Math.min(best, Math.hypot(s.x - x, s.y - y));
		const bin = Math.min(11, Math.floor(best));
		distHist[bin]++;
		if (best > maxDist) maxDist = best;
		if (best > 2.5) far++;
		// local hill: higher than all 4 raw neighbors by a visible margin
		const h = map.heights[i];
		let up = false;
		if (x > 0 && h > map.heights[i - 1] + 0.01) up = true;
		if (x < map.nx - 1 && h > map.heights[i + 1] + 0.01) up = true;
		if (y > 0 && h > map.heights[i - map.nx] + 0.01) up = true;
		if (y < map.ny - 1 && h > map.heights[i + map.nx] + 0.01) up = true;
		if (up && dh > 0.01) hills++;
	}
}
console.log(JSON.stringify({ changed, far, maxDist: +maxDist.toFixed(2), distHist, hills, maxRise: +maxRise.toFixed(4) }));
