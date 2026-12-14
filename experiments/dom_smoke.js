// owns: headless DOM smoke — boots main/ui/render with a minimal DOM stub, exercises controls, pointer, frames
// edit for: stub additions, interaction sequence
'use strict';
const { loadIndex } = require('./load');

function makeCtx2d() {
	const noop = () => {};
	const ctx = {
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		putImageData: noop,
		drawImage: noop,
		setTransform: noop,
		fillRect: noop,
		beginPath: noop,
		moveTo: noop,
		lineTo: noop,
		closePath: noop,
		fill: noop,
		stroke: noop,
		arc: noop,
		fillText: noop,
	};
	return ctx;
}
function makeEl(tag) {
	const el = {
		tagName: tag,
		children: [],
		style: {},
		className: '',
		id: '',
		textContent: '',
		value: '',
		checked: false,
		width: 0,
		height: 0,
		listeners: {},
		appendChild(c) { this.children.push(c); c.parent = this; return c; },
		removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
		addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); },
		removeEventListener() {},
		dispatch(type, ev) { (this.listeners[type] || []).forEach(fn => fn(ev || {})); },
		getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
		getContext() { return makeCtx2d(); },
		setPointerCapture() {},
		releasePointerCapture() {},
		_fire(type, ev) { (this.listeners[type] || []).forEach(fn => fn(ev || {})); },
	};
	Object.defineProperty(el, 'innerHTML', {
		set(v) { el.children.length = 0; },
		get() { return ''; },
	});
	return el;
}

// inject a minimal document/window into the loaded sandbox *before* main.js runs; loader joins all scripts,
// so instead we build the sandbox here with stub DOM and then load scripts one by one.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const order = [];
const re = /<script\s+src="([^"]+)"/g;
let m;
while ((m = re.exec(html))) order.push(m[1]);

const canvas = makeEl('canvas');
const stage = makeEl('div');
const panel = makeEl('aside');
const byId = { canv: canvas, stage: stage, panel: panel };
let rafQueue = [];
const sandbox = {
	console, Math, Date, Float32Array, Uint8ClampedArray, Uint8Array, Int32Array, Array, Object, JSON, Number, String, Boolean, Error,
	isFinite, isNaN, parseInt, parseFloat,
	performance: { now: () => sandbox.__now },
	__now: 0,
	requestAnimationFrame: fn => { rafQueue.push(fn); return rafQueue.length; },
	devicePixelRatio: 1,
	addEventListener: () => {},
	ResizeObserver: class { constructor(fn) { this.fn = fn; } observe() {} disconnect() {} },
	document: {
		getElementById: id => byId[id] || null,
		createElement: tag => makeEl(tag),
	},
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

let fails = 0;
function check(name, ok, detail) {
	if (!ok) { fails++; console.error('FAIL ' + name + (detail ? ' — ' + detail : '')); }
	else console.log('ok   ' + name + (detail ? ' — ' + detail : ''));
}
function loadScripts() {
	const code = '"use strict";\n' + order.map(s => fs.readFileSync(path.join(ROOT, s), 'utf8')).join('\n;\n') +
		'\n;({ MAP, LAW, CURVE, WATER, RIVER, MAIN, UI, RENDER });';
	return vm.runInContext(code, sandbox);
}

let top;
try {
	top = loadScripts();
} catch (err) {
	console.error('boot threw:', err);
	process.exit(1);
}
const { MAP, LAW, CURVE, WATER, RIVER, MAIN, UI, RENDER } = top;
check('boot without exception', true);

// after boot, requestAnimationFrame should have a queued frame
check('frame queued', rafQueue.length > 0, 'queued=' + rafQueue.length);

// run frames
function runFrames(n) {
	for (let i = 0; i < n; i++) {
		sandbox.__now += 16.7;
		const q = rafQueue;
		rafQueue = [];
		for (const fn of q) fn(sandbox.__now);
	}
}
try {
	runFrames(5);
	check('frames run without exception', true);
} catch (err) {
	check('frames run without exception', false, err.stack);
}

// inspect UI rows built
const labels = [];
(function walk(el) {
	for (const c of el.children) { if (c.tagName === 'label' && c.textContent) labels.push(c.textContent); walk(c); }
})(panel);
const needLabels = ['Water solver mode', 'Debug view', 'Simulation speed', 'Roughness n', 'Erosion threshold', 'Deposition threshold',
	'Capacity a', 'Capacity exponent k', 'Global tilt', 'Noise amplitude', 'Seed', 'Shore erosion', 'Bed erosion (dynamic E1)',
	'Tight-angle rule', 'Elastic limit', 'Source sediment', 'Migration rate'];
const missing = needLabels.filter(l => !labels.includes(l));
check('settings rows present', missing.length === 0, missing.length ? 'missing=' + missing.join(',') : 'all ' + needLabels.length);
check('source list has source row', panel.children.some(c => c.id === 'sources' || (c.children && c.children.some && c.children.some(x => x.id === 'sources'))), '');

// find the mode <select> under panel and check 5 mode options
function findAll(el, pred, out) {
	out = out || [];
	if (pred(el)) out.push(el);
	for (const c of el.children || []) findAll(c, pred, out);
	return out;
}
const selects = findAll(panel, e => e.tagName === 'select');
const modeSel = selects.find(s => s.children.some(o => o.value === 'centerline'));
const modeOpts = modeSel ? modeSel.children.map(o => o.value) : [];
check('mode selector lists five modes', modeOpts.length === 5 && ['centerline', 'shores', 'gas', 'body', 'spline'].every(v => modeOpts.includes(v)), modeOpts.join(','));
const viewSel = selects.find(s => s.children.some(o => o.value === 'speed'));
const viewOpts = viewSel ? viewSel.children.map(o => o.value) : [];
check('debug views include speed/sediment/width/Q/slope/pressure', ['speed', 'sediment', 'width', 'Q', 'slope', 'pressure'].every(v => viewOpts.includes(v)), viewOpts.join(','));

// pointer add source: canvas pointerdown at a world point
const beforeSources = panel.children.length;
const rect = { left: 0, top: 0, width: 800, height: 600 };
// find scene object through a canvas focus? we can trigger pointerdown on canvas
try {
	canvas.dispatch('pointerdown', { button: 0, clientX: 200, clientY: 200, pointerId: 1, pointerType: 'mouse', preventDefault() {} });
	runFrames(3);
	check('pointer add works without exception', true);
} catch (err) {
	check('pointer add works without exception', false, err.stack);
}

// change tilt slider: check live tilt no terrain rebuild: find input for tilt by scanning for input with id ctl-tilt
const inputs = findAll(panel, e => e.tagName === 'input' && e.id);
const tiltInput = inputs.find(i => i.id === 'ctl-tilt');
check('tilt input exists', !!tiltInput);
if (tiltInput) {
	try {
		tiltInput.value = '4.5';
		tiltInput.dispatch('input', {});
		check('tilt change no exception', true);
	} catch (err) { check('tilt change no exception', false, err.stack); }
}
// seed input changes map but no crash
const seedInput = inputs.find(i => i.id === 'ctl-seed');
if (seedInput) {
	try { seedInput.value = '42'; seedInput.dispatch('input', {}); check('seed change no exception', true); }
	catch (err) { check('seed change no exception', false, err.stack); }
}

// pause button + step/reset buttons exist
const buttons = findAll(panel, e => e.tagName === 'button');
const btnTexts = buttons.map(b => b.textContent);
check('pause/step/reset buttons present', ['Pause', 'Step', 'Reset'].every(t => btnTexts.includes(t)), btnTexts.join('|'));

// resize aspect mapping: toWorld uses scale/offset; check RENDER object via canvas drag doesn't crash
try {
	canvas.dispatch('pointermove', { clientX: 300, clientY: 250, pointerId: 1 });
	canvas.dispatch('pointerup', { clientX: 300, clientY: 250, pointerId: 1 });
	canvas.dispatch('contextmenu', { preventDefault() {} });
	canvas.dispatch('wheel', { preventDefault() {} });
	runFrames(2);
	check('pointer move/up/context/wheel no exception', true);
} catch (err) { check('pointer move/up/context/wheel no exception', false, err.stack); }

console.log(fails ? 'DOM SMOKE FAILURES: ' + fails : 'dom smoke passed');
process.exit(fails ? 1 : 0);
