// owns: loading index.html's script list into one node vm context
// edit for: dom stubs, context setup

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeCtx2d() {
	const noop = () => {};
	return {
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		putImageData: noop,
		fillRect: noop,
		beginPath: noop,
		moveTo: noop,
		lineTo: noop,
		closePath: noop,
		arc: noop,
		fill: noop,
		stroke: noop,
		save: noop,
		restore: noop,
		fillText: noop,
		measureText: () => ({ width: 0 })
	};
}

function makeElement(tag) {
	const el = {
		tagName: tag,
		style: {},
		children: [],
		width: 0,
		height: 0,
		textContent: '',
		value: '',
		appendChild(c) { el.children.push(c); return c; },
		addEventListener() {},
		setAttribute() {},
		getContext: () => makeCtx2d()
	};
	return el;
}

function loadPage(root) {
	const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
	const srcs = [];
	for (const m of html.matchAll(/<script src="([^"]+)"/g)) srcs.push(m[1]);
	const elements = { canv: makeElement('canvas'), panel: makeElement('div') };
	const document = {
		getElementById: id => elements[id] || (elements[id] = makeElement('div')),
		createElement: tag => makeElement(tag),
		body: makeElement('body')
	};
	const sandbox = { document, requestAnimationFrame: () => 0, console };
	vm.createContext(sandbox);
	for (const src of srcs) {
		const code = fs.readFileSync(path.join(root, src), 'utf8');
		vm.runInContext(code, sandbox, { filename: src });
	}
	return sandbox;
}

module.exports = { loadPage };
