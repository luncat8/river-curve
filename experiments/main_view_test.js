// owns: fixtures for balance.js, network.js, report parser, 3-column UI, paste, draw overlay and dig
// edit for: viewer-port integration assertions and math regressions

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeHarness() {
	const calls = { images: 0, draws: 0, strokes: 0, fills: 0, texts: [], pngTooltipHidden: false };
	const ctx = {
		fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
		font: '', textBaseline: 'alphabetic', textAlign: 'left', lineCap: 'butt', lineJoin: 'miter',
		imageSmoothingEnabled: true,
		setTransform() {}, clearRect() {}, fillRect() {}, save() {}, restore() {},
		drawImage() { calls.draws++; },
		beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {},
		fill() { calls.fills++; },
		stroke() { calls.strokes++; },
		setLineDash() {},
		createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
		putImageData() { calls.images++; },
		measureText(t) { return { width: String(t).length * 7 }; },
		fillText(t) { calls.texts.push(String(t)); },
		strokeText() {},
		strokeRect() {},
	};
	function makeEl(tag) {
		const listeners = new Map();
		const el = {
			tagName: tag.toUpperCase(),
			children: [],
			style: {},
			dataset: {},
			innerHTML: '',
			appendChild(c) { this.children.push(c); return c; },
			insertBefore(c, ref) {
				const i = this.children.indexOf(ref);
				if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
				return c;
			},
			append(...cs) { for (const c of cs) this.appendChild(c); },
			addEventListener(type, fn) { listeners.set(type, fn); },
			dispatch(type, ev) { const fn = listeners.get(type); if (fn) fn(ev || {}); },
			focus() {},
			click() { calls.clickedDownload = this.download || ''; },
			setPointerCapture() {},
			set textContent(v) { this._t = String(v); this.children.length = 0; },
			get textContent() { return this.children.length ? this.children.map(c => c.textContent).join('') : (this._t || ''); },
			getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
			getContext() { return el._ctx; },
			toDataURL() {
				calls.pngTooltipHidden = vm.runInContext('RENDER.hideTooltipOnce', scope);
				return 'data:image/png;base64,OK';
			},
		};
		return el;
	}
	const canvas = makeEl('canvas');
	canvas.id = 'canv';
	canvas._ctx = ctx;
	const body = makeEl('body');
	body.appendChild(canvas);
	const winListeners = new Map();
	const document = {
		body,
		activeElement: body,
		createElement(tag) {
			const e = makeEl(tag);
			if (tag === 'canvas') e._ctx = ctx;
			return e;
		},
		getElementById(id) {
			let hit = null;
			const walk = n => { if (hit) return; if (n.id === id) { hit = n; return; } for (const c of n.children) walk(c); };
			walk(body);
			return hit;
		},
		addEventListener() {},
	};
	const window = {
		devicePixelRatio: 1,
		addEventListener(type, fn) { winListeners.set(type, fn); },
		dispatch(type, ev) { const fn = winListeners.get(type); if (fn) fn(ev || {}); },
		prompt: () => null,
	};
	const root = path.join(__dirname, '..');
	const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
	const sources = Array.from(html.matchAll(/<script\s+src="([^"]+)"><\/script>/g), m => m[1]);
	const scope = vm.createContext({ document, window, Math, Float32Array, Int32Array, Uint8ClampedArray, console });
	for (const s of sources) {
		vm.runInContext(fs.readFileSync(path.join(root, s), 'utf8'), scope, { filename: s });
	}
	const findBtn = label => {
		let hit = null;
		const walk = n => {
			if (hit) return;
			if (n.tagName === 'BUTTON' && n.textContent === label) { hit = n; return; }
			for (const c of n.children) walk(c);
		};
		walk(body);
		return hit;
	};
	return { scope, canvas, body, document, window, calls, findBtn };
}

const h = makeHarness();
const { scope, canvas, document, window, calls, findBtn } = h;

// 1. BALANCE module: 13 modes, RGB scale, evaluation and buffer reuse
assert.equal(vm.runInContext('BALANCE.LIST.length', scope), 22, '22 river view modes registered');
assert.equal(vm.runInContext('Object.keys(BALANCE.MODES).length', scope), 13, '13 balance factor modes');
assert.equal(vm.runInContext('BALANCE.LIST.every(m => Boolean(BALANCE.DESC[m.id]))', scope), true, 'every mode has a caption');
assert.equal(vm.runInContext('BALANCE.color(0)', scope), 'rgb(225,36,36)', '0 maps to red (erode)');
assert.equal(vm.runInContext('BALANCE.color(1)', scope), 'rgb(24,170,62)', '1 maps to green (neutral)');
assert.equal(vm.runInContext('BALANCE.color(2)', scope), 'rgb(34,98,232)', '2 maps to blue (deposit)');

const reused = vm.runInContext(`(() => {
	const sm = APP.scene.river.reaches[0].samples;
	const a = BALANCE.evaluateSamples(sm, 0.25);
	const ref = a.net;
	const b = BALANCE.evaluateSamples(sm, 0.25, a);
	return { same: b === a && b.net === ref, n: b.n, vEq: b.vEq, ok: b.net.every(Number.isFinite) };
})()`, scope);
assert.equal(reused.same, true, 'evaluateSamples reuses typed-array buffers');
assert.equal(reused.ok, true, 'balance factors are all finite');
assert.ok(Math.abs(reused.vEq - Math.sqrt(0.00025 / 0.01)) < 1e-6, 'v_eq matches sqrt(DEPOSIT_RATE/ERODE_RATE)');

// Neutral speed & clear/saturated saturation checks
const probeBal = vm.runInContext(`(() => {
	const vEq = Math.sqrt(LAW.DEPOSIT_RATE / LAW.ERODE_RATE);
	const sm = [
		{ x: 10, y: 0, w: 3, speed: vEq, load: 0, ds: 2 },
		{ x: 10, y: 2, w: 3, speed: 0.01, load: 0.2, ds: 2 },
		{ x: 10, y: 4, w: 3, speed: 0.6, load: 0, ds: 2 },
	];
	const f = BALANCE.evaluateSamples(sm, 0.25);
	return { s0: f.speed[0], s1: f.speed[1], s2: f.speed[2], sat0: f.sat[0], sat1: f.sat[1], c0: f.curv[0] };
})()`, scope);
assert.ok(Math.abs(probeBal.s0 - 1) < 1e-6, 'v_eq gives neutral speed score 1');
assert.ok(probeBal.s1 > 1.5, 'slow water scores toward deposition (>1)');
assert.ok(probeBal.s2 < 0.5, 'fast water scores toward erosion (<1)');
assert.ok(Math.abs(probeBal.sat0 - 0) < 1e-6, 'clear water has saturation score 0');
assert.ok(probeBal.sat1 > 1.5, 'loaded water has saturation score >1');
assert.ok(Math.abs(probeBal.c0 - 1) < 1e-6, 'straight line has zero-erosion curvature score 1');

const probeQ = vm.runInContext(`(() => {
	const capThin = LAW.capacity(2, 0.002);
	const capRef = LAW.capacity(2, 0.02);
	const sm = [
		{ x: 10, y: 0, w: 0.2, d: 0.05, q: 0.002, speed: 0.2, load: capThin * 0.5, ds: 2 },
		{ x: 10, y: 2, w: 0.2, d: 0.05, q: 0.002, speed: 0.2, load: capThin, ds: 2 },
		{ x: 10, y: 4, w: 2.0, d: 0.05, q: 0.02, speed: 0.2, load: capRef, ds: 2 },
		{ x: 10, y: 6, w: 0, d: 0.05, q: 0, speed: 0, load: 0.01, ds: 2 },
	];
	const f = BALANCE.evaluateSamples(sm, 0.25);
	return {
		sat0: f.satRaw[0], sat1: f.satRaw[1], cap1: f.cap[1], dep1: f.dep[1], erode1: f.erode[1],
		sat2: f.satRaw[2], dep2: f.dep[2],
		sat3: f.satRaw[3], cap3: f.cap[3], dep3: f.dep[3],
	};
})()`, scope);
assert.ok(Math.abs(probeQ.sat0 - 1) < 1e-6, 'thin endpoint span=1 saturates at 0.5*capThin');
assert.ok(Math.abs(probeQ.sat1 - 1) < 1e-6 && probeQ.erode1 === 0, 'thin stream at Q=0.002 saturates at 0.1*cap');
assert.ok(Math.abs(probeQ.cap1 - 1) < 1e-6, 'saturated thin stream shows capacity-blocked');
assert.ok(Math.abs(probeQ.sat2 - 1) < 1e-6, 'ref stream at Q=0.02 matches scaled saturation');
assert.ok(Math.abs(probeQ.dep1 / probeQ.dep2 - 0.1) < 1e-6, 'deposition potential scales with Q/Q_ref');
assert.ok(Math.abs(probeQ.sat3 - 1) < 1e-6 && Math.abs(probeQ.cap3 - 1) < 1e-6 && probeQ.dep3 === 0, 'dry loaded section stays saturated and idle');

// 2. Color sidebar keyboard navigation + legend caption rendered
const cmodes = vm.runInContext('UI.cmodeButtons', scope);
assert.equal(cmodes.filter(b => b.style.display !== 'none').length, 19, 'the centre line offers its 19 views');
cmodes[0].dispatch('keydown', { key: 'ArrowDown' });
assert.equal(vm.runInContext('RENDER.riverView', scope), 'sediments', 'ArrowDown advances color mode');
cmodes[1].dispatch('keydown', { key: 'ArrowUp' });
assert.equal(vm.runInContext('RENDER.riverView', scope), 'speed', 'ArrowUp returns to previous color mode');
calls.texts.length = 0;
findBtn('Net balance (0–2)').dispatch('click');
assert.equal(vm.runInContext('RENDER.riverView', scope), 'bal_net', 'balance mode selected');
assert.ok(calls.texts.some(t => t.includes('Net balance')), 'legend title drawn on canvas');
assert.ok(calls.texts.some(t => t.toLowerCase().includes('erosion')), 'legend caption drawn on canvas');

// 3. New law sliders redraw immediately while paused
findBtn('Pause').dispatch('click');
const drawsBefore = calls.draws;
const bendInput = vm.runInContext('UI.rows.get("bend-scale-input")', scope);
bendInput.value = '400';
bendInput.dispatch('input');
assert.equal(vm.runInContext('LAW.BEND_DRIVE_SCALE', scope), 400, 'bend drive slider updates LAW');
assert.ok(calls.draws > drawsBefore, 'law slider redraws while paused');
const depInput = vm.runInContext('UI.rows.get("deposit-rate-input")', scope);
depInput.value = '0.001';
depInput.dispatch('input');
assert.equal(vm.runInContext('LAW.DEPOSIT_RATE', scope), 0.001, 'deposit slider updates LAW');
const vminInput = vm.runInContext('UI.rows.get("min-speed-input")', scope);
vminInput.value = '0.08';
vminInput.dispatch('input');
assert.equal(vm.runInContext('LAW.MIN_SPEED', scope), 0.08, 'min speed slider updates LAW');

// 4. Tabs switch visible pane & Data tab updates
findBtn('Loops').dispatch('click');
assert.equal(vm.runInContext('UI.activeTab', scope), 'loops', 'Loops tab selected');
assert.equal(vm.runInContext('UI.tabs.get("loops").style.display', scope), 'block');
assert.equal(vm.runInContext('RIVER.COLLAPSE_LEN', scope), 18, 'tight default COLLAPSE_LEN');
findBtn('Legacy').dispatch('click');
assert.equal(vm.runInContext('RIVER.COLLAPSE_LEN', scope), 72, 'Legacy preset restores COLLAPSE_LEN=72');
assert.equal(vm.runInContext('RIVER.SHRINK_DRY_ONLY', scope), false, 'Legacy preset disables dry-only shrink');
assert.equal(vm.runInContext('WATER.CLOSED_KINK_GUARD', scope), false, 'Legacy preset disables circle kink guard');
findBtn('Tight').dispatch('click');
assert.equal(vm.runInContext('RIVER.COLLAPSE_LEN', scope), 18, 'Tight preset restores COLLAPSE_LEN=18');
assert.equal(vm.runInContext('RIVER.COLLAPSE_MERGE', scope), 8, 'Tight preset restores COLLAPSE_MERGE=8');
assert.equal(vm.runInContext('RIVER.SHRINK_DRY_ONLY', scope), true, 'Tight preset enables dry-only shrink');
const clIn = vm.runInContext('UI.rows.get("collapse-len-input")', scope);
clIn.value = '24'; clIn.dispatch('input');
assert.equal(vm.runInContext('RIVER.COLLAPSE_LEN', scope), 24, 'collapse-len slider updates RIVER');
findBtn('Draw').dispatch('click');
assert.equal(vm.runInContext('UI.activeTab', scope), 'draw', 'Draw tab selected');
assert.equal(vm.runInContext('UI.tabs.get("draw").style.display', scope), 'block');
assert.equal(vm.runInContext('UI.tabs.get("sim").style.display', scope), 'none');
findBtn('Data').dispatch('click');
assert.equal(vm.runInContext('UI.activeTab', scope), 'data', 'Data tab selected');
const dataHtml = vm.runInContext('UI.rows.get("dataPane").innerHTML', scope);
assert.ok(dataHtml.includes('Live') && dataHtml.includes('Reaches'), 'Data tab shows live reach summary');

// 5. Report round-trip & Paste (pauses sim, keeps live backup, clears on Back to live / Step)
const snap = vm.runInContext(`(() => {
	advance(); advance();
	return REPORT.settings(captureSettings()) + '\\n' + REPORT.river(APP.map, APP.scene.river);
})()`, scope);
const parsedHeader = vm.runInContext(`REPORT.parseHeader(${JSON.stringify(snap)})`, scope);
assert.equal(parsedHeader.hasAny, true, 'header parsed');
assert.equal(parsedHeader.bendDriveScale, 400, 'header retains bendX');
assert.equal(parsedHeader.collapseLen, 24, 'header retains loops len');
assert.equal(parsedHeader.riverView, 'bal_net', 'header retains riverView');
const liveRiverBefore = vm.runInContext('APP.scene.river', scope);
vm.runInContext('setPaused(false)', scope);
window.dispatch('paste', { clipboardData: { getData: () => snap.replace('bendX=400', 'bendX=320').replace('river=bal_net', 'river=bal_curv') } });
assert.equal(vm.runInContext('Boolean(APP.pasted)', scope), true, 'paste stores snapshot in APP.pasted');
assert.equal(vm.runInContext('APP.paused', scope), true, 'paste pauses live simulation');
assert.equal(vm.runInContext('APP.scene.river', scope), liveRiverBefore, 'live river reference stays intact');
assert.equal(vm.runInContext('LAW.BEND_DRIVE_SCALE', scope), 320, 'paste updates law slider');
assert.equal(vm.runInContext('RENDER.riverView', scope), 'bal_curv', 'paste updates riverView');
assert.equal(document.getElementById('pasteBadge').style.display, 'flex', 'paste badge visible');
assert.ok(vm.runInContext('UI.rows.get("dataPane").innerHTML', scope).includes('Pasted snapshot'), 'Data tab indicates pasted snapshot');
findBtn('Back to live').dispatch('click');
assert.equal(vm.runInContext('APP.pasted', scope), null, 'Back to live clears snapshot');
assert.equal(document.getElementById('pasteBadge').style.display, 'none', 'paste badge hides');

// 6. Draw tool overlay: draw a bypass branch crossing the river, solve both laws, check Kirchhoff & node tooltip
findBtn('Draw').dispatch('click');
vm.runInContext('UI.rows.get("tool")[1].dispatch("click")', scope);
assert.equal(vm.runInContext('APP.tool', scope), 'draw', 'draw tool selected');
const fit = vm.runInContext('RENDER.fit(APP.map)', scope);
const toPx = (x, y) => ({ clientX: fit.x + x * fit.scale, clientY: fit.y + y * fit.scale });
const pts = vm.runInContext(`(() => {
	const sm = APP.scene.river.reaches[0].samples;
	const a = sm[Math.floor(sm.length * 0.25)];
	const b = sm[Math.floor(sm.length * 0.75)];
	return [
		{ x: a.x, y: a.y },
		{ x: a.x + 18, y: (a.y + b.y) * 0.5 },
		{ x: b.x, y: b.y },
	];
})()`, scope);
canvas.dispatch('pointerdown', { button: 0, pointerId: 1, ...toPx(pts[0].x, pts[0].y) });
canvas.dispatch('pointermove', { ...toPx(pts[1].x, pts[1].y) });
canvas.dispatch('pointermove', { ...toPx(pts[2].x, pts[2].y) });
canvas.dispatch('pointerup', { pointerId: 1 });
assert.equal(vm.runInContext('APP.strokes.length', scope), 1, 'drawn stroke appended');
assert.equal(vm.runInContext('Boolean(APP.overlay && APP.overlay.graph.ok && APP.overlay.sol)', scope), true, 'overlay graph builds and solves');
assert.ok(vm.runInContext('APP.overlay.graph.edges.filter(e => e.active).length >= 3', scope), 'bypass splits main channel into parallel branches');

// Check Kirchhoff conservation at every junction & BEND_LOSS restored
const kirchhoff = vm.runInContext(`(() => {
	const g = APP.overlay.graph;
	const sol = APP.overlay.sol;
	let maxErr = 0;
	for (const v of g.junctionNames.keys()) {
		const info = NETWORK.nodeCurrents(g, sol, null, v);
		maxErr = Math.max(maxErr, Math.abs(info.balance));
	}
	const inInfo = NETWORK.nodeCurrents(g, sol, null, g.nIn);
	const outInfo = NETWORK.nodeCurrents(g, sol, null, g.nOut);
	return { maxErr, qIn: inInfo.sumOut, qOut: outInfo.sumIn, Qt: sol.Qt, bendLoss: RIVER.BEND_LOSS };
})()`, scope);
assert.ok(kirchhoff.maxErr < 1e-6, `Kirchhoff balance holds at junctions (err=${kirchhoff.maxErr})`);
assert.ok(Math.abs(kirchhoff.qIn - kirchhoff.Qt) < 1e-6, 'inlet injects Qt');
assert.ok(Math.abs(kirchhoff.qOut - kirchhoff.Qt) < 1e-6, 'outlet extracts Qt');
assert.equal(kirchhoff.bendLoss, 0.5, 'RIVER.BEND_LOSS restored after repo conductance solve');

// Switch to ΔQ auto-enables compare and computes both laws
findBtn('ΔQ (repo − draw)').dispatch('click');
assert.equal(vm.runInContext('APP.compare', scope), true, 'ΔQ auto-enables law comparison');
assert.ok(vm.runInContext('Boolean(APP.overlay.solDraw && APP.overlay.solRepo)', scope), 'both Manning and Repo solutions present');

// Hover a junction node and verify IN/OUT tooltip rows
const jPt = vm.runInContext(`(() => {
	const g = APP.overlay.graph;
	const v = Array.from(g.junctionNames.keys())[0];
	return g.nodes[v];
})()`, scope);
canvas.dispatch('pointermove', toPx(jPt.x, jPt.y));
const tipKeys = vm.runInContext('RENDER.rows.slice(0, RENDER.rowCount).map(r => r.key)', scope);
assert.ok(tipKeys.some(k => k.startsWith('IN ')), 'junction tooltip lists IN current');
assert.ok(tipKeys.some(k => k.startsWith('OUT ')), 'junction tooltip lists OUT current');

// Data tab shows channel table when overlay active
findBtn('Data').dispatch('click');
const tblHtml = vm.runInContext('UI.rows.get("dataPane").innerHTML', scope);
assert.ok(tblHtml.includes('<table') && tblHtml.includes('ΔQ'), 'Data tab renders channel flow table with ΔQ');

// 7. Dig into sim carves the latest drawn stroke and advances cleanly
findBtn('Dig into sim').dispatch('click');
assert.equal(vm.runInContext('APP.strokes.length', scope), 0, 'dig clears drawn strokes');
assert.equal(vm.runInContext('APP.steps', scope), 0, 'dig resets step count');
assert.equal(vm.runInContext('APP.paused', scope), true, 'dig keeps sim paused for inspection');
assert.equal(vm.runInContext('APP.tool', scope), 'inspect', 'dig returns pointer tool to inspect');
const afterDig = vm.runInContext(`(() => {
	const n0 = APP.scene.river.reaches[0].samples.length;
	for (let i = 0; i < 10; i++) advance();
	const sm = APP.scene.river.reaches[0].samples;
	const ok = sm.every(s => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.w) && Number.isFinite(s.speed) && Number.isFinite(s.kappa) && Number.isFinite(s.load));
	return { n0, n1: sm.length, ok, steps: APP.steps };
})()`, scope);
assert.ok(afterDig.n0 > 10 && afterDig.n1 > 10, 'carved river has healthy sample count');
assert.equal(afterDig.ok, true, 'carved river runs 10 live steps with all finite values');
assert.equal(afterDig.steps, 10, 'steps advanced');

// Switching back from ΔQ to Speed with no strokes releases auto-placed overlay
findBtn('Speed').dispatch('click');
assert.equal(vm.runInContext('APP.overlay', scope), null, 'auto-placed overlay drops when returning to live view without strokes');
// 8. Screenshot hides tooltip during capture
canvas.dispatch('pointermove', toPx(64, 128));
findBtn('Screenshot').dispatch('click');
assert.equal(calls.pngTooltipHidden, true, 'tooltip hidden while exporting PNG');
assert.equal(calls.clickedDownload, 'river-curve.png', 'PNG anchor download triggered');

// 9. polylineToCells is 4-connected
const conn = vm.runInContext(`(() => {
	const cells = NETWORK.polylineToCells(APP.map, [{ x: 10, y: 10 }, { x: 25, y: 40 }, { x: 15, y: 80 }]);
	const nx = APP.map.nx;
	for (let i = 1; i < cells.length; i++) {
		const dx = Math.abs((cells[i] % nx) - (cells[i - 1] % nx));
		const dy = Math.abs(((cells[i] / nx) | 0) - ((cells[i - 1] / nx) | 0));
		if (dx + dy !== 1) return false;
	}
	return cells.length > 50;
})()`, scope);
assert.equal(conn, true, 'polylineToCells yields 4-connected cell indices');

// 10. Live Q (discharge) stays off the Kirchhoff overlay without strokes; Wave scene launches a live propagation step
findBtn('Q (discharge)').dispatch('click');
assert.equal(vm.runInContext('APP.overlay', scope), null, 'Q view uses live drawRiver without strokes or pinned nodes');
findBtn('Sim').dispatch('click');
findBtn('Wave').dispatch('click');
assert.equal(vm.runInContext('APP.sceneId', scope), 'wave', 'Wave scene selected');
assert.equal(vm.runInContext('RENDER.riverView', scope), 'q', 'Wave scene auto-selects live Q view');
assert.equal(vm.runInContext('RENDER.layers.banks', scope), true, 'Wave scene enables banks');
assert.equal(vm.runInContext('APP.overlay', scope), null, 'Wave scene renders live river, not steady-state overlay');
const waveCheck = vm.runInContext(`(() => {
	const r = APP.scene.river.reaches[0];
	const sm = r.samples;
	const n = sm.length;
	const q0a = sm[0].q, q1a = sm[1].q, qEndA = sm[n - 1].q;
	const w0a = sm[0].w, wEndA = sm[n - 1].w;
	const sliderVal = Number(UI.rows.get('discharge-input').value);
	for (let i = 0; i < 40; i++) advance();
	const q0b = sm[0].q, q1b = sm[1].q, qEndB = sm[n - 1].q;
	const w0b = sm[0].w, wEndB = sm[n - 1].w;
	return { n, q0a, q1a, qEndA, w0a, wEndA, sliderVal, q0b, q1b, qEndB, w0b, wEndB, rangeMax: RENDER.lastRange.cmax };
})()`, scope);
assert.ok(waveCheck.n > 40, 'Wave scene has a long sampled reach');
assert.equal(waveCheck.sliderVal, 0.06, 'Wave scene syncs Source Q slider to stepQ');
assert.ok(Math.abs(waveCheck.q0a - 0.01) < 1e-9, 'Wave inlet starts seeded at baseQ; the step enters by injection');
assert.ok(Math.abs(waveCheck.qEndA - 0.01) < 1e-9, 'Wave outlet starts at baseQ');
assert.ok(waveCheck.q0b > 0.04, 'inlet discharge rises toward stepQ as injected amount accumulates');
assert.ok(waveCheck.w0b > waveCheck.wEndB * 2, 'inlet widens as the injected wave arrives');
assert.ok(waveCheck.q1b > waveCheck.q1a + 0.01, 'Wave advances into station 1 over 40 steps');
assert.ok(waveCheck.qEndB < 0.011, 'Wave has not reached outlet after 40 steps');
assert.ok(waveCheck.rangeMax >= 0.08, 'Q colorbar anchors to at least 0.08');

console.log('main_view_fixtures=pass');
