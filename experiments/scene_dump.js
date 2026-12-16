// owns: one-frame PNG dump of terrain, curve and terrain-edit footprints
// edit for: scene constants, overlay layers
const fs = require('node:fs');
const zlib = require('node:zlib');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP; global.LAW = LAW; global.CURVE = CURVE;
const BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
const WATER = require('../water.js');

const STEPS = Number(process.argv[2]) || 0;
const OUT = process.argv[3] || 'scene.png';
const SOURCE = Number(process.argv[4] || 0);
const NOISE = Number(process.env.NOISE || 0.2);
const ERODE = Number(process.env.ERODE || 0);
if (ERODE) LAW.ERODE_RATE = ERODE;
const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, NOISE);
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND));
LAW.SOURCE_SEDIMENT = SOURCE;
WATER.seedSediment(river, SOURCE);
WATER.ledgerStart(map, river);
for (let i = 0; i < STEPS; i++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
RIVER.refresh(map, river.reaches[0]);
const samples = river.reaches[0].samples;

// RGB buffer: terrain ramp, then curve and footprint overlays
const nx = map.nx;
const ny = map.ny;
const px = Buffer.alloc(nx * ny * 3);
for (let i = 0; i < nx * ny; i++) {
	const v = Math.max(0, Math.min(1, map.heights[i] / 0.6));
	const g = Math.round(30 + 200 * v);
	px[i * 3] = Math.round(g * 0.55);
	px[i * 3 + 1] = g;
	px[i * 3 + 2] = Math.round(g * 0.5);
}
const mark = (cell, r, g, b) => {
	if (cell < 0 || cell >= nx * ny) return;
	px[cell * 3] = r;
	px[cell * 3 + 1] = g;
	px[cell * 3 + 2] = b;
};
for (const s of samples) {
	for (let k = 0; k < s.fpOutL.n; k++) mark(s.fpOutL.cells[k], 220, 60, 60);
	for (let k = 0; k < s.fpOutR.n; k++) mark(s.fpOutR.cells[k], 220, 60, 60);
	for (let k = 0; k < s.fpInL.n; k++) mark(s.fpInL.cells[k], 240, 200, 60);
	for (let k = 0; k < s.fpInR.n; k++) mark(s.fpInR.cells[k], 240, 200, 60);
}
// curve as a 1px polyline between sample positions
for (let i = 1; i < samples.length; i++) {
	const a = samples[i - 1];
	const b = samples[i];
	const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)) * 2;
	for (let t = 0; t <= steps; t++) {
		const x = Math.round(a.x + (b.x - a.x) * t / steps);
		const y = Math.round(a.y + (b.y - a.y) * t / steps);
		if (x >= 0 && x < nx && y >= 0 && y < ny) mark(x + y * nx, 255, 255, 255);
	}
}

// minimal PNG: filter-0 scanlines, zlib stream, CRC32 chunks
const crcTable = [];
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	crcTable[n] = c >>> 0;
}
const crc32 = buf => {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
};
const raw = Buffer.alloc((nx * 3 + 1) * ny);
for (let y = 0; y < ny; y++) {
	raw[y * (nx * 3 + 1)] = 0;
	px.copy(raw, y * (nx * 3 + 1) + 1, y * nx * 3, (y + 1) * nx * 3);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(nx, 0);
ihdr.writeUInt32BE(ny, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const png = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	chunk('IHDR', ihdr),
	chunk('IDAT', zlib.deflateSync(raw)),
	chunk('IEND', Buffer.alloc(0)),
]);
fs.writeFileSync(OUT, png);

// locality metrics: distance of every footprint cell from the curve
let maxDist = 0;
let sum = 0;
let count = 0;
for (const s of samples) {
	for (const fp of [s.fpOutL, s.fpOutR, s.fpInL, s.fpInR]) {
		for (let k = 0; k < fp.n; k++) {
			const cell = fp.cells[k];
			const cx = cell % nx;
			const cy = (cell / nx) | 0;
			let best = Infinity;
			for (const t of samples) best = Math.min(best, Math.hypot(t.x - cx, t.y - cy));
			if (best > maxDist) maxDist = best;
			sum += best;
			count++;
		}
	}
}
const ledger = WATER.ledgerReconcile(map, river);
console.log(JSON.stringify({ out: OUT, steps: STEPS, source: SOURCE, fpCells: count, fpMaxDist: +maxDist.toFixed(2), fpMeanDist: +(sum / count).toFixed(2), wMean: +(samples.reduce((a, s) => a + s.w, 0) / samples.length).toFixed(2), drift: ledger.drift }));
