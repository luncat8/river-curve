// owns: fixtures for archive/river-central-line-data-view.html
// edit for: parser, overlay graph splitting, conductance laws, solver, hit-test and balance-factor checks

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
global.BED = require('../bed.js');
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const REPORT = require('../report.js');

const ROOT_SCRIPTS = ['../map.js', '../law.js', '../curve.js', '../river.js', '../water.js']
	.map(rel => ({ rel, code: fs.readFileSync(require.resolve(rel), 'utf8') }));
function loadRootScripts(target) {
	for (const s of ROOT_SCRIPTS) vm.runInContext(s.code, target, { filename: s.rel });
}

const html = fs.readFileSync(require.resolve('../archive/river-central-line-data-view.html'), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
const ctx = vm.createContext({
	document: { getElementById: () => ({ addEventListener() {} }) },
	alert() {},
	Math,
	Number,
	Float64Array,
	Int32Array,
	Uint8Array,
	Map,
	Set,
	Array,
	Object,
});
loadRootScripts(ctx);
vm.runInContext(script, ctx);

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} (±${tol})`);

// 1. parseHeader, parseNums and parseReaches metadata
{
	const sample = [
		'sim speed=1 paused=false steps=10 dt=0.25',
		'world scene=default seed=7 noise=0.10 tilt=0.20 depth=0.050 sourceDrop=0.2',
		'river q=0.025 n=0.04 erode=0.010',
		'river samples=3 q0=0.020 wMean=3.50 wMax=4.0',
		'reach r=0 open samples=3 dock=none',
		'series x=[0, 10, 20] trailing',
		'series y=0 0 0',
		'series w=3 4 3',
		'series empty=',
		'reach r=1 closed samples=2 dock=0 q0=0.004',
		'series#1 x=0 20',
		'series#1 y=0 0',
		'reach r=2 remnant samples=2',
		'series#2 x=5 15',
		'series#2 y=5 5',
	].join('\n');
	const h = ctx.parseHeader(sample);
	near(h.depth, 0.05, 1e-12, 'header depth');
	near(h.q, 0.025, 1e-12, 'header q');
	near(h.n, 0.04, 1e-12, 'header n');
	near(h.wMean, 3.5, 1e-12, 'header wMean');

	const rs = ctx.parseReaches(sample);
	assert.equal(rs.length, 3, 'three reaches parsed');
	assert.deepEqual(Array.from(rs[0].series.x), [0, 10, 20], 'brackets/commas/trailing token stripped');
	assert.equal(rs[0].series.empty.length, 0, 'empty series parses to empty array');
	assert.equal(rs[1].dock, 0, 'dock index parsed');
	near(rs[1].q0, 0.004, 1e-12, 'reach q0 parsed');
	assert.equal(rs[2].remnant, true, 'remnant flag parsed');

	const hQ0Only = ctx.parseHeader('river samples=2 q0=0.019 wMean=2.5');
	near(hQ0Only.q, 0.019, 1e-12, 'header falls back to q0');
}

// 2. Conductance formulas match hand values and RIVER.channelConductance
{
	const opts = { depth: 2.5, nBase: 0.03, kc: 2, bendLoss: 0.5 };
	const L = 100, W = 20, turn = 0.5;
	const c = ctx.computeConductance(L, W, turn, opts);
	const Rc = L / turn;
	const nEff = opts.nBase * (1 + opts.kc * (W / Rc));
	const A = W * opts.depth;
	const R = A / (W + 2 * opts.depth);
	const kDrawExp = A * Math.pow(R, 2 / 3) / (nEff * Math.sqrt(L));
	const kRepoExp = W * Math.pow(opts.depth, 5 / 3) / (opts.nBase * Math.sqrt(L + opts.bendLoss * turn * W));
	near(c.K_draw, kDrawExp, 1e-12, 'K_draw hand match');
	near(c.K_repo, kRepoExp, 1e-12, 'K_repo hand match');

	// Verify exact match with RIVER.channelConductance on a 3-point bent reach
	const bend = [
		{ x: 0, y: 0, w: 4, d: 0.05 },
		{ x: 10, y: 0, w: 4, d: 0.05 },
		{ x: 10, y: 10, w: 4, d: 0.05 },
	];
	const kSim = RIVER.channelConductance(bend, 0, 2, 0.04, 0);
	const cSim = ctx.computeConductance(20, 4, Math.PI / 2, { depth: 0.05, nBase: 0.04, kc: 2, bendLoss: RIVER.BEND_LOSS });
	near(cSim.K_repo, kSim, 1e-12, 'K_repo matches RIVER.channelConductance');

	const zero = ctx.computeConductance(100, 0, 0, opts);
	assert.equal(zero.K_draw, 0, 'zero width K_draw=0');
	assert.equal(zero.K_repo, 0, 'zero width K_repo=0');
	assert.ok(!Number.isNaN(zero.K_draw) && !Number.isNaN(zero.K_repo), 'no NaN on zero width');
}

// 3. X-crossing, T-junction, dead-end branch, and single-stroke self-intersection
{
	const opts = { snap: 20, mergeDraw: 6, mergeReport: 1, resample: 5, scale: 1, depth: 2, nBase: 0.03, kc: 2, bendLoss: 0.5 };
	const items = [
		// Main horizontal stroke
		{ origin: 'drawn', sourceIndex: 0, label: 'S1', closed: false, pts: [{ x: 0, y: 0 }, { x: 200, y: 0 }], wPts: null, constW: 10 },
		// Crossing bypass via top-left to bottom-right
		{ origin: 'drawn', sourceIndex: 1, label: 'S2', closed: false, pts: [{ x: 0, y: 0 }, { x: 100, y: -40 }, { x: 100, y: 40 }, { x: 200, y: 0 }], wPts: null, constW: 10 },
		// T-junction dead-end hanging off (150, 0)
		{ origin: 'drawn', sourceIndex: 2, label: 'S3', closed: false, pts: [{ x: 150, y: 0 }, { x: 150, y: 60 }], wPts: null, constW: 10 },
	];
	const g = ctx.buildGraph(items, { x: 0, y: 0 }, { x: 200, y: 0 }, opts);
	assert.equal(g.ok, true, 'crossing + T-junction graph connects');
	assert.ok(g.interCount >= 1, 'X-crossing recorded');

	for (const law of ['draw', 'repo']) {
		for (const Qt of [120, 0.02]) {
			const sol = ctx.solveNetwork(g, law, Qt, opts.depth);
			assert.ok(sol && sol.converged, `converged (${law}, Qt=${Qt})`);
			const inC = ctx.nodeCurrents(g, sol, null, g.nIn);
			const outC = ctx.nodeCurrents(g, sol, null, g.nOut);
			near(inC.sumOut, Qt, 1e-8 * Qt, `Qin (${law}, ${Qt})`);
			near(outC.sumIn, Qt, 1e-8 * Qt, `Qout (${law}, ${Qt})`);
			assert.equal(inC.incoming.length, 0, 'inlet has no inflow');
			assert.equal(outC.outgoing.length, 0, 'outlet has no outflow');

			let foundDeadEnd = false;
			for (let v = 0; v < g.nodes.length; v++) {
				if (v === g.nIn || v === g.nOut) continue;
				const nc = ctx.nodeCurrents(g, sol, null, v);
				near(nc.balance, 0, 1e-8 * Qt, `junction balance v=${v} (${law}, ${Qt})`);
				if (nc.kind === 'Dead end') {
					foundDeadEnd = true;
					assert.equal(nc.stagnant.length, 1, 'dead-end branch has zero flow');
					assert.equal(sol.Q[nc.stagnant[0].ei], 0, 'dead-end branch Q is strictly 0');
				}
			}
			assert.ok(foundDeadEnd, 'dead-end node detected and peeled');
		}
	}

	// Single-stroke self-intersection loop: (0,0)->(120,0)->(120,-60)->(60,-60)->(60,60)->(200,60)
	const loopItems = [{
		origin: 'drawn', sourceIndex: 0, label: 'S1', closed: false,
		pts: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: -60 }, { x: 60, y: -60 }, { x: 60, y: 60 }, { x: 200, y: 60 }],
		wPts: null, constW: 10,
	}];
	const gl = ctx.buildGraph(loopItems, { x: 0, y: 0 }, { x: 200, y: 60 }, opts);
	assert.equal(gl.ok, true, 'self-intersecting stroke connects');
	const selfLoops = gl.edges.filter(e => e.selfLoop);
	assert.equal(selfLoops.length, 1, 'self-intersection produces one self-loop edge');
	const solL = ctx.solveNetwork(gl, 'draw', 50, opts.depth);
	const loopIdx = gl.edges.findIndex(e => e.selfLoop);
	assert.equal(solL.Q[loopIdx], 0, 'self-loop carries zero flow');
	const pinchNode = gl.edges[loopIdx].a;
	const pinchInfo = ctx.nodeCurrents(gl, solL, null, pinchNode);
	assert.equal(pinchInfo.stagnant.length, 1, 'pinch node lists self-loop as stagnant');
	near(pinchInfo.sumIn, 50, 1e-6, 'through-flow preserved at pinch node');
	near(pinchInfo.sumOut, 50, 1e-6, 'outflow preserved at pinch node');
}

// 4. Overlay combining real REPORT.river + docked closed loop + drawn shortcut + excluded remnant
{
	const map = MAP.create(0.05);
	map.tilt = 0.2;
	const river = RIVER.create(map);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const main = river.reaches[0];
	const sA = main.samples[30];
	const sB = main.samples[60];
	const loopPts = [
		RIVER.cloneStation(sA),
		Object.assign(RIVER.cloneStation(main.samples[45]), { x: main.samples[45].x + 25 }),
		RIVER.cloneStation(sB),
	];
	river.reaches.push({ samples: loopPts, closed: true, dock: { to: 0, first: true, last: true }, roughness: main.roughness, discharge: 0.005 });
	river.remnants = [{
		samples: [
			{ x: main.samples[80].x, y: main.samples[80].y, w: 3, speed: 0, load: 0, kappa: 0 },
			{ x: main.samples[80].x - 30, y: main.samples[95].y, w: 3, speed: 0, load: 0, kappa: 0 },
			{ x: main.samples[105].x, y: main.samples[105].y, w: 3, speed: 0, load: 0, kappa: 0 },
		],
	}];
	const text = REPORT.river(map, river);
	const reaches = ctx.parseReaches(text);
	const paths = ctx.buildReportPaths(reaches, 1);
	const items = paths.filter(rp => !rp.remnant).map(rp => ({
		origin: 'report', sourceIndex: rp.index, label: 'r' + rp.index, closed: rp.closed, pts: rp.center, wPts: rp.wArr, path: rp,
	}));
	// Drawn bypass on the opposite side of r0
	items.push({
		origin: 'drawn', sourceIndex: 0, label: 'S1', closed: false,
		pts: [
			{ x: main.samples[15].x, y: main.samples[15].y },
			{ x: main.samples[45].x - 30, y: main.samples[45].y },
			{ x: main.samples[75].x, y: main.samples[75].y },
		],
		wPts: null, constW: 4,
	});
	const opts = { snap: 20, mergeDraw: 5, mergeReport: 1.5, resample: 6, scale: 1, depth: 0.05, nBase: 0.04, kc: 2, bendLoss: 0.5 };
	const inlet = paths[0].center[0];
	const outlet = paths[0].center[paths[0].center.length - 1];
	const g = ctx.buildGraph(items, inlet, outlet, opts);
	assert.equal(g.ok, true, 'report + closed loop + drawn bypass connects');
	assert.ok(!g.edges.some(e => e.label === 'r2'), 'remnant excluded from active graph');

	const solD = ctx.solveNetwork(g, 'draw', 0.02, 0.05);
	const solR = ctx.solveNetwork(g, 'repo', 0.02, 0.05);
	const drawnEdgeIdx = g.edges.findIndex(e => e.origin === 'drawn' && e.active);
	const loopEdgeIdx = g.edges.findIndex(e => e.label === 'r1' && e.active);
	assert.ok(drawnEdgeIdx >= 0 && solD.Q[drawnEdgeIdx] > 1e-4, 'drawn bypass carries flow');
	assert.ok(loopEdgeIdx >= 0 && solD.Q[loopEdgeIdx] > 1e-4, 'closed docked loop carries flow');
	near(ctx.nodeCurrents(g, solD, solR, g.nIn).sumOut, 0.02, 1e-9, 'overlay Qin=0.02 (draw)');
	near(ctx.nodeCurrents(g, solR, solD, g.nOut).sumIn, 0.02, 1e-9, 'overlay Qout=0.02 (repo)');
	assert.ok(Math.abs(solD.Q[drawnEdgeIdx] - solR.Q[drawnEdgeIdx]) > 0, 'draw and repo laws differ measurably for comparison');

	// Verify compare info is populated on junction nodeCurrents
	const jv = g.edges[drawnEdgeIdx].a;
	const jc = ctx.nodeCurrents(g, solD, solR, jv);
	near(jc.balance, 0, 1e-9, 'overlay junction balance');
	assert.ok(jc.outgoing.every(it => it.qAlt !== null), 'compare populates qAlt on outgoing branches');

	// 5. hitTest: node priority, nearest segment projection, inspect mode unlimited radius
	const view = { ox: 0, oy: 0, pxPerUnit: 1, w: 1000, h: 620 };
	const baseState = { mode: 'draw', view, graph: g, solPrimary: solD, reportPaths: paths, strokes: [], inlet, outlet };
	const params = { showNodes: true, showFlowWidth: false, scale: 1, ws: 1 };

	const jPos = g.nodes[jv];
	const hNode = ctx.hitTest(jPos.x + 3, jPos.y - 3, baseState, params);
	assert.equal(hNode.kind, 'node', 'node wins over adjacent segment');
	assert.equal(hNode.v, jv, 'correct junction node picked');

	const farDraw = ctx.hitTest(900, 900, baseState, params);
	assert.equal(farDraw, null, 'draw mode ignores far-away cursor');

	const farInspect = ctx.hitTest(900, 900, Object.assign({}, baseState, { mode: 'inspect' }), params);
	assert.ok(farInspect && (farInspect.kind === 'edgeSeg' || farInspect.kind === 'reportSeg'), 'inspect mode always finds nearest segment');

	const remMid = paths[2].center[1];
	const hRem = ctx.hitTest(remMid.x + 2, remMid.y, baseState, params);
	assert.equal(hRem.kind, 'reportSeg', 'remnant hover returns reportSeg');
	assert.equal(hRem.rp.remnant, true, 'remnant flag on hovered reportSeg');

	const mainMid = paths[0].center[95];
	const hMain = ctx.hitTest(mainMid.x + 1, mainMid.y, baseState, params);
	assert.equal(hMain.kind, 'edgeSeg', 'active report reach prefers edgeSeg away from terminals');
	assert.ok(hMain.reportMatch && hMain.reportMatch.rp.index === 0, 'edgeSeg carries exact reportMatch');
	near(hMain.proj.y, mainMid.y, 1.0, 'projected point lies on nearest segment');
}

// 6. drawMarker safely ignores null points
{
	ctx.drawMarker({}, null, { ox: 0, oy: 0, pxPerUnit: 1 }, 'INLET', '#000');
}

// 7. Full DOM/Canvas2D init, interaction, draw, hover and tooltip smoke
{
	const makeEl = (tag, id, initProps) => {
		const listeners = new Map();
		const classes = new Set();
		const node = Object.assign({
			tagName: tag.toUpperCase(),
			id: id || '',
			value: '',
			checked: false,
			width: 1000,
			height: 620,
			innerHTML: '',
			textContent: '',
			dataset: {},
			style: {},
			classList: {
				toggle(c, on) { if (on) classes.add(c); else classes.delete(c); },
				contains(c) { return classes.has(c); },
			},
			addEventListener(ev, fn) {
				if (!listeners.has(ev)) listeners.set(ev, []);
				listeners.get(ev).push(fn);
			},
			emit(ev, payload) {
				for (const fn of listeners.get(ev) || []) fn(payload || {});
			},
			getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 620 }; },
			setPointerCapture() {},
			focus() {},
			click() {},
		}, initProps);
		return node;
	};
	const noop = () => {};
	const drawnText = [];
	const makeCtx2d = () => ({
		setTransform: noop, clearRect: () => { drawnText.length = 0; }, fillRect: noop, strokeRect: noop,
		beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop,
		fill: noop, stroke: noop, save: noop, restore: noop, translate: noop, rotate: noop,
		setLineDash: noop, strokeText: noop, fillText: t => drawnText.push(String(t)), drawImage: noop,
		measureText: s => ({ width: String(s).length * 6 }),
		createLinearGradient: () => ({ addColorStop: noop }),
	});
	const defaults = {
		Qtot: { value: '120' }, brushW: { value: '40' }, depth: { value: '2.5' }, nBase: { value: '0.03' },
		law: { value: 'draw' }, compare: { checked: false }, kc: { value: '2' }, bendLoss: { value: '0.5' },
		scale: { value: '2' }, vsrc: { value: 'auto' }, ds: { value: '1' }, ws: { value: '1' }, sub: { value: '1' },
		showBanks: { checked: true }, showCenter: { checked: true }, showArrows: { checked: true },
		showLabels: { checked: true }, showFlowWidth: { checked: false }, showNodes: { checked: true },
		simDetails: { open: false },
		simDt: { value: '0.25' }, simErode: { value: '0.01' }, simBendX: { value: '250' },
		simCurvKnee: { value: '0.02' }, simCurvScale: { value: '0.1' }, simDeposit: { value: '0.00025' },
		simDepTurn: { value: '0.2' }, simMinSpeed: { value: '0.05' }, simCap: { value: '0.1' }, simSource: { value: '0' },
	};
	const byId = new Map();
	const allIds = ['input', 'go', 'autoBtn', 'fitBtn', 'undoBtn', 'clearDrawnBtn', 'clearAllBtn', 'exportBtn',
		'legend', 'Qtot', 'brushW', 'depth', 'nBase', 'law', 'compare', 'kc', 'bendLoss', 'scale',
		'vsrc', 'ds', 'ws', 'sub', 'showBanks', 'showCenter', 'showArrows', 'showLabels',
		'showFlowWidth', 'showNodes', 'simDetails', 'simDt', 'simErode', 'simBendX', 'simCurvKnee',
		'simCurvScale', 'simDeposit', 'simDepTurn', 'simMinSpeed', 'simCap', 'simSource', 'simResetBtn',
		'c', 'res', 'tooltip'];
	for (const id of allIds) byId.set(id, makeEl(id === 'c' ? 'canvas' : 'input', id, defaults[id]));
	byId.get('c').getContext = () => makeCtx2d();
	const modeBtns = ['draw', 'inspect', 'inlet', 'outlet'].map(m => makeEl('button', '', { dataset: { mode: m } }));
	const cmodeKeys = [...html.matchAll(/data-cmode="([^"]+)"/g)].map(m => m[1]);
	assert.equal(cmodeKeys.length, 20, 'all 20 open color mode buttons present in HTML');
	const cmodeBtns = cmodeKeys.map(m => makeEl('button', '', { dataset: { cmode: m }, title: '' }));
	const cmodeByKey = new Map(cmodeBtns.map(b => [b.dataset.cmode, b]));
	const pickCmode = k => cmodeByKey.get(k).emit('click');
	const winListeners = new Map();
	const domCtx = vm.createContext({
		document: {
			getElementById: id => byId.get(id) || null,
			querySelectorAll: sel => sel === '.modeBtn' ? modeBtns : sel === '.cmodeBtn' ? cmodeBtns : [],
			createElement: tag => Object.assign(makeEl(tag), { getContext: () => makeCtx2d(), toDataURL: () => 'data:image/png;base64,' }),
			activeElement: null,
		},
		window: {
			devicePixelRatio: 2,
			innerWidth: 1280,
			innerHeight: 800,
			addEventListener(ev, fn) { winListeners.set(ev, fn); },
		},
		alert() { throw new Error('unexpected alert'); },
		setTimeout: fn => { fn(); return 1; },
		clearTimeout: noop,
		Math, Number, Float64Array, Int32Array, Uint8Array, Map, Set, Array, Object,
	});
	loadRootScripts(domCtx);
	vm.runInContext(script, domCtx);
	assert.ok(byId.get('res').innerHTML.includes('Paste a simulation report'), 'blank init renders guidance');

	// Paste a real settings + river report
	const map = MAP.create(0.05);
	map.tilt = 0.2;
	const river = RIVER.create(map);
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const reportText = [
		REPORT.settings({ speed: 1, paused: false, steps: 1, dt: 0.25, scene: 'default', seed: 7, noise: 0.1, tilt: 0.2, depth: 0.05, sourceDrop: 0.2, q: 0.02, roughness: 0.04, erodeRate: 0.01, bendScale: 250, depositTurn: 0.2, curvKnee: 0.02, curvScale: 0.1, sourceSediment: 0, recycle: false, capacity: 0.1, depositRate: 2.5e-4, mapView: 'height', riverView: 'speed' }),
		REPORT.river(map, river),
	].join('\n');
	byId.get('input').value = reportText;
	byId.get('go').emit('click');
	assert.equal(byId.get('depth').value, 0.05, 'depth seeded from report header');
	assert.equal(byId.get('Qtot').value, 0.02, 'Q seeded from report header');
	assert.equal(byId.get('scale').value, 1, 'scale reset to 1 for report');
	assert.equal(vm.runInContext('app.cmode', domCtx), 'v', 'cmode defaults to v (report) on paste');
	assert.equal(cmodeByKey.get('v').classList.contains('active'), true, 'v button highlighted active');
	assert.ok(cmodeBtns.every(b => b.title && b.title.length > 20), 'every color mode button has descriptive title');

	// Draw a bypass stroke across the canvas onto the fitted river
	const view = vm.runInContext('app.view', domCtx);
	const s1 = river.reaches[0].samples[20];
	const s2 = river.reaches[0].samples[80];
	const toPx = (x, y) => ({ clientX: view.ox + x * view.pxPerUnit, clientY: view.oy + y * view.pxPerUnit });
	const p0 = toPx(s1.x, s1.y);
	const pm = toPx(s1.x + 25, 0.5 * (s1.y + s2.y));
	const p1 = toPx(s2.x, s2.y);
	const cv = byId.get('c');
	cv.emit('pointerdown', Object.assign({ button: 0, pointerId: 1 }, p0));
	cv.emit('pointermove', pm);
	cv.emit('pointermove', p1);
	cv.emit('pointerup', p1);
	assert.equal(vm.runInContext('app.cmode', domCtx), 'q', 'first stroke auto-switches cmode to q');
	assert.equal(cmodeByKey.get('q').classList.contains('active'), true, 'q button active after auto-switch');
	assert.ok(byId.get('res').innerHTML.includes('<table>'), 'results table rendered');
	assert.ok(!byId.get('res').innerHTML.includes('NaN'), 'results table contains no NaN');

	// Enable compare, switch laws, exercise every color mode + subdiv + flow width
	byId.get('compare').checked = true;
	byId.get('compare').emit('change');
	assert.ok(byId.get('res').innerHTML.includes('ΔQ'), 'compare columns rendered');
	byId.get('sub').value = '3';
	byId.get('sub').emit('change');
	byId.get('showFlowWidth').checked = true;
	for (const cm of ['q', 'v', 'vs', 'w', 'k', 'ka', 'load', 'saturation', 'slope', 'dq']) {
		pickCmode(cm);
		assert.equal(cmodeByKey.get(cm).classList.contains('active'), true, `${cm} button active`);
	}
	assert.equal(byId.get('simDetails').open, false, 'simDetails stays closed before picking a balance mode');
	const balModes = ['bal_net', 'bal_curv', 'bal_curv_raw', 'bal_speed', 'bal_sat', 'bal_bend_dep', 'bal_gain', 'bal_local', 'bal_cap', 'bal_elastic'];
	for (const cm of balModes) {
		pickCmode(cm);
		assert.ok(!byId.get('res').innerHTML.includes('NaN'), `no NaN in results for ${cm}`);
	}
	assert.equal(byId.get('simDetails').open, true, 'simDetails auto-opens once on first balance mode');
	pickCmode('bal_curv');
	const curvNote = drawnText.join(' ');
	assert.ok(curvNote.includes('downstream lag') && curvNote.includes('raw κ'), 'bal_curv draws κ_eff explanation near legend');
	cmodeByKey.get('bal_curv').emit('keydown', { key: 'ArrowDown', preventDefault: noop });
	assert.equal(vm.runInContext('app.cmode', domCtx), 'bal_curv_raw', 'ArrowDown advances to next color mode');
	const rawNote = drawnText.join(' ');
	assert.ok(rawNote.includes('without lag') && rawNote.includes('κ_eff'), 'bal_curv_raw draws distinct raw κ explanation');
	byId.get('showFlowWidth').checked = false;
	pickCmode('bal_net');
	assert.ok(byId.get('res').innerHTML.includes('pre-terrain'), 'balance mode notes pre-terrain budgets');

	// Verify continuous kappaLag/gain/span across the split report junction (s[20])
	const splitCheck = vm.runInContext(`(() => {
		const rp = app.reportPaths[0];
		const mid = app.graph.edges.find(e => e.origin === 'report' && e.k0 > 5 && e.k1 < rp.center.length - 5);
		if (!mid || !mid.factors || !rp.factors) return null;
		const k = mid.kPts[0];
		return {
			k,
			edgeSpan: mid.factors.span[0],
			rpSpan: sampleLinear(rp.factors.span, k),
			edgeLag: mid.factors.kappaLag[0],
			rpLag: sampleLinear(rp.factors.kappaLag, k),
			edgeGain: mid.factors.gainRaw[0],
			rpGain: sampleLinear(rp.factors.gainRaw, k),
		};
	})()`, domCtx);
	assert.ok(splitCheck, 'found split interior report edge');
	near(splitCheck.edgeSpan, splitCheck.rpSpan, 1e-12, 'split edge preserves parent span at junction');
	near(splitCheck.edgeLag, splitCheck.rpLag, 1e-12, 'split edge preserves parent kappaLag at junction');
	near(splitCheck.edgeGain, splitCheck.rpGain, 1e-12, 'split edge preserves parent gain at junction');

	// Exercise vsrc toggle and sim law reset
	for (const vs of ['report', 'solved', 'auto']) {
		byId.get('vsrc').value = vs;
		byId.get('vsrc').emit('change');
	}
	byId.get('simErode').value = '0.09';
	byId.get('simErode').emit('change');
	byId.get('simResetBtn').emit('click');
	assert.equal(Number(byId.get('simErode').value), LAW.ERODE_RATE, 'simResetBtn restores LAW.ERODE_RATE');
	assert.equal(vm.runInContext('LAW.ERODE_RATE', domCtx), LAW.ERODE_RATE, 'LAW.ERODE_RATE never left mutated');

	// Hover junction node and verify IN/OUT current tooltip
	cv.emit('pointermove', p0);
	const tipHtml = byId.get('tooltip').innerHTML;
	assert.equal(byId.get('tooltip').style.display, 'block', 'node tooltip visible');
	assert.ok(tipHtml.includes('IN') && tipHtml.includes('OUT') && tipHtml.includes('ΣQ_in'), 'node tooltip lists IN/OUT currents and balance');
	assert.ok(!tipHtml.includes('NaN'), 'node tooltip contains no NaN');

	// Hover drawn bypass midpoint and verify segment tooltip includes balance breakdown
	cv.emit('pointermove', pm);
	const segHtml = byId.get('tooltip').innerHTML;
	assert.ok(segHtml.includes('drawn') && segHtml.includes('Q ('), 'segment tooltip lists drawn edge flow');
	assert.ok(segHtml.includes('Net balance') && segHtml.includes('tip-active') && segHtml.includes('class="dot"'), 'balance tooltip shows active color-dotted breakdown');
	assert.ok(!segHtml.includes('NaN'), 'segment tooltip contains no NaN');

	// Switch to inspect mode and hover far corner
	modeBtns[1].emit('click');
	cv.emit('pointermove', { clientX: 980, clientY: 600 });
	assert.equal(byId.get('tooltip').style.display, 'block', 'inspect mode shows nearest segment from far corner');

	// Clear drawn keeps report; clear all resets everything
	byId.get('clearDrawnBtn').emit('click');
	assert.equal(vm.runInContext('app.strokes.length', domCtx), 0, 'clear drawn removes strokes');
	assert.equal(vm.runInContext('app.reportPaths.length', domCtx), 1, 'clear drawn retains report');
	byId.get('clearAllBtn').emit('click');
	assert.equal(vm.runInContext('app.reportPaths.length', domCtx), 0, 'clear all removes report');
	assert.equal(byId.get('Qtot').value, 120, 'clear all restores blank Q default');
	assert.equal(byId.get('vsrc').value, 'auto', 'clear all resets vsrc to auto');
	assert.equal(vm.runInContext('app.cmode', domCtx), 'q', 'clear all resets cmode to q');
	assert.equal(cmodeByKey.get('q').classList.contains('active'), true, 'clear all highlights q button');
	assert.ok(drawnText.join(' ').includes('No data yet.'), 'blank canvas still shows selected mode description');
}

// 8. Balance-factor parity with root LAW, CURVE, WATER, RIVER + RGB ramp & edge guards
{
	assert.equal(ctx.hasSimModules(), true, 'root simulation scripts loaded in ctx');

	// Non-uniform-width edge: K_repo delegates directly to RIVER.channelConductance
	const samples = [
		{ x: 0, y: 0, w: 2, d: 0.05 },
		{ x: 2, y: 0, w: 2, d: 0.05 },
		{ x: 22, y: 0, w: 10, d: 0.05 },
	];
	const kSim = RIVER.channelConductance(samples, 0, 2, 0.04, 1e-6);
	const cViaSim = ctx.computeConductance(22, 6, 0, { depth: 0.05, nBase: 0.04, kc: 2, bendLoss: RIVER.BEND_LOSS }, samples);
	near(cViaSim.K_repo, kSim, 1e-12, 'K_repo delegates directly to RIVER.channelConductance');

	// parseHeader captures all REPORT.settings law fields
	const settingsText = REPORT.settings({
		speed: 1, paused: false, steps: 5, dt: 0.125,
		scene: 'curved', seed: 1, noise: 0, tilt: 0.15, depth: 0.06, sourceDrop: 0.2,
		q: 0.03, roughness: 0.035, erodeRate: 0.02, bendScale: 180, depositTurn: 0.35,
		curvKnee: 0.015, curvScale: 0.08, sourceSediment: 0.25, recycle: false, capacity: 0.2, depositRate: 0.001,
		mapView: 'height', riverView: 'speed',
	});
	const hs = ctx.parseHeader(settingsText);
	near(hs.dt, 0.125, 1e-12, 'header dt');
	near(hs.erodeRate, 0.02, 1e-12, 'header erode');
	near(hs.bendDriveScale, 180, 1e-12, 'header bendX');
	near(hs.bendDepositScale, 0.35, 1e-12, 'header depositTurn');
	near(hs.curvKnee, 0.015, 1e-12, 'header curvKnee');
	near(hs.curvScale, 0.08, 1e-12, 'header curvScale');
	near(hs.sourceSediment, 0.25, 1e-12, 'header source');
	near(hs.capacity, 0.2, 1e-12, 'header cap');
	near(hs.depositRate, 0.001, 1e-12, 'header deposit');

	// Curved centerline parity against direct CURVE/LAW/WATER calls
	const n = 41;
	const pts = [];
	const direct = [];
	for (let i = 0; i < n; i++) {
		const y = i * 2;
		const x = 14 * Math.sin(y * Math.PI / 40);
		pts.push({ x, y });
		direct.push({ x, y, w: 3, d: 0.05, speed: 0.18, load: 0.06, kappa: 0, kappaLag: 0, s: 0, ds: 0 });
	}
	CURVE.measureSpacing(direct);
	CURVE.updateCurvature(direct);
	CURVE.lagCurvature(direct);
	const gains = CURVE.bendGains(direct);
	const baseOpts = {
		scale: 1, depth: 0.05, dt: 0.25,
		erodeRate: LAW.ERODE_RATE, bendDriveScale: LAW.BEND_DRIVE_SCALE,
		bendDepositScale: LAW.BEND_DEPOSITION_SCALE, curvKnee: LAW.BEND_CURVATURE_KNEE,
		curvScale: LAW.BEND_CURVATURE_SCALE, depositRate: LAW.DEPOSIT_RATE,
		minSpeed: LAW.MIN_SPEED, capacity: LAW.SEDIMENT_CAPACITY, sourceSediment: 0,
	};
	const f = ctx.evaluatePolylineFactors(pts, () => 3, () => 0.18, () => 0.06, null, baseOpts);
	for (const i of [0, 10, 20, 30, 40]) {
		near(f.kappa[i], direct[i].kappa, 1e-12, `kappa[${i}] parity`);
		near(f.kappaLag[i], direct[i].kappaLag, 1e-12, `kappaLag[${i}] parity`);
		near(f.gainRaw[i], gains[i], 1e-12, `gain[${i}] parity`);
		near(f.span[i], WATER.sectionLength(direct, i), 1e-12, `span[${i}] parity`);
		near(f.satRaw[i], LAW.saturation(0.06, f.span[i]), 1e-12, `sat[${i}] parity`);
		near(1 - f.elastic[i], WATER.elasticActivity(direct, i), 1e-12, `elastic[${i}] parity`);
	}
	assert.equal(f.curv[0], 1, 'endpoint curvature is inactive (1 = none)');
	assert.equal(f.curv[40], 1, 'last endpoint curvature is inactive (1 = none)');

	// Exact RGB scale endpoints and zero-rate guards
	assert.equal(ctx.balanceColor(0), 'rgb(225,36,36)', '0 maps to red');
	assert.equal(ctx.balanceColor(1), 'rgb(24,170,62)', '1 maps to green');
	assert.equal(ctx.balanceColor(2), 'rgb(34,98,232)', '2 maps to blue');
	const specCurv = ctx.computeColorSpec('bal_curv', {});
	const specDep = ctx.computeColorSpec('bal_bend_dep', {});
	const specNet = ctx.computeColorSpec('bal_net', {});
	assert.equal(ctx.rgb(ctx.colorAt(specCurv.norm(1), specCurv.stops)), 'rgb(24,170,62)', 'bal_curv 1 is exact green');
	assert.equal(ctx.rgb(ctx.colorAt(specCurv.norm(0), specCurv.stops)), 'rgb(225,36,36)', 'bal_curv 0 is exact red');
	assert.equal(ctx.rgb(ctx.colorAt(specDep.norm(1), specDep.stops)), 'rgb(24,170,62)', 'bal_bend_dep 1 is exact green');
	assert.equal(ctx.rgb(ctx.colorAt(specDep.norm(2), specDep.stops)), 'rgb(34,98,232)', 'bal_bend_dep 2 is exact blue');
	assert.equal(ctx.rgb(ctx.colorAt(specNet.norm(1), specNet.stops)), 'rgb(24,170,62)', 'bal_net 1 is exact green');

	const straight = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }];
	const vEq = Math.sqrt(LAW.DEPOSIT_RATE / LAW.ERODE_RATE);
	const fsEq = ctx.evaluatePolylineFactors(straight, () => 4, () => vEq, null, () => 0.5, baseOpts);
	near(fsEq.curv[1], 1, 1e-12, 'straight curvature = 1 (zero erosion)');
	near(fsEq.curvRaw[1], 1, 1e-12, 'straight raw curvature = 1');
	near(fsEq.bendDep[1], 1, 1e-12, 'straight bendDep = 1 (no bend dep)');
	near(fsEq.speed[1], 1, 1e-12, 'v = v_eq speed score = 1 (neutral)');
	near(fsEq.sat[1], 1, 1e-12, 'sat = 0.5 score = 1 (neutral)');

	const fsClear = ctx.evaluatePolylineFactors(straight, () => 4, () => 0, null, () => 0, baseOpts);
	near(fsClear.speed[1], 2, 1e-12, 'v = 0 speed score = 2 (deposit)');
	near(fsClear.sat[1], 0, 1e-12, 'sat = 0 score = 0 (clear)');
	near(fsClear.net[1], 1, 1e-12, 'E=0 and D=0 -> net = 1 (neutral)');

	const fsFull = ctx.evaluatePolylineFactors(straight, () => 4, () => 5, null, () => 1, baseOpts);
	near(fsFull.sat[1], 2, 1e-12, 'sat = 1 score = 2 (full saturated)');
	assert.ok(fsFull.speed[1] < 0.01, 'very high v -> speed score near 0 (erode)');
	near(fsFull.cap[1], 1, 1e-12, 'full saturation blocks erosion (cap score = 1)');
	near(fsFull.erode[1], 0, 1e-12, 'full saturation yields zero erosion');
	near(fsFull.net[1], 2, 1e-12, 'E=0 and D>0 -> net = 2 (deposit)');

	// Zero-rate guards
	const fNoDep = ctx.evaluatePolylineFactors(straight, () => 4, () => 0.2, null, () => 0, Object.assign({}, baseOpts, { depositRate: 0 }));
	near(fNoDep.speed[1], 0, 1e-12, 'depositRate=0, v>0 -> speed=0');
	near(fNoDep.net[1], 0, 1e-12, 'E>0, D=0 -> net=0');
	const fNoErode = ctx.evaluatePolylineFactors(straight, () => 4, () => 0.2, null, () => 0, Object.assign({}, baseOpts, { erodeRate: 0 }));
	near(fNoErode.speed[1], 2, 1e-12, 'erodeRate=0 -> speed=2');
	const fBothZero = ctx.evaluatePolylineFactors(straight, () => 4, () => 0.2, null, () => 0, Object.assign({}, baseOpts, { erodeRate: 0, depositRate: 0 }));
	near(fBothZero.speed[1], 1, 1e-12, 'both rates 0 -> speed=1');
}

// 9. withSimLaw restores globals on throw, and reversed flow reorients kappaLag downstream
{
	const origErode = vm.runInContext('LAW.ERODE_RATE', ctx);
	const origBend = vm.runInContext('RIVER.BEND_LOSS', ctx);
	assert.throws(() => {
		ctx.withSimLaw({ erodeRate: 9.9, bendLoss: 7.7 }, () => {
			assert.equal(vm.runInContext('LAW.ERODE_RATE', ctx), 9.9);
			assert.equal(vm.runInContext('RIVER.BEND_LOSS', ctx), 7.7);
			throw new Error('boom');
		});
	}, /boom/);
	assert.equal(vm.runInContext('LAW.ERODE_RATE', ctx), origErode, 'LAW.ERODE_RATE restored after throw');
	assert.equal(vm.runInContext('RIVER.BEND_LOSS', ctx), origBend, 'RIVER.BEND_LOSS restored after throw');

	// Single sharp kink near start: forward flow lags curvature downstream (high index), reversed lags upstream (low index)
	const kink = [];
	for (let i = 0; i < 15; i++) kink.push({ x: i < 5 ? i * 2 : 10, y: i < 5 ? 0 : (i - 5) * 2 });
	const opts = { scale: 1, depth: 0.05, dt: 0.25 };
	const fwd = ctx.evaluatePolylineFactors(kink, () => 3, () => 0.2, null, null, opts);
	const rev = ctx.reverseFactorArrays(ctx.evaluatePolylineFactors(kink.slice().reverse(), () => 3, () => 0.2, null, null, opts));
	assert.ok(Math.abs(fwd.kappaLag[10]) > Math.abs(fwd.kappaLag[2]), 'forward flow carries lag downstream of kink');
	assert.ok(Math.abs(rev.kappaLag[2]) > Math.abs(rev.kappaLag[10]), 'reversed flow carries lag toward lower index');
}

// 10. Standalone load without root scripts (matches report_test.js environment) degrades gracefully
{
	const bare = vm.createContext({
		document: { getElementById: () => ({ addEventListener() {} }) },
		alert() {},
		Math, Number, Float64Array, Int32Array, Uint8Array, Map, Set, Array, Object,
	});
	vm.runInContext(script, bare);
	assert.equal(bare.hasSimModules(), false, 'bare context reports hasSimModules=false');
	assert.equal(bare.computeColorSpec('bal_net', {}), null, 'bal_net returns null without root scripts');
	assert.equal(bare.evaluatePolylineFactors([{ x: 0, y: 0 }, { x: 1, y: 0 }], () => 1, () => 0, null, null, {}), null);
}

console.log('data_view_fixtures=pass');
