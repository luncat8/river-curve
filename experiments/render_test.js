// owns: renderer view-mode and aspect-fit fixtures
// edit for: palette/layer changes, canvas stubs

const assert = require('node:assert/strict');
const RENDER = require('../render.js');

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
		fill() { calls.fills++; calls.ops.push({ op: 'fill' }); },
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

// union outline: two corridors crossing keep only dry-side edges — no outline segment
// may sit inside either corridor, so overlapping reaches read as connected water
{
	const horizontal = {
		n: 4,
		leftX: Float64Array.from([0, 9, 11, 20]),
		leftY: Float64Array.from([9, 9, 9, 9]),
		rightX: Float64Array.from([0, 9, 11, 20]),
		rightY: Float64Array.from([11, 11, 11, 11]),
		samples: null,
	};
	const vertical = {
		n: 4,
		leftX: Float64Array.from([9, 9, 9, 9]),
		leftY: Float64Array.from([0, 9, 11, 20]),
		rightX: Float64Array.from([11, 11, 11, 11]),
		rightY: Float64Array.from([0, 9, 11, 20]),
		samples: null,
	};
	const fit = { x: 0, y: 0, scale: 1 };
	const opStart = calls.ops.length;
	const fillsBefore = calls.fills;
	RENDER.drawShores(ctx, { reaches: [horizontal, vertical] }, fit);
	assert.equal(calls.fills - fillsBefore, 2, 'union fill covers each corridor once');
	// the mask polygons also record move/line ops: restart at the last fill so only
	// the outline stroke's segments are inspected
	let outline = [];
	let seg = null;
	for (let i = opStart; i < calls.ops.length; i++) {
		const o = calls.ops[i];
		if (o.op === 'fill') {
			outline = [];
			seg = null;
			continue;
		}
		if (o.op === 'stroke') break;
		if (o.op === 'move') seg = [o.x, o.y];
		else if (o.op === 'line' && seg) {
			outline.push([seg[0], seg[1], o.x, o.y]);
			seg = [o.x, o.y];
		}
	}
	assert.equal(outline.length, 12, 'the plus outline is 12 boundary segments');
	for (const [ax, ay, bx, by] of outline) {
		const mx = (ax + bx) * 0.5;
		const my = (ay + by) * 0.5;
		const inH = mx > 0 && mx < 20 && my > 9 && my < 11;
		const inV = mx > 9 && mx < 11 && my > 0 && my < 20;
		assert.ok(!inH && !inV, `outline segment (${mx}, ${my}) stays outside the corridors`);
	}
}
console.log('render_fixtures=pass');
