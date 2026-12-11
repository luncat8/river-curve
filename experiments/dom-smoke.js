// L2 browser-shaped smoke: real DOM scripts, canvas stub, click/Q/regenerate paths.
// Optional: needs `jsdom` (npm i jsdom); skipped with a note when unavailable.
// Run: node experiments/dom-smoke.js
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./harness');

let JSDOM;
try {
	JSDOM = require('jsdom').JSDOM;
} catch (error) {
	console.log('SKIP dom-smoke: jsdom not installed (npm i jsdom)');
	process.exit(0);
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
const dom = new JSDOM(html.replace(/<script src="[^"]+"><\/script>/g, ''), {
	runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/index.html',
});
const { window } = dom;
const failures = [];
function check(name, ok, detail) {
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`);
	if (!ok) failures.push(name);
}

window.HTMLCanvasElement.prototype.getContext = () => ({
	imageSmoothingEnabled: false, lineJoin: '', lineCap: '', lineWidth: 1, strokeStyle: '', fillStyle: '',
	setTransform() {}, save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, closePath() {},
	moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {},
	drawImage() {}, putImageData() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
});
const errors = [];
window.addEventListener('error', event => errors.push(event.message));
for (const file of scripts) {
	const element = window.document.createElement('script');
	element.textContent = fs.readFileSync(path.join(ROOT, file), 'utf8');
	window.document.body.appendChild(element);
}

const canvas = window.document.getElementById('canv');
canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 512, height: 1024, right: 512, bottom: 1024 });
window.sim.render.resize();
const toScreen = (x, y) => ({
	clientX: window.sim.render.ox + x * window.sim.render.scale,
	clientY: window.sim.render.oy + y * window.sim.render.scale,
});
const click = (x, y) => canvas.dispatchEvent(new window.MouseEvent('click', Object.assign(toScreen(x, y), { button: 0, bubbles: true })));
const rightClick = (x, y) => canvas.dispatchEvent(new window.MouseEvent('contextmenu', Object.assign(toScreen(x, y), { bubbles: true, cancelable: true })));
const run = steps => { for (let i = 0; i < steps; i++) window.sim.update(1 / 60); };
const meanWidth = () => {
	const view = window.graph.reaches[0].channel.view;
	let sum = 0;
	for (let i = 0; i < view.n; i++) sum += view.w[i];
	return sum / Math.max(1, view.n);
};

check('boot without page errors', errors.length === 0 && window.graph.reachCount === 1);
run(300);
window.sim.render.draw();
check('frame and render run', window.graph.stepCount >= 300);

const source = window.graph.nodes.find(node => node.kind === 'source');
click(source.x, source.y);
check('click selects the source popup', window.document.getElementById('ui-src-pop').hidden === false);
const slider = window.document.getElementById('ui-src-slider');
slider.value = '4';
slider.dispatchEvent(new window.Event('input'));
run(300);
const wide = meanWidth();
slider.value = '0';
slider.dispatchEvent(new window.Event('input'));
run(300);
const dry = meanWidth();
check('live Q widens then dries the curve, keeping it', wide > 6 && dry < 0.5 && window.graph.reaches[0].active,
	`w ${wide.toFixed(2)} -> ${dry.toFixed(2)}`);

const nodesBefore = window.graph.nodeCount;
click(30, 130);
run(200);
check('a map click spawns a joining source', window.graph.nodeCount > nodesBefore && window.graph.reachCount >= 2,
	`nodes=${window.graph.nodeCount} reaches=${window.graph.reachCount}`);

const trib = window.graph.nodes.filter(node => node.kind === 'source').pop();
rightClick(trib.x, trib.y);
check('right-click stops water without removing the curve', trib.qSrc === 0 && trib.active);

window.document.getElementById('ui-view').value = 'curvature';
window.document.getElementById('ui-view').dispatchEvent(new window.Event('change'));
window.sim.render.draw();
check('metric view renders', window.sim.render.metricView === true);

window.document.getElementById('ui-noise').value = '0.5';
window.document.getElementById('ui-noise').dispatchEvent(new window.Event('input'));
window.document.getElementById('ui-reset').click();
run(200);
window.sim.render.draw();
check('regenerating the map keeps the watershed', window.graph.nodeCount >= 4 &&
	window.graph.reachCount >= 2 && errors.length === 0, `nodes=${window.graph.nodeCount}`);
check('no page errors after all interactions', errors.length === 0, errors.join(' | '));

console.log(failures.length === 0 ? 'ALL PASS dom' : `${failures.length} FAILED`);
process.exit(failures.length === 0 ? 0 : 1);
