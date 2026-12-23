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

const STEPS = Number(process.argv[2] || 4000);
const OUT = process.argv[3] || 'shore_cross.png';
const SCENE = process.argv[4] || 'cross';

const { map } = build(SCENE);
const started = performance.now();
for (let i = 0; i < STEPS; i++) TWOSHORES.step(map, 0.25, {});
const ms = (performance.now() - started) / Math.max(1, STEPS);

const scale = 8;
const W = map.nx * scale;
const H = map.ny * scale;
const img = Buffer.alloc(W * H * 4, 255);
for (let py = 0; py < H; py++) {
	for (let px = 0; px < W; px++) {
		const v = Math.max(0, Math.min(1, (MAP.ground(map, ((px / scale) | 0) + ((py / scale) | 0) * map.nx) + 0.3) / 0.6));
		const k = SHOREFLOW.cellAt(SHORE, (px + 0.5) / scale - 0.5, (py + 0.5) / scale - 0.5);
		const f = k < 0 ? 0 : Math.min(1, SHOREFLOW.speed[k] / 0.3);
		const p = (py * W + px) * 4;
		img[p] = k < 0 ? 40 + v * 90 : 20 + f * 60;
		img[p + 1] = k < 0 ? 40 + v * 80 : 60 + f * 130;
		img[p + 2] = k < 0 ? 36 + v * 50 : 120 + f * 130;
	}
}
for (let i = 0; i < SHORE.size; i++) {
	const j = SHORE.next[i];
	if (j < 0) continue;
	const edge = SHORE.isEdge(i);
	const n = 24;
	for (let s = 0; s <= n; s++) {
		const px = Math.round((SHORE.x[i] + (SHORE.x[j] - SHORE.x[i]) * s / n + 0.5) * scale);
		const py = Math.round((SHORE.y[i] + (SHORE.y[j] - SHORE.y[i]) * s / n + 0.5) * scale);
		for (let o = 0; o < 4; o++) {
			const X = px - (o & 1);
			const Y = py - (o >> 1);
			if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
			img.writeUInt32BE(edge ? 0xcc4444ff : 0xf4ecd0ff, (Y * W + X) * 4);
		}
	}
}
writePNG(OUT, W, H, img);
let nodes = 0;
for (let k = 0; k < SHORE.loopCount; k++) nodes += SHORE.loops[k].n;
console.log(`scene=${SCENE} steps=${STEPS} ms_step=${ms.toFixed(3)} loops=${SHORE.loopCount} nodes=${nodes} cells=${SHOREFLOW.n} width=${SHOREFLOW.meanWidth.toFixed(2)} iters=${SHOREFLOW.iterations} q_out=${SHOREFLOW.outflow.toFixed(4)}/${TWOSHORES.springQ} crossings=${SHORE.countCrossings()} joined=${SHORE.stats.joined} parted=${SHORE.stats.parted} crossed=${SHORE.stats.crossed} dropped=${SHORE.stats.dropped} residual=${TWOSHORES.residual(map).toExponential(1)}`);
