// owns: long-run two-shores profile — phase cost, topology-op counts and mouth churn per window
// edit for: scene list, window size, metric keys

const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const SHOREFACES = require('../shore_faces.js');
global.SHOREFACES = SHOREFACES;
const SHORE = require('../shores.js');

const CELL = 2;

// mirrors buildWorld's shape branch for the join scenes; the curved preset digs one
// meandering channel with live discharge for a no-junction timing baseline
function buildScene(scene) {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	MAP.generate(map, 7, scene === 'curved' ? 0.1 : 0);
	const paths = scene === 'rings' ? BED.ringPaths(map)
		: scene === 'cross' ? BED.crossPaths(map)
		: [BED.curvePath(map, 16, 120, 0.2)];
	for (const path of paths) BED.dig(map, path, RIVER.BAND);
	const reaches = [];
	for (const path of paths) {
		const one = RIVER.create(map, path);
		for (const reach of one.reaches) {
			if (scene !== 'curved') {
				for (let i = 0; i < reach.samples.length; i++) {
					const sample = reach.samples[i];
					sample.w = 2;
					sample.wRef = 2;
					sample.wExcess = 0;
				}
				const last = reach.samples.length - 1;
				if (reach.samples[0].wl <= reach.samples[last].wl) {
					for (let i = 0; i < reach.samples.length; i++) {
						const sample = reach.samples[i];
						sample.q = reach.discharge;
						sample.qBase = reach.discharge;
						sample.qRef = reach.discharge;
					}
				}
			}
			RIVER.buildFootprints(map, reach);
			reaches.push(reach);
		}
	}
	return { map, river: { reaches } };
}

const win = {
	step: 0, refresh: 0, extract: 0, route: 0, flow: 0, evolve: 0,
	weld: 0, spacing: 0, sweep: 0, rejected: 0,
	weldOps: 0, weldSplit: 0, weldSnap: 0,
	spacingOps: 0, split: 0, fold: 0, sweepOps: 0,
	mouth: 0, cross: 0, extracts: 0, mrepeat: 0, wrepeat: 0,
};
const mouthCells = new Set();
const mouthPrev = new Set();
const weldCells = new Set();
const weldPrev = new Set();
const cell = (x, y) => Math.floor(x / CELL) + '_' + Math.floor(y / CELL);

function resetWindow() {
	for (const key of Object.keys(win)) win[key] = 0;
	mouthCells.clear();
	weldCells.clear();
}

// a null key counts without timing: sub-ops already sit inside their pass's bucket
function meter(obj, name, key, count) {
	const orig = obj[name];
	obj[name] = function () {
		const t0 = key ? performance.now() : 0;
		const r = orig.apply(this, arguments);
		if (key) win[key] += performance.now() - t0;
		if (count) count(r, arguments);
		return r;
	};
}

function instrument() {
	meter(RIVER, 'refresh', 'refresh');
	meter(SHOREFACES, 'extract', 'extract', () => { win.extracts++; });
	meter(SHOREFACES, 'route', 'route');
	meter(WATER, 'advectFlow', 'flow');
	meter(WATER, 'advectReach', 'flow');
	meter(WATER, 'sourceInput', 'flow');
	meter(WATER, 'feedSources', 'flow');
	meter(SHORE, 'evolveBanks', 'evolve');
	meter(SHORE, 'weldPass', 'weld', (r) => { win.weldOps += r; });
	meter(SHORE, 'spacingPass', 'spacing', (r) => { win.spacingOps += r; });
	meter(SHORE, 'sweepPass', 'sweep', (r) => { win.sweepOps += r; });
	meter(SHORE, 'resolveMouth', null, (r, args) => {
		if (!r) return;
		win.mouth++;
		mouthCells.add(cell(args[1].x, args[1].y));
	});
	meter(SHORE, 'resolveCrossing', null, (r) => { if (r) win.cross++; });
	meter(SHORE, 'applyWeld', null, (r, args) => {
		if (args[8]) win.weldSplit++;
		else win.weldSnap++;
		weldCells.add(cell(args[7].x, args[7].y));
	});
	meter(SHORE, 'spaceSplit', null, (r) => { if (r) win.split++; });
	meter(SHORE, 'spaceFold', null, (r) => { if (r) win.fold++; });
}

function geometry() {
	let n = 0;
	let id0 = 0;
	const list = SHORE.current ? SHORE.current.reaches : [];
	for (const reach of list) {
		n += reach.n;
		for (let i = 0; i < reach.n; i++) {
			if (reach.idL[i] === 0) id0++;
			if (reach.idR[i] === 0) id0++;
		}
	}
	return { n, id0 };
}

function repeats(cells, prev) {
	let repeat = 0;
	for (const key of cells) if (prev.has(key)) repeat++;
	return repeat;
}

const fmt = (v) => v.toFixed(3);

function logWindow(scene, idx, windowSize) {
	const geo = geometry();
	const out = SHORE.stepResult;
	win.mrepeat = repeats(mouthCells, mouthPrev);
	win.wrepeat = repeats(weldCells, weldPrev);
	console.log(
		'scene=' + scene + ' win=' + idx + ' steps=' + windowSize +
		' ms_step=' + fmt(win.step / windowSize) +
		' ms_refresh=' + fmt(win.refresh) +
		' ms_extract=' + fmt(win.extract) +
		' ms_route=' + fmt(win.route) +
		' ms_flow=' + fmt(win.flow) +
		' ms_evolve=' + fmt(win.evolve) +
		' ms_weld=' + fmt(win.weld) +
		' ms_spacing=' + fmt(win.spacing) +
		' ms_sweep=' + fmt(win.sweep) +
		' weld=' + win.weldOps +
		' weld_split=' + win.weldSplit +
		' weld_snap=' + win.weldSnap +
		' spacing=' + win.spacingOps +
		' split=' + win.split +
		' fold=' + win.fold +
		' sweep=' + win.sweepOps +
		' mouth=' + win.mouth +
		' cross=' + win.cross +
		' extracts=' + win.extracts +
		' rejected=' + win.rejected +
		' faces=' + out.faces +
		' f0=' + (SHOREFACES.faceCount > 0 && SHOREFACES.faceIds[0] === 0 ? 1 : 0) +
		' n=' + geo.n +
		' id0=' + geo.id0 +
		' mdistinct=' + mouthCells.size +
		' mrepeat=' + win.mrepeat +
		' wrepeat=' + win.wrepeat
	);
	mouthPrev.clear();
	for (const key of mouthCells) mouthPrev.add(key);
	weldPrev.clear();
	for (const key of weldCells) weldPrev.add(key);
}

function main() {
	const scenes = process.argv[2] && process.argv[2] !== 'all'
		? [process.argv[2]]
		: ['cross', 'rings', 'curved'];
	const steps = Number(process.argv[3]) || 5000;
	const window_ = Number(process.argv[4]) || 500;
	instrument();
	for (const scene of scenes) {
		const built = buildScene(scene);
		SHORE.seed(built.river, 0);
		if (!SHORE.current) {
			console.log('scene=' + scene + ' seed=dropped');
			continue;
		}
		resetWindow();
		let totalStep = 0;
		let totalMouth = 0;
		let winIdx = 0;
		for (let step = 1; step <= steps; step++) {
			const t0 = performance.now();
			SHORE.step(built.map, 0.25, { recycle: false });
			const ms = performance.now() - t0;
			win.step += ms;
			totalStep += ms;
			win.rejected += SHORE.stepResult.rejected;
			if (step % window_ === 0) {
				winIdx++;
				logWindow(scene, winIdx, window_);
				totalMouth += win.mouth;
				resetWindow();
			}
		}
		const geo = geometry();
		console.log(
			'scene=' + scene + ' done=1 steps=' + steps +
			' ms_step_avg=' + fmt(totalStep / steps) +
			' mouth_total=' + totalMouth +
			' faces=' + SHORE.stepResult.faces +
			' n=' + geo.n +
			' id0=' + geo.id0
		);
	}
}

if (require.main === module) main();
else module.exports = { buildScene };
