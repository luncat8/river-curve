// owns: DOM-stub smoke for the settings panel, live tilt and explicit regeneration
// edit for: new rows, boot wiring, canvas sizing assertions

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

class Element {
	constructor(tag) {
		this.tagName = tag.toUpperCase();
		this.children = [];
		this.listeners = Object.create(null);
		this.style = {};
		this.dataset = {};
		this.classList = { add() {}, remove() {}, contains: () => false };
		this._value = '';
		this.textContent = '';
		this.id = '';
		this.type = '';
		this.className = '';
		this.htmlFor = '';
		this.width = 300;
		this.height = 150;
	}
	get value() {
		return this._value;
	}
	set value(next) {
		this._value = String(next);
	}
	get options() {
		const list = [];
		for (const child of this.children) {
			if (child.tagName === 'OPTGROUP') list.push(...child.children);
			else list.push(child);
		}
		return list;
	}
	append(...nodes) {
		this.children.push(...nodes);
		for (const node of nodes) node.parentNode = this;
	}
	appendChild(node) {
		this.append(node);
		return node;
	}
	addEventListener(type, handler) {
		(this.listeners[type] ||= []).push(handler);
	}
	removeEventListener(type, handler) {
		const list = this.listeners[type] || [];
		this.listeners[type] = list.filter(fn => fn !== handler);
	}
	dispatch(type) {
		for (const handler of this.listeners[type] || []) handler({ target: this });
	}
	getBoundingClientRect() {
		return { left: 0, top: 0, width: 320, height: 480 };
	}
	getContext() {
		return makeContext();
	}
	setAttribute(name, value) {
		this[name] = value;
	}
}

function makeContext() {
	return {
		imageSmoothingEnabled: true,
		fillStyle: '',
		strokeStyle: '',
		lineWidth: 1,
		setTransform() {},
		fillRect() {},
		drawImage() {},
		strokeRect() {},
		createImageData(width, height) {
			return { width, height, data: new Uint8ClampedArray(width * height * 4) };
		},
		putImageData() {},
	};
}

const canvas = new Element('canvas');
const document = {
	body: new Element('body'),
	createElement(tag) {
		return new Element(tag);
	},
	getElementById(id) {
		return id === 'canv' ? canvas : null;
	},
};
const window = { devicePixelRatio: 3, addEventListener() {} };

const close = (actual, expected, label, tolerance = 1e-6) =>
	assert.ok(Math.abs(actual - expected) < tolerance, `${label || ''}: ${actual} != ${expected}`);

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
assert.ok(sources.indexOf('render.js') > sources.indexOf('water.js'), 'render.js loads after the simulation owners');
assert.ok(sources.indexOf('ui.js') > sources.indexOf('render.js'), 'ui.js loads after render.js');
assert.ok(sources.indexOf('main.js') === sources.length - 1, 'main.js is the boot tail');

const scope = vm.createContext({ document, window });
for (const source of sources) {
	vm.runInContext(fs.readFileSync(path.join(root, source), 'utf8'), scope, { filename: source });
}

const app = vm.runInContext('APP', scope);
const UI = vm.runInContext('UI', scope);
const RENDER = vm.runInContext('RENDER', scope);
const MAP = vm.runInContext('MAP', scope);

assert.equal(app.noise, 0.1);
assert.equal(app.map.tilt, 0);
assert.equal(UI.rows.noise.input.value, '0.1');
assert.equal(UI.rows.tilt.input.value, '0');
assert.equal(UI.rows.view.control.value, 'height');
	assert.deepEqual(Array.from(UI.rows.view.control.options).map(option => option.textContent), ['Height', 'Gradient']);
	assert.equal(UI.rows.view.control.parentNode.children[0].textContent, 'Mode');
	assert.equal(UI.rows.view.control.parentNode.children[0].htmlFor, 'ctl-view');
	assert.equal(RENDER.mode, 'height');
assert.equal(canvas.width, 640, 'canvas backing width caps DPR at 2');
assert.equal(canvas.height, 960, 'canvas backing height caps DPR at 2');
assert.equal(RENDER.view.scale, 1.875, 'world keeps its aspect ratio');
assert.equal(RENDER.view.ox, 40, 'world is centered horizontally');
assert.equal(RENDER.view.oy, 0, 'world fills the height');

const originalDraw = RENDER.draw;
let draws = 0;
RENDER.draw = map => {
	draws++;
	originalDraw.call(RENDER, map);
};

// noise is a generation parameter: the slider queues it, regeneration applies it
const heightsBefore = Float32Array.from(app.map.heights);
const reserveBefore = Float32Array.from(app.map.reserve);
UI.rows.noise.input.value = '0.15';
UI.rows.noise.input.dispatch('input');
assert.equal(app.noise, 0.15);
assert.equal(UI.rows.noise.output.textContent, '0.150');
assert.deepEqual(Array.from(app.map.heights), Array.from(heightsBefore), 'noise stays pending until regenerate');
assert.deepEqual(Array.from(app.map.reserve), Array.from(reserveBefore), 'pending noise leaves the reserve alone');
const drawsBeforeRegenerate = draws;
UI.rows.regenerate.dispatch('click');
assert.ok(draws > drawsBeforeRegenerate, 'regenerate redraws the terrain');
let maxHeight = 0;
for (let i = 0; i < app.map.heights.length; i++) maxHeight = Math.max(maxHeight, app.map.heights[i]);
assert.notDeepEqual(Array.from(app.map.heights), Array.from(heightsBefore), 'regenerate applies the new amplitude');
assert.ok(maxHeight > 0 && maxHeight <= 0.15 + 1e-6, 'noise stays within its amplitude');
close(app.map.reserve[0], 0.05, 'regenerate rebaselines the reserve');

// tilt is a live potential: it must not rewrite heights, reserve or total material
const tiltHeights = Float32Array.from(app.map.heights);
const tiltMass = MAP.total(app.map);
UI.rows.tilt.input.value = '0.1';
const drawsBeforeTilt = draws;
UI.rows.tilt.input.dispatch('input');
assert.ok(draws > drawsBeforeTilt, 'tilt redraws the terrain');
assert.equal(app.map.tilt, 0.1);
assert.equal(UI.rows.tilt.output.textContent, '+0.100');
assert.deepEqual(Array.from(app.map.heights), Array.from(tiltHeights), 'tilt leaves heights untouched');
assert.equal(MAP.total(app.map), tiltMass, 'tilt is not material');
close(app.map.reserve[0], 0.05, 'tilt leaves the reserve untouched');
UI.rows.regenerate.dispatch('click');
assert.equal(app.map.tilt, 0.1, 'regeneration keeps the live tilt');

// gradient view samples the ground potential, so global tilt contributes to it
const originalGround = MAP.ground;
let groundCalls = 0;
MAP.ground = (map, i) => {
	groundCalls++;
	return originalGround(map, i);
};
UI.rows.view.control.value = 'gradient';
UI.rows.view.control.dispatch('change');
assert.equal(RENDER.mode, 'gradient');
assert.ok(groundCalls > 0, 'gradient view samples ground potential');
MAP.ground = originalGround;
UI.rows.view.control.value = 'height';
UI.rows.view.control.dispatch('change');
assert.equal(RENDER.mode, 'height');

// fixed seed + same amplitude restores the identical field
UI.rows.noise.input.value = '0.1';
UI.rows.noise.input.dispatch('input');
UI.rows.regenerate.dispatch('click');
const stable = Float32Array.from(app.map.heights);
UI.rows.regenerate.dispatch('click');
assert.deepEqual(Array.from(app.map.heights), Array.from(stable), 'fixed seed is deterministic');

// zero amplitude is the flat baseline
UI.rows.noise.input.value = '0';
UI.rows.noise.input.dispatch('input');
UI.rows.regenerate.dispatch('click');
for (let i = 0; i < app.map.heights.length; i++) {
	assert.equal(app.map.heights[i], 0, `flat baseline at ${i}`);
}
close(MAP.total(app.map), app.map.nx * app.map.ny * 0.05, 'flat baseline keeps the reserve ledger', 1e-4);

// restore the default scene for any later checks
UI.rows.noise.input.value = '0.1';
UI.rows.noise.input.dispatch('input');
UI.rows.regenerate.dispatch('click');
assert.equal(UI.rows.noise.output.textContent, '0.100');

console.log('gui_fixtures=pass');
console.log(`canvas=${canvas.width}x${canvas.height}`);
