// owns: pulse scenario measurements — source Q off/on/off on a wrapping map
// edit for: phase lengths, probe keys, scene size
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP; global.LAW = LAW; global.CURVE = CURVE;
const BED = global.BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const hit = args.find(a => a.startsWith(`--${name}=`));
	return hit ? hit.split('=')[1] : dflt;
};
const wrapX = opt('wrapx', '1') === '1';
const wrapY = opt('wrapy', '1') === '1';
const qmax = Number(opt('qmax', '0.08'));
const onSteps = Number(opt('on', '240'));
const offSteps = Number(opt('off', '3000'));
const quiet = Number(opt('quiet', '1000'));
const tilt = Number(opt('tilt', '0.2'));

const map = MAP.create(0.05, 64, 128);
map.tilt = tilt;
map.wrapX = wrapX;
map.wrapY = wrapY;
MAP.generate(map, 7, 0.1, 16);
const sourceRow = Math.round((map.ny - 1) * (tilt < 0 ? 0.8 : 0.2));
const path = BED.generate(map, map.nx >> 1, sourceRow, RIVER.BAND);
const river = RIVER.create(map, path);
WATER.seedSediment(river);
WATER.ledgerStart(map, river);

const spring = () => river.reaches.find(r => FLOWGRAPH.isSpring(r));

function water() {
	const sum = { stor: 0, flux: 0, wet: 0, len: 0, maxW: 0, maxQ: 0, stations: 0 };
	for (const reach of river.reaches) {
		const s = reach.samples;
		for (let i = 0; i < s.length; i++) {
			const st = s[i];
			const ds = WATER.sectionLength(s, i);
			const q = st.qBase >= 0 ? st.qBase : st.q;
			sum.stor += st.vol || 0;
			sum.flux += Math.max(0, q) * ds;
			sum.len += ds;
			if (q > 1e-6) sum.wet += ds;
			if (st.w > sum.maxW) sum.maxW = st.w;
			if (q > sum.maxQ) sum.maxQ = q;
			sum.stations++;
		}
	}
	return sum;
}

function laps() {
	let lo = Infinity, hi = -Infinity;
	for (const reach of river.reaches) {
		for (const s of reach.samples) {
			if (s.y < lo) lo = s.y;
			if (s.y > hi) hi = s.y;
		}
	}
	return { lo, hi, laps: MAP.lapOf(map, hi) - MAP.lapOf(map, lo) };
}

function line(tag, step) {
	const w = water();
	const l = laps();
	const rec = WATER.ledgerReconcile(map, river);
	const amt = WATER.amountReconcile(river);
	const springHot = spring();
	return `t=${step} ${tag} reaches=${river.reaches.length} st=${w.stations} wt=${w.wet.toFixed(2)} len=${w.len.toFixed(1)} stor=${w.stor.toFixed(4)} flux=${w.flux.toFixed(5)} maxW=${w.maxW.toFixed(2)} maxQ=${w.maxQ.toFixed(4)} gTot=${FLOWGRAPH.total.toFixed(5)} gLost=${FLOWGRAPH.lost.toFixed(4)} springQ=${springHot ? springHot.discharge.toFixed(4) : 'none'} y=[${l.lo.toFixed(1)},${l.hi.toFixed(1)}] lap=${l.laps} span=[${MAP.lapOf(map, l.lo)},${MAP.lapOf(map, l.hi)}] massRes=${rec.residual.toExponential(2)} edgeX=${rec.exported.toFixed(4)} amtRes=${amt.residual.toExponential(2)} amtIn=${amt.spring.toFixed(3)} amtOut=${amt.exported.toFixed(3)} amtHeld=${amt.held.toFixed(3)}`
}

function setQ(v) {
	const target = spring();
	if (!target) {
		console.log(`setQ(${v}) found no spring`);
		return;
	}
	RIVER.setReachQ(map, target, v);
}

setQ(0);
console.log(line('boot-q0', 0));
let step = 0;
for (let i = 0; i < 200; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	step++;
}
console.log(line('settled-q0', step));
setQ(qmax);
for (let i = 0; i < onSteps; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	step++;
	if ((i + 1) % quiet === 0) console.log(line('on', step));
}
console.log(line('off-start', step));
setQ(0);
for (let i = 0; i < offSteps; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	step++;
	if ((i + 1) % quiet === 0) console.log(line('off', step));
}
const profile = river.reaches.map((r, ri) => {
	let qmax2 = 0, wmax = 0, qsum = 0;
	for (const s of r.samples) {
		const q = s.qBase >= 0 ? s.qBase : s.q;
		if (q > qmax2) qmax2 = q;
		if (s.w > wmax) wmax = s.w;
		qsum += q;
	}
	return `#${ri} n=${r.samples.length} spring=${FLOWGRAPH.isSpring(r)} closed=${!!r.closed} dock=${!!r.dock} qMax=${qmax2.toFixed(4)} wMax=${wmax.toFixed(2)}`;
});
console.log(profile.join('\n'));
