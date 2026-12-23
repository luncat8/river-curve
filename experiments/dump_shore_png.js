// owns: scratch PNG dump of two-shores water and shores for visual inspection
// edit for: dump scale and colours only
const fs = require('node:fs');
const zlib = require('node:zlib');
const { build, WORLD } = require('./shore_world.js');
const { MAP, SHORE, SHOREFLOW, TWOSHORES } = WORLD;

function crc32(buf) {
	let c;
	const table = crc32.table || (crc32.table = (() => {
		const t = new Int32Array(256);
		for (let n = 0; n < 256; n++) {
			c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			t[n] = c;
		}
		return t;
	})());
	let crc = -1;
	for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
	return (crc ^ -1) >>> 0;
}
function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
}
function writePNG(file, w, h, rgba) {
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (w * 4 + 1)] = 0;
		rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	const png = Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0)),
	]);
	fs.writeFileSync(file, png);
}

// usage: node dump_shore_png.js <steps[,steps...]> <out.png> <scene> — one panel per age
const AGES = (process.argv[2] || '4000').split(',').map(Number);
const OUT = process.argv[3] || 'shore_cross.png';
const SCENE = process.argv[4] || 'cross';
const SCALE = 5;
const GAP = 6;

const { map } = build(SCENE);
const W = map.nx * SCALE;
const H = map.ny * SCALE;
const FULL = AGES.length * (W + GAP) - GAP;
const img = Buffer.alloc(FULL * H * 4, 255);

// land by stored height, an old bed without its subsurface bluish, water by sediment
function paint(x0) {
	for (let py = 0; py < H; py++) {
		for (let px = 0; px < W; px++) {
			const i = ((px / SCALE) | 0) + ((py / SCALE) | 0) * map.nx;
			const v = Math.max(0, Math.min(1, map.heights[i] / 0.14 + 0.3));
			const bare = 1 - map.reserve[i] / map.depth;
			const k = SHOREFLOW.cellAt(SHORE, (px + 0.5) / SCALE - 0.5, (py + 0.5) / SCALE - 0.5);
			const c = k < 0 ? 0 : SHOREFLOW.cell[k];
			const f = k < 0 ? 0 : Math.min(1, SHOREFLOW.load[c] / (SHOREFLOW.area[c] * 0.25 * map.depth) / (TWOSHORES.perVolume * TWOSHORES.regime));
			const p = (py * FULL + px + x0) * 4;
			img[p] = k < 0 ? 30 + v * 150 - bare * 25 : 30 + f * 190;
			img[p + 1] = k < 0 ? 34 + v * 120 : 110 + f * 40;
			img[p + 2] = k < 0 ? 30 + v * 60 + bare * 30 : 210 - f * 140;
		}
	}
	for (let i = 0; i < SHORE.size; i++) {
		const j = SHORE.next[i];
		if (j < 0) continue;
		for (let s = 0; s <= 16; s++) {
			const px = Math.round((SHORE.x[i] + (SHORE.x[j] - SHORE.x[i]) * s / 16 + 0.5) * SCALE);
			const py = Math.round((SHORE.y[i] + (SHORE.y[j] - SHORE.y[i]) * s / 16 + 0.5) * SCALE);
			if (px >= 0 && py >= 0 && px < W && py < H) img.writeUInt32BE(SHORE.isEdge(i) ? 0xcc4444ff : 0xf4ecd0ff, (py * FULL + px + x0) * 4);
		}
	}
}

let done = 0;
AGES.forEach((steps, panel) => {
	const started = performance.now();
	const { eroded, deposited, exported } = TWOSHORES.ledger;
	let lowest = Infinity;
	const count = steps - done;
	for (; done < steps; done++) {
		TWOSHORES.step(map, 0.25, {});
		lowest = Math.min(lowest, SHOREFLOW.outflow);
	}
	const ms = (performance.now() - started) / Math.max(1, count);
	paint(panel * (W + GAP));
	const L = TWOSHORES.ledger;
	console.log(`scene=${SCENE} steps=${steps} ms_step=${ms.toFixed(2)} loops=${SHORE.loopCount} width=${SHOREFLOW.meanWidth.toFixed(2)} wet=${SHOREFLOW.wetArea.toFixed(0)} iters=${SHOREFLOW.iterations} q=${(SHOREFLOW.outflow / TWOSHORES.springQ).toFixed(3)} q_min=${(lowest / TWOSHORES.springQ).toFixed(3)} crossings=${SHORE.countCrossings()} joined=${SHORE.stats.joined} parted=${SHORE.stats.parted} eroded=${(L.eroded - eroded).toFixed(2)} deposited=${(L.deposited - deposited).toFixed(2)} exported=${(L.exported - exported).toFixed(2)} load=${SHOREFLOW.totalLoad().toFixed(2)} residual=${TWOSHORES.residual(map).toExponential(1)}`);
});
writePNG(OUT, FULL, H, img);
