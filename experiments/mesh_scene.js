// owns: the mesh test scene — flat land, four curves meeting at four nodes, two through the Y seam
// edit for: curve layout, water per curve, how the seam continuations are seeded
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = global.BED = require('../bed.js');
const RIVER = global.RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

// a flat tile above zero: every cell the same height, so the only relief is the global tilt
const flat = (nx, ny, tilt) => {
	const map = MAP.create(0.05, nx, ny);
	map.tilt = tilt;
	map.wrapX = true;
	map.wrapY = true;
	map.heights.fill(0.5);
	return map;
};

// four curves: two across (X 0..nx-1) and two down (Y from their head to the downhill seam)
const NAMES = ['across-top', 'across-bottom', 'down-left', 'down-right'];
const DISCHARGES = [0.01, 0.02, 0.01, 0.16];
const curves = map => BED.meshPaths(map).map((cells, i) => ({ name: NAMES[i], cells, q: DISCHARGES[i] }));

const build = (tilt = 0.2, nx = 64, ny = 128) => {
	const map = flat(nx, ny, tilt);
	const river = { reaches: [] };
	const built = [];
	const prevSeed = RIVER.SEED_AMPLITUDE;
	RIVER.SEED_AMPLITUDE = 0;
	try {
		for (const curve of curves(map)) {
			const one = RIVER.create(map, curve.cells);
			for (const reach of one.reaches) {
				reach.name = curve.name;
				reach.discharge = curve.q;
				RIVER.seedSections(map, reach);
				LAW.updateReach(reach);
				for (const s of reach.samples) {
					s.w = 2;
					s.wRef = 2;
					s.wExcess = 0;
				}
				RIVER.buildFootprints(map, reach);
				river.reaches.push(reach);
				built.push(reach);
			}
		}
	} finally {
		RIVER.SEED_AMPLITUDE = prevSeed;
	}
	return { map, river, springs: built };
};

// every spring in the scene starts at its own discharge, so no segment is born dry
const wet = (map, river) => {
	for (const reach of river.reaches) {
		if (reach.discharge > 0) RIVER.setReachQ(map, reach, reach.discharge);
	}
	RIVER.WRAP_X = !!map.wrapX;
	RIVER.WRAP_Y = !!map.wrapY;
	RIVER.resolveTopology(map, river);
	FLOWGRAPH.route(map, river);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
};

const q = s => (s.qBase >= 0 ? s.qBase : s.q);
const head = r => r.samples[0];
const tail = r => r.samples[r.samples.length - 1];
const lap = (map, y) => MAP.lapOf(map, y);

const table = (map, river) => {
	const rows = river.reaches.map((r, i) => {
		const first = head(r);
		const last = tail(r);
		const span = MAP.lapOf(map, last.y) - MAP.lapOf(map, first.y);
		return `${i} ${(r.name || '-').padEnd(14)} n=${String(r.samples.length).padStart(3)} lap=${span} y=[${first.y.toFixed(0)}..${last.y.toFixed(0)}] q=[${q(first).toFixed(3)}..${q(last).toFixed(3)}] Q=${r.discharge.toFixed(3)} spring=${+FLOWGRAPH.isSpring(r)} cut=[${+!!r.cutFirst}${+!!r.cutLast}] dock=${r.dock && r.dock.to >= 0 ? r.dock.to : '-'}${r.growLast && r.growLast.fed ? ' fed' : ''}${r.growLast && r.growLast.done ? ' done' : ''}`;
	});
	return rows;
};

const report = (tag, map, river) => {
	console.log(`# ${tag} reaches=${river.reaches.length} gTot=${FLOWGRAPH.total.toFixed(5)} lost=${FLOWGRAPH.lost.toFixed(4)} res=${WATER.ledgerReconcile(map, river).residual.toExponential(2)}`);
	for (const line of table(map, river)) console.log('  ' + line);
};

const run = (map, river, steps, dt = 0.25) => {
	for (let i = 0; i < steps; i++) WATER.stepRiver(map, river, dt, WATER.DN_MAX, {});
};

// per reach: the graph edges covering its stations and the shares they carry
const edges = river => {
	const rows = [];
	const seen = new Map();
	for (let e = 0; e < FLOWGRAPH.edges; e++) {
		const r = FLOWGRAPH.reachOf[e];
		const key = `${r}`;
		const text = `e${e} r${r} i=[${FLOWGRAPH.i0[e]}..${FLOWGRAPH.i1[e]}] carried=${FLOWGRAPH.carried[e].toFixed(4)} steady=${FLOWGRAPH.steady ? FLOWGRAPH.steady[e].toFixed(4) : '-'}`;
		rows.push(seen.has(key) ? '  ' + text : `#${key} ${text}`);
		seen.set(key, true);
	}
	return rows;
};

if (typeof module !== 'undefined') module.exports = { build, wet, report, run, table, edges, flat, curves, q, head, tail };

// one panel: the tile, every reach folded home, colour by discharge, dots at the docks
const paint = (sheet, sw, ox, oy, map, river, scale) => {
	const put = (px, py, r, g, b) => {
		const x = ox + px;
		const y = oy + py;
		if (px < 0 || py < 0 || px >= map.nx * scale || py >= map.ny * scale) return;
		const p = (y * sw + x) * 4;
		sheet[p] = r;
		sheet[p + 1] = g;
		sheet[p + 2] = b;
		sheet[p + 3] = 255;
	};
	for (let y = 0; y < map.ny * scale; y++) for (let x = 0; x < map.nx * scale; x++) put(x, y, 20, 24, 28);
	for (const reach of river.reaches) {
		const list = reach.samples;
		for (let i = 0; i < list.length; i++) {
			const st = list[i];
			const t = Math.min(1, q(st) / 0.16);
			const cx = Math.round(MAP.mod(st.x, map.nx) * scale);
			const cy = Math.round(MAP.mod(st.y, map.ny) * scale);
			const r = 40 + 210 * t;
			const g = 90 + 140 * t;
			const b = 200 - 40 * t;
			for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) put(cx + dx, cy + dy, r, g, b);
		}
	}
};

const sheet = (tilt, steps, out) => {
	const scale = 3;
	const { writePNG } = require('./png.js');
	const { map } = build(tilt);
	const W = map.nx * scale;
	const H = map.ny * scale;
	const pad = 4;
	const sw = W * 2 + pad;
	const sh = H * 2 + pad;
	const buf = Buffer.alloc(sw * sh * 4);
	for (let i = 0; i < sw * sh; i++) {
		buf[i * 4] = 6;
		buf[i * 4 + 1] = 9;
		buf[i * 4 + 2] = 12;
		buf[i * 4 + 3] = 255;
	}
	for (let row = 0; row < 2; row++) {
		const sign = row === 0 ? 1 : -1;
		const scene = build(tilt * sign);
		wet(scene.map, scene.river);
		paint(buf, sw, 0, row * (H + pad), scene.map, scene.river, scale);
		run(scene.map, scene.river, steps);
		paint(buf, sw, W + pad, row * (H + pad), scene.map, scene.river, scale);
		report(`tilt=${(tilt * sign).toFixed(2)} after ${steps} steps`, scene.map, scene.river);
	}
	writePNG(out, sw, sh, buf);
	console.log('out=' + out);
};

if (require.main === module) {
	const arg = (name, dflt) => (process.argv.find(a => a.startsWith(`--${name}=`)) || `--${name}=${dflt}`).split('=')[1];
	const tilt = Number(arg('tilt', '0.2'));
	const steps = Number(arg('steps', '800'));
	const out = process.argv.find(a => a.startsWith('--out='));
	if (out) {
		sheet(tilt, steps, arg('out', 'mesh.png'));
		return;
	}
	const { map, river } = build(tilt);
	wet(map, river);
	report(`boot tilt=${tilt}`, map, river);
	run(map, river, steps);
	report(`after ${steps} steps`, map, river);
	for (const line of edges(river)) console.log('  ' + line);
}

