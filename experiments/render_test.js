// owns: renderer view-mode and aspect-fit fixtures
// edit for: palette/layer changes, canvas stubs

const assert = require('node:assert/strict');
const RENDER = require('../render.js');
const { build, WORLD } = require('./shore_world.js');
const SHOREVIEW = require('../shore_view.js');
const SHOREMETRICS = require('../shore_metrics.js');
const BALANCE = require('../balance.js');
Object.assign(global, WORLD, { RENDER, SHOREVIEW, SHOREMETRICS });

const close = (actual, expected, label) =>
	assert.ok(Math.abs(actual - expected) < 1e-6, `${label || ''}: ${actual} != ${expected}`);

function makeContext() {
	const calls = { draws: [], images: [], strokes: [], lines: 0, paths: 0, ops: [], fills: 0 };
	const ctx = {
		fillStyle: '',
		strokeStyle: '',
		lineWidth: 1,
		imageSmoothingEnabled: true,
		setTransform() {},
		clearRect() {},
		fillRect() {},
		save() {},
		restore() {},
		drawImage(...args) { calls.draws.push(args); },
		beginPath() { calls.paths++; calls.ops.push({ op: 'begin' }); },
		moveTo(x, y) { calls.ops.push({ op: 'move', x, y }); },
		lineTo(x, y) { calls.lines++; calls.ops.push({ op: 'line', x, y }); },
		closePath() { calls.ops.push({ op: 'close' }); },
		arc(x, y, r, a0, a1) { calls.ops.push({ op: 'arc', x, y, r, a0, a1 }); },
		fill() { calls.fills++; calls.ops.push({ op: 'fill' }); },
		clip() { calls.ops.push({ op: 'clip' }); },
		stroke() {
			calls.strokes.push({ style: ctx.strokeStyle, width: ctx.lineWidth });
			calls.ops.push({ op: 'stroke' });
		},
		createImageData(width, height) {
			return { width, height, data: new Uint8ClampedArray(width * height * 4) };
		},
		putImageData(image) { calls.images.push(image); },
		measureText(text) { return { width: text.length * 7 }; },
		fillText() {},
		strokeRect() {},
	};
	return { ctx, calls };
}

const { ctx, calls } = makeContext();
const canvas = {
	width: 0,
	height: 0,
	getContext: () => ctx,
	getBoundingClientRect: () => ({ width: 800, height: 600 }),
};
global.document = {
	createElement: () => ({
		width: 0,
		height: 0,
		getContext: () => ctx,
	}),
};
global.window = { devicePixelRatio: 1 };
RENDER.init(canvas);

function makeMap(tilt = 0) {
	const nx = 128;
	const ny = 256;
	const heights = new Float32Array(nx * ny);
	for (let y = 0; y < ny; y++) {
		for (let x = 0; x < nx; x++) {
			heights[x + y * nx] = 0.05 * (0.5 + 0.5 * Math.sin(x / 13 + y / 23));
		}
	}
	return {
		nx,
		ny,
		heights,
		tilt,
		groundAt: i => heights[i] + tilt * (1 - 2 * ((i / nx) | 0) / (ny - 1)),
	};
}

function resetCalls() {
	calls.draws.length = 0;
	calls.images.length = 0;
	calls.strokes.length = 0;
	calls.lines = 0;
	calls.paths = 0;
}

function packedColors(image) {
	const colors = new Set();
	for (let i = 0; i < image.data.length / 4; i++) {
		const p = i * 4;
		colors.add(`${image.data[p]},${image.data[p + 1]},${image.data[p + 2]}`);
	}
	return colors;
}

// height view: full-field image, varied palette, aspect-preserving fit
resetCalls();
assert.ok(RENDER.setMapView('height'));
RENDER.draw({ map: makeMap() });
assert.equal(calls.draws.length, 1, 'height draws one world image');
const heightImage = calls.images[calls.images.length - 1];
assert.ok(packedColors(heightImage).size > 20, 'height view has varied colors');
close(calls.draws[0][3] / calls.draws[0][4], 128 / 256, 'world aspect is preserved');

// total view: height plus live tilt, ranges over both so the tilted plateau stays visible
assert.ok(RENDER.setMapView('total'));
resetCalls();
RENDER.draw({ map: makeMap(0) });
const flatTotal = Uint8ClampedArray.from(calls.images[calls.images.length - 1].data);
resetCalls();
RENDER.draw({ map: makeMap(0.2) });
const tiltedTotal = calls.images[calls.images.length - 1].data;
assert.notDeepEqual(Uint8ClampedArray.from(tiltedTotal), flatTotal, 'total view includes live tilt');
assert.ok(tiltedTotal[(2 * 128) * 4] > tiltedTotal[(253 * 128) * 4], 'top row reads higher than the bottom row');
assert.ok(RENDER.setMapView('height'));
resetCalls();
RENDER.draw({ map: makeMap(0) });
const flatHeightForTotal = calls.images[calls.images.length - 1].data;
assert.deepEqual(flatTotal, Uint8ClampedArray.from(flatHeightForTotal), 'zero tilt total equals height');

// gradient view: slope palette plus direction arrows, and it reads live tilt
assert.ok(RENDER.setMapView('gradient'));
resetCalls();
RENDER.draw({ map: makeMap(0) });
const flatGradient = Uint8ClampedArray.from(calls.images[calls.images.length - 1].data);
assert.ok(calls.lines > 0, 'gradient view draws direction arrows');
assert.ok(calls.strokes.length >= 1, 'gradient arrows are stroked');
resetCalls();
RENDER.draw({ map: makeMap(0.1) });
const tiltedGradient = Uint8ClampedArray.from(calls.images[calls.images.length - 1].data);
assert.notDeepEqual(tiltedGradient, flatGradient, 'gradient includes tilt');

// height view remains raw terrain: tilt must not leak into the height palette
assert.ok(RENDER.setMapView('height'));
resetCalls();
RENDER.draw({ map: makeMap(0.1) });
const tiltedHeight = Uint8ClampedArray.from(calls.images[calls.images.length - 1].data);
resetCalls();
RENDER.draw({ map: makeMap(0) });
const flatHeight = Uint8ClampedArray.from(calls.images[calls.images.length - 1].data);
assert.deepEqual(tiltedHeight, flatHeight, 'height view ignores tilt');

// river views consume reach metrics; each mode must produce distinct segment colors
const samples = [
	{ x: 10, y: 10, w: 2, d: 0.05, q: 0.01, load: 0.1, speed: 1, kappa: 0 },
	{ x: 12, y: 12, w: 4, d: 0.05, q: 0.04, load: 0.2, speed: 2, kappa: 0.1 },
	{ x: 14, y: 10, w: 8, d: 0.05, q: 0.08, load: 0.3, speed: 3, kappa: -0.2 },
];
const riverScene = { map: makeMap(), river: { reaches: [{ samples }] } };

for (const view of ['speed', 'sediments', 'width', 'q', 'curvature']) {
	resetCalls();
	assert.ok(RENDER.setRiverView(view));
	RENDER.draw(riverScene);
	const segmentStrokes = calls.strokes;
	assert.equal(segmentStrokes.length, 2, `${view} draws one stroke per segment`);
	assert.notEqual(segmentStrokes[0].style, segmentStrokes[1].style, `${view} colors segments by metric`);
}
// live q and width anchor to [0, 0.08+] and [0, 10+] so changing samples[0] does not flash downstream colors
const pulseSamples = [
	{ x: 10, y: 10, w: 2, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0 },
	{ x: 12, y: 12, w: 2, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0 },
	{ x: 14, y: 14, w: 2, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0 },
];
for (const view of ['q', 'width']) {
	resetCalls();
	RENDER.setRiverView(view);
	RENDER.draw({ map: makeMap(), river: { reaches: [{ samples: pulseSamples }] } });
	const tailBefore = calls.strokes[1].style;
	pulseSamples[0].q = 0.08;
	pulseSamples[0].w = 8;
	resetCalls();
	RENDER.draw({ map: makeMap(), river: { reaches: [{ samples: pulseSamples }] } });
	assert.equal(calls.strokes[1].style, tailBefore, `${view} downstream segment color stays unchanged when inlet spikes`);
	assert.notEqual(calls.strokes[0].style, tailBefore, `${view} inlet segment color changes when inlet spikes`);
	pulseSamples[0].q = 0.02;
	pulseSamples[0].w = 2;
}
// remnants render via drawRemnants (muted brown) even when banks are off
resetCalls();
RENDER.layers.banks = false;
RENDER.setRiverView('speed');
RENDER.draw({
	map: makeMap(),
	river: { reaches: [{ samples }], remnants: [{ samples: [{ x: 30, y: 30, w: 2 }, { x: 40, y: 40, w: 2 }] }] },
});
assert.equal(calls.strokes.length, 3, 'remnant draws as one separate dashed path plus 2 active segments');
assert.ok(calls.strokes[0].style.includes('196, 150, 104'), `remnant uses muted brown style (${calls.strokes[0].style})`);
assert.equal(RENDER.setRiverView('pressure'), false, 'unknown river view rejected');
assert.equal(RENDER.setMapView('pressure'), false, 'unknown map view rejected');

// cursor probe: bilinear height/ground and stencil gradient include live tilt; nearest section is found
const probeMap = makeMap(0.1);
probeMap.nx = 128;
probeMap.ny = 256;
RENDER.setMapView('height');
RENDER.setRiverView('speed');
const probeScene = { map: probeMap, river: { reaches: [{ samples }] } };
const mid = RENDER.probePoint(probeScene, 10.5, 10.5);
close(mid.height, RENDER.samplePoint(probeMap, 10.5, 10.5, false), 'probe height reads stored terrain');
close(mid.ground - mid.height, 0.1 * (1 - 2 * 10.5 / 255), 'probe ground includes live tilt', 1e-6);
assert.ok(mid.mag > 0, 'probe computes a gradient magnitude');
assert.ok(mid.near && mid.index === 0 && mid.distance < 0.71, 'probe snaps to the nearest section');
assert.equal(mid.sample, samples[0], 'probe exposes the section sample');
const far = RENDER.probePoint(probeScene, 80, 80);
assert.equal(far.near, false, 'probe reports no river beyond the radius');
RENDER.setPointer(0, 0);
assert.ok(RENDER.pointer.active, 'pointer becomes active');
RENDER.clearPointer();
assert.equal(RENDER.pointer.active, false, 'pointer clears');

// shores: one fill keeps an island dry, the outline leaves river mouths open
{
	const shore = {
		x: [0, 20, 20, 0, 8, 8, 12, 12],
		y: [0, 0, 20, 20, 8, 12, 12, 8],
		next: [1, 2, 3, 0, 5, 6, 7, 4],
		loops: [{ start: 0 }, { start: 4 }],
		loopCount: 2,
		isEdge: i => i === 2,
	};
	const opStart = calls.ops.length;
	const fillsBefore = calls.fills;
	SHOREVIEW.draw(ctx, null, shore, { x: 0, y: 0, scale: 1 }, 'dq', [], {});
	assert.equal(calls.fills - fillsBefore, 1, 'all water is one fill');
	assert.equal(calls.ops.slice(opStart).filter(o => o.op === 'stroke').length, 1, 'all shores are one stroke');
	const ops = calls.ops.slice(opStart);
	const cut = ops.findIndex(o => o.op === 'fill');
	assert.equal(ops.slice(0, cut).filter(o => o.op === 'line').length, 8, 'the fill closes every loop');
	assert.equal(ops.slice(cut).filter(o => o.op === 'line').length, 7, 'the mouth is not stroked');
	const first = ops.find(o => o.op === 'move');
	assert.deepEqual([first.x, first.y], [0.5, 0.5], 'an integer coordinate is a cell centre');
}

// water and banks between shores are coloured by their own numbers and stay inside the shore
{
	global.BALANCE = BALANCE;
	const { map } = build('curved');
	for (let i = 0; i < 1200; i++) WORLD.TWOSHORES.step(map, 0.25, {});
	const scene = { map, river: { reaches: [{ samples }] }, shore: WORLD.SHORE };
	const looks = new Set();
	const offered = BALANCE.LIST.filter(item => BALANCE.offered(item.id, 'two-shores')).map(item => item.id);
	assert.equal(offered.length, 18, 'the shore mode offers its views');
	for (const view of offered) {
		RENDER.setRiverView(view);
		const opStart = calls.ops.length;
		calls.strokes.length = 0;
		RENDER.draw(scene);
		assert.ok(calls.ops.slice(opStart).some(o => o.op === 'clip'), `${view} is clipped by the shores`);
		assert.ok(RENDER.lastRange.valid && RENDER.lastRange.cmax > RENDER.lastRange.cmin, `${view} has a scale`);
		assert.ok(SHOREMETRICS.describe(view).length > 20, `${view} has a caption`);
		if (SHOREMETRICS.WATER[view]) {
			for (let k = 0; k < WORLD.SHOREFLOW.n; k++) assert.ok(Number.isFinite(SHOREMETRICS.value(view, k)), `${view} is a number`);
			assert.ok(packedColors(SHOREVIEW.image).size > 5, `${view} varies along the water`);
			looks.add(SHOREVIEW.image.data.join());
			continue;
		}
		const { bank } = SHOREMETRICS;
		const values = [];
		for (let i = 0; i < WORLD.SHORE.size; i++) if (WORLD.SHORE.next[i] >= 0) values.push(bank[i]);
		const { cmin, cmax } = RENDER.lastRange;
		assert.ok(values.every(v => v >= cmin - 1e-9 && v <= cmax + 1e-9), `${view} stays on its scale`);
		if (view !== 'bal_cap') assert.ok(Math.max(...values) - Math.min(...values) > 0.05, `${view} varies along the banks`);
		looks.add(values.join());
	}
	assert.equal(looks.size, 18, 'every view shows something else');
	RENDER.setRiverView('bal_gain');
	RENDER.draw(scene);
	assert.equal(RENDER.lastRange.valid, false, 'a centre-line metric has no scale here');

	const F = WORLD.SHOREFLOW;
	const c = F.cell[F.n >> 1];
	const fit = RENDER.fit(map);
	Object.assign(RENDER.pointer, { active: true, x: fit.x + ((c % F.stride) + 0.5) * F.H * fit.scale, y: fit.y + (((c / F.stride) | 0) + 0.5) * F.H * fit.scale });
	RENDER.draw(scene);
	const keys = RENDER.rows.slice(0, RENDER.rowCount).map(r => r.key);
	assert.ok(keys.includes('v') && keys.includes('bed left') && !keys.includes('q'), `hover reads the water (${keys})`);
	RENDER.clearPointer();

	// looking does not change the river, and its colours do not jump between steps
	const before = [WORLD.SHORE.x.join(), F.load.join()].join();
	for (const view of offered) SHOREMETRICS.prepare(map, view);
	assert.equal([WORLD.SHORE.x.join(), F.load.join()].join(), before, 'views only read');
	const range = {};
	let last = 0;
	for (let i = 0; i < 400; i++) {
		WORLD.TWOSHORES.step(map, 0.25, {});
		SHOREMETRICS.prepare(map, 'curvature');
		SHOREMETRICS.scale('curvature', range);
		if (last) assert.ok(Math.abs(range.cmax / last - 1) < 0.02, `scale holds still (${last} to ${range.cmax})`);
		last = range.cmax;
	}
}
// wrapped stations draw clipped home across the seam instead of spilling off the map
{
	const wm = makeMap();
	wm.wrapX = true;
	const seam = [
		{ x: 126, y: 10, w: 4, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0 },
		{ x: 128.5, y: 12, w: 4, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0 },
		{ x: 131, y: 14, w: 4, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0 },
	];
	const hit = RENDER.probePoint({ map: wm, river: { reaches: [{ samples: seam }] } }, 0.5, 12);
	assert.ok(hit.near && hit.index === 1, 'probe finds the wrapped station from the west edge');
	RENDER.layers.banks = true;
	RENDER.setRiverView('speed');
	const fit = RENDER.fit(wm);
	const opStart = calls.ops.length;
	RENDER.draw({ map: wm, river: { reaches: [{ samples: seam }] } });
	const ops = calls.ops.slice(opStart);
	assert.ok(ops.some(o => o.op === 'clip'), 'wrapped river is clipped to the map');
	const pts = ops.filter(o => o.op === 'move' || o.op === 'line');
	assert.ok(pts.some(o => o.x >= fit.x && o.x < fit.x + 4 * fit.scale), 'segment past the east edge reappears at the west edge');
	RENDER.layers.banks = false;
}

// Y wrap repeats bank ribbons as well as the centerline across the horizontal seam
{
	const wm = makeMap();
	wm.wrapY = true;
	const wrapped = [-0.7, 0, 20, 60, 255.3].map((y, i) => ({
		x: 100 - i * 3, y, w: 4, d: 0.05, q: 0.02, load: 0, speed: 0.2, kappa: 0,
	}));
	RENDER.layers.banks = true;
	RENDER.layers.arrows = false;
	RENDER.setRiverView('speed');
	const fit = RENDER.fit(wm);
	const fillsBefore = calls.fills;
	const opStart = calls.ops.length;
	RENDER.draw({ map: wm, river: { reaches: [{ samples: wrapped }] } });
	assert.ok(calls.fills - fillsBefore > wrapped.length - 1, 'Y-wrap repeats the bank ribbon into the next tile');
	const ops = calls.ops.slice(opStart);
	const bottomY = fit.y + (wm.ny - 0.7) * fit.scale;
	const bottomX = fit.x + wrapped[0].x * fit.scale;
	assert.ok(ops.some(o => (o.op === 'move' || o.op === 'line') && Math.abs(o.x - bottomX) < 1e-6 && Math.abs(o.y - bottomY) < 1e-6), 'the previous mouth is drawn at the bottom seam');
	assert.ok(ops.some(o => (o.op === 'move' || o.op === 'line') && Math.abs(o.y - fit.y) < 1e-6), 'the border station is drawn at the top seam');
	RENDER.layers.banks = false;
}

{
	// unwrapped stations cross the seam as ordinary neighbours: banks stay continuous
	// through the joint with no periodic jump
	const pts = [
		{ x: 10, y: 28 }, { x: 10, y: 30 }, { x: 10, y: 32 },
		{ x: 10, y: 34 }, { x: 10, y: 36 },
	];
	RENDER.computeBanks(pts, () => 4, 1, pts.length);
	for (let i = 1; i < pts.length; i++) {
		close(RENDER.bankLY[i] - RENDER.bankLY[i - 1], pts[i].y - pts[i - 1].y, 'the left bank flows across the seam joint');
		close(RENDER.bankRY[i] - RENDER.bankRY[i - 1], pts[i].y - pts[i - 1].y, 'the right bank flows across the seam joint');
		close(RENDER.bankLX[i], RENDER.bankLX[i - 1], 'the left bank holds its line across the seam');
		close(RENDER.bankRX[i], RENDER.bankRX[i - 1], 'the right bank holds its line across the seam');
	}
}
// banks at a bend: the offset follows the corner of the two offset lines instead of cutting
// it, and the inner side is pulled in rather than folding through the channel
{
	const dist = (a, b, c, d) => Math.hypot(c - a, d - b);
	const line = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 4 }];
	RENDER.computeBanks(line, () => 2, 1, line.length);
	// a straight station sits exactly one half-width off the centreline on both sides
	close(dist(line[3].x, line[3].y, RENDER.bankLX[3], RENDER.bankLY[3]), 1, 'a straight bank keeps its half-width');
	close(dist(line[3].x, line[3].y, RENDER.bankRX[3], RENDER.bankRY[3]), 1, 'the other straight bank too');
	// the corner at (2,0) turns left: the outer bank reaches the mitre corner (√2·hw), the
	// inner one is shortened, and neither crosses the centreline
	const mitre = Math.SQRT2;
	assert.ok(dist(2, 0, RENDER.bankRX[1], RENDER.bankRY[1]) > 0.9 * mitre, 'the outer bank reaches the mitre corner instead of cutting it');
	assert.ok(dist(2, 0, RENDER.bankLX[1], RENDER.bankLY[1]) < dist(2, 0, RENDER.bankRX[1], RENDER.bankRY[1]), 'the inner bank is the shortened side of the turn');
}
{
	// a hook whose half-width exceeds the turn radius: both banks stay on their own side, so
	// the ribbon cannot fold a cusp back through the channel
	const hook = [];
	for (let k = 0; k <= 16; k++) {
		const a = -Math.PI / 2 + (k / 16) * Math.PI * 1.7;
		hook.push({ x: 6 + 1.6 * Math.cos(a), y: 6 + 1.6 * Math.sin(a) });
	}
	RENDER.computeBanks(hook, () => 4, 1, hook.length);
	const side = (i, x, y) => {
		const a = hook[Math.max(0, i - 1)];
		const b = hook[Math.min(hook.length - 1, i + 1)];
		return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
	};
	for (let i = 1; i < hook.length - 1; i++) {
		assert.ok(side(i, RENDER.bankLX[i], RENDER.bankLY[i]) >= -1e-9, `the left bank stays left through the hook at ${i}`);
		assert.ok(side(i, RENDER.bankRX[i], RENDER.bankRY[i]) <= 1e-9, `the right bank stays right through the hook at ${i}`);
	}
}
console.log('render_fixtures=pass');
