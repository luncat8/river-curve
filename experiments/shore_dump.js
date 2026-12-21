// owns: one-frame PNG dump of two-shore corridors — union fill + probed shoreline edges
// edit for: scene, step budget, zoom, debug layers
const fs = require('node:fs');
const zlib = require('node:zlib');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const SHOREFACES = require('../shore_faces.js');
global.SHOREFACES = SHOREFACES;
const SHORE = require('../shores.js');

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

function buildScene(scene) {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	MAP.generate(map, 7, scene === 'curved' || scene === 'default' ? 0.1 : 0);
	const paths = scene === 'rings' ? BED.ringPaths(map)
		: scene === 'cross' ? BED.crossPaths(map)
		: [BED.curvePath(map, 16, 120, 0.2)];
	for (const path of paths) BED.dig(map, path, RIVER.BAND);
	const reaches = [];
	for (const path of paths) {
		const one = RIVER.create(map, path);
		for (const reach of one.reaches) {
			for (let i = 0; i < reach.samples.length; i++) {
				const sample = reach.samples[i];
				sample.w = 2;
				sample.wRef = 2;
				sample.wExcess = 0;
			}
			const last = reach.samples.length - 1;
			if (reach.samples[0].wl <= reach.samples[last].wl) {
				for (let i = 0; i < reach.samples.length; i++) {
					const sample = reach.samples[i];
					sample.q = reach.discharge;
					sample.qBase = reach.discharge;
					sample.qRef = reach.discharge;
				}
			}
			RIVER.buildFootprints(map, reach);
			reaches.push(reach);
		}
	}
	return { map, river: { reaches } };
}

const scene = process.argv[2] || 'cross';
const STEPS = process.argv[3] === undefined ? 500 : Number(process.argv[3]);
const OUT = process.argv[4] || 'shore-dump.png';
const CROP = process.argv[5] ? process.argv[5].split(',').map(Number) : null;
const { map, river } = buildScene(scene);
SHORE.seed(river, LAW.SOURCE_SEDIMENT);
const dt = 0.25;
for (let i = 0; i < STEPS; i++) SHORE.step(map, dt, {});

const SCALE = CROP ? CROP[4] : 6;
const OX = CROP ? CROP[0] : 0;
const OY = CROP ? CROP[1] : 0;
const CW = CROP ? CROP[2] : map.nx;
const CH = CROP ? CROP[3] : map.ny;
const W = CW * SCALE;
const H = CH * SCALE;
const img = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) {
	img[i * 4] = 12;
	img[i * 4 + 1] = 16;
	img[i * 4 + 2] = 22;
	img[i * 4 + 3] = 255;
}
// faint terrain
for (let y = 0; y < CH; y++) {
	for (let x = 0; x < CW; x++) {
		const gx = OX + x;
		const gy = OY + y;
		if (gx < 0 || gy < 0 || gx >= map.nx || gy >= map.ny) continue;
		const v = Math.max(0, Math.min(1, (map.heights[gx + gy * map.nx] + 0.2) / 0.55));
		const g = 26 + v * 40;
		for (let dy = 0; dy < SCALE; dy++) {
			for (let dx = 0; dx < SCALE; dx++) {
				const p = ((y * SCALE + dy) * W + (x * SCALE + dx)) * 4;
				img[p] = g;
				img[p + 1] = g + 3;
				img[p + 2] = g + 6;
			}
		}
	}
}

const reaches = SHORE.current ? SHORE.current.reaches : [];

// union fill: scanline nonzero over every corridor polygon, then blend teal once
const polys = [];
for (const bank of reaches) {
	if (bank.n < 2) continue;
	const pts = [];
	for (let i = 0; i < bank.n; i++) pts.push([bank.leftX[i], bank.leftY[i]]);
	for (let i = bank.n - 1; i >= 0; i--) pts.push([bank.rightX[i], bank.rightY[i]]);
	polys.push(pts);
}
// span fill: sorted crossings with winding direction per row
for (let y = 0; y < H; y++) {
	const yc = OY + (y + 0.5) / SCALE;
	const xs = [];
	const dirs = [];
	for (const pts of polys) {
		for (let k = 0; k < pts.length; k++) {
			const a = pts[k];
			const b = pts[(k + 1) % pts.length];
			if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
				xs.push(a[0] + (b[0] - a[0]) * ((yc - a[1]) / (b[1] - a[1])));
				dirs.push(b[1] > a[1] ? 1 : -1);
			}
		}
	}
	const order = xs.map((x, i) => i).sort((i, j) => xs[i] - xs[j]);
	let wind = 0;
	let spanStart = -1;
	for (const idx of order) {
		const prev = wind;
		wind += dirs[idx];
		const x = xs[idx];
		if (prev === 0 && wind !== 0) spanStart = x;
		else if (prev !== 0 && wind === 0 && spanStart >= 0) {
			const px0 = Math.max(0, Math.round((spanStart - OX) * SCALE));
			const px1 = Math.min(W - 1, Math.round((x - OX) * SCALE));
			for (let px = px0; px <= px1; px++) {
				const p = (y * W + px) * 4;
				img[p] = Math.round(img[p] * 0.84 + 65 * 0.16);
				img[p + 1] = Math.round(img[p + 1] * 0.84 + 174 * 0.16);
				img[p + 2] = Math.round(img[p + 2] * 0.84 + 157 * 0.16);
			}
			spanStart = -1;
		}
	}
}

// shoreline probe, mirroring render.shoreOpen/shoreInside
const inside = (bank, px, py) => {
	const n = bank.n;
	let hit = false;
	const cross = (ax, ay, bx, by) => (ay > py) !== (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax;
	for (let i = 0; i < n - 1; i++) if (cross(bank.leftX[i], bank.leftY[i], bank.leftX[i + 1], bank.leftY[i + 1])) hit = !hit;
	if (cross(bank.leftX[n - 1], bank.leftY[n - 1], bank.rightX[n - 1], bank.rightY[n - 1])) hit = !hit;
	for (let i = n - 1; i > 0; i--) if (cross(bank.rightX[i], bank.rightY[i], bank.rightX[i - 1], bank.rightY[i - 1])) hit = !hit;
	if (cross(bank.rightX[0], bank.rightY[0], bank.leftX[0], bank.leftY[0])) hit = !hit;
	return hit;
};
const open = (px, py) => {
	for (const bank of reaches) {
		if (bank.n < 2) continue;
		if (inside(bank, px, py)) return false;
	}
	return true;
};

const line = (x0, y0, x1, y1, r, g, b) => {
	const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * SCALE * 2 + 1;
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const px = Math.round((x0 + (x1 - x0) * t - OX) * SCALE);
		const py = Math.round((y0 + (y1 - y0) * t - OY) * SCALE);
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

const edge = (ax, ay, bx, by, ux, uy, r, g, b) => {
	const len = Math.hypot(ux, uy);
	if (len > 1e-12) {
		const px = (ax + bx) * 0.5 + (ux / len) * 0.2;
		const py = (ay + by) * 0.5 + (uy / len) * 0.2;
		if (!open(px, py)) return;
	}
	line(ax, ay, bx, by, r, g, b);
};

// mouths first (light), then left (green) and right (orange), like drawShores
for (const bank of reaches) {
	const n = bank.n;
	if (n < 2 || bank.seam) continue;
	const s = bank.samples;
	const ex = s ? s[n - 1].x - s[n - 2].x : 0;
	const ey = s ? s[n - 1].y - s[n - 2].y : 0;
	edge(bank.leftX[n - 1], bank.leftY[n - 1], bank.rightX[n - 1], bank.rightY[n - 1], ex, ey, 255, 60, 60);
	const sx = s ? s[0].x - s[1].x : 0;
	const sy = s ? s[0].y - s[1].y : 0;
	edge(bank.rightX[0], bank.rightY[0], bank.leftX[0], bank.leftY[0], sx, sy, 255, 60, 60);
}
for (const bank of reaches) {
	const n = bank.n;
	for (let i = 0; i < n - 1; i++) {
		const ax = bank.leftX[i];
		const ay = bank.leftY[i];
		const bx = bank.leftX[i + 1];
		const by = bank.leftY[i + 1];
		edge(ax, ay, bx, by,
			(ax + bx) * 0.5 - (bank.rightX[i] + bank.rightX[i + 1]) * 0.5,
			(ay + by) * 0.5 - (bank.rightY[i] + bank.rightY[i + 1]) * 0.5, 96, 213, 194);
	}
}
for (const bank of reaches) {
	const n = bank.n;
	for (let i = 0; i < n - 1; i++) {
		const ax = bank.rightX[i];
		const ay = bank.rightY[i];
		const bx = bank.rightX[i + 1];
		const by = bank.rightY[i + 1];
		edge(ax, ay, bx, by,
			(ax + bx) * 0.5 - (bank.leftX[i] + bank.leftX[i + 1]) * 0.5,
			(ay + by) * 0.5 - (bank.leftY[i] + bank.leftY[i + 1]) * 0.5, 240, 188, 107);
	}
}

writePNG(OUT, W, H, img);
let n = 0;
let shared = 0;
const idCount = new Map();
for (const bank of reaches) {
	n += bank.n;
	for (let i = 0; i < bank.n; i++) {
		for (const id of [bank.idL[i], bank.idR[i]]) idCount.set(id, (idCount.get(id) || 0) + 1);
	}
}
for (const c of idCount.values()) if (c > 1) shared++;
for (let r = 0; r < reaches.length; r++) {
	const b = reaches[r];
	console.log('reach' + r, 'n=' + b.n, 'seam=' + !!b.seam,
		'start=(' + b.leftX[0].toFixed(1) + ',' + b.leftY[0].toFixed(1) + ')-(' + b.rightX[0].toFixed(1) + ',' + b.rightY[0].toFixed(1) + ')',
		'end=(' + b.leftX[b.n - 1].toFixed(1) + ',' + b.leftY[b.n - 1].toFixed(1) + ')-(' + b.rightX[b.n - 1].toFixed(1) + ',' + b.rightY[b.n - 1].toFixed(1) + ')');
}
console.log('scene=' + scene, 'steps=' + STEPS, 'reaches=' + reaches.length,
	'n=' + n, 'sharedIds=' + shared, 'out=' + OUT);

// ASCII view: the platform image viewer is unreliable here, so classify pixels per cell
if (process.env.ASCII) {
	const COLS = Number(process.env.COLS) || 110;
	const cellW = W / COLS;
	const ROWS = Math.max(1, Math.round(H / cellW));
	const cellH = H / ROWS;
	const classify = (x, y) => {
		const p = (y * W + x) * 4;
		const r = img[p];
		const g = img[p + 1];
		const b = img[p + 2];
		if (r > 150 && g < 110 && b < 110) return 'M';
		if (Math.abs(r - 96) < 45 && Math.abs(g - 213) < 55 && Math.abs(b - 194) < 55) return 'T';
		if (Math.abs(r - 240) < 45 && Math.abs(g - 188) < 55 && Math.abs(b - 107) < 65) return 'O';
		if (Math.abs(r - 43) < 10 && Math.abs(g - 63) < 12 && Math.abs(b - 63) < 12) return 'w';
		return null;
	};
	if (process.env.RULER) {
		let head = '      ';
		for (let rx = 0; rx < COLS; rx += 10) head += String(Math.round(OX + rx * cellW / SCALE * 10) / 10).padEnd(10);
		console.log(head);
	}
	for (let ry = 0; ry < ROWS; ry++) {
		let row = '';
		if (process.env.RULER && ry % 5 === 0) row += String(Math.round((OY + ry * cellH / SCALE) * 10) / 10).padStart(6); else row += '      ';
		for (let rx = 0; rx < COLS; rx++) {
			let hit = null;
			const x0 = Math.floor(rx * cellW);
			const x1 = Math.min(W - 1, Math.floor((rx + 1) * cellW) - 1);
			const y0 = Math.floor(ry * cellH);
			const y1 = Math.min(H - 1, Math.floor((ry + 1) * cellH) - 1);
			for (let y = y0; y <= y1 && !hit; y++) {
				for (let x = x0; x <= x1; x++) {
					const c = classify(x, y);
					if (c === 'M' || c === 'T' || c === 'O') { hit = c; break; }
					if (c === 'w' && !hit) hit = 'w';
				}
			}
			row += hit || '.';
		}
		console.log(row);
	}
}
