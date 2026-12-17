// owns: fixtures for prototype/curve/river-central-line-data-view.html
// edit for: parser, overlay graph splitting, conductance laws, solver and hit-test checks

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
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const REPORT = require('../report.js');

const html = fs.readFileSync(require.resolve('../prototype/curve/river-central-line-data-view.html'), 'utf8');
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
			click() {},
		}, initProps);
		return node;
	};
	const noop = () => {};
	const makeCtx2d = () => ({
		setTransform: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
		beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop,
		fill: noop, stroke: noop, save: noop, restore: noop, translate: noop, rotate: noop,
		setLineDash: noop, strokeText: noop, fillText: noop, drawImage: noop,
		createLinearGradient: () => ({ addColorStop: noop }),
	});
	const defaults = {
		Qtot: { value: '120' }, brushW: { value: '40' }, depth: { value: '2.5' }, nBase: { value: '0.03' },
		law: { value: 'draw' }, compare: { checked: false }, kc: { value: '2' }, bendLoss: { value: '0.5' },
		scale: { value: '2' }, cmode: { value: 'q' }, ds: { value: '1' }, ws: { value: '1' }, sub: { value: '1' },
		showBanks: { checked: true }, showCenter: { checked: true }, showArrows: { checked: true },
		showLabels: { checked: true }, showFlowWidth: { checked: false }, showNodes: { checked: true },
	};
	const byId = new Map();
	const allIds = ['input', 'go', 'autoBtn', 'fitBtn', 'undoBtn', 'clearDrawnBtn', 'clearAllBtn', 'exportBtn',
		'legend', 'Qtot', 'brushW', 'depth', 'nBase', 'law', 'compare', 'kc', 'bendLoss', 'scale',
		'cmode', 'ds', 'ws', 'sub', 'showBanks', 'showCenter', 'showArrows', 'showLabels',
		'showFlowWidth', 'showNodes', 'c', 'res', 'tooltip'];
	for (const id of allIds) byId.set(id, makeEl(id === 'c' ? 'canvas' : 'input', id, defaults[id]));
	byId.get('c').getContext = () => makeCtx2d();
	const modeBtns = ['draw', 'inspect', 'inlet', 'outlet'].map(m => makeEl('button', '', { dataset: { mode: m } }));
	const winListeners = new Map();
	const domCtx = vm.createContext({
		document: {
			getElementById: id => byId.get(id) || null,
			querySelectorAll: sel => sel === '.modeBtn' ? modeBtns : [],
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
	assert.equal(byId.get('cmode').value, 'v', 'cmode defaults to v (report) on paste');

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
	assert.equal(byId.get('cmode').value, 'q', 'first stroke auto-switches cmode to q');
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
		byId.get('cmode').value = cm;
		byId.get('cmode').emit('change');
	}
	byId.get('showFlowWidth').checked = false;
	byId.get('showFlowWidth').emit('change');

	// Hover junction node and verify IN/OUT current tooltip
	cv.emit('pointermove', p0);
	const tipHtml = byId.get('tooltip').innerHTML;
	assert.equal(byId.get('tooltip').style.display, 'block', 'node tooltip visible');
	assert.ok(tipHtml.includes('IN') && tipHtml.includes('OUT') && tipHtml.includes('ΣQ_in'), 'node tooltip lists IN/OUT currents and balance');
	assert.ok(!tipHtml.includes('NaN'), 'node tooltip contains no NaN');

	// Hover drawn bypass midpoint and verify segment tooltip
	cv.emit('pointermove', pm);
	const segHtml = byId.get('tooltip').innerHTML;
	assert.ok(segHtml.includes('drawn') && segHtml.includes('Q ('), 'segment tooltip lists drawn edge flow');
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
}

console.log('data_view_fixtures=pass');
