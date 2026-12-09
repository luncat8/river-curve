// owns: headless PNG raster dump of terrain + channel for visual review.
// edit for: color ramp used in debugging.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT = path.dirname(__dirname);

function loadContext() {
	const ctx = { console, Math, Float32Array, Float64Array, Int32Array, Uint32Array, Uint8Array, JSON };
	vm.createContext(ctx);
	const files = ['terrain.js', 'spline.js', 'hydro.js', 'channel-center.js', 'channel-banks.js'];
	for (const file of files) {
		let code = fs.readFileSync(path.join(ROOT, file), 'utf8');
		code = code.replace(/if \(typeof module !== 'undefined'\)[\s\S]*$/, '');
		vm.runInContext(code, ctx, { filename: file });
	}
	return vm.runInContext('({ terrain, spline, hydro, channelCenter, channelBanks })', ctx);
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
	for (let i = 0; i < channelCenter.n; i++) set(channelCenter.x[i], channelCenter.y[i], 255, 230, 120);
	for (let i = 0; i < channelBanks.nLeft; i++) set(channelBanks.lx[i], channelBanks.ly[i], 240, 60, 60);
	for (let i = 0; i < channelBanks.nRight; i++) set(channelBanks.rx[i], channelBanks.ry[i], 60, 160, 255);
	writePng(file, w, h, rgb);
}

const args = process.argv.slice(2);
const engine = args[0] || 'centerline';
const steps = Number(args[1] || 3000);
const out = args[2] || 'experiments/out/dump.png';
const api = loadContext();
api.terrain.reset(42);
if (engine === 'banks') api.channelBanks.initReach(64, 24, 64, 255, 1, 0.15);
else api.channelCenter.initReach(64, 24, 64, 255, 1, 0.15);
const t0 = Date.now();
for (let s = 0; s < steps; s++) {
	(engine === 'banks' ? api.channelBanks : api.channelCenter).stepReach(1 / 60);
}
dump(api, path.join(ROOT, out));
console.log(`engine=${engine} steps=${steps} ms=${Date.now() - t0} out=${out}`);
