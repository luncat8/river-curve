// owns: headless PNG raster dump of terrain + channel for visual review.
// edit for: color ramp used in debugging.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT = path.dirname(__dirname);

function loadContext(withGraph) {
	const ctx = { console, Math, Float32Array, Float64Array, Int32Array, Uint32Array, Uint8Array, JSON };
	vm.createContext(ctx);
	const files = ['terrain.js', 'spline.js', 'hydro.js', 'channel-center.js', 'channel-banks.js'];
	if (withGraph) files.push('graph.js');
	for (const file of files) {
		let code = fs.readFileSync(path.join(ROOT, file), 'utf8');
		code = code.replace(/^[ \t]*if \(typeof module !== 'undefined'\)[^\n]*$/gm, '');
		vm.runInContext(code, ctx, { filename: file });
	}
	return vm.runInContext(withGraph
		? '({ terrain, spline, hydro, channelCenter, channelBanks, graph })'
		: '({ terrain, spline, hydro, channelCenter, channelBanks })', ctx);
}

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

function dump(api, file) {
	const w = 128, h = 256;
	const { terrain, channelCenter, channelBanks } = api;
	const rgb = Buffer.alloc(w * h * 3);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const k = y * w + x;
			const height = terrain.heights[k];
			const shade = Math.max(0, Math.min(1, (height - 0.30) / 0.25));
			const wet = height < terrain.hWater;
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
	for (let i = 0; i < channelCenter.n; i++) set(channelCenter.x[i], channelCenter.y[i], 255, 230, 120);
	for (let i = 0; i < channelBanks.nLeft; i++) set(channelBanks.lx[i], channelBanks.ly[i], 240, 60, 60);
	for (let i = 0; i < channelBanks.nRight; i++) set(channelBanks.rx[i], channelBanks.ry[i], 60, 160, 255);
	if (api.graph) {
		const g = api.graph;
		for (const reach of g.reaches) {
			const v = reach.channel.view;
			const n = v.nSpine || v.n;
			for (let i = 1; i < n; i++) line(v.x[i - 1], v.y[i - 1], v.x[i], v.y[i], 255, 230, 120);
		}
		const kindColor = { source: [70, 230, 110], sink: [240, 90, 90], lake: [90, 210, 230] };
		for (const node of g.nodes) {
			const c = kindColor[node.kind] || kindColor.lake;
			disc(node.x, node.y, Math.ceil(node.r), c[0], c[1], c[2]);
		}
	}
	writePng(file, w, h, rgb);
}

const args = process.argv.slice(2);
const scenario = args[0] || 'centerline';
const isGraph = scenario === 'graph' || scenario === 'confluence';
const engine = isGraph ? (args[3] || (scenario === 'graph' ? 'banks' : 'centerline')) : scenario;
const steps = Number(args[1] || 3000);
const out = args[2] || 'experiments/out/dump.png';
const api = loadContext(isGraph);
const seed = scenario === 'confluence' ? 101 : 42;
api.terrain.reset(seed);
const t0 = Date.now();
if (scenario === 'graph') {
	api.graph.initReach(engine);
	api.hydro.params.sourceFeed = 'loop';
	for (let s = 0; s < steps; s++) api.graph.step(1 / 60);
} else if (scenario === 'confluence') {
	api.graph.initReach(engine);
	api.hydro.params.sourceFeed = 'loop';
	api.graph.nodes.find((n) => n.kind === 'source').qSrc = 1.0;
	api.graph.spawnSource(84, 24, 1.5, 64, 100);
	for (let s = 0; s < steps; s++) api.graph.step(1 / 60);
} else {
	if (engine === 'banks') api.channelBanks.initReach(64, 24, 64, 255, 1, 0.15);
	else api.channelCenter.initReach(64, 24, 64, 255, 1, 0.15);
	for (let s = 0; s < steps; s++) {
		(engine === 'banks' ? api.channelBanks : api.channelCenter).stepReach(1 / 60);
	}
}
dump(api, path.join(ROOT, out));
console.log(`scenario=${scenario} engine=${engine} steps=${steps} ms=${Date.now() - t0} out=${out}`);
