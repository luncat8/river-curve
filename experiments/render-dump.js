// owns: headless PNG raster dump of terrain + channel for visual review.
// edit for: color ramp used in debugging.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { load } = require('./harness');

const ROOT = path.dirname(__dirname);

function crc32(buffer) {
	let crc = -1;
	for (let i = 0; i < buffer.length; i++) {
		crc ^= buffer[i];
		for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
	}
	return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(data.length, 0);
	head.write(type, 4, 'ascii');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
	return Buffer.concat([head, data, crc]);
}

function writePng(file, w, h, rgb) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const raw = Buffer.alloc((w * 3 + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (w * 3 + 1)] = 0;
		rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	const png = Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0)),
	]);
	fs.writeFileSync(file, png);
}

// The water surface the nearest station holds, so the dump shows the river the
// model actually keeps, not a global waterline (which no longer exists).
function waterLevelAt(api, x, y) {
	let best = -Infinity;
	for (const reach of api.graph.reaches) {
		const ch = reach.channel;
		for (let i = 0; i < ch.n; i += 2) {
			const dx = ch.x[i] - x;
			const dy = ch.y[i] - y;
			if (dx * dx + dy * dy > (ch.w[i] * 0.5 + 1.5) * (ch.w[i] * 0.5 + 1.5)) continue;
			if (ch.surf[i] > best) best = ch.surf[i];
		}
	}
	return best;
}

function dump(api, file) {
	const w = 128, h = 256;
	const { terrain } = api;
	const rgb = Buffer.alloc(w * h * 3);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const k = y * w + x;
			const height = terrain.heights[k];
			const range = terrain.elevationRange();
			const shade = Math.max(0, Math.min(1, (height - range.min) / Math.max(1e-6, range.max - range.min)));
			// Water is wherever a station's surface covers the ground: the same rule
			// the renderer uses, read off the heightmap.
			const wet = terrain.sampleHeight(x + 0.5, y + 0.5) < waterLevelAt(api, x + 0.5, y + 0.5);
			const o = k * 3;
			if (wet) {
				rgb[o] = 30; rgb[o + 1] = 110; rgb[o + 2] = 150;
				continue;
			}
			rgb[o] = 40 + 130 * shade;
			rgb[o + 1] = 70 + 110 * shade;
			rgb[o + 2] = 50 + 60 * shade;
		}
	}
	const set = (x, y, r, g, b) => {
		const xi = Math.round(x), yi = Math.round(y);
		if (xi < 0 || yi < 0 || xi >= w || yi >= h) return;
		const o = (yi * w + xi) * 3;
		rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
	};
	const line = (x0, y0, x1, y1, r, g, b) => {
		const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
		for (let i = 0; i <= steps; i++) {
			const t = steps > 0 ? i / steps : 0;
			set(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, g, b);
		}
	};
	const disc = (cx, cy, rad, r, g, b) => {
		for (let dy = -rad; dy <= rad; dy++) {
			for (let dx = -rad; dx <= rad; dx++) {
				if (dx * dx + dy * dy <= rad * rad) set(cx + dx, cy + dy, r, g, b);
			}
		}
	};
	const g = api.graph;
	for (const reach of g.reaches) {
		const v = reach.channel.view;
		for (let i = 1; i < reach.channel.n; i++) {
			line(v.lx[i - 1], v.ly[i - 1], v.lx[i], v.ly[i], 240, 60, 60);
			line(v.rx[i - 1], v.ry[i - 1], v.rx[i], v.ry[i], 60, 160, 255);
		}
	}
	const kindColor = { source: [70, 230, 110], sink: [240, 90, 90], lake: [90, 210, 230] };
	for (const node of g.nodes) {
		const c = kindColor[node.kind] || kindColor.lake;
		disc(node.x, node.y, Math.ceil(node.r), c[0], c[1], c[2]);
	}
	writePng(file, w, h, rgb);
}

// Scenarios: meander (one source), confluence (two), or flood (Q=6).
const args = process.argv.slice(2);
const scenario = args[0] || 'meander';
const steps = Number(args[1] || 3000);
const out = args[2] || 'experiments/out/dump.png';
const api = load();
const seed = scenario === 'confluence' ? 101 : 3;
api.terrain.reset(seed);
api.graph.initReach();
const source = api.graph.nodes.find(node => node.kind === 'source');
const t0 = Date.now();
if (scenario === 'confluence') {
	api.graph.spawnSource(84, 24, 1.5, 64);
} else if (scenario === 'flood') {
	source.qSrc = 6;
}
for (let s = 0; s < steps; s++) api.graph.step(1 / 60);
dump(api, path.join(ROOT, out));
console.log(`scenario=${scenario} steps=${steps} ms=${Date.now() - t0} reaches=${api.graph.reachCount} out=${out}`);
