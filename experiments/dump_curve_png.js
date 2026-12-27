// owns: scratch PNG dump of river geometry for visual inspection
// edit for: dump scenarios only
const fs = require('node:fs');
const zlib = require('node:zlib');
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
const BED = global.BED = require('../bed.js');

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

const steps = Number(process.argv[2] || 20000);
const out = process.argv[3] || 'dump.png';
const scene = process.argv[4] || 'curved';
const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, 0.1);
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
for (let i = 0; i < steps; i++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);

const scale = 4;
const W = map.nx * scale;
const H = map.ny * scale;
const img = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) {
	img[i * 4] = 11;
	img[i * 4 + 1] = 16;
	img[i * 4 + 2] = 20;
	img[i * 4 + 3] = 255;
}
// terrain as faint grayscale
for (let y = 0; y < map.ny; y++) {
	for (let x = 0; x < map.nx; x++) {
		const v = Math.max(0, Math.min(1, (map.heights[x + y * map.nx] + 0.2) / 0.55));
		const g = 24 + v * 36;
		for (let dy = 0; dy < scale; dy++) {
			for (let dx = 0; dx < scale; dx++) {
				const p = ((y * scale + dy) * W + (x * scale + dx)) * 4;
				img[p] = g;
				img[p + 1] = g + 4;
				img[p + 2] = g + 6;
			}
		}
	}
}
const line = (x0, y0, x1, y1, r, g, b) => {
	const steps2 = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2 + 1;
	for (let i = 0; i <= steps2; i++) {
		const t = i / steps2;
		const px = Math.round((x0 + (x1 - x0) * t) * scale);
		const py = Math.round((y0 + (y1 - y0) * t) * scale);
		for (let oy = -1; oy <= 1; oy++) {
			for (let ox = -1; ox <= 1; ox++) {
				const X = px + ox;
				const Y = py + oy;
				if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
				const p = (Y * W + X) * 4;
				img[p] = r;
				img[p + 1] = g;
				img[p + 2] = b;
			}
		}
	}
};
const drawReach = (reach, r, g, b) => {
	const s = reach.samples;
	for (let i = 1; i < s.length; i++) line(s[i - 1].x, s[i - 1].y, s[i].x, s[i].y, r, g, b);
};
if (river.remnants) for (const r of river.remnants) drawReach(r, 90, 60, 40);
for (const reach of river.reaches) {
	if (reach.closed) drawReach(reach, 60, 200, 120);
	else drawReach(reach, 90, 200, 255);
}
writePNG(out, W, H, img);
const len = s => {
	let L = 0;
	for (let i = 1; i < s.length; i++) L += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
	return L;
};
console.log('steps=' + steps, 'reaches=' + river.reaches.length,
	'closed=' + river.reaches.filter(r => r.closed).length,
	'remnants=' + (river.remnants ? river.remnants.length : 0),
	'mainN=' + river.reaches[0].samples.length,
	'mainLen=' + len(river.reaches[0].samples).toFixed(1),
	'out=' + out);
