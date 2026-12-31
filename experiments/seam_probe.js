// owns: the station table across one junction — span, vol, q, width, slope of the parties
// edit for: which seam to look at, the station fields to print
// usage: node experiments/seam_probe.js --wrapX --wrapY --steps=1200 --q=0.02 --head=2 --tail=2
const MAP = require('../map.js');
const LAW = require('../law.js');
global.MAP = MAP; global.LAW = LAW;
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = require('../water.js'); global.WATER = WATER;

const argv = process.argv.slice(2);
const flag = (n) => argv.includes('--' + n);
const num = (n, d) => { const a = argv.find((s) => s.startsWith('--' + n + '=')); return a ? parseFloat(a.split('=')[1]) : d; };

const map = MAP.create(0.05, 64, 128);
map.tilt = num('tilt', 0.2);
map.wrapX = flag('wrapX');
map.wrapY = flag('wrapY');
MAP.generate(map, num('seed', 7), num('noise', 0.1), num('noiseScale', 16));
const curve = BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND);
const river = RIVER.create(map, curve);
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
const q = num('q', 0.02);
const trib = flag('trib');
let tribDone = false;
const steps = num('steps', 3000);
for (let t = 0; t <= steps; t++) {
	for (const r of river.reaches) if (FLOWGRAPH.isSpring(r)) r.discharge = q;
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	if (trib && !tribDone && t === num('tribAt', 100)) {
		tribDone = true;
		const path = BED.curvePath(map, tribPts());
		RIVER.create(map, path);
	}
}
function tribPts() {
	const y0 = num('tribY', 60);
	const pts = [];
	for (let x = 4; x <= map.nx - 4; x += 2) pts.push({ x, y: y0 });
	return pts;
}
for (let r = 0; r < river.reaches.length; r++) {
	const S = river.reaches[r].samples;
	console.log(`r${r} n=${S.length} spring=${FLOWGRAPH.isSpring(river.reaches[r])} outlet=${FLOWGRAPH.isOutlet(river.reaches[r])} dock=${JSON.stringify(river.reaches[r].dock)} ringAt=${river.reaches[r].ringAt ? 'x' + river.reaches[r].ringAt.x.toFixed(1) + ' y' + river.reaches[r].ringAt.y.toFixed(1) : '-'}`);
	const rows = [];
	const H = num('head', 6), T = num('tail', 6);
	for (let i = 0; i < S.length; i++) {
		if (S.length > H + T + 2 && i >= H && i < S.length - T) continue;
		const s = S[i];
		rows.push(`${String(i).padStart(3)} x${s.x.toFixed(1).padStart(6)} y${s.y.toFixed(1).padStart(7)} lap${(s.shift || 0)} ds=${s.ds.toFixed(2)} span=${RIVER.sectionSpan(S, i).toFixed(2)} vol=${s.vol.toFixed(4)} q=${s.q.toFixed(4)} qb=${(s.qBase || 0).toFixed(4)} w=${s.w.toFixed(2)} bed=${s.bed.toFixed(2)} wR=${s.wRef.toFixed(2)} sl=${s.slope.toExponential(1)} sr=${s.slopeRef.toExponential(1)} d=${s.d.toFixed(3)} j=${s.joint ? 1 : 0}`);
	}
	console.log(rows.join('\n'));
}
console.log('stored', WATER.storedVolume(river).toFixed(4), 'exported', WATER.amount.exported.toFixed(4), 'residual', WATER.amountReconcile(river).residual.toExponential(2));
