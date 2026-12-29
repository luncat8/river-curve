// owns: where width jumps along a reach and why — vol, span, slope and seed per station
// edit for: the reach to walk, the fields that explain a width step
// usage: node experiments/width_probe.js --wrapX --wrapY --steps=1400 --q=0.02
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

const map = MAP.create(num('depth', 0.05), 64, 128);
map.tilt = num('tilt', 0.2);
map.wrapX = flag('wrapX');
map.wrapY = flag('wrapY');
MAP.generate(map, num('seed', 7), num('noise', 0.1), num('noiseScale', 16));
const curve = BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND);
const river = RIVER.create(map, curve);
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
const q = num('q', 0.02);
for (const r of river.reaches) if (FLOWGRAPH.isSpring(r)) r.discharge = q;
WATER.amountStart(river);

const steps = num('steps', 3000);
const report = num('report', 3000);
for (let t = 0; t <= steps; t++) {
	if (t && t % report === 0) dump(t);
	for (const r of river.reaches) if (FLOWGRAPH.isSpring(r)) r.discharge = q;
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
}
dump(steps + 1);

function turn(S, i) {
	if (i <= 0 || i >= S.length - 1) return 0;
	const a = S[i - 1], b = S[i], c = S[i + 1];
	let d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
	while (d > Math.PI) d -= 2 * Math.PI;
	while (d < -Math.PI) d += 2 * Math.PI;
	return Math.abs(d) * 180 / Math.PI;
}

function dump(t) {
	console.log(`--- t=${t} reaches=${river.reaches.length} wrap=${river.reaches.length}`);
	for (let r = 0; r < river.reaches.length; r++) {
		const S = river.reaches[r].samples;
		const n = S.length;
		if (!n) continue;
		const ws = S.map(s => s.w);
		const dw = [];
		for (let i = 1; i < n; i++) dw.push([Math.abs(S[i].w - S[i - 1].w), i]);
		dw.sort((a, b) => b[0] - a[0]);
		const tn = [];
		for (let i = 1; i < n - 1; i++) tn.push([turn(S, i), i]);
		tn.sort((a, b) => b[0] - a[0]);
		const dsr = S.map((s, i) => [RIVER.sectionSpan(S, i), i]).sort((a, b) => a[0] - b[0]);
		console.log(`r${r} n=${n} w=[${Math.min(...ws).toFixed(2)},${Math.max(...ws).toFixed(2)}] vol=${S.reduce((s, x) => s + x.vol, 0).toFixed(3)} spring=${FLOWGRAPH.isSpring(river.reaches[r])} outlet=${FLOWGRAPH.isOutlet(river.reaches[r])} dock=${JSON.stringify(river.reaches[r].dock)}`);
		console.log('  w jumps: ' + dw.slice(0, 4).map(([d, i]) =>
			`i${i} Δ${d.toFixed(2)} ${S[i - 1].w.toFixed(2)}->${S[i].w.toFixed(2)} vol ${S[i - 1].vol.toFixed(3)}->${S[i].vol.toFixed(3)} span ${dsr.length ? RIVER.sectionSpan(S, i - 1).toFixed(2) : '?'}->${RIVER.sectionSpan(S, i).toFixed(2)} slope ${S[i].slope.toExponential(1)}/${S[i].slopeRef.toExponential(1)} bed ${S[i].bed.toFixed(2)}/${S[i - 1].bed.toFixed(2)}`).join('\n          '));
		console.log('  turns: ' + tn.slice(0, 4).map(([d, i]) =>
			`i${i} ${d.toFixed(0)}° w=${S[i].w.toFixed(2)} ds=${S[i].ds.toFixed(2)} joint=${!!S[i].joint} dry=${S[i].vol <= 0}`).join(', '));
		console.log('  min spans: ' + dsr.slice(0, 4).map(([v, i]) => `i${i} ${v.toFixed(2)}`).join(', '));
	}
	const rec = WATER.amountReconcile(river);
	console.log(`  amount stored=${WATER.storedVolume(river).toFixed(4)} exported=${WATER.amount.exported.toFixed(4)} residual=${rec.residual.toExponential(2)}`);
}
