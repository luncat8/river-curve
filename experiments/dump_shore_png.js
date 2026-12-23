// owns: scratch PNG dump of two-shore bank geometry for visual inspection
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
global.RIVER = RIVER;
const BED = require('../bed.js');
global.BED = BED;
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

const STEPS = Number(process.argv[2] || 15000);
const OUT = process.argv[3] || 'shore_cross.png';
const SCENE = process.argv[4] || 'cross';

const map = MAP.create(0.05, 64, 128);
map.tilt = 0.2;
MAP.generate(map, 7, SCENE === 'curved' || SCENE === 'default' ? 0.1 : 0);
const paths = SCENE === 'rings' ? BED.ringPaths(map)
	: SCENE === 'cross' ? BED.crossPaths(map)
	: [BED.curvePath(map, 16, 120, 0.2)];
for (const path of paths) BED.dig(map, path, RIVER.BAND);
const reaches = [];
for (const path of paths) {
	const one = RIVER.create(map, path);
	for (const reach of one.reaches) {
		for (let i = 0; i < reach.samples.length; i++) {
			const sample = reach.samples[i];
			sample.w = 2; sample.wRef = 2; sample.wExcess = 0;
		}
		const last = reach.samples.length - 1;
		if (reach.samples[0].wl <= reach.samples[last].wl) {
			for (let i = 0; i < reach.samples.length; i++) {
				const sample = reach.samples[i];
				sample.q = reach.discharge; sample.qBase = reach.discharge; sample.qRef = reach.discharge;
			}
		}
		RIVER.buildFootprints(map, reach);
		reaches.push(reach);
	}
}
const river = { reaches };
SHORE.seed(river, LAW.SOURCE_SEDIMENT);
for (let i = 0; i < STEPS; i++) SHORE.step(map, 0.25, {});

const scale = 8;
const W = map.nx * scale;
const H = map.ny * scale;
const img = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) { img[i*4]=11; img[i*4+1]=16; img[i*4+2]=20; img[i*4+3]=255; }
for (let y = 0; y < map.ny; y++) for (let x = 0; x < map.nx; x++) {
	const v = Math.max(0, Math.min(1, (map.heights[x + y*map.nx] + 0.2) / 0.55));
	const g = 24 + v*36;
	for (let dy=0; dy<scale; dy++) for (let dx=0; dx<scale; dx++) {
		const p = ((y*scale+dy)*W + (x*scale+dx))*4;
		img[p]=g; img[p+1]=g+4; img[p+2]=g+6;
	}
}
const line = (x0,y0,x1,y1,r,g,b) => {
	const n = Math.max(Math.abs(x1-x0),Math.abs(y1-y0))*2+1;
	for (let i=0;i<=n;i++){
		const t=i/n; const px=Math.round((x0+(x1-x0)*t)*scale); const py=Math.round((y0+(y1-y0)*t)*scale);
		for (let oy=-1;oy<=1;oy++) for (let ox=-1;ox<=1;ox++){
			const X=px+ox,Y=py+oy; if(X<0||Y<0||X>=W||Y>=H) continue;
			const p=(Y*W+X)*4; img[p]=r; img[p+1]=g; img[p+2]=b;
		}
	}
};
const rs = SHORE.current.reaches;
const cols = [[120,200,255],[255,160,90],[120,255,160],[255,120,200],[220,220,120]];
for (let r=0;r<rs.length;r++){
	const b=rs[r]; const c=cols[r%cols.length];
	for (let i=0;i<b.n-1;i++){
		line(b.leftX[i],b.leftY[i],b.leftX[i+1],b.leftY[i+1],c[0],c[1],c[2]);
		line(b.rightX[i],b.rightY[i],b.rightX[i+1],b.rightY[i+1],c[0],c[1],c[2]);
	}
	if (!b.seam){
		line(b.leftX[b.n-1],b.leftY[b.n-1],b.rightX[b.n-1],b.rightY[b.n-1],c[0],c[1],c[2]);
		line(b.rightX[0],b.rightY[0],b.leftX[0],b.leftY[0],c[0],c[1],c[2]);
	}
}
writePNG(OUT, W, H, img);
let totN=0; for (const b of rs) totN+=b.n;
console.log('steps='+STEPS,'scene='+SCENE,'reaches='+rs.length,'totalStations='+totN,'out='+OUT);
