// owns: storyboard of the source pulse on a wrapping map — folded plan view, one frame per phase
// edit for: phase timing, frame count, what a frame shows (width or discharge)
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
const out = opt('out', 'pulse.png');
const onSteps = Number(opt('on', '600'));
const offSteps = Number(opt('off', '2400'));
const frames = Number(opt('frames', '8'));
const tilt = Number(opt('tilt', '0.2'));

const { writePNG } = require('./png.js');

const map = MAP.create(0.05, 64, 128);
map.tilt = tilt;
map.wrapX = true;
map.wrapY = true;
MAP.generate(map, 7, 0.1, 16);
// the source sits at the uphill end of the ramp, so a negative tilt starts at the bottom
const sourceRow = Math.round((map.ny - 1) * (tilt < 0 ? 0.8 : 0.2));
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, sourceRow, RIVER.BAND));
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
const spring = () => river.reaches.find(r => FLOWGRAPH.isSpring(r));
const setQ = v => {
	const t = spring();
	if (t) RIVER.setReachQ(map, t, v);
};

const scale = 3;
const W = map.nx * scale;
const H = map.ny * scale;
const pad = 4;
const cols = 4;
const rows = Math.ceil(frames / cols);
const sheet = Buffer.alloc((W * cols + pad * (cols - 1)) * (H * rows + pad * (rows - 1)) * 4);
const sw = W * cols + pad * (cols - 1);
const sh = H * rows + pad * (rows - 1);
for (let i = 0; i < sw * sh; i++) {
	sheet[i * 4] = 6;
	sheet[i * 4 + 1] = 9;
	sheet[i * 4 + 2] = 12;
	sheet[i * 4 + 3] = 255;
}

const title = Buffer.from(' ');

function frame(index, tag) {
	const ox = (index % cols) * (W + pad);
	const oy = Math.floor(index / cols) * (H + pad);
	const put = (px, py, r, g, b) => {
		if (px < 0 || py < 0 || px >= W || py >= H) return;
		const x = ox + px;
		const y = oy + py;
		const p = (y * sw + x) * 4;
		sheet[p] = r;
		sheet[p + 1] = g;
		sheet[p + 2] = b;
	};
	for (let y = 0; y < map.ny; y++) {
		for (let x = 0; x < map.nx; x++) {
			const v = Math.max(0, Math.min(1, (map.heights[x + y * map.nx] + 0.2) / 0.55));
			const g = 18 + v * 30;
			for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) put(x * scale + dx, y * scale + dy, g, g + 3, g + 5);
		}
	}
	// water: a band of the station's width, coloured by discharge; folded home on wrapped axes
	for (const reach of river.reaches) {
		const s = reach.samples;
		for (let i = 0; i < s.length; i++) {
			const st = s[i];
			const q = st.qBase >= 0 ? st.qBase : st.q;
			const wet = q > 1e-5;
			const half = Math.max(0.3, st.w * 0.5);
			const cx = MAP.mod(st.x, map.nx);
			const cy = MAP.mod(st.y, map.ny);
			const nx = st.nx || 0;
			const ny = st.ny || 1;
			const steps = Math.ceil(half * 2 * scale);
			const t = Math.max(0, Math.min(1, q / 0.08));
			const r = wet ? 30 + 220 * t : 40;
			const g = wet ? 110 + 120 * t : 46;
			const b = wet ? 200 - 60 * t : 54;
			for (let k = 0; k <= steps; k++) {
				const o = -half + (k / steps) * half * 2;
				const px = Math.round((cx + nx * o) * scale);
				const py = Math.round((cy + ny * o) * scale);
				put(px, py, r, g, b);
				put(px + 1, py, r, g, b);
			}
		}
	}
	console.log(`${tag} frame=${index} reaches=${river.reaches.length} st=${river.reaches.reduce((n, r) => n + r.samples.length, 0)}`);
}

frame(0, 'boot');
let step = 0;
setQ(0);
for (let i = 0; i < 200; i++) { WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false }); step++; }
frame(1, `q0 t=${step}`);
setQ(0.08);
const onPer = Math.max(1, Math.round(onSteps / 2));
for (let i = 0; i < onSteps; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	step++;
	if ((i + 1) % onPer === 0) frame(2 + Math.floor((i + 1) / onPer) - 1, `on t=${step}`);
}
setQ(0);
const offPer = Math.max(1, Math.round(offSteps / (frames - 4)));
for (let i = 0; i < offSteps; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	step++;
	if ((i + 1) % offPer === 0) frame(4 + Math.floor((i + 1) / offPer) - 1, `off t=${step}`);
}
writePNG(out, sw, sh, sheet);
console.log('out=' + out);
