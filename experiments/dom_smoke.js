// owns: classic-script boot, panel wiring and view-switch fixtures
// edit for: DOM stubs, control dispatch cases

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeContext() {
	const calls = { images: 0, draws: 0, strokes: 0, fills: 0, texts: 0 };
	const ctx = {
		fillStyle: '',
		strokeStyle: '',
		lineWidth: 1,
		globalAlpha: 1,
		font: '',
		textBaseline: 'alphabetic',
		textAlign: 'left',
		lineCap: 'butt',
		lineJoin: 'miter',
		imageSmoothingEnabled: true,
		setTransform() {},
		clearRect() {},
		fillRect() {},
		save() {},
		restore() {},
		drawImage() { calls.draws++; },
		beginPath() {},
		closePath() {},
		moveTo() {},
		lineTo() {},
		arc() {},
		fill() { calls.fills++; },
		clip() {},
		stroke() { calls.strokes++; },
		setLineDash() {},
		createImageData(width, height) {
			return { width, height, data: new Uint8ClampedArray(width * height * 4) };
		},
		putImageData() { calls.images++; },
		measureText(text) { return { width: String(text).length * 7 }; },
		fillText() { calls.texts++; },
		strokeText() {},
		strokeRect() {},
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
		dataset: {},
		_listeners: listeners,
		appendChild(child) { this.children.push(child); return child; },
		insertBefore(child, ref) {
			const i = this.children.indexOf(ref);
			if (i < 0) this.children.push(child);
			else this.children.splice(i, 0, child);
			return child;
		},
		append(...children) { for (const child of children) this.appendChild(child); },
		addEventListener(type, listener) { listeners.set(type, listener); },
		dispatch(type, event) { const listener = listeners.get(type); if (listener) listener(event); },
		focus() {},
		click() {},
		set textContent(value) { this._text = String(value); this.children.length = 0; },
		get textContent() {
			if (this.children.length) return this.children.map(c => c.textContent).join('');
			return this._text || '';
		},
		set value(value) { this._value = value; },
		get value() { return this._value; },
		set className(value) { classes.clear(); for (const name of String(value).split(/\s+/)) if (name) classes.add(name); },
		get className() { return Array.from(classes).join(' '); },
		addClass(name) { classes.add(name); },
		removeClass(name) { classes.delete(name); },
		toggleClass(name, force) { const on = force === undefined ? !classes.has(name) : force; if (on) classes.add(name); else classes.delete(name); },
		getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
		getContext() { return element._ctx; },
		toDataURL() { return 'data:image/png;base64,stub'; },
	};
	return element;
}

const { ctx, calls } = makeContext();
const canvas = makeElement('canvas');
canvas.id = 'canv';
canvas._ctx = ctx;
const body = makeElement('body');
body.appendChild(canvas);
const document = {
	body,
	createElement: tag => {
		const element = makeElement(tag);
		if (tag === 'canvas') element._ctx = ctx;
		return element;
	},
	getElementById: id => {
		let hit = null;
		const scan = el => {
			if (hit) return;
			if (el.id === id) { hit = el; return; }
			for (const c of el.children) scan(c);
		};
		scan(body);
		return hit;
	},
	addEventListener() {},
};
const window = { devicePixelRatio: 1, addEventListener() {} };

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = Array.from(html.matchAll(/<script\s+src="([^"]+)"><\/script>/g), m => m[1]);
assert.equal(sources[sources.length - 1], 'main.js', 'main.js loads last');
const scope = vm.createContext({ document, window, Math, Float32Array, Int32Array, Uint8ClampedArray, console });
for (const source of sources) {
	vm.runInContext(fs.readFileSync(path.join(root, source), 'utf8'), scope, { filename: source });
}

const app = vm.runInContext('APP', scope);
assert.ok(app.map && app.map.heights.length === 64 * 128, 'boot creates a 64x128 terrain map by default');
assert.equal(app.sizeId, '64x128', 'default map size is 64x128');
vm.runInContext('setMapSize("128x256")', scope);
assert.ok(app.map.nx === 128 && app.map.ny === 256, 'setMapSize switches to 128x256');
assert.equal(vm.runInContext('RIVER.MAP_NX', scope), 128, 'RIVER.MAP_NX tracks active map');
vm.runInContext('setMapSize("64x128")', scope);
assert.ok(app.map.nx === 64 && app.map.ny === 128, 'setMapSize switches back to 64x128');
assert.equal(app.map.tilt, 0.2, 'boot seeds the live tilt in height units');
assert.equal(app.scene.map, app.map, 'scene points at the live map');
assert.equal(app.scene.river.reaches.length, 1, 'boot creates one centerline reach');
assert.ok(app.scene.river.reaches[0].samples.length > 2, 'reach has sampled geometry');
assert.equal(vm.runInContext('MODE.active', scope), 'central-line', 'solver selector defaults to central-line');
assert.match(vm.runInContext('UI.rows.get("mode-note").textContent', scope), /Central-line solver active/);

for (const sample of app.scene.river.reaches[0].samples) {
	assert.ok(Number.isFinite(sample.kappa), 'centerline curvature is finite');
	assert.ok(Number.isFinite(sample.speed), 'section speed is finite');
}
assert.ok(calls.strokes > 0 && calls.fills > 0, 'boot renders filled banks and centerline');

// 3-column layout: #views precedes #canv, followed by #panel
const topIds = body.children.map(c => c.id);
assert.ok(topIds.indexOf('views') < topIds.indexOf('canv'), 'left views sidebar sits before canvas');
assert.ok(topIds.indexOf('canv') < topIds.indexOf('panel'), 'right panel sits after canvas');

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
const sliders = inputs.filter(input => input.type === 'range');
const checkboxes = inputs.filter(input => input.type === 'checkbox');
assert.equal(sliders.length, 26, 'panel has 13 sim, 8 loop and 5 draw/overlay sliders');
assert.equal(checkboxes.length, 16, 'layout has 8 layer, 3 loop, recycle, compare, 2 wrap and dig-to-lower checkboxes');
const findButton = label => buttons.find(button => button.textContent === label);
const rowInput = id => vm.runInContext(`UI.rows.get(${JSON.stringify(id + '-input')})`, scope);

const strokesBeforeShores = calls.strokes;
findButton('Two shores').dispatch('click');
assert.equal(vm.runInContext('MODE.active', scope), 'two-shores', 'solver selector enters Two shores');
assert.match(vm.runInContext('UI.rows.get("mode-note").textContent', scope), /closed curves around the water/);
assert.equal(vm.runInContext('SHORE.loopCount', scope), 1, 'one river has one outline');
assert.ok(vm.runInContext('SHOREFLOW.outflow > 0', scope), 'seeded water reaches the map edge');
assert.ok(calls.strokes > strokesBeforeShores, 'Two shores draws its outline');
vm.runInContext('setMapSize("128x256")', scope);
assert.ok(vm.runInContext('SHORE.x1 === 127.5 && SHORE.loopCount === 1', scope), 'larger map rebuild reseeds the shores');
for (const label of ['Cross', 'Rings']) {
	findButton(label).dispatch('click');
	vm.runInContext('advance()', scope);
	assert.ok(vm.runInContext('SHORE.loops[0].area > 0', scope), `${label} runs in Two shores`);
}
findButton('Default').dispatch('click');
vm.runInContext('setMapSize("64x128")', scope);
const centralQ = app.scene.river.reaches[0].samples[0].q;
const centralLoad = app.scene.river.reaches[0].samples[0].load;
const shoreBase = app.steps;
vm.runInContext('advance()', scope);
assert.equal(app.steps, shoreBase + 1, 'Two shores advances the shared step loop');
assert.equal(app.scene.river.reaches[0].samples[0].q, centralQ, 'shore stepping leaves the central-line discharge untouched');
assert.equal(app.scene.river.reaches[0].samples[0].load, centralLoad, 'shore stepping leaves the central-line sediment untouched');
assert.ok(vm.runInContext('Math.abs(TWOSHORES.residual(APP.map)) < 1e-9', scope), 'shore stepping keeps the mass');
findButton('Central-line').dispatch('click');
assert.equal(vm.runInContext('MODE.active', scope), 'central-line', 'Central-line remains selectable');
assert.match(vm.runInContext('UI.rows.get("mode-note").textContent', scope), /Central-line solver active/);

findButton('Width').dispatch('click');
assert.equal(vm.runInContext('RENDER.riverView', scope), 'width', 'width button selects width-as-color view');
assert.equal(vm.runInContext('APP.sceneId', scope), 'default', 'boot starts on the default scene');
findButton('Curved').dispatch('click');
assert.equal(vm.runInContext('APP.sceneId', scope), 'curved', 'scene button switches to the curved scene');
assert.ok(vm.runInContext('APP.scene.river.reaches[0].samples.length', scope) > 40, 'curved scene boots a sampled reach');
findButton('Default').dispatch('click');
assert.equal(vm.runInContext('APP.sceneId', scope), 'default', 'scene button switches back to the default scene');

const noiseInput = rowInput('noise');
const gravityCanvas = vm.runInContext('UI.rows.get("gravity-canvas")', scope);
const speedInput = rowInput('speed');
const dischargeInput = rowInput('discharge');
const roughnessInput = rowInput('roughness');
const erosionInput = rowInput('erosion-rate');
const sourceSedimentInput = rowInput('source-sediment');
const capacityInput = rowInput('sediment-capacity');
const loopInput = rowInput('recycle');
erosionInput.value = '0.02';
erosionInput.dispatch('input');
assert.equal(vm.runInContext('LAW.ERODE_RATE', scope), 0.02, 'erosion slider updates the rate');
const curvKneeInput = rowInput('curv-knee');
const curvScaleInput = rowInput('curv-scale');
assert.ok(curvKneeInput && curvScaleInput, 'panel has curvature knee and soft-response scale sliders');
curvKneeInput.value = '0.04';
curvKneeInput.dispatch('input');
assert.equal(vm.runInContext('LAW.BEND_CURVATURE_KNEE', scope), 0.04, 'curvature knee slider updates the law');
curvScaleInput.value = '0.025';
curvScaleInput.dispatch('input');
assert.equal(vm.runInContext('LAW.BEND_CURVATURE_SCALE', scope), 0.025, 'response scale slider updates the law');
assert.ok(vm.runInContext('LAW.BEND_CURVATURE_KNEE < LAW.BEND_CURVATURE_SCALE', scope), 'knee moves below the response scale');
assert.ok(vm.runInContext('LAW.bendCurvature(1) > 0', scope), 'tight bends retain a nonzero response');
curvScaleInput.value = '0.1';
curvScaleInput.dispatch('input');
curvKneeInput.value = '0.02';
curvKneeInput.dispatch('input');

assert.equal(sourceSedimentInput.value, 0, 'source defaults to clear water');
assert.equal(vm.runInContext('LAW.SOURCE_SEDIMENT', scope), 0, 'boot source is clear water');
assert.equal(vm.runInContext('APP.recycle', scope), false, 'loop is off by default');
assert.equal(loopInput.checked, false, 'loop checkbox starts unchecked');
sourceSedimentInput.value = '1';
sourceSedimentInput.dispatch('input');
assert.equal(vm.runInContext('LAW.SOURCE_SEDIMENT', scope), 1, 'source sediment slider reaches full saturation');
loopInput.checked = true;
loopInput.dispatch('change');
assert.equal(vm.runInContext('APP.recycle', scope), true, 'loop checkbox toggles recycle');
assert.equal(sourceSedimentInput.disabled, true, 'loop mode disables the source sediment slider');
loopInput.checked = false;
loopInput.dispatch('change');
assert.equal(vm.runInContext('APP.recycle', scope), false, 'loop checkbox toggles recycle off');
assert.equal(sourceSedimentInput.disabled, false, 'open mode re-enables the source sediment slider');
capacityInput.value = '0.25';
capacityInput.dispatch('input');
assert.equal(vm.runInContext('LAW.SEDIMENT_CAPACITY', scope), 0.25, 'capacity slider updates the carrying limit');

// noise amplitude regenerates terrain; tilt is a live read-time value
noiseInput.value = '0.2';
noiseInput.dispatch('input');
assert.ok(Math.max(...app.map.heights) > 0.15, 'noise slider regenerates terrain');
assert.equal(app.map.tilt, 0.2, 'noise change leaves tilt alone');
const noiseScaleInput = rowInput('noise-scale');
assert.equal(app.noiseScale, 16, 'noise scale defaults to 16 cells');
const scaleField = Float32Array.from(app.map.heights);
noiseScaleInput.value = '64';
noiseScaleInput.dispatch('input');
assert.equal(vm.runInContext('APP.noiseScale', scope), 64, 'noise scale slider updates the scale');
assert.ok(scaleField.some((value, i) => value !== app.map.heights[i]), 'noise scale slider regenerates terrain');
noiseScaleInput.value = '16';
noiseScaleInput.dispatch('input');
const wrapXInput = rowInput('wrap-x');
const wrapYInput = rowInput('wrap-y');
assert.equal(app.wrapX, false, 'X-wrap starts off');
assert.equal(app.wrapY, false, 'Y-wrap starts off');
wrapXInput.checked = true;
wrapXInput.dispatch('change');
assert.equal(vm.runInContext('APP.wrapX', scope), true, 'X-wrap checkbox toggles APP');
assert.equal(app.map.wrapX, true, 'X-wrap reaches the map');
assert.equal(vm.runInContext('RIVER.WRAP_X', scope), true, 'X-wrap reaches the river bounds');
const wrapReach = app.scene.river.reaches[0];
const seamX0 = wrapReach.samples[1].x;
const seamX1 = wrapReach.samples[2].x;
wrapReach.samples[1].x += app.map.nx;
wrapReach.samples[2].x += app.map.nx;
const strokesBeforeWrap = calls.strokes;
vm.runInContext('draw()', scope);
assert.ok(calls.strokes > strokesBeforeWrap, 'wrapped stations draw through the seam');
wrapXInput.checked = false;
wrapXInput.dispatch('change');
assert.equal(wrapReach.samples[1].x, app.map.nx - 1, 'turning X-wrap off clamps stations home');
wrapReach.samples[1].x = seamX0;
wrapReach.samples[2].x = seamX1;
vm.runInContext('RIVER.refresh(APP.map, APP.scene.river.reaches[0], false)', scope);
wrapYInput.checked = true;
wrapYInput.dispatch('change');
assert.equal(app.map.wrapY, true, 'Y-wrap reaches the map');
const yReach = app.scene.river.reaches[0];
const yMouth = yReach.samples[yReach.samples.length - 1];
vm.runInContext('advance()', scope);
assert.equal(vm.runInContext('RIVER.sourceIndex(APP.scene.river.reaches[0])', scope), 0, 'the user source stays station zero');
assert.ok(yReach.samples.some(s => s.shift > 0), 'a step re-enters the bottom exit a lap down at the top');
assert.ok(yReach.samples[yReach.samples.length - 1].y >= app.map.ny, 'a step appends the continuation one lap down');
assert.ok(yReach.growLast && (yReach.growLast.fed || yReach.growLast.done), 'a step stores the continuation route');
assert.ok(yMouth.y >= app.map.ny - 1 - vm.runInContext('RIVER.WRAP_BAND', scope), 'the wrapped mouth sits on the bottom band');
const yLed = vm.runInContext('WATER.ledgerReconcile(APP.map, APP.scene.river)', scope);
assert.equal(yLed.exported, 0, 'a wrapped mouth exports nothing off the map');
assert.ok(Math.abs(yLed.residual) < 1e-9, 'a wrapped step keeps the sediment ledger closed');
const yStrokes = calls.strokes;
vm.runInContext('draw()', scope);
assert.ok(calls.strokes > yStrokes, 'the top run draws');
wrapYInput.checked = false;
wrapYInput.dispatch('change');
assert.equal(vm.runInContext('APP.wrapY', scope), false, 'Y-wrap toggles back off');
assert.equal(yReach.samples.filter(s => s.y >= app.map.ny).length, 0, 'turning Y-wrap off drops the continuation');
assert.ok(yReach.samples.every(s => s.shift === 0), 'turning Y-wrap off restores the plain tile');
gravityCanvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 140, height: 140 });
const dialAt = (x, y) => {
	gravityCanvas.dispatch('pointerdown', { clientX: x, clientY: y, pointerId: 1 });
	gravityCanvas.dispatch('pointerup', { pointerId: 1 });
};
dialAt(70, 132);
assert.equal(app.map.tilt, 0.2, 'bottom of the dial points the ramp down Y');
dialAt(70, 105);
assert.equal(app.map.tilt, 0.1, 'dial distance sets ramp strength');
dialAt(124, 70);
assert.ok(Math.abs(app.map.tilt) < 1e-12, 'horizontal dial flattens the Y ramp');
assert.ok(app.map.gravX < -0.15, 'horizontal dial tilts across X');
dialAt(70, 8);
assert.equal(app.map.tilt, -0.2, 'top of the dial reverses the Y ramp');
dialAt(70, 70);
assert.equal(app.map.tilt, 0, 'dial center is flat');
dialAt(70, 105);
assert.equal(app.map.tilt, 0.1, 'dial restores a half-strength downhill ramp');

// playback: boot runs, step advances one fixed dt, pause toggles the clock, reset rebuilds the world
assert.equal(app.paused, false, 'boot starts running');
const steps0 = app.steps;
findButton('Step').dispatch('click');
assert.equal(app.steps, steps0 + 1, 'step advances one step');
assert.ok(app.scene.river.reaches[0].samples.some(sample => sample.load > 0), 'step erodes and loads sediment');
const mapBefore = Float32Array.from(app.map.heights);
findButton('Reset').dispatch('click');
assert.equal(app.steps, 0, 'reset clears the step counter');
const resetNoise = vm.runInContext('APP.noise', scope);
const mapAfter = app.map.heights;
assert.ok(mapBefore.some((value, i) => value !== mapAfter[i]), 'reset rebuilds the world');
speedInput.value = '2';
speedInput.dispatch('input');
assert.equal(app.speed, 2, 'speed slider sets simulation speed');
const play = findButton('Pause');
play.dispatch('click');
assert.equal(app.paused, true, 'pause toggles the clock');
assert.equal(play.textContent, 'Play', 'pause button label flips');
play.dispatch('click');
assert.equal(app.paused, false, 'play toggles the clock back');
assert.equal(play.textContent, 'Pause', 'play button label flips back');

// live source Q and roughness: Q is an injection rate at the head station — the slider
// changes the boundary at once, but discharge and wet width at every station follow the
// stored amount as the injected wave arrives; roughness rescales the Manning reference
// width only, never the amount-derived wet width.
const reach = app.scene.river.reaches[0];
const widthBefore = reach.samples.map(sample => sample.w);
const qBefore = reach.samples.map(sample => sample.q);
dischargeInput.value = '0.04';
dischargeInput.dispatch('input');
assert.equal(reach.discharge, 0.04, 'Q slider updates the open reach discharge');
// the refresh recomputes q and w from the stored amount; a slider that only moves the
// boundary must not move them meaningfully, so compare with a float tolerance, not strict
assert.ok(Math.abs(reach.samples[0].q - qBefore[0]) < 1e-9, 'Q slider does not jump the inlet discharge before water arrives');
assert.ok(Math.abs(reach.samples[0].w - widthBefore[0]) < 1e-9, 'inlet wet width waits for the injected amount');
const tail = reach.samples.length - 1;
assert.ok(Math.abs(reach.samples[tail].q - qBefore[tail]) < 1e-9, 'Q slider does not jump the outlet before water arrives');
assert.ok(Math.abs(reach.samples[tail].w - widthBefore[tail]) < 1e-9, 'outlet width waits for the discharge wave');
// Step the river forward: injected amount enters at the head and the wave advances
for (let k = 0; k < 40; k++) vm.runInContext('WATER.stepRiver(APP.map, APP.scene.river, 0.25, WATER.DN_MAX)', scope);
assert.ok(reach.samples[1].q > qBefore[1], 'discharge wave advances downstream from node 0');
assert.ok(reach.samples[1].w > widthBefore[1], 'station 1 widens as the wave passes');
const qAfterQ = reach.samples.map(sample => sample.q);
const widthAfterQ = reach.samples.map(sample => sample.w);
roughnessInput.value = '0.08';
roughnessInput.dispatch('input');
assert.equal(reach.roughness, 0.08, 'roughness slider updates the reach');
reach.samples.forEach((sample, i) => {
	if (qAfterQ[i] > 0) assert.ok(sample.q < qAfterQ[i], 'higher roughness slows the wave at the same stored amount');
	assert.ok(Math.abs(sample.w - widthAfterQ[i]) <= 0.3 * widthAfterQ[i], 'wet width follows stored amount, not roughness');
});

// view buttons switch renderer-owned state
findButton('Total').dispatch('click');
assert.equal(vm.runInContext('RENDER.mapView', scope), 'total', 'total height view switches');
findButton('Gradient').dispatch('click');
assert.equal(vm.runInContext('RENDER.mapView', scope), 'gradient', 'map view switches');
const imagesBeforePlain = calls.images;
findButton('Plain').dispatch('click');
assert.equal(vm.runInContext('RENDER.mapView', scope), 'plain', 'plain map view switches');
assert.equal(calls.images, imagesBeforePlain, 'plain map mode skips heightmap upload');
findButton('Curvature').dispatch('click');
assert.equal(vm.runInContext('RENDER.riverView', scope), 'curvature', 'river view switches');
assert.equal(calls.draws >= 1, true, 'view changes redraw');
assert.ok(resetNoise > 0, 'noise amplitude survived reset (it is not a world setting)');

// cursor probe: pointer position over the canvas draws a tooltip with height, gradient and river state
const textsBefore = calls.texts;
const liveReach = app.scene.river.reaches[0];
const midSample = liveReach.samples[Math.floor(liveReach.samples.length / 2)];
const fit = vm.runInContext('RENDER.fit(APP.map)', scope);
canvas.dispatch('pointermove', { clientX: fit.x + midSample.x * fit.scale, clientY: fit.y + midSample.y * fit.scale });
assert.equal(vm.runInContext('RENDER.pointer.active', scope), true, 'pointermove activates the probe');
assert.ok(calls.texts > textsBefore, 'tooltip draws text lines');
const probe = vm.runInContext('RENDER.probe', scope);
assert.ok(probe.near, 'cursor on the centreline finds a river section');
assert.ok(Number.isFinite(probe.height) && Number.isFinite(probe.mag), 'probe reports height and gradient');
assert.ok(probe.span > 0, 'probe reports the section span');
const rowCount = vm.runInContext('RENDER.rowCount', scope);
assert.ok(rowCount >= 14, 'tooltip lays out key/value row pairs including the river section');
assert.equal(vm.runInContext('RENDER.rows[0].key', scope), 'cell', 'tooltip first row is the cursor cell');
assert.ok(vm.runInContext('RENDER.rows.some(row => row.key === "tilt")', scope), 'tooltip exposes the live tilt row');
assert.ok(vm.runInContext('RENDER.rows.some(row => row.key === "|grad|" && row.value.indexOf("°") > 0)', scope), 'ground gradient carries its total slope angle');
canvas.dispatch('pointermove', { clientX: fit.x + 4 * fit.scale, clientY: fit.y + 4 * fit.scale });
assert.equal(vm.runInContext('RENDER.probe.near', scope), false, 'far corner inside the map is away from the reach');
canvas.dispatch('pointerleave');
assert.equal(vm.runInContext('RENDER.pointer.active', scope), false, 'pointerleave hides the tooltip');

// source tool: a click adds a spring reach there, the Source Q slider then drives
// only that newest source, and clicking its head again removes it (slider falls
// back to the boot spring)
vm.runInContext("setTool('source')", scope);
const reachesBefore = app.scene.river.reaches.length;
const bootQ = app.scene.river.reaches[0].discharge;
const srcFit = vm.runInContext('RENDER.fit(APP.map)', scope);
canvas.dispatch('pointerdown', { clientX: srcFit.x + 8 * srcFit.scale, clientY: srcFit.y + 8 * srcFit.scale, button: 0 });
assert.equal(app.scene.river.reaches.length, reachesBefore + 1, 'source click adds a spring reach');
const added = vm.runInContext('sliderTarget()', scope);
assert.ok(added && added.samples.length > 2, 'the added source is the slider target');
assert.equal(added, app.scene.river.reaches[reachesBefore], 'slider targets the newest source');
dischargeInput.value = '0.06';
dischargeInput.dispatch('input');
assert.equal(added.discharge, 0.06, 'Q slider drives the newest source');
assert.equal(app.scene.river.reaches[0].discharge, bootQ, 'Q slider leaves the boot spring alone');
const headPt = added.samples[0];
canvas.dispatch('pointerdown', { clientX: srcFit.x + headPt.x * srcFit.scale, clientY: srcFit.y + headPt.y * srcFit.scale, button: 0 });
assert.equal(added.discharge, 0, 'clicking the spring head removes the source');
assert.equal(app.sources.length, 0, 'removed source leaves the source list');
assert.equal(vm.runInContext('sliderTarget()', scope), app.scene.river.reaches[0], 'slider falls back to the boot spring');

// source click also works on a Y-wrapped map with the dial's plane active
wrapYInput.checked = true;
wrapYInput.dispatch('change');
vm.runInContext("setTool('source')", scope);
const beforeWrapSrc = app.scene.river.reaches.length;
canvas.dispatch('pointerdown', { clientX: srcFit.x + 40 * srcFit.scale, clientY: srcFit.y + 40 * srcFit.scale, button: 0 });
const wrappedSrc = app.scene.river.reaches[beforeWrapSrc];
assert.ok(wrappedSrc && wrappedSrc.discharge > 0, 'source click adds a spring on a Y-wrapped map');
for (let k = 0; k < 30; k++) vm.runInContext('WATER.stepRiver(APP.map, APP.scene.river, 0.25, WATER.DN_MAX)', scope);
const wrapLed = vm.runInContext('WATER.ledgerReconcile(APP.map, APP.scene.river)', scope);
assert.equal(wrapLed.exported, 0, 'a wrapped source exports no sediment');
assert.ok(Math.abs(wrapLed.residual) < 1e-8, 'a wrapped source keeps the ledger closed');
const wHead = wrappedSrc.samples[0];
const wx = vm.runInContext('MAP.mod', scope)(wHead.x, app.map.nx);
const wy = vm.runInContext('MAP.mod', scope)(wHead.y, app.map.ny);
canvas.dispatch('pointerdown', { clientX: srcFit.x + wx * srcFit.scale, clientY: srcFit.y + wy * srcFit.scale, button: 0 });
assert.equal(vm.runInContext('APP.sources.length', scope), 0, 'a wrapped source is removable at its marker');
wrapYInput.checked = false;
wrapYInput.dispatch('change');
vm.runInContext("setTool('inspect')", scope);

// the dig switch is live and never rebuilds: flipping it changes no height, no path and no reach
const digLowerInput = rowInput('dig-lower');
assert.equal(digLowerInput.checked, true, 'dig to the nearest lower point starts on');
const pathObj = app.path;
const heightCopy = Float32Array.from(app.map.heights);
const mapObj = app.map;
const riverObj = app.scene.river;
const reachObj = app.scene.river.reaches[0];
const sampleCount = reachObj.samples.length;
digLowerInput.checked = false;
digLowerInput.dispatch('change');
assert.equal(vm.runInContext('BED.digToLower', scope), false, 'the checkbox reaches the dig rule');
assert.equal(app.map, mapObj, 'the map object is not rebuilt');
assert.equal(app.scene.river, riverObj, 'the river object is not rebuilt');
assert.equal(app.scene.river.reaches[0], reachObj, 'the reach object is not rebuilt');
assert.equal(app.path, pathObj, 'the dug path is not rebuilt');
assert.equal(reachObj.samples.length, sampleCount, 'the station list is not rebuilt');
assert.deepEqual(Array.from(app.map.heights), Array.from(heightCopy), 'off changes no stored height');
const fakeDig = { textContent: 'Dig into sim' };
assert.equal(vm.runInContext('digDrawnIntoSim', scope)(fakeDig), false, 'Dig into sim refuses while the rule is off');
assert.equal(fakeDig.textContent, 'Dig rule off', 'and says why');
assert.deepEqual(Array.from(app.map.heights), Array.from(heightCopy), 'a refused dig writes nothing');
digLowerInput.checked = true;
digLowerInput.dispatch('change');
assert.equal(vm.runInContext('BED.digToLower', scope), true, 'the switch toggles back');
assert.deepEqual(Array.from(app.map.heights), Array.from(heightCopy), 'on leaves the already-carved terrain alone too');
assert.equal(app.scene.river, riverObj, 'the river is still the same object after the round trip');
findButton('Curved').dispatch('click');
assert.ok(app.scene.river.reaches[0].samples.length > 40, 'the curved scene still boots when the rule flipped back');
findButton('Default').dispatch('click');
assert.equal(app.sceneId, 'default', 'the dig rule check leaves the default scene');

// report buttons copy compact plain-text snapshots (clipboard is optional in the stub)
findButton('Copy settings').dispatch('click');
findButton('Copy river').dispatch('click');
const reportText = vm.runInContext('REPORT.river(APP.map, APP.scene.river)', scope);
assert.ok(reportText.startsWith('river samples='), 'river report starts with the summary line');
assert.ok(reportText.includes('series w=') && reportText.includes('series kappa='), 'river report carries the per-section series');
assert.ok(!reportText.includes('{'), 'river report is plain text, not JSON');
const settingsText = vm.runInContext('REPORT.settings(captureSettings())', scope);
assert.ok(settingsText.includes('tilt=0.10') && settingsText.includes('noiseScale=16') && settingsText.includes('wrapX=0') && settingsText.includes('wrapY=0') && settingsText.includes('bendX=250') && settingsText.includes('depositTurn=0.200'), 'settings report captures the live controls and bend-local deposition scale');
assert.ok(settingsText.includes('loop=0'), 'settings report records the loop flag');
assert.ok(!settingsText.includes('{'), 'settings report is plain text, not JSON');
console.log('dom_smoke=pass');
