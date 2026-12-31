// owns: curved-river scene fixtures — in-page scene selector boot, disjoint bank edit cells,
// migration keeps moving
// edit for: preset scene shape, migration threshold, step budget

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// one entry page: the curved scene is picked by the in-page selector, not by a second html file
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.equal(sources[sources.length - 1], 'main.js', 'index.html boots last');
assert.ok(!fs.existsSync(path.join(root, 'preset-curved.html')), 'no separate preset page: scenes are selected in the panel');

const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');

const close = (actual, expected, label, tol = 1e-6) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// BED.curvePath runs every row once, is 4-connected and spans the source row to the bottom sink
const pm = MAP.create(0.05);
pm.tilt = 0.2;
MAP.generate(pm, 7, 0.1);
const preset = BED.curvePath(pm, 16, 120, 0.2);
const rows = new Set();
let stepsOk = true;
for (let k = 0; k < preset.length; k++) {
	const cell = preset[k];
	rows.add((cell / pm.nx) | 0);
	if (k === 0) continue;
	const px = preset[k - 1] % pm.nx;
	const py = (preset[k - 1] / pm.nx) | 0;
	const cx = cell % pm.nx;
	const cy = (cell / pm.nx) | 0;
	if (Math.abs(cx - px) + Math.abs(cy - py) !== 1) stepsOk = false;
}
assert.ok(stepsOk, 'curved path cells are 4-connected');
assert.equal(rows.size, pm.ny - Math.round((pm.ny - 1) * 0.2), 'curved path covers every row from the source to the sink');
const first = preset[0] % pm.nx;
const last = preset[preset.length - 1] % pm.nx;
close(first, pm.nx >> 1, 'curved path starts under the source');
assert.ok(Math.abs(last - (pm.nx >> 1)) <= 17, 'curved path ends near the sink column');

// the preset boots a meandering reach with live curvature, open source by default
const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, 0.1);
const path0 = BED.curvePath(map, 16, 120, 0.2);
BED.dig(map, path0, RIVER.BAND);
const river = RIVER.create(map, path0);
const reach = river.reaches[0];
const samples = reach.samples;
const bootK = Math.max(...samples.map(s => Math.abs(s.kappa)));
assert.ok(bootK > 0.02, `preset boots a visibly curved reach (kappaMax ${bootK.toFixed(3)})`);
// the reach runs the whole channel, at one station per SAMPLE_SPACING cells of arc length,
// so the count tracks the density knob
let reachLen = 0;
for (let i = 1; i < samples.length; i++) reachLen += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
const drop = samples[samples.length - 1].y - samples[0].y;
assert.ok(reachLen > drop * 1.05, `preset reach spans the map (${reachLen.toFixed(1)} over a ${drop.toFixed(1)} drop)`);
const expected = Math.round(reachLen / RIVER.SAMPLE_SPACING) + 1;
assert.ok(Math.abs(samples.length - expected) <= 3, `preset reach samples the whole map (${samples.length} vs ${expected})`);
assert.ok(samples[0].wl > samples[samples.length - 1].wl, 'preset reach carries a positive head');
assert.ok(samples.every(s => s.q > 0), 'preset reach carries its discharge through pooled sections');
assert.ok(samples.filter(s => s.slope > 0).length > samples.length * 0.7, 'most preset sections have a live slope');

// default clear-water run: erosion keeps moving the centreline and the width stays bounded
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
const initial = samples.map(s => [s.x, s.y]);
function distanceToInitial(x, y) {
	let best = Infinity;
	for (let i = 1; i < initial.length; i++) {
		const ax = initial[i - 1][0];
		const ay = initial[i - 1][1];
		const bx = initial[i][0];
		const by = initial[i][1];
		const vx = bx - ax;
		const vy = by - ay;
		const l2 = vx * vx + vy * vy;
		let t = l2 > 0 ? ((x - ax) * vx + (y - ay) * vy) / l2 : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const dx = x - (ax + vx * t);
		const dy = y - (ay + vy * t);
		const d = dx * dx + dy * dy;
		if (d < best) best = d;
	}
	return Math.sqrt(best);
}
function travel() {
	let sum = 0;
	for (const s of reach.samples) sum += distanceToInitial(s.x, s.y);
	return sum / reach.samples.length;
}
const early = [];
for (let step = 0; step < 3000; step++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	if ((step + 1) % 1000 === 0) early.push(travel());
}
assert.ok(early[2] > 0.7, `erosion keeps moving the centerline (mean travel ${early[2].toFixed(2)} cells)`);
assert.ok(early[2] > early[1] && early[1] > early[0], 'travel grows steadily rather than stalling at boot');
// a later window keeps moving: travel away from the initial curve keeps growing after the boot transient
const late = [];
for (let step = 0; step < 4000; step++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX, { recycle: false });
	if ((step + 1) % 2000 === 0) late.push(travel());
}
assert.ok(late[1] > late[0] + 0.1, `late erosion keeps moving the centerline (${late[0].toFixed(2)} -> ${late[1].toFixed(2)} cells)`);
assert.ok(late[1] > early[2], 'travel continues past the early window');
const led = WATER.ledgerReconcile(map, river);
assert.ok(Math.abs(led.residual) < 1e-9, `preset ledger closes: residual ${led.residual}`);
assert.ok(Math.abs(led.drift) < 1e-12, `preset ledger drift stays tiny (${led.drift})`);
assert.ok(led.eroded > led.deposited, 'clear-water source erodes more than it deposits');
const widthMean = reach.samples.reduce((a, s) => a + s.w, 0) / reach.samples.length;
assert.ok(widthMean < 12, `width stays bounded on the curved preset (${widthMean.toFixed(1)})`);
assert.ok(reach.samples.every(s => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.w)), 'preset state stays finite');

// a live step edits no cell with both erosion and deposition on the same step: the banks are disjoint
{
	const carved = new Set();
	const filled = new Set();
	const carve = MAP.carve;
	const fillCapped = MAP.fillCapped;
	// growth digging (BED.dig, the channel-extension edit) also carves through MAP.carve;
	// it is a separate mechanism from the flow bank edits this invariant is about
	let digging = false;
	const digFn = BED.dig;
	BED.dig = function (m, cells, halfBand) {
		digging = true;
		const r = digFn.call(BED, m, cells, halfBand);
		digging = false;
		return r;
	};
	MAP.carve = function (m, i, wl, demand, cov) {
		const h = m.heights[i];
		const r = m.reserve[i];
		const out = carve.call(MAP, m, i, wl, demand, cov);
		if (!digging && (m.heights[i] !== h || m.reserve[i] !== r)) carved.add(i);
		return out;
	};
	MAP.fillCapped = function (m, i, target, cov, fraction) {
		const h = m.heights[i];
		const out = fillCapped.call(MAP, m, i, target, cov, fraction);
		if (m.heights[i] !== h) filled.add(i);
		return out;
	};
	const m2 = MAP.create(0.05);
	m2.tilt = 0.2;
	MAP.generate(m2, 7, 0.1);
	const p2 = BED.curvePath(m2, 16, 120, 0.2);
	BED.dig(m2, p2, RIVER.BAND);
	const r2 = RIVER.create(m2, p2);
	WATER.seedSediment(r2);
	for (let step = 0; step < 200; step++) {
		carved.clear();
		filled.clear();
		WATER.stepRiver(m2, r2, 0.25, WATER.DN_MAX, { recycle: false });
		let both = 0;
		for (const cell of carved) if (filled.has(cell)) both++;
		assert.equal(both, 0, `step ${step} erodes and deposits disjoint cells`);
	}
	MAP.carve = carve;
	MAP.fillCapped = fillCapped;
	BED.dig = digFn;
}

// loop mode is a closed basin: no fresh source input, the source sediment slider is bypassed
{
	const lm = MAP.create(0.05);
	lm.tilt = 0.2;
	MAP.generate(lm, 7, 0.1);
	const lp = BED.curvePath(lm, 16, 120, 0.2);
	BED.dig(lm, lp, RIVER.BAND);
	const lr = RIVER.create(lm, lp);
	WATER.seedSediment(lr, 0);
	WATER.ledgerStart(lm, lr);
	const res = WATER.stepRiver(lm, lr, 0.25, WATER.DN_MAX, { recycle: true });
	close(WATER.ledger.input, 0, 'loop mode has no external input', 1e-12);
	close(res.recycled, res.exported, 'loop returns only the step export', 1e-12);
	close(WATER.ledger.exported, 0, 'loop keeps no sink export', 1e-12);
}

// the preset page boots the same scene in a DOM stub: one reach, live curvature, clear start
{
	const ctx = {
		fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true,
		setTransform() {}, clearRect() {}, fillRect() {}, save() {}, restore() {},
		drawImage() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {},
		closePath() {}, fill() {},
		createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
		putImageData() {}, measureText(text) { return { width: text.length * 7 }; }, fillText() {}, strokeRect() {},
	};
	const makeElement = () => ({
		style: {},
		children: [],
		appendChild(child) { this.children.push(child); return child; },
		append() {},
		addEventListener() {},
		getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
		getContext() { return ctx; },
	});
	const canvas = makeElement();
	canvas._ctx = ctx;
	const document = {
		body: makeElement(),
		createElement() { return makeElement(); },
		getElementById(id) { return id === 'canv' ? canvas : null; },
		addEventListener() {},
	};
	const window = { devicePixelRatio: 1, addEventListener() {}, RIVER_PRESET: 'curved' };
	const scope = vm.createContext({ document, window, Math, Float32Array, Int32Array, Uint8ClampedArray, console });
	for (const src of sources) {
		if (src === 'main.js') vm.runInContext("window.RIVER_PRESET = 'curved';", scope);
		vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), scope, { filename: src });
	}
	const app = vm.runInContext('APP', scope);
	assert.equal(app.recycle, false, 'boot defaults loop off');
	assert.equal(vm.runInContext('LAW.SOURCE_SEDIMENT', scope), 0, 'boot source is clear water');
	assert.ok(app.scene.river.reaches[0].samples.length > 40, 'preset boot samples the curved scene');
	const bootSamples = app.scene.river.reaches[0].samples;
	const kmax = Math.max(...bootSamples.map(s => Math.abs(s.kappa)));
	assert.ok(kmax > 0.02, `preset boot has curvature (${kmax.toFixed(3)})`);
	assert.ok(bootSamples[0].q > 0, 'preset channel is dug: boot reach carries its discharge');
	assert.ok(bootSamples[0].wl > bootSamples[bootSamples.length - 1].wl, 'preset channel descends to the sink');
	assert.ok(bootSamples.filter(s => s.slope > 0).length > bootSamples.length * 0.7, 'preset boot most sections have a live slope');
	const plain = vm.runInContext('APP.sceneId', scope);
	assert.equal(plain, 'curved', 'boot selects the curved scene');
	// the panel segment is the supported way to switch scenes in one page
	assert.ok(vm.runInContext("UI.rows.has('scene')", scope), 'panel exposes the scene selector');
	vm.runInContext("setScene('default')", scope);
	assert.equal(vm.runInContext('APP.sceneId', scope), 'default', 'selector switches back to the default scene');
	assert.ok(vm.runInContext('APP.scene.river.reaches[0].samples.length > 0', scope), 'default scene rebuilds a reach');
	vm.runInContext("setScene('curved')", scope);
	assert.equal(vm.runInContext('APP.sceneId', scope), 'curved', 'selector switches to the curved scene');
	const switched = vm.runInContext('APP.scene.river.reaches[0].samples', scope);
	assert.ok(switched.length > 40, 'curved scene rebuilds a sampled reach');
	const switchedK = Math.max(...switched.map(s => Math.abs(s.kappa)));
	assert.ok(switchedK > 0.02, `switched scene boots with curvature (${switchedK.toFixed(3)})`);
	vm.runInContext("setScene('nope')", scope);
	assert.equal(vm.runInContext('APP.sceneId', scope), 'curved', 'an unknown scene id is ignored');
	// geometric join scenes: two seeded centerlines each, selected like any other scene
	vm.runInContext("setScene('cross')", scope);
	assert.equal(vm.runInContext('APP.sceneId', scope), 'cross', 'selector switches to the cross scene');
	assert.equal(vm.runInContext('APP.scene.river.reaches.length', scope), 2, 'cross scene builds two centerlines');
	vm.runInContext("setScene('rings')", scope);
	assert.equal(vm.runInContext('APP.sceneId', scope), 'rings', 'selector switches to the rings scene');
	assert.equal(vm.runInContext('APP.scene.river.reaches.length', scope), 2, 'rings scene builds two centerlines');
}

console.log('preset_scene_fixtures=pass');
