// L1 headless checks for gui.js + share.js (gui.2 plan §Validation). Run: node experiments/gui-test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ids = [...html.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);

let failures = 0;
function check(name, ok, detail) {
	console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' ' + detail));
	if (!ok) failures++;
}

const context2d = {
	imageSmoothingEnabled: false,
	setTransform() {},
	createImageData(width, height) { return { data: new Uint8ClampedArray(width * height * 4) }; },
};

function makeElement() {
	let value = '';
	return {
		textContent: '',
		hidden: false,
		style: {},
		handlers: {},
		get value() { return value; },
		set value(next) { value = next === undefined || next === null ? '' : String(next); },
		addEventListener(type, fn) { (this.handlers[type] || (this.handlers[type] = [])).push(fn); },
		fire(type, extra) {
			const event = Object.assign({ target: this, currentTarget: this, button: 0, preventDefault() {} }, extra);
			for (const fn of this.handlers[type] || []) fn(event);
		},
		getBoundingClientRect() { return { left: 0, top: 0, width: 512, height: 1024 }; },
		getContext() { return context2d; },
	};
}

function boot(hash) {
	const elements = {};
	for (const id of ids) elements[id] = makeElement();
	for (const match of html.matchAll(/<button[^>]*id="([^"]+)"[^>]*>([^<]*)</g)) {
		elements[match[1]].textContent = match[2];
	}
	for (const match of html.matchAll(/<input[^>]*id="([^"]+)"[^>]*value="([^"]*)"/g)) {
		elements[match[1]].value = match[2];
	}
	const copied = [];
	const windowHandlers = {};
	const location = { hash: hash || '', pathname: '/index.html', search: '', href: 'file:///index.html' + (hash || '') };
	const ctx = {
		console,
		document: {
			readyState: 'complete',
			getElementById: id => elements[id] || null,
			createElement: () => makeElement(),
			addEventListener() {},
		},
		window: {
			innerWidth: 1280,
			innerHeight: 800,
			devicePixelRatio: 1,
			addEventListener(type, fn) { (windowHandlers[type] || (windowHandlers[type] = [])).push(fn); },
		},
		navigator: {
			clipboard: {
				writeText(text) {
					copied.push(text);
					return { then(onOk) { onOk(); return this; } };
				},
			},
		},
		location,
		history: {
			replaceState(state, title, url) {
				const at = url.indexOf('#');
				location.hash = at < 0 ? '' : url.slice(at);
				location.href = 'file:///index.html' + location.hash;
			},
		},
		requestAnimationFrame() { return 0; },
		setTimeout(fn, ms) { const timer = setTimeout(fn, ms); if (timer.unref) timer.unref(); return timer; },
		clearTimeout,
	};
	ctx.globalThis = ctx;
	vm.createContext(ctx);
	for (const file of scripts) {
		vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
	}
	const at = expression => vm.runInContext(expression, ctx);
	return {
		at, elements, copied, windowHandlers, location,
		sim: at('sim'), terrain: at('terrain'), hydro: at('hydro'), graph: at('graph'),
		gui: at('gui'), share: at('share'), setGraphMode: at('setGraphMode'),
	};
}

function checksum(array) {
	let sum = 0;
	for (let i = 0; i < array.length; i++) sum += array[i];
	return sum;
}

// ------------------------------------------------------------ static structure

check('ids_unique', new Set(ids).size === ids.length, ids.length + ' ids');
const topLevel = new Set();
for (const file of scripts) {
	const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
	for (const match of source.matchAll(/^(?:function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) topLevel.add(match[1]);
}
const clashes = ids.filter(id => topLevel.has(id));
check('no_id_collision', clashes.length === 0, clashes.join(','));

// ------------------------------------------------------------ boot defaults

const app = boot('');
check('boot_graph', app.sim.graphMode === true && app.graph.reaches.length === 1, 'reaches=' + app.graph.reaches.length);
check('boot_outputs',
	app.elements['ui-slope-out'].textContent === '0.081' &&
	app.elements['ui-speed-out'].textContent === '8.0×' &&
		app.elements['ui-deposit-out'].textContent === '0.65' &&
	app.elements['ui-seed'].value === '3');
check('boot_defaults', app.gui.params.every(param => param.def === param.fmt(param.get())),
	'params=' + app.gui.params.length);

// ------------------------------------------------------------ checkpoint and diff

app.elements['ui-copy-params'].fire('click');
const allLines = app.copied[app.copied.length - 1].split('\n');
check('copy_params', allLines.length === 10 && allLines[0] === 'engine=banks' &&
	allLines.includes('seed=3') && allLines.includes('speed=8.0') && allLines.includes('deposit=0.65'),
	allLines.join(' '));

app.elements['ui-copy-changed'].fire('click');
check('changed_needs_checkpoint', /checkpoint first/.test(app.elements['ui-status'].textContent),
	app.elements['ui-status'].textContent);

app.elements['ui-checkpoint'].fire('click');
check('checkpoint', Object.keys(app.share.checkpoint).length === 10, 'keys=' + Object.keys(app.share.checkpoint).length);

app.elements['ui-slope'].value = '0.035';
app.elements['ui-slope'].fire('input');
app.elements['ui-slope'].fire('change');
check('slope_applied', app.terrain.slope === 0.035 && app.elements['ui-slope-out'].textContent === '0.035');
check('hash_encodes_diff', app.location.hash === '#slope=0.035', app.location.hash);
app.elements['ui-copy-changed'].fire('click');
check('copy_changed', app.copied[app.copied.length - 1] === 'slope=0.035', app.copied[app.copied.length - 1]);

app.elements['ui-erode'].value = '0.30';
app.elements['ui-erode'].fire('input');
check('erode_clamp', app.hydro.params.vDeposit === 0.25 &&
	app.elements['ui-deposit'].value === '0.25' &&
	app.elements['ui-deposit-out'].textContent === '0.25',
	'deposit=' + app.elements['ui-deposit'].value);

for (const pair of [['ui-slope', '0.081'], ['ui-erode', '0.85'], ['ui-deposit', '0.65']]) {
	app.elements[pair[0]].value = pair[1];
	app.elements[pair[0]].fire('input');
	app.elements[pair[0]].fire('change');
}
check('hash_clears', app.location.hash === '', app.location.hash);
app.elements['ui-copy-changed'].fire('click');
check('copy_changed_clean', /No parameter changes/.test(app.elements['ui-status'].textContent),
	app.elements['ui-status'].textContent);

// ------------------------------------------------------------ URL load

const linked = boot('#engine=banks&seed=123&slope=0.035');
check('url_applied', linked.sim.engine === 'banks' &&
	linked.elements['ui-engine'].value === 'banks' &&
	linked.elements['ui-seed'].value === '123' &&
	linked.terrain.slope === 0.035,
	'engine=' + linked.sim.engine + ' seed=' + linked.elements['ui-seed'].value + ' slope=' + linked.terrain.slope);
check('url_canonical', linked.location.hash === '#slope=0.035&seed=123', linked.location.hash);
const linkedSum = checksum(linked.terrain.heights);
linked.terrain.reset(123);
linked.graph.initReach(linked.sim.engine);
check('url_rebuilds_terrain', checksum(linked.terrain.heights) === linkedSum);
check('url_status', /Loaded 3 settings from URL; map rebuilt/.test(linked.elements['ui-status'].textContent),
	linked.elements['ui-status'].textContent);

// ------------------------------------------------------------ river serialization

app.gui.setParam('engine', 'centerline');
app.elements['ui-copy-curves'].fire('click');
const curves = app.copied[app.copied.length - 1];
check('curves_header', /^rc1 engine=centerline seed=3 noise=2.30 slope=0.081 nodes=2 reaches=1$/.test(curves.split('\n')[0]),
	curves.split('\n')[0]);
check('curves_node', /^n \d+ source \d+\.\d,\d+\.\d$/m.test(curves));
check('curves_reach', /^r \d+>\d+ \d+\.\d,\d+\.\d,\d+\.\d/m.test(curves));
check('curves_no_flow', !/ q=/.test(curves));

app.elements['ui-copy-flow'].fire('click');
const flow = app.copied[app.copied.length - 1];
check('flow_node', /^n \d+ source [\d.,]+ q=[\d.]+ ld=[\d.]+$/m.test(flow));
check('flow_reach', /^r \d+>\d+ q=[\d.]+ ld=[\d.]+ \d/m.test(flow));

app.elements['ui-engine'].value = 'banks';
app.elements['ui-engine'].fire('change');
check('engine_switch', app.sim.engine === 'banks', 'engine=' + app.sim.engine);
app.elements['ui-copy-flow'].fire('click');
const banks = app.copied[app.copied.length - 1];
check('banks_header', banks.split('\n')[0].startsWith('rc1 engine=banks'), banks.split('\n')[0]);
check('banks_lines', /^r \d+>\d+ q=[\d.]+ ld=[\d.]+ L \d+\.\d,\d+\.\d/m.test(banks) &&
	/^r \d+>\d+ R \d+\.\d,\d+\.\d/m.test(banks));

// ------------------------------------------------------------ graph off and hotkey

app.setGraphMode(false);
const beforeRefusal = app.copied.length;
app.elements['ui-copy-curves'].fire('click');
check('graph_off_refusal', app.copied.length === beforeRefusal && /graph view/.test(app.elements['ui-status'].textContent),
	app.elements['ui-status'].textContent);

app.setGraphMode(true);
for (const fn of app.windowHandlers.keydown || []) fn({ target: {}, key: 'e' });
check('hotkey_syncs_select', app.elements['ui-engine'].value === app.sim.engine,
	app.elements['ui-engine'].value + ' vs ' + app.sim.engine);

app.elements['ui-preset'].value = 'gentle';
app.elements['ui-preset'].fire('change');
check('preset_rebuilds', app.sim.engine === 'banks' && app.terrain.slope === 0.020 &&
	app.elements['ui-seed'].value === '42' && app.graph.reaches.length === 1);
app.elements['ui-preset'].value = 'meanders';
app.elements['ui-preset'].fire('change');
check('preset_restores_defaults', app.location.hash === '' &&
	app.gui.params.every(param => param.def === param.fmt(param.get())));

if (failures) {
	console.log('FAILURES ' + failures);
	process.exitCode = 1;
} else {
	console.log('ALL PASS gui');
}
