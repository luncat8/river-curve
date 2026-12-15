// owns: classic-script boot, panel wiring and view-switch fixtures
// edit for: DOM stubs, control dispatch cases

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeContext() {
	const calls = { images: 0, draws: 0, strokes: 0 };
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
		drawImage() { calls.draws++; },
		beginPath() {},
		moveTo() {},
		lineTo() {},
		stroke() { calls.strokes++; },
		createImageData(width, height) {
			return { width, height, data: new Uint8ClampedArray(width * height * 4) };
		},
		putImageData() { calls.images++; },
	};
	return { ctx, calls };
}

function makeElement(tag) {
	const listeners = new Map();
	const classes = new Set();
	const element = {
		tagName: tag.toUpperCase(),
		children: [],
		style: {},
		_listeners: listeners,
		appendChild(child) { this.children.push(child); return child; },
		append(...children) { for (const child of children) this.appendChild(child); },
		addEventListener(type, listener) { listeners.set(type, listener); },
		dispatch(type) { const listener = listeners.get(type); if (listener) listener(); },
		set textContent(value) { this._text = String(value); },
		get textContent() { return this._text || ''; },
		set value(value) { this._value = value; },
		get value() { return this._value; },
		set className(value) { classes.clear(); for (const name of String(value).split(/\s+/)) if (name) classes.add(name); },
		get className() { return Array.from(classes).join(' '); },
		addClass(name) { classes.add(name); },
		removeClass(name) { classes.delete(name); },
		toggleClass(name, force) { const on = force === undefined ? !classes.has(name) : force; if (on) classes.add(name); else classes.delete(name); },
		getBoundingClientRect() { return { width: 800, height: 600 }; },
		getContext() { return element._ctx; },
	};
	return element;
}

const { ctx, calls } = makeContext();
const canvas = makeElement('canvas');
canvas._ctx = ctx;
const document = {
	body: makeElement('body'),
	createElement: tag => {
		const element = makeElement(tag);
		if (tag === 'canvas') element._ctx = ctx;
		return element;
	},
	getElementById: id => (id === 'canv' ? canvas : null),
	addEventListener() {},
};
const window = { devicePixelRatio: 1, addEventListener() {} };

const root = path.join(__dirname, '..');
const sources = ['map.js', 'law.js', 'bed.js', 'curve.js', 'river.js', 'water.js', 'render.js', 'ui.js', 'main.js'];
const scope = vm.createContext({ document, window, Math, Float32Array, Int32Array, Uint8ClampedArray, console });
for (const source of sources) {
	vm.runInContext(fs.readFileSync(path.join(root, source), 'utf8'), scope, { filename: source });
}

const app = vm.runInContext('APP', scope);
assert.ok(app.map && app.map.heights.length === 128 * 256, 'boot creates a terrain map');
assert.equal(app.map.tilt, 0.05, 'boot seeds the live tilt');
assert.equal(app.scene.map, app.map, 'scene points at the live map');
assert.equal(app.scene.river.reaches.length, 1, 'boot creates one centerline reach');
assert.ok(app.scene.river.reaches[0].samples.length > 2, 'reach has sampled geometry');
for (const sample of app.scene.river.reaches[0].samples) {
	assert.ok(Number.isFinite(sample.kappa), 'centerline curvature is finite');
	assert.ok(Number.isFinite(sample.speed), 'section speed is finite');
}
assert.ok(calls.strokes > 0, 'boot renders the centerline');

function walk(element, visit) {
	visit(element);
	for (const child of element.children) walk(child, visit);
}
const inputs = [];
const buttons = [];
walk(document.body, element => {
	if (element.tagName === 'INPUT') inputs.push(element);
	if (element.tagName === 'BUTTON') buttons.push(element);
});
assert.equal(inputs.length, 2, 'terrain panel has noise and tilt sliders');
assert.equal(buttons.length, 5, 'view panel has map and river mode buttons');

// noise amplitude regenerates terrain; tilt is a live read-time value
inputs[0].value = '0.2';
inputs[0].dispatch('input');
assert.ok(Math.max(...app.map.heights) > 0.15, 'noise slider regenerates terrain');
assert.equal(app.map.tilt, 0.05, 'noise change leaves tilt alone');
inputs[1].value = '0.1';
inputs[1].dispatch('input');
assert.equal(app.map.tilt, 0.1, 'tilt slider updates the live potential');

// view buttons switch renderer-owned state
buttons.find(button => button.textContent === 'Total height gradient').dispatch('click');
assert.equal(vm.runInContext('RENDER.mapView', scope), 'gradient', 'map view switches');
buttons.find(button => button.textContent === 'Curvature').dispatch('click');
assert.equal(vm.runInContext('RENDER.riverView', scope), 'curvature', 'river view switches');
assert.equal(calls.draws >= 1, true, 'view changes redraw');

console.log('dom_smoke=pass');
