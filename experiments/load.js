// owns: headless classic-script loader in page order, one shared scope; DOM stubs for node
// edit for: script order derivation, sandbox globals
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

/**
 * Load scripts listed in index.html into one shared function scope (same classic-script
 * semantics as a browser) and return the sandbox object so tests can call the top-level
 * globals.
 */
function loadIndex(file) {
	const html = fs.readFileSync(path.join(ROOT, file || 'index.html'), 'utf8');
	const scripts = [];
	const re = /<script\s+src="([^"]+)"/g;
	let m;
	while ((m = re.exec(html))) scripts.push(m[1]);
	if (scripts.length === 0) throw new Error('no scripts in index.html');
	const sources = scripts.map(s => ({ name: s, code: fs.readFileSync(path.join(ROOT, s), 'utf8') }));
	const noop = () => {};
	const sandbox = {
		console,
		Math,
		Date,
		Float32Array,
		Uint8Array,
		Uint16Array,
		Int32Array,
		Array,
		Object,
		JSON,
		Number,
		String,
		Boolean,
		Error,
		isFinite,
		isNaN,
		parseInt,
		parseFloat,
		requestAnimationFrame: noop,
		performance: { now: () => Date.now() },
		window: null,
		document: {
			getElementById: () => null,
			createElement: () => ({
				getContext: () => ({
					createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
					putImageData: noop,
					setTransform: noop,
					fillRect: noop,
				}),
			}),
		},
	};
	sandbox.window = sandbox;
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	// wrap all scripts into one function scope and run via vm so top-level const/let share scope
	const code = '"use strict";\n' + sources.map(s => s.code).join('\n;\n') + '\n;({ MAP, LAW, CURVE, WATER, RIVER, RENDER, UI, MAIN });';
	const top = vm.runInContext(code, sandbox);
	return { sandbox, top, scripts };
}

module.exports = { loadIndex, ROOT };
