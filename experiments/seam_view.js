// owns: an ASCII raster of the drawn bank ribbon and centerline — what the canvas sees
// edit for: the rasterizer, the scene flags, which stations are stamped
// usage: node experiments/seam_view.js --wrapX --wrapY --steps=1400 --q=0.02 --head=6 --tail=8
const MAP = require('../map.js');
const LAW = require('../law.js');
global.MAP = MAP; global.LAW = LAW;
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = require('../water.js'); global.WATER = WATER;
const RENDER = require('../render.js'); global.RENDER = RENDER;

const argv = process.argv.slice(2);
const flag = n => argv.includes(n);
const num = (n, d) => { const h = argv.find(a => a.startsWith(n + '=')); return h ? Number(h.split('=')[1]) : d; };

const map = MAP.create(0.05, 64, 128);
map.tilt = num('--tilt', 0.2);
map.wrapX = flag('--wrapX');
map.wrapY = flag('--wrapY');
MAP.generate(map, 7, 0.1, 16);
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND));
WATER.seedSediment(river, LAW.SOURCE_SEDIMENT);
WATER.ledgerStart(map, river);
const spring = () => river.reaches.find(r => FLOWGRAPH.isSpring(r));
RIVER.setReachQ(map, spring(), num('--q', 0.02));

// optional second reach crossing the first (a "new river" dug to meet it)
if (flag('--trib')) {
	const cells = [];
	const y0 = num('--tribY0', 60), y1 = num('--tribY1', 90), x0 = num('--tribX0', 8), x1 = num('--tribX1', 56);
	for (let y = y0; y <= y1; y++) cells.push(x0 + y * map.nx);
	for (let x = x0; x <= x1; x++) cells.push(x + y1 * map.nx);
	BED.dig(map, Int32Array.from(cells), RIVER.BAND);
	const trib = RIVER.create(map, Int32Array.from(cells)).reaches[0];
	trib.discharge = num('--tribQ', 0.04);
	RIVER.setReachQ(map, trib, trib.discharge);
	river.reaches.push(trib);
}

const steps = num('--steps', 0);
for (let t = 0; t < steps; t++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);

const nx = map.nx, ny = map.ny;
const grid = new Array(nx * ny).fill('.');
const foldX = x => map.wrapX ? ((x % nx) + nx) % nx : x;
const foldY = y => map.wrapY ? ((y % ny) + ny) % ny : y;
// rasterize bank ribbon quads (same offsets as RENDER.computeBanks)
for (let r = 0; r < river.reaches.length; r++) {
	const sm = river.reaches[r].samples;
	if (sm.length < 2) continue;
	const ws = 1;
	RENDER.computeBanks(sm, (i) => sm[i].w || 1, ws, sm.length);
	const px = [], py = [];
	for (let i = 0; i < sm.length; i++) {
		px.push([RENDER.bankLX[i], RENDER.bankRX[i]]);
		py.push([RENDER.bankLY[i], RENDER.bankRY[i]]);
	}
	// stamp the ribbon by marching the two bank polylines: a quad fill test goes hollow on a
	// mitred bowtie, which is exactly the frame the eye reads as a fold
	const stamp = (ax, ay, bx, by) => {
		const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
		for (let k = 0; k <= steps; k++) {
			const t = k / steps;
			const x = ax + (bx - ax) * t;
			const y = ay + (by - ay) * t;
			const cx = Math.round(foldX(x));
			const cy = Math.round(foldY(y));
			if (cx >= 0 && cx < nx && cy >= 0 && cy < ny) grid[cx + cy * nx] = '#';
		}
	};
	for (let j = 0; j < sm.length - 1; j++) {
		// the drawn quad, swept: bank polylines plus a cross-section every half cell
		const sub = Math.max(1, Math.ceil(Math.hypot(sm[j + 1].x - sm[j].x, sm[j + 1].y - sm[j].y) * 2));
		for (let k = 0; k <= sub; k++) {
			const t = k / sub;
			const l0 = px[j][0] + (px[j + 1][0] - px[j][0]) * t;
			const l1 = py[j][0] + (py[j + 1][0] - py[j][0]) * t;
			const r0 = px[j][1] + (px[j + 1][1] - px[j][1]) * t;
			const r1 = py[j][1] + (py[j + 1][1] - py[j][1]) * t;
			stamp(l0, l1, r0, r1);
		}
	}
	for (let i = 0; i < sm.length; i++) {
		const cx = Math.round(sm[i].x), cy = Math.round(sm[i].y);
		if (cx >= 0 && cx < nx && cy >= 0 && cy < ny) grid[cx + cy * nx] = 'o';
	}
}
console.log(`reaches=${river.reaches.length} wrapX=${map.wrapX} wrapY=${map.wrapY} q=${num('--q', 0.02)} steps=${steps} stored=${WATER.storedVolume(river).toFixed(3)}`);
console.log('+' + '-'.repeat(nx) + '+');
for (let y = 0; y < ny; y++) {
	let row = '';
	for (let x = 0; x < nx; x++) row += grid[x + y * nx];
	console.log('|' + row + '|');
}
console.log('+' + '-'.repeat(nx) + '+');
for (let r = 0; r < river.reaches.length; r++) {
	const reach = river.reaches[r];
	const ws = [];
	for (let i = 0; i < reach.samples.length; i++) ws.push(reach.samples[i].w.toFixed(2));
	console.log(`r${r} n=${reach.samples.length} cutFirst=${!!reach.cutFirst} cutLast=${!!reach.cutLast} closed=${!!reach.closed} dock=${JSON.stringify(reach.dock)} w=${ws.join(',')}`);
}
