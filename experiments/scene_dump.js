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
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = require('../water.js');

const STEPS = Number(process.argv[2]) || 0;
const OUT = process.argv[3] || 'scene.png';
const SOURCE = Number(process.argv[4] || 0);
const NOISE = Number(process.env.NOISE || 0.2);
const ERODE = Number(process.env.ERODE || 0);
const SCALE = Math.max(1, Number(process.env.SCALE || 1));
const CROP = process.env.CROP ? process.env.CROP.split(',').map(Number) : null;
if (ERODE) LAW.ERODE_RATE = ERODE;
const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, NOISE);
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND));
LAW.SOURCE_SEDIMENT = SOURCE;
WATER.seedSediment(river, SOURCE);
WATER.ledgerStart(map, river);
for (let i = 0; i < STEPS; i++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
for (const reach of river.reaches) RIVER.refresh(map, reach);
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
const allSamples = [];
for (const reach of river.reaches) for (const s of reach.samples) allSamples.push(s);
for (const s of allSamples) {
	for (let k = 0; k < s.fpOutL.n; k++) mark(s.fpOutL.cells[k], 220, 60, 60);
	for (let k = 0; k < s.fpOutR.n; k++) mark(s.fpOutR.cells[k], 220, 60, 60);
	for (let k = 0; k < s.fpInL.n; k++) mark(s.fpInL.cells[k], 240, 200, 60);
	for (let k = 0; k < s.fpInR.n; k++) mark(s.fpInR.cells[k], 240, 200, 60);
}
// curve as a 1px polyline between sample positions; later reaches in cyan
const drawCurve = (list, r, g, b) => {
	for (let i = 1; i < list.length; i++) {
		const a = list[i - 1];
		const c = list[i];
		const steps = Math.ceil(Math.hypot(c.x - a.x, c.y - a.y)) * 2;
		for (let t = 0; t <= steps; t++) {
			const x = Math.round(a.x + (c.x - a.x) * t / steps);
			const y = Math.round(a.y + (c.y - a.y) * t / steps);
			if (x >= 0 && x < nx && y >= 0 && y < ny) mark(x + y * nx, r, g, b);
		}
	}
};
for (let r = 0; r < river.reaches.length; r++) {
	if (r === 0) drawCurve(river.reaches[r].samples, 255, 255, 255);
	else drawCurve(river.reaches[r].samples, 80, 220, 255);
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
let outW = nx;
let outH = ny;
let outPx = px;
if (CROP) {
	const [cx, cy, cw, ch] = CROP;
	outW = cw;
	outH = ch;
	outPx = Buffer.alloc(outW * outH * 3);
	for (let y = 0; y < outH; y++)
		for (let x = 0; x < outW; x++) {
			const sx0 = Math.max(0, Math.min(nx - 1, cx + x));
			const sy0 = Math.max(0, Math.min(ny - 1, cy + y));
			px.copy(outPx, (y * outW + x) * 3, (sx0 + sy0 * nx) * 3, (sx0 + sy0 * nx) * 3 + 3);
		}
}
if (SCALE > 1) {
	const sw = outW * SCALE;
	const sh = outH * SCALE;
	const sp = Buffer.alloc(sw * sh * 3);
	for (let y = 0; y < sh; y++)
		for (let x = 0; x < sw; x++)
			outPx.copy(sp, (y * sw + x) * 3, (((y / SCALE) | 0) * outW + ((x / SCALE) | 0)) * 3, (((y / SCALE) | 0) * outW + ((x / SCALE) | 0)) * 3 + 3);
	outW = sw;
	outH = sh;
	outPx = sp;
}
const raw = Buffer.alloc((outW * 3 + 1) * outH);
for (let y = 0; y < outH; y++) {
	raw[y * (outW * 3 + 1)] = 0;
	outPx.copy(raw, y * (outW * 3 + 1) + 1, y * outW * 3, (y + 1) * outW * 3);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(outW, 0);
ihdr.writeUInt32BE(outH, 4);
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
// self-crossings of every reach (open polylines)
let crossings = 0;
const crossList = [];
for (const reach of river.reaches) {
	const list = reach.samples;
	for (let i = 0; i + 1 < list.length; i++) {
		const ax = list[i].x, ay = list[i].y, bx = list[i + 1].x, by = list[i + 1].y;
		for (let j = i + 2; j + 1 < list.length; j++) {
			const cx = list[j].x, cy = list[j].y, dx = list[j + 1].x, dy = list[j + 1].y;
			const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
			const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
			if (d1 * d2 >= 0) continue;
			const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
			const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
			if (d3 * d4 >= 0) continue;
			// a crossing that lands on an anchored joint is the resolver's constructed touch
			// (docked mouth, junction node) — the metric mirrors the touch rule, not a raw X
			{
				const t = d3 / (d3 - d4);
				const ix = ax + (bx - ax) * t;
				const iy = ay + (by - ay) * t;
				const touch = RIVER.TOUCH;
				const nearJoint =
					(list[i].joint && Math.hypot(ax - ix, ay - iy) < touch) ||
					(list[i + 1].joint && Math.hypot(bx - ix, by - iy) < touch) ||
					(list[j].joint && Math.hypot(cx - ix, cy - iy) < touch) ||
					(list[j + 1].joint && Math.hypot(dx - ix, dy - iy) < touch);
				if (nearJoint) continue;
			}
			crossings++;
			if (crossList.length < 8) crossList.push([i, j, +(((ax + bx + cx + dx) / 4)).toFixed(1), +(((ay + by + cy + dy) / 4)).toFixed(1)]);
		}
	}
}
let dsMin = Infinity, dsMax = 0, dsShort = 0, dsLong = 0;
for (const reach of river.reaches) {
	const list = reach.samples;
	for (let i = 0; i + 1 < list.length; i++) {
		// anchored junction spans set their own local spacing — not a spacing defect
		if (list[i].joint || list[i + 1].joint) continue;
		const d = Math.hypot(list[i + 1].x - list[i].x, list[i + 1].y - list[i].y);
		if (d < dsMin) dsMin = d;
		if (d > dsMax) dsMax = d;
		if (d < RIVER.SAMPLE_SPACING * 0.5 - 1e-9) dsShort++;
		if (d > RIVER.SAMPLE_SPACING * 1.5 + 1e-9) dsLong++;
	}
}
const ledger = WATER.ledgerReconcile(map, river);
console.log(JSON.stringify({ out: OUT, steps: STEPS, source: SOURCE, reaches: river.reaches.length, crossings, crossList, dsMin: +dsMin.toFixed(2), dsMax: +dsMax.toFixed(2), dsShort, dsLong, fpCells: count, fpMaxDist: +maxDist.toFixed(2), fpMeanDist: +(sum / count).toFixed(2), wMean: +(samples.reduce((a, s) => a + s.w, 0) / samples.length).toFixed(2), drift: ledger.drift }));
