// owns: ASCII/text dump of two-shore banks for inspection (no image needed)
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP; global.LAW = LAW; global.CURVE = CURVE;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const BED = require('../bed.js');
global.BED = BED;
const WATER = require('../water.js');
global.WATER = WATER;
const SHOREFACES = require('../shore_faces.js');
global.SHOREFACES = SHOREFACES;
const SHORE = require('../shores.js');

const STEPS = Number(process.argv[2] || 15000);
const SCENE = process.argv[3] || 'cross';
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
		for (let i = 0; i < reach.samples.length; i++) { const s = reach.samples[i]; s.w = 2; s.wRef = 2; s.wExcess = 0; }
		const last = reach.samples.length - 1;
		if (reach.samples[0].wl <= reach.samples[last].wl) for (let i = 0; i < reach.samples.length; i++) { const s = reach.samples[i]; s.q = reach.discharge; s.qBase = reach.discharge; s.qRef = reach.discharge; }
		RIVER.buildFootprints(map, reach);
		reaches.push(reach);
	}
}
const river = { reaches };
SHORE.seed(river, LAW.SOURCE_SEDIMENT);
for (let i = 0; i < STEPS; i++) SHORE.step(map, 0.25, {});
const rs = SHORE.current.reaches;

// ASCII grid: mark left bank 'L', right bank 'R', both 'X', mouth '#'
const W = map.nx, H = map.ny;
const G = [];
for (let y = 0; y < H; y++) { G.push(new Array(W).fill(' ')); }
for (let r = 0; r < rs.length; r++) {
	const b = rs[r];
	for (let i = 0; i < b.n; i++) {
		const xl = Math.round(b.leftX[i]), yl = Math.round(b.leftY[i]);
		const xr = Math.round(b.rightX[i]), yr = Math.round(b.rightY[i]);
		if (xl>=0&&xl<W&&yl>=0&&yl<H) G[yl][xl] = G[yl][xl]==='R'?'X':'L';
		if (xr>=0&&xr<W&&yr>=0&&yr<H) G[yr][xr] = G[yr][xr]==='L'?'X':'R';
	}
}
// print every other row to keep height readable
let out = '';
for (let y = 0; y < H; y += 1) {
	let row = G[y].join('');
	out += String(y).padStart(3,' ') + '|' + row + '\n';
}
require('node:fs').writeFileSync('shore_ascii.txt', out);
console.log('wrote shore_ascii.txt  W='+W+' H='+H+' reaches='+rs.length);
for (let r=0;r<rs.length;r++){
	console.log('reach '+r+' n='+rs[r].n+' seam='+!!rs[r].seam);
}
