// owns: diagnostic report fixtures
// edit for: copied river data and terrain comparison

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

const map = MAP.create(0.05);
map.tilt = 0.2;
const river = RIVER.create(map);
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
const text = REPORT.river(map, river);
for (const field of ['series saturation=', 'series kappaLag=', 'series migration=', 'terrain innerAboveOutwardNeighborMax=']) {
	assert.ok(text.includes(field), `missing ${field}`);
}
assert.ok(!text.includes('NaN'), 'report contains finite measurements');

// every path must survive the copy, not just reaches[0]: one block per reach, with
// station coordinates the data view can draw without integrating curvature
{
	const main = river.reaches[0];
	const extra = {
		samples: main.samples.slice(0, 12).map(s => RIVER.cloneStation(s)),
		closed: true,
		dock: { to: 0, first: true, last: true },
		roughness: main.roughness,
		discharge: 0,
	};
	river.reaches.push(extra);
	river.remnants = [{ samples: main.samples.slice(12, 24).map(s => ({
		x: s.x, y: s.y, w: s.w, speed: s.speed, load: 0, kappa: s.kappa,
	})) }];
	const all = REPORT.river(map, river);
	assert.ok(all.includes('river reaches=2'), 'report: reach count line');
	assert.ok(all.includes('remnants=1 paths=3'), 'report: active and retired path count');
	assert.ok(all.includes('reach r=0 open'), 'report: reach 0 block');
	assert.ok(all.includes('reach r=1 closed'), 'report: closed reach block');
	assert.ok(all.includes('series x='), 'report: reach 0 station x');
	assert.ok(all.includes('series y='), 'report: reach 0 station y');
	assert.ok(all.includes('series#1 x='), 'report: reach 1 station x');
	assert.ok(all.includes('series#1 y='), 'report: reach 1 station y');
	assert.ok(all.includes('series#1 w='), 'report: reach 1 width');
	assert.ok(all.includes('series#1 v='), 'report: reach 1 speed');
	assert.ok(all.includes('reach r=2 remnant'), 'report: remnant metadata');
	assert.ok(all.includes('series#2 x=') && all.includes('series#2 y='), 'report: remnant geometry');
	assert.ok(all.includes('series#2 w=') && all.includes('series#2 v='), 'report: remnant width and speed');
	assert.ok(!all.includes('NaN'), 'report: no NaN in the extra block');
	const html = fs.readFileSync(require.resolve('../archive/river-central-line-data-view.html'), 'utf8');
	const script = html.split('<script>')[1].split('</script>')[0];
	const context = vm.createContext({ document: { getElementById: () => ({ addEventListener() {} }) }, alert() {} });
	vm.runInContext(script, context);
	const parsed = context.parseReaches(all);
	assert.equal(parsed.length, 3, 'viewer: every active and retired path parses');
	assert.equal(parsed[1].closed, true, 'viewer: closed reach is retained');
	assert.equal(parsed[2].remnant, true, 'viewer: retired remnant is identified');
	assert.equal(parsed[2].series.x.length, river.remnants[0].samples.length, 'viewer: remnant x series length');
	const remnantOnly = REPORT.river(map, { reaches: [], remnants: river.remnants });
	assert.ok(remnantOnly.includes('river reaches=0') && remnantOnly.includes('reach r=0 remnant'),
		'report: remnant paths remain exportable without active reaches');
	assert.equal(context.parseReaches(remnantOnly)[0].remnant, true, 'viewer: remnant-only report parses');
	river.remnants = [];
	river.reaches.pop();
}

console.log('report_fixtures=pass');
